"""Khởi tạo và nâng cấp schema; giữ dữ liệu từ các phiên bản cũ."""

from __future__ import annotations
import json
import aiosqlite
from storage.documents import init_tables as init_document_tables
from storage.page_suggestions import init_tables as init_page_suggestion_tables
from storage.projects import init_tables as init_project_tables
from storage.connectors import init_tables as init_connector_tables
from storage.deleted_accounts import init_tables as init_deleted_account_tables
from storage.usage_carry import init_tables as init_usage_carry_tables
from storage import connection as db_connection


async def init_db() -> None:
    db_connection.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    # Kết nối nâng cấp schema tắt khóa ngoại, như quy trình đổi bảng của SQLite: bước dựng lại bảng users
    # (DROP TABLE users) khi khóa ngoại bật sẽ xóa dây chuyền ảnh đại diện và bài yêu thích của mọi tài khoản.
    async with db_connection.connect(foreign_keys=False) as db:
        await db.execute("PRAGMA journal_mode=WAL")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_conversations_owner "
            "ON conversations(owner, updated_at DESC)"
        )
        conversation_columns = await (await db.execute("PRAGMA table_info(conversations)")).fetchall()
        for name, definition in [('model', "TEXT NOT NULL DEFAULT 'peto'"), ('effort', "TEXT NOT NULL DEFAULT 'auto'")]:
            if name not in {column[1] for column in conversation_columns}:
                await db.execute(f'ALTER TABLE conversations ADD COLUMN {name} {definition}')
        for name, definition in [('pinned', 'INTEGER NOT NULL DEFAULT 0'), ('archived', 'INTEGER NOT NULL DEFAULT 0'), ('branch_group', "TEXT NOT NULL DEFAULT ''")]:
            if name not in {column[1] for column in conversation_columns}:
                await db.execute(f'ALTER TABLE conversations ADD COLUMN {name} {definition}')
        if "title_state" not in {column[1] for column in conversation_columns}:
            # Existing names have unknown provenance: do not overwrite them.
            await db.execute("ALTER TABLE conversations ADD COLUMN title_state TEXT NOT NULL DEFAULT 'locked'")
            await db.execute("ALTER TABLE conversations ADD COLUMN title_attempts INTEGER NOT NULL DEFAULT 0")
        await db.execute("UPDATE conversations SET title_state='temporary' WHERE title_state='pending'")
        if "mode" not in {column[1] for column in conversation_columns}:
            # Tab Companion có mạch trò chuyện riêng; hội thoại có từ trước đều thuộc tab Trò chuyện.
            await db.execute("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat'")
        if "persona" not in {column[1] for column in conversation_columns}:
            # "assistant", hoặc "roleplay" ở hội thoại nhập vai cũ: chế độ đó bỏ ngày 2026-10-18, các hội thoại ấy chỉ còn để xem.
            await db.execute("ALTER TABLE conversations ADD COLUMN persona TEXT NOT NULL DEFAULT 'assistant'")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_conversations_archive ON conversations(owner, mode, archived, pinned DESC, updated_at DESC, id DESC)")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at REAL NOT NULL,
                FOREIGN KEY (conversation_id)
                    REFERENCES conversations(id) ON DELETE CASCADE
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_messages_conversation "
            "ON messages(conversation_id, id)"
        )
        # Migration bổ sung, giữ nguyên tin nhắn trong database hiện có.
        columns = await (await db.execute("PRAGMA table_info(messages)")).fetchall()
        if "status" not in {column[1] for column in columns}:
            await db.execute(
                "ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'"
            )
        if "sources" not in {column[1] for column in columns}:
            await db.execute("ALTER TABLE messages ADD COLUMN sources TEXT NOT NULL DEFAULT '[]'")
        if 'artifacts' not in {column[1] for column in columns}:
            await db.execute("ALTER TABLE messages ADD COLUMN artifacts TEXT NOT NULL DEFAULT '[]'")
        if 'work' not in {column[1] for column in columns}:
            # Nhật ký "Đang làm" của câu trả lời (JSON từ features/chat/work_log.py); tin cũ để trống.
            await db.execute("ALTER TABLE messages ADD COLUMN work TEXT NOT NULL DEFAULT ''")
        if 'provider' not in {column[1] for column in columns}:
            # Nhà cung cấp khi lượt Companion dùng khóa API của người dùng (ai/byok.py); trống là Peto. Trí nhớ và bản
            # tóm tắt bỏ qua những tin này (chủ web chốt 13/10/2026).
            await db.execute("ALTER TABLE messages ADD COLUMN provider TEXT NOT NULL DEFAULT ''")
        if 'quote_id' not in {column[1] for column in columns}:
            # Tin Companion trả lời một tin trước đó (Reply của AIRI, replyToMessageId). Tin đó bị xóa thì thôi trích.
            await db.execute("ALTER TABLE messages ADD COLUMN quote_id INTEGER")
        if 'quoted_source' not in {column[1] for column in columns}:
            # Web Chat selected excerpt; separate from raw content and Companion's quote_id.
            await db.execute("ALTER TABLE messages ADD COLUMN quoted_source TEXT NOT NULL DEFAULT ''")
        if 'runtime' not in {column[1] for column in columns}:
            # Khối runtime (đã bọc thẻ) máy chủ gắn vào tin người dùng khi gửi Grok (G1.1c). Grok chỉ dùng lại prompt cache
            # khi cả request lượt trước là phần đầu của lượt sau, nên lượt sau gửi lại nguyên văn khối này. Chỉ máy chủ ghi.
            await db.execute("ALTER TABLE messages ADD COLUMN runtime TEXT NOT NULL DEFAULT ''")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS attachments (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                conversation_id TEXT NOT NULL,
                message_id INTEGER NOT NULL,
                filename TEXT NOT NULL,
                mime TEXT NOT NULL,
                kind TEXT NOT NULL,
                size INTEGER NOT NULL,
                path TEXT NOT NULL,
                created_at REAL NOT NULL,
                FOREIGN KEY (conversation_id)
                    REFERENCES conversations(id) ON DELETE CASCADE
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_attachments_message "
            "ON attachments(message_id)"
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_attachments_conversation "
            "ON attachments(conversation_id)"
        )

        attachment_columns = await (await db.execute("PRAGMA table_info(attachments)")).fetchall()
        if "document" not in {column[1] for column in attachment_columns}:
            await db.execute("ALTER TABLE attachments ADD COLUMN document TEXT NOT NULL DEFAULT ''")

        # Danh tính đã được máy chủ xác minh qua OAuth Discord. Đây là chỗ
        # duy nhất ánh xạ người dùng web sang Discord user ID — và là nền cho
        # việc liên kết trí nhớ sau này, NẾU được duyệt. Không bao giờ nhận
        # discord_id do trình duyệt gửi lên.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                owner TEXT PRIMARY KEY,
                provider TEXT NOT NULL DEFAULT 'discord',
                discord_id TEXT UNIQUE,
                username TEXT NOT NULL DEFAULT '',
                display_name TEXT NOT NULL DEFAULT '',
                avatar_url TEXT NOT NULL DEFAULT '',
                first_login_at REAL NOT NULL,
                last_login_at REAL NOT NULL
            )
            """
        )
        # Bảng cũ có `discord_id NOT NULL UNIQUE`, không chứa nổi tài khoản
        # Google hay khách. Nới NOT NULL thì SQLite bắt dựng lại bảng chứ không
        # ALTER được — nhiều NULL vẫn hợp lệ với UNIQUE nên ràng buộc "một tài
        # khoản Discord một dòng" giữ nguyên. Chỉ chạy khi thiếu cột `provider`.
        user_columns = await (await db.execute("PRAGMA table_info(users)")).fetchall()
        if "provider" not in {column[1] for column in user_columns}:
            await db.execute(
                """
                CREATE TABLE users_moi (
                    owner TEXT PRIMARY KEY,
                    provider TEXT NOT NULL DEFAULT 'discord',
                    discord_id TEXT UNIQUE,
                    username TEXT NOT NULL DEFAULT '',
                    display_name TEXT NOT NULL DEFAULT '',
                    avatar_url TEXT NOT NULL DEFAULT '',
                    first_login_at REAL NOT NULL,
                    last_login_at REAL NOT NULL
                )
                """
            )
            await db.execute(
                """
                INSERT INTO users_moi (owner, provider, discord_id, username,
                                       display_name, avatar_url,
                                       first_login_at, last_login_at)
                     SELECT owner, 'discord', discord_id, username,
                            display_name, avatar_url,
                            first_login_at, last_login_at
                       FROM users
                """
            )
            await db.execute("DROP TABLE users")
            await db.execute("ALTER TABLE users_moi RENAME TO users")
        if "discord_memory_enabled" not in {column[1] for column in user_columns}:
            # Account preference survives OAuth profile refresh; existing accounts retain their current behavior.
            await db.execute("ALTER TABLE users ADD COLUMN discord_memory_enabled INTEGER NOT NULL DEFAULT 1")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS imagine_jobs (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                prompt TEXT NOT NULL,
                quality TEXT NOT NULL,
                resolution TEXT NOT NULL,
                aspect_ratio TEXT NOT NULL,
                created_at REAL NOT NULL
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_imagine_jobs_owner "
            "ON imagine_jobs(owner, created_at DESC)"
        )
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS imagine_images (
                id TEXT PRIMARY KEY,
                job_id TEXT NOT NULL,
                owner TEXT NOT NULL,
                mime TEXT NOT NULL,
                path TEXT NOT NULL,
                created_at REAL NOT NULL,
                FOREIGN KEY (job_id) REFERENCES imagine_jobs(id) ON DELETE CASCADE
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_imagine_images_job "
            "ON imagine_images(job_id)"
        )
        # Ảnh cũ luôn là kết quả; ảnh gốc của lượt sửa được lưu riêng trong cùng bảng.
        image_columns = await (await db.execute("PRAGMA table_info(imagine_images)")).fetchall()
        image_column_names = {column[1] for column in image_columns}
        if "kind" not in image_column_names:
            await db.execute("ALTER TABLE imagine_images ADD COLUMN kind TEXT NOT NULL DEFAULT 'output'")
        # Ảnh đã thích trong thư viện. Lưu ở máy chủ để mọi thiết bị của tài khoản đều thấy.
        if "liked" not in image_column_names:
            await db.execute("ALTER TABLE imagine_images ADD COLUMN liked INTEGER NOT NULL DEFAULT 0")
        for name, definition in {"position": "INTEGER NOT NULL DEFAULT 0", "parent_image_id": "TEXT", "parent_job_id": "TEXT", "width": "INTEGER", "height": "INTEGER"}.items():
            if name not in image_column_names:
                await db.execute(f"ALTER TABLE imagine_images ADD COLUMN {name} {definition}")
        job_columns = {row[1] for row in await (await db.execute("PRAGMA table_info(imagine_jobs)")).fetchall()}
        for name, definition in {"status": "TEXT NOT NULL DEFAULT 'complete'", "error": "TEXT", "n": "INTEGER NOT NULL DEFAULT 1", "updated_at": "REAL", "request_id": "TEXT", "root_image_id": "TEXT", "edit_parent_image_id": "TEXT", "edit_kind": "TEXT", "style": "TEXT", "variation": "INTEGER NOT NULL DEFAULT 0"}.items():
            if name not in job_columns:
                await db.execute(f"ALTER TABLE imagine_jobs ADD COLUMN {name} {definition}")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_imagine_jobs_root ON imagine_jobs(owner, root_image_id, created_at)")
        # Giữ dấu nhận yêu cầu kể cả khi ảnh bị xóa, tránh phát sinh lượt tính phí lặp.
        await db.execute("CREATE TABLE IF NOT EXISTS imagine_requests (owner TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, job_id TEXT NOT NULL, PRIMARY KEY(owner, request_id))")
        # Hồ sơ người dùng tự điền trong Cài đặt. Tách khỏi `users` vì bảng đó bị
        # ghi đè bằng dữ liệu Discord/Google mỗi lần đăng nhập, còn hồ sơ là của họ.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS user_profiles (
                owner TEXT PRIMARY KEY,
                full_name TEXT NOT NULL DEFAULT '',
                nickname TEXT NOT NULL DEFAULT '',
                occupation TEXT NOT NULL DEFAULT '',
                instructions TEXT NOT NULL DEFAULT '',
                updated_at REAL NOT NULL
            )
            """
        )
        # Peto Agent: mỗi máy chạy CLI có một token riêng; chỉ lưu mã băm, không lưu token.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS agent_devices (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                name TEXT NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                created_at REAL NOT NULL,
                last_used_at REAL NOT NULL,
                revoked_at REAL
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_agent_devices_owner "
            "ON agent_devices(owner, last_used_at DESC)"
        )
        # Số bước agent đã dùng theo ngày (giờ PETO_DEFAULT_TIMEZONE) cho mỗi tài khoản.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS agent_usage (
                owner TEXT NOT NULL,
                day TEXT NOT NULL,
                steps INTEGER NOT NULL DEFAULT 0,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (owner, day)
            )
            """
        )
        # Sổ mức dùng theo tài khoản cho pool hằng tuần (core/usage_events.py, features/usage). Chỉ số đo, không nội dung;
        # xóa tài khoản xóa luôn (bảng có cột owner).
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS usage_ledger (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                at REAL NOT NULL,
                surface TEXT,
                service TEXT NOT NULL,
                model TEXT,
                slug TEXT,
                input_tokens INTEGER,
                cached_tokens INTEGER,
                output_tokens INTEGER,
                cache_write_tokens INTEGER,
                search_calls INTEGER,
                cost_ticks INTEGER,
                images INTEGER,
                estimated INTEGER,
                billed_searches INTEGER
            )
            """
        )
        # Bảng tạo từ bản đầu (23/11/2026) chưa có dấu "ước lượng" của lần gọi bị dở (25/12/2026).
        ledger_columns = {row[1] for row in await (await db.execute("PRAGMA table_info(usage_ledger)")).fetchall()}
        if "estimated" not in ledger_columns:
            await db.execute("ALTER TABLE usage_ledger ADD COLUMN estimated INTEGER")
        # Lượt tra web cần cộng tiền (25/12/2026). Dòng cũ để trống và không tính lại: số trong search_calls của chúng bị
        # đếm dồn qua các vòng, tính theo đó thì mức dùng trong tuần nhảy lên oan.
        if "billed_searches" not in ledger_columns:
            await db.execute("ALTER TABLE usage_ledger ADD COLUMN billed_searches INTEGER")
        await db.execute("CREATE INDEX IF NOT EXISTS idx_usage_ledger_owner ON usage_ledger(owner, at)")
        # Cài đặt Trò chuyện theo tài khoản; past_chats: công tắc "Tìm trong cuộc trò chuyện cũ" (shared/past_chat_tools).
        await db.execute(
            "CREATE TABLE IF NOT EXISTS chat_settings (owner TEXT PRIMARY KEY, past_chats INTEGER NOT NULL DEFAULT 1)")
        await db.execute(
            "CREATE TABLE IF NOT EXISTS usage_windows (owner TEXT PRIMARY KEY, started_at REAL NOT NULL)")
        # Hạng mức dùng do chủ web gán (features/usage/limits.py); không có dòng là hạng Cơ bản.
        await db.execute(
            "CREATE TABLE IF NOT EXISTS usage_tiers (owner TEXT PRIMARY KEY, tier TEXT NOT NULL, set_at REAL NOT NULL)")
        # Lượt đặt lại mức tuần chủ web tặng; người dùng tự bấm dùng trước expires_at.
        await db.execute(
            '''CREATE TABLE IF NOT EXISTS usage_resets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                granted_at REAL NOT NULL,
                expires_at REAL NOT NULL,
                used_at REAL
            )''')
        await db.execute("CREATE INDEX IF NOT EXISTS idx_usage_resets_owner ON usage_resets(owner)")
        # Số liệu vận hành cho trang Quản trị (core/usage_events.py). Cố ý không có owner, mã hội thoại hay nội dung:
        # mỗi dòng là một lần gọi model ("call") hoặc một lượt chat/bước Agent ("turn").
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS usage_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at REAL NOT NULL,
                kind TEXT NOT NULL,
                surface TEXT,
                purpose TEXT,
                service TEXT NOT NULL,
                model TEXT,
                slug TEXT,
                outcome TEXT,
                complete INTEGER,
                elapsed_ms INTEGER,
                first_text_ms INTEGER,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cached_tokens INTEGER,
                reasoning_tokens INTEGER,
                search_calls INTEGER,
                cache_write_tokens INTEGER
            )
            """
        )
        # Bảng tạo từ bản đầu (2026-10-11) chưa có token ghi cache của Claude.
        usage_columns = {row[1] for row in await (await db.execute("PRAGMA table_info(usage_events)")).fetchall()}
        if "cache_write_tokens" not in usage_columns:
            await db.execute("ALTER TABLE usage_events ADD COLUMN cache_write_tokens INTEGER")
        if 'effort' not in usage_columns:
            await db.execute('ALTER TABLE usage_events ADD COLUMN effort TEXT')
        # Tiền xAI tự báo cho từng lần gọi Grok (2026-10-22): trang Quản trị tính giá Peto từ đây thay vì để trống.
        if 'cost_ticks' not in usage_columns:
            await db.execute('ALTER TABLE usage_events ADD COLUMN cost_ticks INTEGER')
        # Dấu vân tay phần đầu cố định của request (G1.1b, 13/11/2026), để tìm lượt làm mất prompt cache.
        if 'prefix_hash' not in usage_columns:
            await db.execute('ALTER TABLE usage_events ADD COLUMN prefix_hash TEXT')
        await db.execute("CREATE INDEX IF NOT EXISTS idx_usage_events_at ON usage_events(at)")
        # Số ký tự Giọng Peto (nguồn giọng chính thức) đã dùng theo tháng (giờ PETO_DEFAULT_TIMEZONE) cho mỗi tài khoản.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS voice_usage (
                owner TEXT NOT NULL,
                month TEXT NOT NULL,
                chars INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (owner, month)
            )
            """
        )
        # Bảng roleplay_consents (xác nhận đủ 18 tuổi của chế độ nhập vai, bỏ ngày 2026-10-18) không tạo nữa. Cơ sở dữ
        # liệu cũ vẫn giữ bảng đó, không đọc không ghi; ops/purge_guests vẫn xóa được hàng của tài khoản khách.
        # Trí nhớ Companion: điều Peto tự rút ra từ lời người dùng kể trong tab Companion (companion_memory.py). Tách khỏi
        # hồ sơ tự điền, và không liên quan trí nhớ của bot Discord (chỉ đọc, không bao giờ ghi ngược).
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS companion_memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                text TEXT NOT NULL,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_companion_memories_owner ON companion_memories(owner, id)"
        )
        # Trí nhớ chia mục (15/10/2026, theo trang Memory của Claude): mỗi mục thuộc nhóm `section` (you, topic, area),
        # có tên, một dòng tóm tắt và các ý (`details`, mảng JSON các câu ngắn). `slot` đánh dấu hai mục cố định của nhóm
        # Bạn (`style`: Cách trả lời, `profile`: Hồ sơ) và mục `legacy` chứa các ghi nhớ một dòng có từ trước, chờ Peto
        # xếp vào từng mục (features/companion/memory.py, sort_legacy).
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS companion_memory_entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                section TEXT NOT NULL,
                slot TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                details TEXT NOT NULL DEFAULT '[]',
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            )
            """
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_companion_memory_entries_owner ON companion_memory_entries(owner, id)"
        )
        await db.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_companion_memory_entries_slot "
            "ON companion_memory_entries(owner, slot) WHERE slot != ''"
        )
        # Ghi nhớ một dòng của bảng cũ thành mục `legacy` của từng người (giữ nguyên chữ và thứ tự), rồi xóa ở bảng cũ.
        # Chạy mỗi lần khởi động nhưng chỉ có việc một lần; bảng cũ giữ lại (trống) cho câu truy vấn này.
        old_rows = await (await db.execute(
            "SELECT owner, text, created_at, updated_at FROM companion_memories ORDER BY owner, id"
        )).fetchall()
        by_owner: dict[str, list] = {}
        for row in old_rows:
            by_owner.setdefault(row[0], []).append(row)
        for owner, rows in by_owner.items():
            notes = [row[1] for row in rows]
            existing = await (await db.execute(
                "SELECT id, details FROM companion_memory_entries WHERE owner = ? AND slot = 'legacy'", (owner,)
            )).fetchone()
            if existing:
                notes = [*json.loads(existing[1] or "[]"), *notes]
                await db.execute("UPDATE companion_memory_entries SET details = ? WHERE id = ?",
                                 (json.dumps(notes, ensure_ascii=False), existing[0]))
            else:
                await db.execute(
                    "INSERT INTO companion_memory_entries (owner, section, slot, title, summary, details, created_at, "
                    "updated_at) VALUES (?, 'topic', 'legacy', 'Ghi nhớ cũ', "
                    "'Những điều Peto ghi trước khi trí nhớ chia mục', ?, ?, ?)",
                    (owner, json.dumps(notes, ensure_ascii=False), min(row[2] for row in rows), max(row[3] for row in rows)),
                )
        if old_rows:
            await db.execute("DELETE FROM companion_memories")
        # Bật/tắt theo người dùng, tin nhắn Companion cuối cùng đã đọc để ghi nhớ (id tin nhắn tăng dần), và `since`:
        # tin có id từ đó trở xuống (có từ trước khi có trí nhớ, hay nói lúc đang tắt) không bao giờ được tóm tắt.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS companion_memory_state (
                owner TEXT PRIMARY KEY,
                enabled INTEGER NOT NULL DEFAULT 1,
                cursor INTEGER NOT NULL DEFAULT 0,
                since INTEGER NOT NULL DEFAULT 0,
                updated_at REAL NOT NULL
            )
            """
        )
        state_columns = await (await db.execute("PRAGMA table_info(companion_memory_state)")).fetchall()
        if 'revision' not in {column[1] for column in state_columns}:
            await db.execute('ALTER TABLE companion_memory_state ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
        # Mọi sửa tay/xóa hay ghi nền đều làm hết hạn snapshot đang được model ghi nhớ xử lý.
        for event, ref in [('INSERT', 'NEW'), ('UPDATE', 'NEW'), ('DELETE', 'OLD')]:
            await db.execute(f'''CREATE TRIGGER IF NOT EXISTS memory_revision_{event.lower()}
                AFTER {event} ON companion_memory_entries BEGIN
                UPDATE companion_memory_state SET revision=revision+1 WHERE owner={ref}.owner; END''')
        if "since" not in {column[1] for column in state_columns}:
            await db.execute("ALTER TABLE companion_memory_state ADD COLUMN since INTEGER NOT NULL DEFAULT 0")
            # Tin đã đọc để ghi nhớ thì coi như đã qua; không tóm tắt ngược lịch sử cũ.
            await db.execute("UPDATE companion_memory_state SET since = cursor")
        if "chat" not in {column[1] for column in state_columns}:
            # Trí nhớ mở sang Chat (11/10/2026): như lúc mới có trí nhớ, tin Chat có từ trước không bị lục lại. Dời vị trí
            # đã đọc tới tin mới nhất đang có; mốc tóm tắt Companion (`since`) giữ nguyên.
            await db.execute("ALTER TABLE companion_memory_state ADD COLUMN chat INTEGER NOT NULL DEFAULT 1")
            await db.execute(
                "UPDATE companion_memory_state SET cursor = MAX(cursor, COALESCE((SELECT MAX(m.id) FROM messages m "
                "JOIN conversations c ON c.id = m.conversation_id WHERE c.owner = companion_memory_state.owner), 0))"
            )
        # Tóm tắt phần trò chuyện Companion đã trôi khỏi lịch sử gửi kèm, theo từng mạch: xóa mạch ("Bắt đầu lại") là
        # xóa luôn bản tóm tắt. `upto` là id tin cuối cùng đã tóm tắt hoặc đã bỏ qua.
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS companion_summaries (
                conversation_id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                text TEXT NOT NULL DEFAULT '',
                upto INTEGER NOT NULL DEFAULT 0,
                updated_at REAL NOT NULL,
                FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
            )
            """
        )
        await init_document_tables(db)
        await init_page_suggestion_tables(db)
        await init_project_tables(db)
        await init_connector_tables(db)
        await init_deleted_account_tables(db)
        await init_usage_carry_tables(db)
        await db.execute('''CREATE TABLE IF NOT EXISTS user_avatars (
            owner TEXT PRIMARY KEY REFERENCES users(owner) ON DELETE CASCADE,
            data BLOB NOT NULL, version TEXT NOT NULL, updated_at REAL NOT NULL)''')
        from storage.chat_turns import init_tables as init_chat_turns
        await init_chat_turns(db)
        from storage.chat_lineage import init_tables as init_chat_lineage
        await init_chat_lineage(db)
        from storage.chat_context import init_tables as init_chat_context
        await init_chat_context(db)
        from storage.player import init_tables as init_player_tables
        await init_player_tables(db)
        from storage.cards import init_tables as init_card_tables
        await init_card_tables(db)
        from storage.airi_chats import init_tables as init_airi_chat_tables
        await init_airi_chat_tables(db)
        from storage.email_login import init_tables as init_email_login_tables
        await init_email_login_tables(db)
        from storage.shared_chats import init_tables as init_shared_chat_tables
        await init_shared_chat_tables(db)
        await db.commit()
