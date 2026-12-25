"""Trang Thư viện: danh sách gộp của mọi cuộc trò chuyện, tài liệu, tệp và ảnh; ảnh thu nhỏ."""
import io
import time

from PIL import Image

import storage
from conftest import TEST_OWNER
from storage import connection, documents
from storage.library import excerpt
from test_branch_sidebar import chat_with_two_retries

ASSETS = {'format': 'docx', 'pages': 1, 'docx': b'w', 'pdf': b'p', 'preview': b'anh'}


async def items(client, tab='recent', **params):
    return (await client.get('/api/library', params={'tab': tab, **params})).json()['items']


def picture(tmp_path, name='anh.png', size=(1200, 600)):
    path = tmp_path / name
    Image.new('RGB', size, 'teal').save(path)
    return path


async def attach(owner, cid, path, kind, *, key, name=None):
    message = await storage.add_message(cid, 'user', 'Gửi tệp')
    await storage.add_attachment(attachment_id=key, owner=owner, conversation_id=cid, message_id=message, filename=name or path.name,
        mime='image/png' if kind == 'image' else 'application/pdf', kind=kind, size=path.stat().st_size, path=str(path))


async def imagine(owner, job, path, *, root=None, status='complete', kind='output'):
    # Vừa tạo: cả bộ kiểm dùng chung một database, ảnh cũ sẽ bị các bài khác đẩy khỏi trang đầu.
    now = time.time()
    async with connection.connect() as db:
        await db.execute("INSERT INTO imagine_jobs(id,owner,prompt,quality,resolution,aspect_ratio,created_at,status,root_image_id) VALUES(?,?,?,'','','',?,?,?)",
                         (job, owner, 'Mèo đội mũ Giáng sinh', now, status, root))
        await db.execute("INSERT INTO imagine_images(id,job_id,owner,mime,path,created_at,kind) VALUES(?,?,?,'image/png',?,?,?)",
                         (f'{job}-anh', job, owner, str(path), now, kind))
        await db.commit()


async def test_every_kind_in_one_list_newest_first(client, tmp_path):
    cid = await storage.create_conversation(TEST_OWNER, 'Lịch ôn thi thư viện')
    path = picture(tmp_path)
    await attach(TEST_OWNER, cid, path, 'image', key='tv-anh', name='bang-diem.png')
    await attach(TEST_OWNER, cid, path, 'file', key='tv-tep', name='de-cuong.pdf')
    word = await documents.save_document(TEST_OWNER, cid, 'Đồ án thư viện', '# Mở đầu\n\n**Chữ** đậm', assets=ASSETS)
    page = await documents.save_document(TEST_OWNER, cid, 'Trang tự viết', '# Mở đầu\n\n**Chữ** đậm và [liên kết](https://a.b)', hand=True)
    await imagine(TEST_OWNER, 'tv-job', path)
    rows = [row for row in await items(client, limit=100) if row['conversation_id'] == cid or row['id'] == 'tv-job-anh']
    assert sorted((row['kind'], row['id']) for row in rows) == sorted([
        ('chat', cid), ('document', word['id']), ('document', page['id']), ('file', 'tv-tep'), ('image', 'tv-anh'), ('imagine', 'tv-job-anh')])
    assert [row['at'] for row in rows] == sorted((row['at'] for row in rows), reverse=True)
    by_id = {row['id']: row for row in rows}
    assert by_id[word['id']]['preview'] and by_id[word['id']]['format'] == 'docx' and by_id[word['id']]['version'] == 1
    assert by_id[page['id']]['excerpt'] == 'Mở đầu\nChữ đậm và liên kết' and not by_id[page['id']]['preview']
    assert by_id['tv-anh']['place'] == 'Lịch ôn thi thư viện' and by_id['tv-anh']['message_id']
    assert {row['kind'] for row in await items(client, 'documents', limit=100)} == {'document', 'file'}
    assert {row['kind'] for row in await items(client, 'images', limit=100)} == {'image', 'imagine'}
    # Tìm không cần dấu, trong đúng thẻ.
    assert [row['id'] for row in await items(client, 'documents', q='do an thu vien')] == [word['id']]
    assert 'tv-job-anh' in [row['id'] for row in await items(client, 'images', q='meo doi mu')]
    # Phân trang không lặp và không sót.
    first = (await client.get('/api/library', params={'limit': 2})).json()
    assert len(first['items']) == 2 and first['has_more']
    assert not {row['id'] for row in first['items']} & {row['id'] for row in await items(client, limit=2, offset=2)}


async def test_archived_edits_and_unfinished_pictures_stay_out(client, tmp_path):
    path = picture(tmp_path)
    cid = await storage.create_conversation(TEST_OWNER, 'Cuộc sẽ cất')
    await attach(TEST_OWNER, cid, path, 'image', key='cat-anh')
    await documents.save_document(TEST_OWNER, cid, 'Tài liệu cất', 'Nội dung')
    await client.patch(f'/api/conversations/{cid}', json={'archived': True})
    await imagine(TEST_OWNER, 'sua-job', path, root='anh-goc')
    await imagine(TEST_OWNER, 'loi-job', path, status='failed')
    await imagine(TEST_OWNER, 'goc-job', path, kind='source')
    listed = await items(client, limit=100)
    assert not [row for row in listed if row['conversation_id'] == cid or row['id'] in ('sua-job-anh', 'loi-job-anh', 'goc-job-anh')]


async def test_other_accounts_and_visitors_see_nothing(client, anon_client, tmp_path):
    path = picture(tmp_path)
    cid = await storage.create_conversation('nguoi-khac', 'Bí mật của người khác')
    await attach('nguoi-khac', cid, path, 'image', key='khac-anh')
    secret = await documents.save_document('nguoi-khac', cid, 'Tài liệu bí mật', 'Nội dung', assets=ASSETS | {'preview': path.read_bytes()})
    await imagine('nguoi-khac', 'khac-job', path)
    for tab in ('recent', 'documents', 'images'):
        assert not [row for row in await items(client, tab, limit=100) if row['conversation_id'] == cid or row['id'].startswith('khac-')]
    for url in ('/api/library/thumbs/image/khac-anh', '/api/library/thumbs/imagine/khac-job-anh', f"/api/library/thumbs/document/{secret['id']}/1"):
        assert (await client.get(url)).status_code == 404
    assert (await anon_client.get('/api/library')).status_code == 401
    assert (await anon_client.get('/api/library/thumbs/image/khac-anh')).status_code == 401


async def test_retries_do_not_repeat_or_hide_documents(client, tmp_path):
    """Tạo lại câu trả lời chép tài liệu sang bản mới: hiện một lần. Thứ chỉ có ở bản cũ vẫn hiện và mở đúng bản cũ."""
    original, forks = await chat_with_two_retries(client)
    group = {original, *forks}
    path = picture(tmp_path)
    await attach(TEST_OWNER, original, path, 'image', key='ban-goc-anh')
    only = await documents.save_document(TEST_OWNER, original, 'Chỉ có ở bản cũ', 'Nội dung')
    shared = await documents.save_document(TEST_OWNER, original, 'Có ở cả hai bản', 'Nội dung')
    async with connection.connect() as db:
        await db.execute("INSERT INTO chat_documents SELECT 'ban-chep', owner, ?, created_at+9 FROM chat_documents WHERE id=?", (forks[-1], shared['id']))
        await db.execute("INSERT INTO chat_document_versions SELECT 'ban-chep',version,title,content,created_at,style,hand,revision,updated_at "
                         "FROM chat_document_versions WHERE document_id=?", (shared['id'],))
        await db.execute("INSERT INTO attachments SELECT 'ban-chep-anh',owner,?,message_id,filename,mime,kind,size,path,created_at,document "
                         "FROM attachments WHERE id='ban-goc-anh'", (forks[-1],))
        await db.commit()
    await storage.add_message(forks[-1], 'user', 'Hỏi tiếp ở bản mới')
    rows = [row for row in await items(client, limit=100) if row['conversation_id'] in group]
    assert sorted((row['kind'], row['id']) for row in rows) == sorted([
        ('chat', forks[-1]), ('document', only['id']), ('document', 'ban-chep'), ('image', 'ban-chep-anh')])
    assert next(row for row in rows if row['id'] == only['id'])['conversation_id'] == original


async def test_thumbnail_is_small_and_broken_files_are_refused(client, tmp_path):
    cid = await storage.create_conversation(TEST_OWNER, 'Ảnh nhỏ')
    await attach(TEST_OWNER, cid, picture(tmp_path), 'image', key='nho-anh')
    broken = tmp_path / 'hong.png'
    broken.write_bytes(b'khong phai anh')
    await attach(TEST_OWNER, cid, broken, 'image', key='hong-anh')
    await attach(TEST_OWNER, cid, broken, 'file', key='tep-thuong')
    response = await client.get('/api/library/thumbs/image/nho-anh')
    assert response.headers['content-type'] == 'image/webp' and Image.open(io.BytesIO(response.content)).size == (480, 240)
    word = await documents.save_document(TEST_OWNER, cid, 'Có trang đầu', 'Nội dung', assets=ASSETS | {'preview': picture(tmp_path, size=(900, 1200)).read_bytes()})
    response = await client.get(f"/api/library/thumbs/document/{word['id']}/1")
    assert Image.open(io.BytesIO(response.content)).size == (360, 480)
    page = await documents.save_document(TEST_OWNER, cid, 'Trang tự viết', 'Nội dung')
    assert (await client.get(f"/api/library/thumbs/document/{page['id']}/1")).status_code == 404
    assert (await client.get('/api/library/thumbs/image/hong-anh')).status_code == 415
    assert (await client.get('/api/library/thumbs/image/tep-thuong')).status_code == 404


async def test_sidebar_rows_say_which_chats_hold_a_document_or_a_picture(client, tmp_path):
    path = picture(tmp_path)
    plain, image, both, page = [await storage.create_conversation(TEST_OWNER, name) for name in ('Trống', 'Có ảnh', 'Cả hai', 'Có trang')]
    await attach(TEST_OWNER, image, path, 'image', key='bh-1')
    await attach(TEST_OWNER, both, path, 'image', key='bh-2')
    await attach(TEST_OWNER, both, path, 'file', key='bh-3')
    await documents.save_document(TEST_OWNER, page, 'Trang', 'Nội dung')
    media = {row['id']: row['media'] for row in (await client.get('/api/conversations')).json()['conversations']}
    assert [media[cid] for cid in (plain, image, both, page)] == [None, 'image', 'document', 'document']


def test_excerpt_drops_markup():
    assert excerpt('# Tiêu đề\n\n- **Ý một**\n- $x^2$ và `mã`\n\n$$a+b$$\n![Ảnh](anh-1)\n| A | B |') == 'Tiêu đề\nÝ một\nx^2 và mã\nA B'
    # Người dùng gõ thẳng ký hiệu thì trang lưu kèm dấu gạch chéo; hình nhỏ chỉ hiện ký hiệu.
    assert excerpt('\\# Mục một\n\\- gạch đầu dòng \\*sao\\*') == '# Mục một\n- gạch đầu dòng *sao*'
