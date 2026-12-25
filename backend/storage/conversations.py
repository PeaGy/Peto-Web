"""Truy vấn hội thoại và tin nhắn theo chủ sở hữu."""

from __future__ import annotations
import json
import time
import uuid
import unicodedata
import aiosqlite
from fastapi import HTTPException
from storage import connection as db_connection
from shared.web_search import normalize_sources
from storage.attachments import _attach_files, list_attachment_paths
from storage import chat_quotes
from storage.documents import UNTITLED

# Cuộc trò chuyện chưa có tin nhắn nào thì chưa có tên: gọi nó bằng tên tài liệu đầu tiên người dùng viết trong đó. Tính lúc
# đọc, không lưu lại, nên đổi tên tài liệu là đổi theo và tin nhắn đầu tiên vẫn đặt được tên (23/12/2026).
SHOWN_TITLE = f"""COALESCE(NULLIF(c.title, ''), (
    SELECT v.title FROM chat_documents d JOIN chat_document_versions v ON v.document_id = d.id
     WHERE d.owner = c.owner AND d.conversation_id = c.id AND v.title <> '{UNTITLED}'
       AND v.version = (SELECT MAX(version) FROM chat_document_versions WHERE document_id = d.id)
     ORDER BY d.created_at LIMIT 1), '')"""

# Mỗi nhóm phiên bản chỉ hiện bản sửa gần nhất (danh sách ở thanh bên và Thư viện). Đặt sau điều kiện chọn ``c``.
LATEST_VERSION = """(c.branch_group = '' OR NOT EXISTS (
                 SELECT 1 FROM conversations n
                  WHERE n.owner = c.owner AND n.mode = 'chat' AND n.archived = c.archived
                    AND n.branch_group = c.branch_group
                    AND (n.updated_at > c.updated_at OR (n.updated_at = c.updated_at AND n.id > c.id))))"""


class _Folded(dict):
    """Bảng cho ``str.translate``, tính dần từng chữ: đọc một lượt nhanh gấp nhiều lần chuẩn hóa cả đoạn (25/12/2026)."""

    def __missing__(self, code: int) -> str:
        letters = unicodedata.normalize('NFD', chr(code).casefold().replace('đ', 'd'))
        self[code] = folded = ''.join(letter for letter in letters if unicodedata.category(letter) != 'Mn')
        return folded


_FOLDED = _Folded()


def fold(value: str) -> str:
    """Bỏ dấu và chữ hoa: "Đồ án" thành "do an"."""
    return value.translate(_FOLDED)


async def register_search(db) -> None:
    """Hàm SQL ``search_fold``: bỏ dấu và chữ hoa để tìm "do an" ra "Đồ án"."""
    await db.create_function('search_fold', 1, fold, deterministic=True)


async def create_conversation(owner: str, title: str = "", mode: str = "chat", persona: str = "assistant", project_id: str | None = None,
                              card_id: str | None = None) -> str:
    """``card_id``: thẻ nhân vật của mạch Companion (storage/cards.py); mạch giữ thẻ đó dù sau này đổi thẻ đang dùng."""
    conversation_id = uuid.uuid4().hex
    now = time.time()
    async with db_connection.connect() as db:
        await db.execute('BEGIN IMMEDIATE')
        if project_id and (mode != 'chat' or not await (await db.execute('SELECT 1 FROM projects WHERE id=? AND owner=?', (project_id, owner))).fetchone()):
            raise HTTPException(404, 'Không tìm thấy dự án')
        if mode == 'companion':
            card_id = card_id or 'peto'
            if not await (await db.execute('SELECT 1 FROM companion_cards WHERE owner=? AND id=?', (owner, card_id))).fetchone():
                if card_id != 'peto':
                    raise HTTPException(404, 'Không tìm thấy thẻ nhân vật')
                await db.execute('INSERT OR IGNORE INTO companion_cards (owner, id, created_at, updated_at) VALUES (?,?,?,?)',
                                 (owner, card_id, now, now))
        else:
            card_id = None
        await db.execute(
            "INSERT INTO conversations (id, owner, title, created_at, updated_at, mode, persona, title_state, project_id, card_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 'temporary', ?, ?)",
            (conversation_id, owner, title[:120], now, now, mode, persona, project_id, card_id),
        )
        await db.commit()
    return conversation_id


async def owns_conversation(owner: str, conversation_id: str) -> bool:
    """Kiểm tra quyền sở hữu. Gọi trước mọi thao tác trên một hội thoại."""
    async with db_connection.connect() as db:
        cursor = await db.execute(
            "SELECT 1 FROM conversations WHERE id = ? AND owner = ?",
            (conversation_id, owner),
        )
        return await cursor.fetchone() is not None


async def conversation_settings(owner: str, conversation_id: str) -> dict | None:
    """Tab ("chat" hay "companion") và persona ("assistant", hay "roleplay" của hội thoại nhập vai cũ chỉ còn để xem) của một hội thoại; None nếu không phải
    của owner."""
    async with db_connection.connect() as db:
        cursor = await db.execute(
            f"SELECT mode, persona, project_id, archived, model, effort, card_id, {SHOWN_TITLE}, pinned FROM conversations c WHERE id = ? AND owner = ?",
            (conversation_id, owner),
        )
        row = await cursor.fetchone()
        return {"mode": row[0], "persona": row[1], "project_id": row[2], "archived": bool(row[3]), "model": row[4], "effort": row[5],
                "card_id": row[6], "title": row[7], "pinned": bool(row[8])} if row else None


async def set_chat_selection(owner: str, conversation_id: str, model: str, effort: str) -> None:
    """Lưu cặp lựa chọn đã kiểm tra quyền; không đổi thứ tự danh sách hội thoại."""
    async with db_connection.connect() as db:
        result = await db.execute("UPDATE conversations SET model=?, effort=? WHERE id=? AND owner=? AND mode='chat' AND archived=0",
                                  (model, effort, conversation_id, owner))
        if not result.rowcount:
            raise HTTPException(409, 'Hội thoại đã thay đổi. Mở lại trước khi chọn model nhé.')
        await db.commit()


async def latest_conversation(owner: str, mode: str) -> str | None:
    """Hội thoại mới nhất của một tab; Companion chỉ dùng đúng một mạch này."""
    async with db_connection.connect() as db:
        cursor = await db.execute(
            "SELECT id FROM conversations WHERE owner = ? AND mode = ? "
            "ORDER BY updated_at DESC, id DESC LIMIT 1",
            (owner, mode),
        )
        row = await cursor.fetchone()
        return row[0] if row else None


# Các hội thoại cùng nhóm phiên bản với hội thoại ``id`` (tạo lại câu trả lời hay sửa câu hỏi tách thành bản mới cùng
# ``branch_group``): với người dùng đó là một cuộc trò chuyện, nên đổi tên, ghim, lưu trữ, chuyển dự án và xóa áp cho cả
# nhóm (22/11/2026). Hội thoại không thuộc nhóm nào (hay của Companion) chỉ là chính nó. Tham số: owner, id, owner, id.
GROUP_MEMBERS = """SELECT g.id FROM conversations g
    WHERE g.owner=? AND (g.id=? OR (g.mode='chat' AND g.branch_group<>'' AND g.branch_group=(
        SELECT s.branch_group FROM conversations s WHERE s.owner=? AND s.id=? AND s.mode='chat')))"""


async def group_members(owner: str, conversation_id: str) -> list[str]:
    """Mã mọi bản trong nhóm phiên bản của một hội thoại (rỗng nếu không thấy hội thoại của chủ này)."""
    async with db_connection.connect() as db:
        rows = await (await db.execute(GROUP_MEMBERS, (owner, conversation_id, owner, conversation_id))).fetchall()
    return [row[0] for row in rows]


async def list_conversations(owner: str, limit: int = 50, offset: int = 0, query: str = '', project_id: str | None = None, unassigned: bool = False, archived: bool = False) -> list[dict]:
    """Hội thoại của tab Trò chuyện; mạch Companion không hiện ở thanh bên.

    Mỗi nhóm phiên bản chỉ hiện một dòng như ChatGPT và Claude: bản sửa gần nhất (22/11/2026: bấm "Thử lại" ba lần thành
    ba dòng trùng tên). ``media``: cuộc có tài liệu hay tệp là "document", chỉ có ảnh là "image".
    ``version_ids`` là mã mọi bản cùng trạng thái lưu trữ, để trang biết bản đang mở thuộc dòng nào.
    """
    async with db_connection.connect() as db:
        db.row_factory = aiosqlite.Row
        await register_search(db)
        cursor = await db.execute(
            f"""
            SELECT c.id, {SHOWN_TITLE} AS title, c.created_at, c.updated_at, c.persona, c.title_state, c.title_attempts, c.pinned, c.project_id, c.archived,
                   (SELECT COUNT(*) FROM messages m
                     WHERE m.conversation_id = c.id) AS message_count,
                   CASE WHEN EXISTS (SELECT 1 FROM chat_documents d WHERE d.owner = c.owner AND d.conversation_id = c.id)
                          OR EXISTS (SELECT 1 FROM attachments f WHERE f.conversation_id = c.id AND f.kind <> 'image') THEN 'document'
                        WHEN EXISTS (SELECT 1 FROM attachments f WHERE f.conversation_id = c.id) THEN 'image' END AS media,
                   CASE WHEN c.branch_group = '' THEN c.id ELSE (
                     SELECT group_concat(v.id) FROM conversations v
                      WHERE v.owner = c.owner AND v.mode = 'chat' AND v.archived = c.archived
                        AND v.branch_group = c.branch_group) END AS version_ids
              FROM conversations c
             WHERE c.owner = ? AND c.mode = 'chat' AND c.archived = ?
               AND (? IS NULL OR c.project_id=?) AND (?=0 OR c.project_id IS NULL)
               AND {LATEST_VERSION}
               AND (? = '' OR instr(search_fold({SHOWN_TITLE}), search_fold(?)) > 0 OR EXISTS (
                 SELECT 1 FROM messages s WHERE s.conversation_id=c.id AND instr(search_fold(s.content), search_fold(?)) > 0))
             ORDER BY c.pinned DESC, c.updated_at DESC, c.id DESC
             LIMIT ? OFFSET ?
            """,
            (owner, int(archived), project_id, project_id, int(unassigned), query, query, query, limit, offset),
        )
        return [{**dict(row), 'version_ids': (row['version_ids'] or row['id']).split(',')}
                for row in await cursor.fetchall()]


async def get_messages(
    owner: str, conversation_id: str, limit: int | None = None
) -> list[dict]:
    """Trả về tin nhắn theo thứ tự cũ -> mới, chỉ khi đúng chủ sở hữu."""
    async with db_connection.connect() as db:
        db.row_factory = aiosqlite.Row
        if limit is None:
            cursor = await db.execute(
                """
                SELECT m.id, m.role, m.content, m.created_at, m.status, m.sources, m.artifacts, m.work, m.provider, m.quote_id, m.quoted_source,
                       t.request_id AS turn_request_id, t.state AS turn_state, t.user_message_id AS turn_user_id, t.outcome AS turn_outcome
                  FROM messages m
                  JOIN conversations c ON c.id = m.conversation_id
                  LEFT JOIN chat_turns t ON t.id=(SELECT MAX(id) FROM chat_turns
                      WHERE owner=c.owner AND (user_message_id=m.id OR assistant_message_id=m.id))
                 WHERE m.conversation_id = ? AND c.owner = ?
                 ORDER BY m.id
                """,
                (conversation_id, owner),
            )
            rows = [dict(row) for row in await cursor.fetchall()]
        else:
            # Lấy N tin gần nhất rồi đảo lại, tránh đọc toàn bộ hội thoại dài.
            cursor = await db.execute(
                """
                SELECT m.id, m.role, m.content, m.created_at, m.status, m.sources, m.artifacts, m.work, m.provider, m.quote_id, m.quoted_source,
                       t.request_id AS turn_request_id, t.state AS turn_state, t.user_message_id AS turn_user_id, t.outcome AS turn_outcome
                  FROM messages m
                  JOIN conversations c ON c.id = m.conversation_id
                  LEFT JOIN chat_turns t ON t.id=(SELECT MAX(id) FROM chat_turns
                      WHERE owner=c.owner AND (user_message_id=m.id OR assistant_message_id=m.id))
                 WHERE m.conversation_id = ? AND c.owner = ?
                 ORDER BY m.id DESC
                 LIMIT ?
                """,
                (conversation_id, owner, limit),
            )
            rows = [dict(row) for row in await cursor.fetchall()]
            rows.reverse()
        quotes = {}
        for row in rows:
            raw_quote = row.pop('quoted_source', None)
            if row['role'] == 'user' and (quote := chat_quotes.normalize(raw_quote)):
                quotes[row['id']] = quote
        targets = sorted({quote['message_id'] for quote in quotes.values() if quote['message_id'] is not None})
        reachable = set()
        for offset in range(0, len(targets), 500):
            batch = targets[offset:offset + 500]
            marks = ','.join('?' * len(batch))
            found = await (await db.execute(f'''SELECT m.id FROM messages m JOIN conversations c ON c.id=m.conversation_id
                WHERE c.owner=? AND c.id=? AND c.mode='chat' AND m.id IN ({marks}) AND m.role='assistant' ''',
                (owner, conversation_id, *batch))).fetchall()
            reachable.update(row[0] for row in found)
        for row in rows:
            if quote := quotes.get(row['id']):
                row['quoted_source'] = quote if quote['message_id'] in reachable else {**quote, 'message_id': None}
            try:
                row["sources"] = normalize_sources(json.loads(row["sources"]))
            except (ValueError, TypeError):
                row["sources"] = []
            try: row['artifacts'] = json.loads(row['artifacts'])
            except (ValueError, TypeError): row['artifacts'] = []
            try: row['work'] = json.loads(row['work']) if row.get('work') else None
            except (ValueError, TypeError): row['work'] = None
            # Verify that every artifact still belongs to this account and chat.
            existing, generated = [], []
            for artifact in row['artifacts'] if isinstance(row['artifacts'], list) else []:
                if not isinstance(artifact, dict): continue
                document = await (await db.execute('''SELECT v.title, v.content FROM chat_document_versions v
                    JOIN chat_documents d ON d.id=v.document_id
                    WHERE d.owner=? AND d.conversation_id=? AND d.id=? AND v.version=?''',
                    (owner, conversation_id, artifact.get('id'), artifact.get('version')))).fetchone()
                if document:
                    existing.append(artifact)
                    generated.append({'id': artifact['id'], 'filename': artifact['filename'], 'content': document['content'],
                                      'style': artifact.get('style'), 'version': artifact.get('version')})
            row['artifacts'], row['generated_documents'] = existing, generated
        return await _attach_files(db, rows)


async def add_message(
    conversation_id: str, role: str, content: str, status: str = "complete", sources: list[dict] | None = None, artifacts: list[dict] | None = None,
    work: dict | None = None, provider: str = "",
) -> int:
    """``work`` là nhật ký "Đang làm" của câu trả lời (features/chat/work_log.py). ``provider`` là nhà cung cấp khi lượt
    Companion dùng khóa riêng của người dùng; trí nhớ bỏ qua các tin đó."""
    now = time.time()
    async with db_connection.connect() as db:
        cursor = await db.execute(
            "INSERT INTO messages (conversation_id, role, content, created_at, status, sources, artifacts, work, provider) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (conversation_id, role, content, now, status, json.dumps(normalize_sources(sources), ensure_ascii=False),
             json.dumps(artifacts or [], ensure_ascii=False), json.dumps(work, ensure_ascii=False) if work else '', provider),
        )
        await db.execute(
            "UPDATE conversations SET updated_at = ? WHERE id = ?",
            (now, conversation_id),
        )
        await db.commit()
        return int(cursor.lastrowid or 0)


async def message_runtimes(owner: str, conversation_id: str) -> dict[int, str]:
    """Khối runtime đã gửi Grok, theo id tin người dùng, của một hội thoại thuộc ``owner`` (G1.1c)."""
    async with db_connection.connect() as db:
        rows = await (await db.execute(
            "SELECT m.id, m.runtime FROM messages m JOIN conversations c ON c.id = m.conversation_id "
            "WHERE c.owner = ? AND m.conversation_id = ? AND m.role = 'user' AND m.runtime != ''",
            (owner, conversation_id))).fetchall()
    return {int(row[0]): row[1] for row in rows}


async def set_message_runtime(owner: str, conversation_id: str, message_id: int, runtime: str) -> None:
    """Ghi khối runtime vừa gửi Grok cho tin người dùng của lượt; ghi đè khi gửi lại cùng tin (thử lại, tạo lại)."""
    async with db_connection.connect() as db:
        await db.execute(
            "UPDATE messages SET runtime = ? WHERE id = ? AND role = 'user' AND conversation_id = "
            "(SELECT id FROM conversations WHERE id = ? AND owner = ?)",
            (runtime, message_id, conversation_id, owner))
        await db.commit()


async def set_title_if_empty(conversation_id: str, title: str) -> None:
    """Đặt tiêu đề từ tin nhắn đầu tiên, chỉ khi chưa có tiêu đề."""
    cleaned = " ".join(title.split())[:60]
    if not cleaned:
        return
    async with db_connection.connect() as db:
        await db.execute(
            "UPDATE conversations SET title = ? WHERE id = ? AND title = ''",
            (cleaned, conversation_id),
        )
        await db.commit()


async def set_title(owner: str, conversation_id: str, title: str) -> None:
    """Đặt tên riêng và khóa lại để tác vụ nền không ghi đè."""
    cleaned = " ".join(title.split())[:60]
    if not cleaned:
        return
    async with db_connection.connect() as db:
        await db.execute(
            "UPDATE conversations SET title = ?, title_state = 'locked' WHERE id = ? AND owner = ?",
            (cleaned, conversation_id, owner),
        )
        await db.commit()


async def delete_conversation_group(owner: str, conversation_id: str) -> bool:
    """Xóa một cuộc trò chuyện cùng mọi phiên bản của nó (nút Xóa ở thanh bên và trang Lưu trữ)."""
    deleted = False
    for member in await group_members(owner, conversation_id):
        deleted = await delete_conversation(owner, member) or deleted
    return deleted


async def delete_conversation(owner: str, conversation_id: str) -> bool:
    paths = await list_attachment_paths(conversation_id)
    async with db_connection.connect() as db:
        cursor = await db.execute(
            "DELETE FROM conversations WHERE id = ? AND owner = ?",
            (conversation_id, owner),
        )
        deleted = cursor.rowcount > 0
        if deleted:
            await db.execute(
                "DELETE FROM messages WHERE conversation_id = ?", (conversation_id,)
            )
            await db.execute(
                "DELETE FROM attachments WHERE conversation_id = ?",
                (conversation_id,),
            )
            await db.execute("DELETE FROM companion_summaries WHERE conversation_id = ?", (conversation_id,))
            # Link chia sẻ của hội thoại đã xóa không còn mở được (28/11/2026).
            from storage.shared_chats import delete_for_conversation
            await delete_for_conversation(db, conversation_id)
        await db.commit()
    if deleted:
        from shared.attachments import delete_files

        delete_files(paths)
    return deleted
