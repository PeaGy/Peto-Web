"""Gợi ý sửa Peto để trong trang ("Hỏi Peto", 24/12/2026), chờ người dùng bấm Nhận hoặc Bỏ.

Gợi ý không sửa tài liệu: trang ghép nó vào khi người dùng bấm Nhận, rồi tự lưu như mọi lần gõ. Lưu ở máy chủ để đóng khung,
tải lại trang hay mở máy khác vẫn còn. ``quote`` (JSON) là đoạn người dùng đã chọn; không có thì ``original`` là các khối Markdown
được thay, trống nghĩa là viết thêm vào cuối trang.
"""
import json
import time
import uuid

import aiosqlite
from fastapi import HTTPException
from storage import connection as db_connection

MAX_PENDING = 40


async def init_tables(connection):
    await connection.executescript("""
        CREATE TABLE IF NOT EXISTS page_suggestions (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, document_id TEXT NOT NULL,
            original TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '', replacement TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', created_at REAL NOT NULL,
            FOREIGN KEY(document_id) REFERENCES chat_documents(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_page_suggestions ON page_suggestions(document_id, state);
    """)


def _public(row):
    try:
        quote = json.loads(row['quote']) if row['quote'] else None
    except ValueError:
        quote = None
    return {'id': row['id'], 'original': row['original'], 'replacement': row['replacement'], 'quote': quote}


async def _pending(connection, owner, document_id):
    connection.row_factory = aiosqlite.Row
    return await (await connection.execute("""SELECT s.* FROM page_suggestions s JOIN chat_documents d ON d.id=s.document_id
        WHERE s.document_id=? AND d.owner=? AND s.owner=d.owner AND s.state='pending' ORDER BY s.created_at, s.rowid""",
        (document_id, owner))).fetchall()


async def pending(owner, document_id):
    async with db_connection.connect() as connection:
        return [_public(row) for row in await _pending(connection, owner, document_id)]


def _same_place(old, new):
    """Gợi ý mới viết lại đúng chỗ của gợi ý cũ còn chờ: chỉ giữ bản mới. Hai gợi ý viết thêm vào cuối trang thì giữ cả hai."""
    if new['replaces'] == old['id']:
        return True
    first, second = (item['original'].strip() for item in (old, new))
    if old['quote'] and new['quote']:
        return all(old['quote'].get(key) == new['quote'].get(key) for key in ('text', 'before', 'after'))
    return bool(first and second) and (first in second or second in first)


async def add(owner, document_id, items):
    """Lưu các gợi ý ``{original, quote, replacement, replaces}`` (``replaces``: mã gợi ý bị viết lại); trả về mã của chúng."""
    now, ids = time.time(), []
    async with db_connection.connect() as connection:
        await connection.execute('BEGIN IMMEDIATE')
        if not await (await connection.execute('SELECT 1 FROM chat_documents WHERE id=? AND owner=?', (document_id, owner))).fetchone():
            raise HTTPException(404, 'Không tìm thấy tài liệu')
        old = [_public(row) for row in await _pending(connection, owner, document_id)]
        replaced = [item['id'] for item in old if any(_same_place(item, new) for new in items)]
        if len(old) - len(replaced) + len(items) > MAX_PENDING:
            raise HTTPException(400, f'Trang đang có quá nhiều gợi ý chờ duyệt (tối đa {MAX_PENDING}). Nhờ người dùng Nhận hoặc Bỏ bớt trước.')
        await connection.executemany("UPDATE page_suggestions SET state='replaced' WHERE id=?", [(item,) for item in replaced])
        for item in items:
            ids.append(uuid.uuid4().hex)
            await connection.execute('INSERT INTO page_suggestions(id,owner,document_id,original,quote,replacement,created_at) VALUES(?,?,?,?,?,?,?)',
                (ids[-1], owner, document_id, item['original'], json.dumps(item['quote'], ensure_ascii=False) if item['quote'] else '',
                 item['replacement'], now))
        await connection.commit()
    return ids


async def decide(owner, document_id, ids, state):
    """Người dùng đã Nhận hoặc Bỏ. Gợi ý đã được quyết ở nơi khác thì bỏ qua; trả về các gợi ý còn chờ."""
    async with db_connection.connect() as connection:
        await connection.execute('BEGIN IMMEDIATE')
        if not await (await connection.execute('SELECT 1 FROM chat_documents WHERE id=? AND owner=?', (document_id, owner))).fetchone():
            raise HTTPException(404, 'Không tìm thấy tài liệu')
        await connection.executemany("UPDATE page_suggestions SET state=? WHERE id=? AND owner=? AND document_id=? AND state='pending'",
                                     [(state, item, owner, document_id) for item in ids])
        await connection.commit()
        return [_public(row) for row in await _pending(connection, owner, document_id)]
