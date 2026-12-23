"""Soạn thẳng trên trang ở khung bên phải (23/12/2026): trang trống, tự lưu, phiên bản, đổi tên, bản sao, Bản Word."""
import storage as db
from storage import connection as db_connection, documents as store
from features.documents.jobs import HandPages
from conftest import TEST_OWNER


async def blank(client, **page):
    response = await client.post('/api/documents/pages', json={'title': '', 'content': '', **page})
    assert response.status_code == 200, response.text
    return response.json()


async def save(client, item, content, **extra):
    return await client.put(f"/api/documents/{item['id']}/page", json={
        'title': item['title'], 'content': content, 'base_version': item['version'], 'base_revision': item['revision'], **extra})


async def test_blank_page_without_a_chat_makes_an_untitled_one(client):
    page = await blank(client, content='Dòng đầu')
    assert page['title'] == 'Chưa đặt tên' and page['hand'] == 1 and page['format'] is None
    chats = (await client.get('/api/conversations')).json()['conversations']
    assert [chat['title'] for chat in chats if chat['id'] == page['conversation_id']] == ['']
    # Tin nhắn đầu tiên vẫn đặt được tên cho cuộc trò chuyện.
    await db.set_title_if_empty(page['conversation_id'], 'Tên từ tin đầu')
    chats = (await client.get('/api/conversations')).json()['conversations']
    assert [chat['title'] for chat in chats if chat['id'] == page['conversation_id']] == ['Tên từ tin đầu']


async def shown_title(client, chat, query=''):
    rows = (await client.get('/api/conversations', params={'query': query} if query else None)).json()['conversations']
    return next((row['title'] for row in rows if row['id'] == chat), None)


async def test_chat_with_only_a_page_is_called_by_the_page_until_a_message_names_it(client):
    page = await blank(client, content='x')
    chat = page['conversation_id']
    assert await shown_title(client, chat) == ''
    page = (await save(client, {**page, 'title': 'Kế hoạch Tết'}, 'x')).json()
    assert await shown_title(client, chat) == 'Kế hoạch Tết'
    assert await shown_title(client, chat, 'ke hoach') == 'Kế hoạch Tết'
    await blank(client, title='Trang thứ hai', conversation_id=chat)
    assert await shown_title(client, chat) == 'Kế hoạch Tết'
    await client.patch(f"/api/documents/{page['id']}", json={'title': 'Kế hoạch Tết 2027'})
    assert await shown_title(client, chat) == 'Kế hoạch Tết 2027'
    await client.delete(f"/api/documents/{page['id']}")
    assert await shown_title(client, chat) == 'Trang thứ hai'
    await db.set_title_if_empty(chat, 'Tên từ tin đầu')
    assert await shown_title(client, chat) == 'Tên từ tin đầu'


async def test_refused_page_leaves_no_empty_chat(client, monkeypatch):
    before = (await client.get('/api/conversations')).json()['conversations']
    monkeypatch.setattr(store, 'MAX_DOCUMENTS', 0)
    assert (await client.post('/api/documents/pages', json={'content': 'x'})).status_code == 400
    assert (await client.get('/api/conversations')).json()['conversations'] == before


async def test_autosave_keeps_one_version_per_session_and_never_touches_petos(client):
    chat = await db.create_conversation(TEST_OWNER)
    made = await store.save_document(TEST_OWNER, chat, 'Báo cáo', '# Báo cáo\n\nBản của Peto')
    first = (await save(client, made, 'Mình sửa')).json()
    assert (first['version'], first['revision']) == (2, 0)
    second = (await save(client, first, 'Mình sửa tiếp')).json()
    assert (second['version'], second['revision'], second['content']) == (2, 1, 'Mình sửa tiếp')
    assert [item['version'] for item in second['versions']] == [2, 1]
    assert (await store.get_document(TEST_OWNER, made['id'], 1))['content'] == '# Báo cáo\n\nBản của Peto'
    # Bỏ lâu rồi quay lại sửa là đợt mới; khôi phục bản cũ cũng là phiên bản riêng.
    async with db_connection.connect() as connection:
        await connection.execute('UPDATE chat_document_versions SET updated_at=updated_at-? WHERE version=2', (store.SESSION_SECONDS + 5,))
        await connection.commit()
    third = (await save(client, second, 'Đợt sau')).json()
    assert third['version'] == 3
    restored = (await save(client, third, 'Bản của Peto', new_version=True)).json()
    assert restored['version'] == 4 and (await store.get_document(TEST_OWNER, made['id'], 3))['content'] == 'Đợt sau'


async def test_stale_page_is_refused_and_nothing_is_lost(client):
    page = await blank(client, content='một')
    assert (await save(client, page, 'hai')).status_code == 200
    stale = await save(client, page, 'ba')
    assert stale.status_code == 409
    assert (await store.get_document(TEST_OWNER, page['id']))['content'] == 'hai'


async def test_full_history_drops_the_second_oldest_not_the_original(client):
    page = await blank(client, content='gốc')
    for number in range(store.MAX_VERSIONS + 2):
        page = (await save(client, page, f'bản {number}', new_version=True)).json()
    numbers = [item['version'] for item in page['versions']]
    assert len(numbers) == store.MAX_VERSIONS and numbers[-1] == 1 and numbers[0] == store.MAX_VERSIONS + 3
    assert 2 not in numbers and 3 not in numbers and 4 not in numbers


async def test_unfinished_formula_or_cover_is_saved_with_a_note(client):
    page = await blank(client, content='x')
    saved = (await save(client, page, 'Tính $\\frac{1}$ nhé')).json()
    assert saved['content'] == 'Tính $\\frac{1}$ nhé' and 'chưa dựng được' in saved['problem'] and 'công cụ' not in saved['problem']
    assert (await save(client, saved, '')).json()['problem'] is None


async def test_files_only_peto_can_edit_are_refused(client):
    chat = await db.create_conversation(TEST_OWNER)
    word = await store.save_document(TEST_OWNER, chat, 'Tệp gửi', 'x', style='wordedit')
    assert (await save(client, word, 'y')).status_code == 400
    assert (await client.get(f"/api/documents/{word['id']}/pages?version=1")).status_code == 400


async def test_rename_does_not_break_an_open_page_and_copy_is_separate(client):
    page = await blank(client, content='Nội dung')
    renamed = (await client.patch(f"/api/documents/{page['id']}", json={'title': '  Kế  hoạch '})).json()
    assert renamed['title'] == 'Kế hoạch' and renamed['revision'] == page['revision']
    assert (await save(client, {**page, 'title': 'Kế hoạch'}, 'Nội dung 2')).status_code == 200
    copy = (await client.post(f"/api/documents/{page['id']}/copy")).json()
    assert copy['id'] != page['id'] and copy['title'] == 'Kế hoạch (bản sao)' and copy['content'] == 'Nội dung 2'
    assert copy['conversation_id'] == page['conversation_id'] and copy['version'] == 1


async def test_word_view_renders_the_edited_page_once(client, monkeypatch):
    from features.documents import api
    page = await blank(client, title='Báo cáo', content='## Phần một\n\nChữ của mình')
    calls = []
    real = api.export_file
    monkeypatch.setattr(api, 'export_file', lambda *args: calls.append(args[0]) or real(*args))
    assert (await client.get(f"/api/documents/{page['id']}/pages?version=1")).json() == {'pages': 1, 'revision': 0}
    image = await client.get(f"/api/documents/{page['id']}/preview?version=1&page=1")
    assert image.status_code == 200 and image.content.startswith(b'\x89PNG')
    assert (await client.get(f"/api/documents/{page['id']}/preview?version=1&page=2")).status_code == 404
    assert calls == ['pdf']
    empty = await blank(client)
    assert (await client.get(f"/api/documents/{empty['id']}/pages?version=1")).status_code == 400


async def test_pages_belong_to_their_owner(client, monkeypatch):
    chat = await db.create_conversation('discord:999')
    other = await store.save_document('discord:999', chat, 'Riêng', 'x', hand=True)
    path = f"/api/documents/{other['id']}"
    assert (await save(client, other, 'y')).status_code == 404
    assert (await client.patch(path, json={'title': 'y'})).status_code == 404
    assert (await client.post(f'{path}/copy')).status_code == 404
    assert (await client.get(f'{path}/pages?version=1')).status_code == 404
    assert (await client.post('/api/documents/pages', json={'conversation_id': chat, 'content': 'y'})).status_code == 404
    assert (await client.get(f'/api/documents/images?conversation_id={chat}')).json() == {'images': []}


def test_hand_pages_forget_old_copies():
    pages = HandPages(count=2, size=100)
    pages.put(('a', 'd', 1, 0), b'1'); pages.put(('a', 'd', 1, 1), b'2')
    assert pages.get(('a', 'd', 1, 0)) is None and pages.get(('a', 'd', 1, 1)) == b'2'
    pages.put(('a', 'e', 1, 0), b'3'); pages.put(('a', 'f', 1, 0), b'4' * 200)
    assert pages.get(('a', 'd', 1, 1)) is None and pages.get(('a', 'f', 1, 0))


async def test_placeholder_title_names_the_file_but_is_not_printed(client):
    from io import BytesIO
    from docx import Document
    async def paragraphs(item):
        data = await client.get(f"/api/documents/{item['id']}/export/docx?version=1")
        return [part.text for part in Document(BytesIO(data.content)).paragraphs if part.text]
    assert await paragraphs(await blank(client, content='Một dòng')) == ['Một dòng']
    assert (await paragraphs(await blank(client, title='Kế hoạch', content='Một dòng')))[0].casefold() == 'kế hoạch'
    page = await blank(client, title='Chỉ có tên')
    assert page['problem'] is None, page['problem']
