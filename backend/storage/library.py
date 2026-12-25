"""Thư viện (25/12/2026): cuộc trò chuyện, tài liệu, tệp đã gửi và ảnh của một tài khoản, xếp mới trước.

Chỉ tính những cuộc chưa lưu trữ. Mỗi nhóm phiên bản là một cuộc trò chuyện như ở thanh bên. Tạo lại câu trả lời chép tài liệu
và tệp sang bản mới nhưng giữ nguyên lúc tạo, nên các bản chép của cùng một thứ gom theo nhóm và lúc tạo, lấy bản sửa sau cùng;
thứ chỉ có ở bản cũ thì vẫn hiện và mở đúng bản đó. Ảnh ở Tạo ảnh chỉ lấy ảnh gốc của mỗi lượt, như thư viện
của trang đó.
"""
from __future__ import annotations

import re

import aiosqlite

from storage import connection as db_connection
from storage.conversations import LATEST_VERSION, SHOWN_TITLE, register_search

KINDS = ('chat', 'document', 'file', 'image', 'imagine')
SHOWN = f"""kept AS (SELECT c.id, c.updated_at, COALESCE(NULLIF(c.branch_group, ''), c.id) AS family, {SHOWN_TITLE} AS title,
        {LATEST_VERSION} AS latest FROM conversations c WHERE c.owner=:owner AND c.mode='chat' AND c.archived=0),
    files AS (SELECT f.*, s.title AS place, ROW_NUMBER() OVER (PARTITION BY s.family, f.created_at, f.filename
            ORDER BY s.updated_at DESC, s.id DESC) AS nth
        FROM attachments f JOIN kept s ON s.id=f.conversation_id WHERE f.owner=:owner),
    pages AS (SELECT d.id, d.conversation_id, s.title AS place, v.version, v.title, v.content, v.style, COALESCE(v.updated_at, v.created_at) AS at,
            ROW_NUMBER() OVER (PARTITION BY s.family, (SELECT o.created_at FROM chat_document_versions o WHERE o.document_id=d.id
                ORDER BY o.version LIMIT 1) ORDER BY COALESCE(v.updated_at, v.created_at) DESC, s.updated_at DESC, s.id DESC) AS nth
        FROM chat_documents d JOIN kept s ON s.id=d.conversation_id
        JOIN chat_document_versions v ON v.document_id=d.id AND v.version=(SELECT MAX(version) FROM chat_document_versions WHERE document_id=d.id)
        WHERE d.owner=:owner)"""
# Cột chung: kind, id, title, at, conversation_id, place (tên cuộc trò chuyện chứa nó), version, format, style, extra, message_id.
_PARTS = {
    'chat': """SELECT 'chat' AS kind, s.id AS id, s.title AS title, s.updated_at AS at, s.id AS conversation_id, '' AS place, NULL AS version,
        '' AS format, '' AS style, '' AS extra, NULL AS message_id FROM kept s WHERE s.latest AND (:q='' OR instr(search_fold(s.title), search_fold(:q))>0 OR EXISTS (
            SELECT 1 FROM messages m WHERE m.conversation_id=s.id AND instr(search_fold(m.content), search_fold(:q))>0))""",
    # extra: tệp nào có ảnh trang đầu thì "1", còn lại là chữ đầu trang để vẽ tờ giấy nhỏ.
    'document': """SELECT 'document', v.id, v.title, v.at, v.conversation_id, v.place, v.version,
        COALESCE(a.format, ''), v.style, CASE WHEN length(a.preview)>0 THEN '1'
            WHEN a.format IN ('xlsx', 'pptx') OR v.style IN ('wordedit', 'workbook') THEN '' ELSE '0' || substr(v.content, 1, 900) END, NULL
        FROM pages v LEFT JOIN document_assets a ON a.document_id=v.id AND a.version=v.version
        WHERE v.nth=1 AND (:q='' OR instr(search_fold(v.title), search_fold(:q))>0)""",
    'file': """SELECT 'file', f.id, f.filename, f.created_at, f.conversation_id, f.place, NULL, '', '', '', f.message_id
        FROM files f WHERE f.nth=1 AND f.kind<>'image' AND (:q='' OR instr(search_fold(f.filename), search_fold(:q))>0)""",
    'image': """SELECT 'image', f.id, f.filename, f.created_at, f.conversation_id, f.place, NULL, '', '', '', f.message_id
        FROM files f WHERE f.nth=1 AND f.kind='image' AND (:q='' OR instr(search_fold(f.filename), search_fold(:q))>0
            OR instr(search_fold(f.place), search_fold(:q))>0)""",
    'imagine': """SELECT 'imagine', i.id, j.prompt, i.created_at, NULL, '', NULL, '', '', '', NULL
        FROM imagine_images i JOIN imagine_jobs j ON j.id=i.job_id
        WHERE i.owner=:owner AND j.owner=:owner AND i.kind='output' AND j.root_image_id IS NULL AND j.status='complete'
            AND (:q='' OR instr(search_fold(j.prompt), search_fold(:q))>0)""",
}


def plain(content: str) -> str:
    """Chữ đọc được của một đoạn Markdown: bỏ mã, công thức, ảnh và ký hiệu định dạng; giữ từng dòng."""
    text = re.sub(r'\$\$.*?\$\$|```.*?```', ' ', content, flags=re.S)
    text = re.sub(r'!\[[^\]]*\]\([^)]*\)|<[^>\n]*>', ' ', text)
    text = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', text)
    lines = (re.sub(r'\\([\\`*_{}\[\]()#+\-.!|>~$])', r'\1', re.sub(r'^[\s>#*+\-|]+|(?<!\\)[*_`~|$]+', ' ', line)) for line in text.splitlines())
    return '\n'.join(line for line in (' '.join(item.split()) for item in lines) if line)


def excerpt(content: str) -> str:
    """Vài dòng đầu của trang, để vẽ lên tờ giấy nhỏ."""
    return plain(content)[:360]


async def list_items(owner: str, kinds: tuple[str, ...], query: str = '', limit: int = 40, offset: int = 0) -> list[dict]:
    parts = ' UNION ALL '.join(_PARTS[kind] for kind in KINDS if kind in kinds)
    # Phần đầu của UNION đặt tên cột; "chat" không có mặt thì tự đặt.
    names = "SELECT '' AS kind, '' AS id, '' AS title, 0 AS at, '' AS conversation_id, '' AS place, NULL AS version, '' AS format, '' AS style, '' AS extra, NULL AS message_id WHERE 0"
    async with db_connection.connect() as db:
        db.row_factory = aiosqlite.Row
        await register_search(db)
        rows = await (await db.execute(
            f'WITH {SHOWN} SELECT * FROM ({names} UNION ALL {parts}) ORDER BY at DESC, id DESC LIMIT :limit OFFSET :offset',
            {'owner': owner, 'q': query, 'limit': limit, 'offset': offset})).fetchall()
    items = []
    for row in rows:
        item = {key: row[key] for key in ('kind', 'id', 'title', 'at', 'conversation_id', 'place')}
        if row['kind'] == 'document':
            item |= {'version': row['version'], 'format': row['format'] or None, 'style': row['style'], 'preview': row['extra'] == '1',
                     'excerpt': excerpt(row['extra'][1:]) if row['extra'].startswith('0') else ''}
        elif row['message_id']:
            item['message_id'] = row['message_id']
        items.append(item)
    return items
