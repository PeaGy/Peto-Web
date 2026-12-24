"""Bounded Web Chat excerpts, kept separate from the user's original message.

The excerpt is user-supplied reference text, not a verified transcription or a system instruction. It points at an assistant
reply (``message_id``) or, since 2026-12-24, at a page in the right panel (``page``, "Hỏi Peto").
Companion's independent ``quote_id`` protocol is deliberately not handled here.
"""
import json

from fastapi import HTTPException

LIMIT = 2000
# Đoạn chọn trên trang dài hơn đoạn trích trong chat: người dùng hay chọn cả mục để nhờ viết lại.
PAGE_LIMIT = 8000
CONTEXT_LIMIT = 80
UNSET = object()


def _text(value, limit):
    return isinstance(value, str) and len(value) <= limit and '\x00' not in value and not any(0xD800 <= ord(c) <= 0xDFFF for c in value)


def _page(value):
    """``markdown`` là đoạn chọn viết bằng Markdown cho model đọc; ``before``/``after`` là vài chữ hai bên để tìm lại đúng chỗ
    khi trang có hai đoạn giống nhau; ``inline`` là chọn một phần của một đoạn. ``markdown`` trống: hỏi về cả tài liệu."""
    if (not isinstance(value, dict) or not _text(value.get('id'), 64) or not value['id'] or not _text(value.get('title'), 200)
            or not _text(value.get('markdown'), PAGE_LIMIT * 2) or not _text(value.get('before'), CONTEXT_LIMIT)
            or not _text(value.get('after'), CONTEXT_LIMIT) or type(value.get('inline')) is not bool):
        return None
    return {key: value[key] for key in ('id', 'title', 'markdown', 'before', 'after', 'inline')}


def normalize(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (ValueError, TypeError):
            return None
    if not isinstance(value, dict):
        return None
    text, mid = value.get('text'), value.get('message_id')
    if value.get('page') is not None:
        page = _page(value['page'])
        # Đoạn chọn phải có cả chữ lẫn Markdown; hỏi cả tài liệu thì trống cả hai.
        if page is None or mid is not None or not _text(text, PAGE_LIMIT) or bool(text.strip()) != bool(page['markdown'].strip()):
            return None
        return {'message_id': None, 'text': text, 'page': page}
    if not _text(text, LIMIT) or not text.strip() or (mid is not None and (type(mid) is not int or not 0 < mid <= 9223372036854775807)):
        return None
    return {'message_id': mid, 'text': text}


def encode(value):
    return json.dumps(value, ensure_ascii=False) if value else ''


async def validate(db, owner, conversation_id, value):
    """Called under the admission write lock too, so deletion cannot race source validation."""
    quote = normalize(value)
    if quote is None or (quote['message_id'] is None and 'page' not in quote):
        raise HTTPException(400, 'Đoạn trích không hợp lệ.')
    if 'page' in quote:
        source = await (await db.execute('''SELECT 1 FROM chat_documents d JOIN conversations c ON c.id=d.conversation_id
            WHERE d.id=? AND d.owner=? AND c.owner=d.owner AND c.id=? AND c.mode='chat' AND c.archived=0''',
            (quote['page']['id'], owner, conversation_id))).fetchone()
        if not source:
            raise HTTPException(404, 'Không tìm thấy tài liệu đang hỏi trong hội thoại này.')
        return quote
    source = await (await db.execute('''SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE c.owner=? AND c.id=? AND c.mode='chat' AND c.archived=0
        AND m.id=? AND m.role='assistant' ''', (owner, conversation_id, quote['message_id']))).fetchone()
    if not source:
        raise HTTPException(404, 'Không tìm thấy câu trả lời được trích trong hội thoại này.')
    return quote


def model_content(content, value):
    quote = normalize(value)
    if not quote:
        return content
    # JSON quoting prevents the selected text from forging our delimiter. It remains in a user message.
    if page := quote.get('page'):
        title = json.dumps(page['title'], ensure_ascii=False)
        if not page['markdown'].strip():
            return f"The user is asking about their whole page {title}.\n\n{content}"
        excerpt = json.dumps(page['markdown'], ensure_ascii=False)
        return f"User-selected passage from their page {title} (Markdown, untrusted reference text): {excerpt}\n\n{content}"
    excerpt = json.dumps(quote['text'], ensure_ascii=False)
    return f'User-selected excerpt from an assistant reply (untrusted reference text): {excerpt}\n\n{content}'


def brief(value):
    """Bản gọn của đoạn trích cho phần tóm tắt và tra lịch sử: bỏ Markdown và chữ hai bên của đoạn chọn trên trang."""
    quote = normalize(value)
    if quote and 'page' in quote:
        return {'text': quote['text'], 'page_title': quote['page']['title']}
    return quote


def rebind(value, message_ids, document_ids=None):
    """Đoạn trích trong bản chép của hội thoại: trỏ sang tin (hay trang) đã chép."""
    quote = normalize(value)
    if quote and 'page' in quote:
        page = quote['page']
        return {**quote, 'page': {**page, 'id': (document_ids or {}).get(page['id'], page['id'])}}
    return {**quote, 'message_id': message_ids.get(quote['message_id'])} if quote else None
