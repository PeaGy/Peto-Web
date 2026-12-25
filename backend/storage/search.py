"""Ô Tìm kiếm (Ctrl+K, 25/12/2026): cuộc trò chuyện, tài liệu, tệp, ảnh và dự án trong một danh sách, kèm câu trích.

Phạm vi như Thư viện (``storage/library.py``): cuộc chưa lưu trữ, mỗi nhóm phiên bản một dòng. Khác Thư viện ở chỗ tìm cả trong
chữ của tài liệu, xếp theo độ khớp trước rồi mới tới lúc cập nhật, và cho biết tin nhắn nào khớp để trang mở đúng chỗ đó.
"""
from __future__ import annotations

import re

import aiosqlite

from storage import connection as db_connection
from storage.conversations import fold
from storage.library import SHOWN, plain

KINDS = ('chat', 'document', 'file', 'image', 'imagine', 'project')
LEAD, SNIPPET, LONG_TITLE = 40, 180, 90
_CITATIONS = re.compile(r'[ \t]*(?:\[(?:web|x|src):[^\]\r\n]{0,128}\]|\ue200cite(?:\ue202[^\ue201\r\n]{1,100})+\ue201)')
# Điểm khớp: tên có đúng cụm (4), tên có đủ các từ (3), chữ bên trong có đúng cụm (2), có đủ các từ (1). Không tìm gì thì 0.
_TITLE = "CASE WHEN {0} > 0 THEN {0} + 2 ELSE {1} END"
_PARTS = {
    'chat': f"""SELECT 'chat' AS kind, s.id AS id, s.title AS title, s.updated_at AS at, s.id AS conversation_id, '' AS place, NULL AS version,
        '' AS format, '' AS style, h.id AS message_id, 0 AS count, {_TITLE.format('match_text(s.title)', 'COALESCE(h.score, 0)')} AS score
        FROM kept s LEFT JOIN hits h ON h.conversation_id=s.id AND h.nth=1 WHERE s.latest""",
    # Bảng tính, bài thuyết trình và bản sửa Word lưu dữ liệu chứ không phải chữ đọc được: chỉ tìm theo tên.
    'document': f"""SELECT 'document', v.id, v.title, v.at, v.conversation_id, v.place, v.version, COALESCE(a.format, ''), v.style, NULL, 0,
        {_TITLE.format('match_text(v.title)', "CASE WHEN COALESCE(a.format, '') IN ('xlsx', 'pptx') OR v.style IN ('wordedit', 'workbook') THEN 0 ELSE match_text(v.content) END")}
        FROM pages v LEFT JOIN document_assets a ON a.document_id=v.id AND a.version=v.version WHERE v.nth=1""",
    'file': f"""SELECT 'file', f.id, f.filename, f.created_at, f.conversation_id, f.place, NULL, '', '', f.message_id, 0,
        {_TITLE.format('match_text(f.filename)', '0')} FROM files f WHERE f.nth=1 AND f.kind<>'image'""",
    # Ảnh gửi trong trò chuyện hay mang tên máy tự đặt, nên khớp cả tên cuộc chứa nó.
    'image': f"""SELECT 'image', f.id, f.filename, f.created_at, f.conversation_id, f.place, NULL, '', '', f.message_id, 0,
        {_TITLE.format('match_text(f.filename)', 'match_text(f.place)')} FROM files f WHERE f.nth=1 AND f.kind='image'""",
    'imagine': f"""SELECT 'imagine', i.id, j.prompt, i.created_at, NULL, '', NULL, '', '', NULL, 0, {_TITLE.format('match_text(j.prompt)', '0')}
        FROM imagine_images i JOIN imagine_jobs j ON j.id=i.job_id
        WHERE i.owner=:owner AND j.owner=:owner AND i.kind='output' AND j.root_image_id IS NULL AND j.status='complete'""",
    'project': f"""SELECT 'project', p.id, p.name, p.updated_at, NULL, '', NULL, '', '', NULL,
        (SELECT COUNT(*) FROM conversations c WHERE c.owner=p.owner AND c.project_id=p.id AND c.mode='chat' AND c.archived=0),
        {_TITLE.format('match_text(p.name)', '0')} FROM projects p WHERE p.owner=:owner""",
}


class Query:
    """Chữ đang tìm: đúng cả cụm, hoặc đủ mọi từ (mỗi từ khớp ở đầu một từ), không phân biệt dấu và chữ hoa."""

    def __init__(self, text: str):
        self.phrase = ' '.join(fold(text).split())
        words = self.phrase.split()
        self.words = [re.compile(r'(?<!\w)' + re.escape(word)) for word in words] if len(words) > 1 else []

    def score(self, text: str | None) -> int:
        folded = fold(text or '')
        if self.phrase in folded:
            return 2
        return 1 if self.words and all(word.search(folded) for word in self.words) else 0

    def around(self, text: str, limit: int = SNIPPET) -> str:
        """Một dòng của ``text`` quanh chỗ khớp đầu tiên, cắt ở ranh giới từ."""
        folded, places = [], []
        for index, letter in enumerate(text):
            for char in fold(letter):
                folded.append(char)
                places.append(index)
        line = ''.join(folded)
        at = line.find(self.phrase)
        if at < 0:
            found = [match.start() for match in (word.search(line) for word in self.words) if match]
            at = min(found) if found else 0
        start = places[at] if places else 0
        if start > LEAD:
            space = text.find(' ', start - LEAD, start)
            start = space + 1 if space >= 0 else start - LEAD // 2
        else:
            start = 0
        end = start + limit
        if end < len(text):
            space = text.rfind(' ', start + limit // 2, end)
            end = space if space > 0 else end
        return ('…' if start else '') + text[start:end] + ('…' if end < len(text) else '')

    def snippet(self, content: str) -> str:
        """Câu trích: bỏ ký hiệu Markdown và dấu trích nguồn. Chữ khớp chỉ có trong phần bị bỏ (mã, liên kết) thì trích nguyên văn."""
        raw = _CITATIONS.sub('', content)
        clean = ' '.join(plain(raw).split())
        return self.around(clean if self.score(clean) else ' '.join(raw.split()))


async def find(owner: str, text: str, kinds: tuple[str, ...] = KINDS, limit: int = 20, offset: int = 0) -> list[dict]:
    query = Query(text)
    # Phần đầu của UNION đặt tên cột; "chat" không có mặt thì tự đặt.
    names = """SELECT '' AS kind, '' AS id, '' AS title, 0 AS at, '' AS conversation_id, '' AS place, NULL AS version, '' AS format, '' AS style,
        NULL AS message_id, 0 AS count, 0 AS score WHERE 0"""
    # Không gõ gì thì khỏi đọc tin nhắn: danh sách "Gần đây".
    hits = """scored AS MATERIALIZED (SELECT m.conversation_id, m.id, match_text(m.content) AS score FROM kept s JOIN messages m ON m.conversation_id=s.id
            WHERE s.latest AND m.role IN ('user', 'assistant') AND :search),
        hits AS (SELECT conversation_id, id, score, ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY score DESC, id DESC) AS nth
            FROM scored WHERE score > 0)"""
    parts = ' UNION ALL '.join(_PARTS[kind] for kind in KINDS if kind in kinds)
    async with db_connection.connect() as db:
        db.row_factory = aiosqlite.Row
        await db.create_function('match_text', 1, query.score if query.phrase else lambda _: 0, deterministic=True)
        rows = await (await db.execute(
            f'WITH {SHOWN}, {hits} SELECT * FROM ({names} UNION ALL {parts}) WHERE score > 0 OR NOT :search ORDER BY score DESC, at DESC, id DESC LIMIT :limit OFFSET :offset',
            {'owner': owner, 'search': bool(query.phrase), 'limit': limit, 'offset': offset})).fetchall()
        items = []
        for row in rows:
            item = {key: row[key] for key in ('kind', 'id', 'title', 'at', 'conversation_id', 'place')}
            if query.phrase and len(item['title']) > LONG_TITLE:
                item['title'] = query.around(' '.join(item['title'].split()))
            if row['kind'] == 'document':
                item |= {'version': row['version'], 'format': row['format'] or None, 'style': row['style']}
            elif row['kind'] == 'project':
                item['count'] = row['count']
            elif row['message_id']:
                item['message_id'] = row['message_id']
            # Khớp ở bên trong thì trích câu đó; tên đã khớp mà bên trong cũng khớp thì vẫn trích.
            content = None
            if query.phrase and row['kind'] == 'chat' and row['message_id']:
                content = await (await db.execute('SELECT content FROM messages WHERE id=? AND conversation_id=?', (row['message_id'], row['id']))).fetchone()
            elif query.phrase and row['kind'] == 'document' and row['format'] not in ('xlsx', 'pptx') and row['style'] not in ('wordedit', 'workbook'):
                content = await (await db.execute('SELECT content FROM chat_document_versions WHERE document_id=? AND version=?',
                                                  (row['id'], row['version']))).fetchone()
            if content and query.score(content['content']):
                item['snippet'] = query.snippet(content['content'])
            items.append(item)
    return items
