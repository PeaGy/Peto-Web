"""Ô Tìm kiếm: mọi loại trong một danh sách, câu trích, tin nhắn khớp, thứ tự và riêng từng tài khoản."""
import storage
from conftest import TEST_OWNER
from storage import connection, documents, projects
from storage.conversations import fold
from storage.search import Query
from test_branch_sidebar import chat_with_two_retries
from test_library import attach, imagine, picture


async def search(client, q='', **params):
    return (await client.get('/api/library/search', params={'q': q, **params})).json()['items']


async def test_every_kind_with_snippet_and_the_matching_message(client, tmp_path):
    cid = await storage.create_conversation(TEST_OWNER, 'Lịch tuần này')
    first = await storage.add_message(cid, 'user', 'Buổi tối mình uống trà zaxu được không')
    answer = await storage.add_message(cid, 'assistant', '## Trả lời\n\nĐược [web:3], nhưng **trà Zaxu** nên uống trước 4 giờ. [Đọc thêm](https://a.b/c)')
    await storage.add_message(cid, 'user', 'Cảm ơn nha')
    word = await documents.save_document(TEST_OWNER, cid, 'Bảng giá quán', '# Đồ uống\n\nTrà zaxu: 25 nghìn', hand=True)
    path = picture(tmp_path)
    await attach(TEST_OWNER, cid, path, 'image', key='tk-anh', name='tra-zaxu.png')
    await attach(TEST_OWNER, cid, path, 'file', key='tk-tep', name='Thực đơn trà zaxu.pdf')
    await imagine(TEST_OWNER, 'tk-job', path)
    async with connection.connect() as db:
        await db.execute("UPDATE imagine_jobs SET prompt='Ấm trà zaxu bên cửa sổ' WHERE id='tk-job'")
        await db.commit()
    project = await projects.create_project(TEST_OWNER, 'Mở quán trà zaxu')
    await projects.move_conversation(TEST_OWNER, cid, project['id'])

    rows = await search(client, 'tra zaxu')
    by_kind = {row['kind']: row for row in rows}
    assert {row['kind'] for row in rows} == {'chat', 'document', 'file', 'image', 'imagine', 'project'}
    # Tên có đúng cụm từ đứng trước chỗ chỉ khớp ở bên trong.
    assert {row['kind'] for row in rows[:3]} == {'file', 'imagine', 'project'}
    # Mở đúng tin nhắn khớp mới nhất; câu trích không còn ký hiệu Markdown hay dấu trích nguồn.
    assert by_kind['chat']['message_id'] == answer and first < answer
    assert by_kind['chat']['snippet'] == '…Được, nhưng trà Zaxu nên uống trước 4 giờ. Đọc thêm'
    assert by_kind['document']['id'] == word['id'] and by_kind['document']['snippet'] == 'Đồ uống Trà zaxu: 25 nghìn'
    assert by_kind['project']['count'] == 1 and by_kind['file']['message_id']
    assert [row['kind'] for row in await search(client, 'zaxu png', kind='images')] == ['image']
    assert [row['kind'] for row in await search(client, 'zaxu', kind='projects')] == ['project']
    assert [row['kind'] for row in await search(client, 'zaxu', kind='chats')] == ['chat']


async def test_words_apart_match_after_the_exact_phrase(client):
    apart = await storage.create_conversation(TEST_OWNER, 'So sánh pin Qwopx 18 và S26')
    exact = await storage.create_conversation(TEST_OWNER, 'Ghi chú')
    await storage.add_message(exact, 'user', 'so sánh qwopx giúp mình')
    other = await storage.create_conversation(TEST_OWNER, 'Qwopx')
    await storage.add_message(other, 'user', 'không so gì cả')
    assert [row['id'] for row in await search(client, 'So sánh Qwopx')] == [apart, exact]
    # Từ cuối gõ chưa hết vẫn ra.
    assert [row['id'] for row in await search(client, 'sánh pin qwo')] == [apart]


async def test_short_words_do_not_match_longer_ones_or_words_far_apart(client):
    noisy = await storage.create_conversation(TEST_OWNER, 'Truyện vyxt')
    await storage.add_message(noisy, 'assistant', 'vyxtu của ông lão. ' + 'Mưa rơi mãi ngoài hiên nhà. ' * 10 + 'vyxt lặng im. ' + 'Mưa rơi mãi ngoài hiên nhà. ' * 10 + 'Ồn quá.')
    right = await storage.create_conversation(TEST_OWNER, 'Tai nghe')
    await storage.add_message(right, 'assistant', 'Tai nghe giảm vyxt và ồn rất tốt')
    whole = await storage.create_conversation(TEST_OWNER, 'Quạt')
    await storage.add_message(whole, 'assistant', 'vyxt ồn nhỏ')
    part = await storage.create_conversation(TEST_OWNER, 'Ông')
    await storage.add_message(part, 'assistant', 'vyxt ông nói')
    assert [row['id'] for row in await search(client, 'vyxt on')] == [whole, part, right]


async def test_empty_box_lists_newest_first_without_reading_messages(client):
    cid = await storage.create_conversation(TEST_OWNER, 'Mới nhất ô tìm kiếm')
    await storage.add_message(cid, 'user', 'xin chào')
    rows = await search(client, '   ')
    assert rows[0]['id'] == cid and 'snippet' not in rows[0] and 'message_id' not in rows[0]
    assert [row['at'] for row in rows] == sorted((row['at'] for row in rows), reverse=True)
    page = (await client.get('/api/library/search', params={'limit': 1})).json()
    assert len(page['items']) == 1 and page['has_more']


async def test_archived_versions_companion_and_other_accounts_stay_out(client, anon_client):
    original, forks = await chat_with_two_retries(client)
    title = (await storage.get_messages(TEST_OWNER, original))[0]['content']
    found = [row['id'] for row in await search(client, title, kind='chats', limit=50)]
    assert forks[-1] in found and original not in found and forks[0] not in found
    archived = await storage.create_conversation(TEST_OWNER, 'Vorpq đã cất')
    companion = await storage.create_conversation(TEST_OWNER, 'Vorpq sân khấu', mode='companion')
    await storage.add_message(companion, 'user', 'vorpq')
    stranger = await storage.create_conversation('google:la', 'Vorpq của người khác')
    await storage.add_message(stranger, 'user', 'vorpq')
    async with connection.connect() as db:
        await db.execute('UPDATE conversations SET archived=1 WHERE id=?', (archived,))
        await db.commit()
    await projects.create_project('google:la', 'Vorpq dự án người khác')
    assert await search(client, 'vorpq') == []
    assert (await anon_client.get('/api/library/search', params={'q': 'vorpq'})).status_code == 401


def test_snippet_keeps_the_match_in_view():
    query = Query('Đích Đến')
    long = 'mở đầu dài dòng ' * 30 + 'tới ĐÍCH ĐẾN rồi ' + 'phần sau rất dài ' * 30
    text = query.snippet(long)
    assert text.startswith('…') and text.endswith('…') and 'ĐÍCH ĐẾN' in text[:28] and len(text) < 200
    # Chỉ khớp trong khối mã: trích nguyên văn thay vì mở đầu không liên quan.
    assert 'dich_den()' in Query('dich_den').snippet('Giải thích ở dưới.\n\n```py\ndich_den()\n```')
    # Chữ viết dạng dấu rời vẫn khớp.
    assert Query('cà phê').score('ca\u0300 phe\u0302 sữa') == 3 and fold('Đồ Án') == 'do an'
