"""Versioned chat documents. Every query checks the authenticated owner."""
from __future__ import annotations

import time
import uuid
import aiosqlite
from fastapi import HTTPException
from storage import connection as db_connection

MAX_DOCUMENTS = 100
MAX_VERSIONS = 20
MAX_ASSET_BYTES = 32 * 1024 * 1024
# Các lần tự lưu cách nhau dưới mức này là một đợt sửa, ghi đè lên cùng một phiên bản (23/12/2026).
SESSION_SECONDS = 30 * 60
# Tên của trang chưa được đặt tên: không in ra tệp và không dùng để gọi cuộc trò chuyện.
UNTITLED = 'Chưa đặt tên'
CONFLICT = 'Tài liệu đã có bản mới ở cửa sổ khác. Phần bạn đang viết vẫn được giữ ở đây.'


async def init_tables(connection):
    await connection.executescript("""
        CREATE TABLE IF NOT EXISTS chat_documents (
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, conversation_id TEXT NOT NULL,
            created_at REAL NOT NULL,
            FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_chat_documents_owner ON chat_documents(owner, conversation_id);
        CREATE TABLE IF NOT EXISTS chat_document_versions (
            document_id TEXT NOT NULL, version INTEGER NOT NULL,
            title TEXT NOT NULL, content TEXT NOT NULL, created_at REAL NOT NULL,
            PRIMARY KEY(document_id, version),
            FOREIGN KEY(document_id) REFERENCES chat_documents(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS document_assets (
            document_id TEXT NOT NULL, version INTEGER NOT NULL,
            format TEXT NOT NULL, pages INTEGER NOT NULL,
            docx BLOB NOT NULL, pdf BLOB NOT NULL, preview BLOB NOT NULL,
            PRIMARY KEY(document_id, version),
            FOREIGN KEY(document_id, version) REFERENCES chat_document_versions(document_id, version) ON DELETE CASCADE
        );
    """)
    columns = await (await connection.execute('PRAGMA table_info(chat_document_versions)')).fetchall()
    if 'style' not in {column[1] for column in columns}:
        await connection.execute("ALTER TABLE chat_document_versions ADD COLUMN style TEXT NOT NULL DEFAULT 'report'")
    # hand: phiên bản người dùng tự sửa trên trang, tự lưu ghi đè được; revision tăng mỗi lần ghi đè. Bản Peto tạo thì không.
    if 'hand' not in {column[1] for column in columns}:
        await connection.execute('ALTER TABLE chat_document_versions ADD COLUMN hand INTEGER NOT NULL DEFAULT 0')
        await connection.execute('ALTER TABLE chat_document_versions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
        await connection.execute('ALTER TABLE chat_document_versions ADD COLUMN updated_at REAL')
    # Bài thuyết trình (create_presentation) lưu tệp PPTX ở cột riêng; tài liệu Word/PDF để trống cột này.
    columns = await (await connection.execute('PRAGMA table_info(document_assets)')).fetchall()
    if 'pptx' not in {column[1] for column in columns}:
        await connection.execute("ALTER TABLE document_assets ADD COLUMN pptx BLOB")
    # Bảng tính (create_spreadsheet) lưu tệp XLSX ở cột riêng; lưới xem dựng lại từ nội dung nên không có PDF hay ảnh.
    if 'xlsx' not in {column[1] for column in columns}:
        await connection.execute("ALTER TABLE document_assets ADD COLUMN xlsx BLOB")


async def list_documents(owner, conversation_id):
    async with db_connection.connect() as connection:
        connection.row_factory = aiosqlite.Row
        owns = await (await connection.execute(
            "SELECT id FROM conversations WHERE id=? AND owner=? AND mode='chat'", (conversation_id, owner)
        )).fetchone()
        if not owns:
            raise HTTPException(404, "Không tìm thấy hội thoại")
        rows = await (await connection.execute("""
            SELECT d.id, d.conversation_id, v.version, v.title, v.created_at, COALESCE(v.updated_at, v.created_at) AS updated_at, v.style,
                   a.format, a.pages
            FROM chat_documents d JOIN chat_document_versions v ON v.document_id=d.id
            LEFT JOIN document_assets a ON a.document_id=v.document_id AND a.version=v.version
            WHERE d.owner=? AND d.conversation_id=? AND v.version=(
                SELECT MAX(version) FROM chat_document_versions WHERE document_id=d.id
            ) ORDER BY COALESCE(v.updated_at, v.created_at) DESC
        """, (owner, conversation_id))).fetchall()
        return [dict(row) for row in rows]


async def get_document(owner, document_id, version=None):
    async with db_connection.connect() as connection:
        connection.row_factory = aiosqlite.Row
        row = await (await connection.execute("""
            SELECT d.id, d.conversation_id, v.version, v.title, v.content, v.created_at, COALESCE(v.updated_at, v.created_at) AS updated_at,
                   v.style, v.hand, v.revision, a.format, a.pages
            FROM chat_documents d JOIN chat_document_versions v ON v.document_id=d.id
            LEFT JOIN document_assets a ON a.document_id=v.document_id AND a.version=v.version
            WHERE d.id=? AND d.owner=? AND v.version=COALESCE(?, (
                SELECT MAX(version) FROM chat_document_versions WHERE document_id=d.id
            ))
        """, (document_id, owner, version))).fetchone()
        if not row:
            raise HTTPException(404, "Không tìm thấy tài liệu hoặc phiên bản này")
        versions = await (await connection.execute(
            "SELECT version, title, created_at, COALESCE(updated_at, created_at) AS updated_at, hand FROM chat_document_versions "
            "WHERE document_id=? ORDER BY version DESC",
            (document_id,),
        )).fetchall()
        return {**dict(row), "versions": [dict(item) for item in versions]}


async def _own(connection, owner, document_id):
    """Phiên bản mới nhất của tài liệu thuộc ``owner``; không phải của họ thì như không có."""
    connection.row_factory = aiosqlite.Row
    row = await (await connection.execute("""
        SELECT v.version, v.revision, v.hand, COALESCE(v.updated_at, v.created_at) AS updated_at
        FROM chat_documents d JOIN chat_document_versions v ON v.document_id=d.id
        WHERE d.id=? AND d.owner=? ORDER BY v.version DESC LIMIT 1""", (document_id, owner))).fetchone()
    if not row:
        raise HTTPException(404, 'Không tìm thấy tài liệu')
    return row


async def autosave(owner, document_id, title, content, style, base_version, base_revision, *, new_version=False):
    """Tự lưu bản người dùng đang sửa. Cùng một đợt sửa thì ghi đè lên phiên bản tự sửa mới nhất; bản Peto tạo, đợt sửa cũ
    hoặc ``new_version`` (khôi phục bản cũ) thì thành phiên bản mới. Đủ 20 phiên bản thì bỏ bản cũ nhất sau bản đầu tiên, để
    tự lưu không bao giờ bị chặn và bản gốc luôn còn."""
    now = time.time()
    async with db_connection.connect() as connection:
        await connection.execute('BEGIN IMMEDIATE')
        latest = await _own(connection, owner, document_id)
        if (latest['version'], latest['revision']) != (base_version, base_revision):
            raise HTTPException(409, CONFLICT)
        if latest['hand'] and not new_version and now - latest['updated_at'] < SESSION_SECONDS:
            await connection.execute('''UPDATE chat_document_versions SET title=?, content=?, style=?, revision=revision+1, updated_at=?
                WHERE document_id=? AND version=?''', (title, content, style, now, document_id, latest['version']))
        else:
            await connection.execute('''INSERT INTO chat_document_versions (document_id, version, title, content, created_at, updated_at,
                style, hand) VALUES (?, ?, ?, ?, ?, ?, ?, 1)''', (document_id, latest['version'] + 1, title, content, now, now, style))
            await connection.execute('''DELETE FROM chat_document_versions WHERE document_id=? AND version IN (
                SELECT version FROM chat_document_versions WHERE document_id=? AND version>(
                    SELECT MIN(version) FROM chat_document_versions WHERE document_id=?)
                ORDER BY version LIMIT MAX(0, (SELECT COUNT(*) FROM chat_document_versions WHERE document_id=?)-?))''',
                (document_id, document_id, document_id, document_id, MAX_VERSIONS))
        await connection.commit()
    return await get_document(owner, document_id)


async def rename(owner, document_id, title):
    """Đổi tên phiên bản mới nhất. Không tăng ``revision``: trang đang mở vẫn tự lưu tiếp được."""
    async with db_connection.connect() as connection:
        await connection.execute('BEGIN IMMEDIATE')
        latest = await _own(connection, owner, document_id)
        await connection.execute('UPDATE chat_document_versions SET title=? WHERE document_id=? AND version=?',
                                 (title, document_id, latest['version']))
        await connection.commit()
    return await get_document(owner, document_id)


async def save_document(owner, conversation_id, title, content, document_id=None, base_version=None, *, style='report', assets=None, hand=False):
    async with db_connection.connect() as connection:
        await connection.execute("BEGIN IMMEDIATE")
        if document_id:
            row = await (await connection.execute("""
                SELECT MAX(v.version) FROM chat_documents d JOIN chat_document_versions v ON v.document_id=d.id
                WHERE d.id=? AND d.owner=?
            """, (document_id, owner))).fetchone()
            if not row or row[0] is None:
                raise HTTPException(404, "Không tìm thấy tài liệu")
            if row[0] != base_version:
                raise HTTPException(409, "Tài liệu đã có phiên bản mới ở cửa sổ khác. Đóng rồi mở lại để lấy bản mới nhất; bản đang sửa vẫn được giữ ở đây.")
            count = await (await connection.execute('SELECT COUNT(*) FROM chat_document_versions WHERE document_id=?',
                                                    (document_id,))).fetchone()
            if count[0] >= MAX_VERSIONS:
                raise HTTPException(400, "Tài liệu đã đủ 20 phiên bản. Hãy tạo tài liệu mới từ nội dung cần dùng.")
            version = row[0] + 1
        else:
            owns = await (await connection.execute(
                "SELECT id FROM conversations WHERE id=? AND owner=? AND mode='chat'", (conversation_id, owner)
            )).fetchone()
            if not owns:
                raise HTTPException(404, "Không tìm thấy hội thoại")
            count = await (await connection.execute(
                "SELECT COUNT(*) FROM chat_documents WHERE owner=?", (owner,)
            )).fetchone()
            if count[0] >= MAX_DOCUMENTS:
                raise HTTPException(400, "Bạn đã lưu 100 tài liệu. Xóa tài liệu không còn cần trước khi tạo thêm.")
            document_id, version = uuid.uuid4().hex, 1
            await connection.execute("INSERT INTO chat_documents VALUES (?, ?, ?, ?)",
                                     (document_id, owner, conversation_id, time.time()))
        await connection.execute("INSERT INTO chat_document_versions (document_id, version, title, content, created_at, style, hand) VALUES (?, ?, ?, ?, ?, ?, ?)",
                                 (document_id, version, title, content, time.time(), style, int(hand)))
        if assets:
            used = await (await connection.execute('''SELECT COALESCE(SUM(length(a.docx)+length(a.pdf)+length(a.preview)
                +COALESCE(length(a.pptx),0)+COALESCE(length(a.xlsx),0)),0)
                FROM document_assets a JOIN chat_documents d ON d.id=a.document_id WHERE d.owner=?''', (owner,))).fetchone()
            size = sum(len(assets.get(k) or b'') for k in ('docx', 'pdf', 'preview', 'pptx', 'xlsx'))
            if used[0] + size > MAX_ASSET_BYTES:
                raise HTTPException(400, 'Kho tệp tài liệu đã đầy (32 MB). Hãy xóa tài liệu không còn cần.')
            await connection.execute('INSERT INTO document_assets (document_id, version, format, pages, docx, pdf, preview, pptx, '
                                     'xlsx) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                (document_id, version, assets['format'], assets['pages'], assets['docx'], assets['pdf'], assets['preview'],
                 assets.get('pptx'), assets.get('xlsx')))
        await connection.commit()
    return await get_document(owner, document_id, version)


async def get_assets(owner, document_id, version):
    async with db_connection.connect() as connection:
        connection.row_factory = aiosqlite.Row
        row = await (await connection.execute('''SELECT a.* FROM document_assets a
            JOIN chat_documents d ON d.id=a.document_id WHERE d.owner=? AND a.document_id=? AND a.version=?''',
            (owner, document_id, version))).fetchone()
        return dict(row) if row else None


async def delete_document(owner, document_id):
    async with db_connection.connect() as connection:
        cursor = await connection.execute("DELETE FROM chat_documents WHERE id=? AND owner=?", (document_id, owner))
        await connection.commit()
        if not cursor.rowcount:
            raise HTTPException(404, "Không tìm thấy tài liệu")
