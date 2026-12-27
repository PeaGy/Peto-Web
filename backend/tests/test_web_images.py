"""Ảnh tìm trên web trong câu trả lời (27/12/2026): bật tìm ảnh cho Grok ở tab Trò chuyện, chỉ nhận ảnh có dấu ``img-N``
của kết quả tìm kiếm, và máy chủ tải ảnh về một cách an toàn."""
import asyncio
from io import BytesIO
import json
from types import SimpleNamespace

import httpx
from PIL import Image
import pytest

from ai import xai
from ai.base import ChatMessage, StreamChunk
from ai.mock import MockProvider
from core import config
from features.chat import service as chat_service
from features.chat import web_images
from prompts.chat import NO_WEB_IMAGES_PROMPT, WEB_IMAGES_PROMPT, search_prompt
from shared.source_activity import display_sources
from shared.web_images import PATH, signed_src, signed_url
from shared.web_search import normalize_sources
from conftest import read_events
from test_clock_tools import FakeStream, Item, done, fake_provider
from test_follow_up import started, text

# Đúng dạng Grok trả về ngày 27/12/2026.
PHOTO = 'https://a.storyblok.com/f/322327/5760x2850/487d3ceaf7/911.jpg/m/2560x1440/smart/filters:format(webp)'
TITLE = 'Porsche 911 Turbo S [2026] | Porsche USA'
REPLY = f'Đây là vài ảnh Porsche 911:\n\n![Porsche 911 Turbo S \\[2026\\] | Porsche USA]({PHOTO})\n\nChiếc này là bản mui trần.'
MARK = {'type': 'url_citation', 'title': 'img-1', 'url': PHOTO, 'start_index': 29, 'end_index': 200}
SEARCH = dict(type='web_search_call', id='is_1_call-1', action={'type': 'search', 'query': 'Porsche 911 car',
              'sources': [{'type': 'url', 'url': 'https://newsroom.porsche.com/911.html'}]})


def answered():
    message = Item(type='message', id='msg-1', role='assistant',
                   content=[{'type': 'output_text', 'text': REPLY, 'annotations': [MARK]}])
    return FakeStream([started(Item(status='in_progress', **SEARCH)),
                       SimpleNamespace(type='response.output_item.done', item=Item(status='completed', **SEARCH)), text(REPLY),
                       SimpleNamespace(type='response.output_text.annotation.added', annotation=MARK),
                       done(Item(status='completed', **SEARCH), message)])


@pytest.fixture
def grok(monkeypatch):
    provider, requests = fake_provider(monkeypatch, [answered()])
    monkeypatch.setattr(chat_service, 'get_provider', lambda model='peto': provider)
    return requests


async def test_chat_turn_searches_photos_and_keeps_only_marked_ones(client, grok):
    events = await read_events(await client.post('/api/chat', json={'message': 'cho mình xem ảnh porsche 911'}))
    assert events[-1]['type'] == 'done'
    assert {'type': 'web_search', 'enable_image_search': True} in grok[0]['tools']
    assert WEB_IMAGES_PROMPT in grok[0]['instructions']
    photo = {'url': PHOTO, 'title': TITLE, 'kind': 'image', 'src': signed_src(PHOTO)}
    assert photo in [event for event in events if event['type'] == 'sources'][-1]['sources']
    # Ảnh không phải một trang nguồn: không vào bảng nguồn, không tính vào "N nguồn" của nhật ký.
    activity = [event['web'] for event in events if event['type'] == 'source_activity'][-1]
    assert [source['url'] for source in activity['sources']] == ['https://newsroom.porsche.com/911.html']
    work = next(event['work'] for event in events if event['type'] == 'work')
    assert [step['detail'] for step in work['steps'] if step['kind'] == 'search'] == ['1 nguồn']
    conversation = next(event['conversation_id'] for event in events if event['type'] == 'meta')
    stored = (await client.get(f'/api/conversations/{conversation}/messages')).json()['messages'][-1]
    assert stored['content'] == REPLY and photo in stored['sources']


async def test_other_uses_of_grok_do_not_search_photos(monkeypatch):
    provider, requests = fake_provider(monkeypatch, [FakeStream([text('Chào.'), done()])])
    [chunk async for chunk in provider.stream(system_prompt='Peto', messages=[ChatMessage('user', 'Chào')])]
    assert {'type': 'web_search'} in requests[0]['tools']
    assert 'Photos from the web' not in requests[0]['instructions'] and NO_WEB_IMAGES_PROMPT not in requests[0]['instructions']


async def test_switch_turns_photo_search_off(client, grok, monkeypatch):
    monkeypatch.setattr(xai, 'WEB_IMAGES_ENABLED', False)
    await read_events(await client.post('/api/chat', json={'message': 'cho mình xem ảnh porsche 911'}))
    assert {'type': 'web_search'} in grok[0]['tools']
    assert WEB_IMAGES_PROMPT not in grok[0]['instructions'] and NO_WEB_IMAGES_PROMPT not in grok[0]['instructions']


def test_only_the_model_that_can_is_told_to_show_photos():
    assert search_prompt('auto', True, True).endswith(WEB_IMAGES_PROMPT)
    assert search_prompt('auto', True, False).endswith(NO_WEB_IMAGES_PROMPT)
    assert 'photos' not in search_prompt('auto', True) and 'photos' not in search_prompt('off', True, True)
    assert xai.XAIProvider.image_search and not xai.ResponsesProvider.image_search


def test_photos_are_not_sent_back_as_sources():
    payload = xai.build_input_payload([ChatMessage('assistant', REPLY, sources=(
        {'url': PHOTO, 'title': TITLE, 'kind': 'image'}, {'url': 'https://a.example/', 'title': 'A', 'kind': 'citation'}))])
    sources = json.loads(payload[0]['content'][1]['text'].split('\n', 1)[1])
    assert [source['url'] for source in sources] == ['https://a.example/']


def test_photo_records_are_cleaned_and_resigned():
    dirty = [{'url': PHOTO, 'title': ' a\n b ', 'kind': 'image', 'src': 'https://ke-xau.example/x'}, {'url': PHOTO, 'kind': 'image'},
             {'url': 'javascript:alert(1)', 'kind': 'image'}, *({'url': f'https://a.example/{n}.jpg', 'kind': 'image'} for n in range(30))]
    images = normalize_sources(dirty)
    assert images[0] == {'url': PHOTO, 'title': 'a b', 'kind': 'image', 'src': signed_src(PHOTO)}
    assert len(images) == 12 and normalize_sources(images) == images
    assert display_sources(images) == []


# --- Đường lấy ảnh ---

def picture(size=(2400, 1200), kind='JPEG') -> bytes:
    output = BytesIO()
    Image.new('RGB', size, 'orange').save(output, kind)
    return output.getvalue()


@pytest.fixture
def remote(monkeypatch, tmp_path):
    """Trang ảnh giả: ``remote.answer`` trả phản hồi cho từng địa chỉ; ``remote.asked`` ghi các địa chỉ đã hỏi."""
    state = SimpleNamespace(asked=[], answer=lambda request: httpx.Response(200, content=picture(), headers={'content-type': 'image/jpeg'}))

    def handle(request):
        state.asked.append(str(request.url))
        return state.answer(request)
    monkeypatch.setattr(web_images, '_transport', lambda: httpx.MockTransport(handle))
    monkeypatch.setattr(config, 'WEB_IMAGE_DIR', tmp_path / 'anh')
    monkeypatch.setattr(web_images, '_failed', {})
    return state


async def test_photo_is_redrawn_cached_and_public(anon_client, remote):
    first = await anon_client.get(signed_src(PHOTO))
    assert first.status_code == 200 and first.headers['content-type'] == 'image/webp'
    assert 'immutable' in first.headers['cache-control'] and first.headers['x-content-type-options'] == 'nosniff'
    assert Image.open(BytesIO(first.content)).size == (900, 450)
    large = await anon_client.get(signed_src(PHOTO) + '?size=l')
    assert Image.open(BytesIO(large.content)).size == (1920, 960)
    assert len(remote.asked) == 1


async def test_same_photo_asked_twice_at_once_is_fetched_once(anon_client, remote):
    answers = await asyncio.gather(*(anon_client.get(signed_src(PHOTO)) for _ in range(4)))
    assert [answer.status_code for answer in answers] == [200] * 4 and len(remote.asked) == 1


async def test_only_signed_addresses_are_fetched(anon_client, remote):
    signature, token = signed_src(PHOTO).removeprefix(PATH + '/').split('/')
    other = signed_src('https://ke-xau.example/?du-lieu=1').rsplit('/', 1)[1]
    for path in (f'{PATH}/{signature}/{other}', f'{PATH}/{"0" * 32}/{token}', f'{PATH}/{signature}/%%%', f'{PATH}/é/{token}'):
        assert (await anon_client.get(path)).status_code == 404
    assert remote.asked == [] and signed_url(signature, token) == PHOTO


@pytest.mark.parametrize('answer', [
    httpx.Response(403), httpx.Response(200, content=b'<html>', headers={'content-type': 'text/html'}),
    httpx.Response(200, content=b'<svg xmlns="http://www.w3.org/2000/svg"/>', headers={'content-type': 'image/svg+xml'}),
    httpx.Response(200, content=b'khong phai anh', headers={'content-type': 'image/png'}),
    httpx.Response(200, content=picture((8, 8)), headers={'content-type': 'image/jpeg'}),
    httpx.Response(302, headers={'location': 'ftp://a.example/x.jpg'}),
    httpx.Response(302, headers={'location': PHOTO}),
])
async def test_bad_answers_give_404_and_are_not_asked_again_right_away(anon_client, remote, answer):
    remote.answer = lambda request: answer
    failed = await anon_client.get(signed_src(PHOTO))
    assert failed.status_code == 404 and failed.headers['cache-control'] == 'no-store'
    asked = len(remote.asked)
    assert (await anon_client.get(signed_src(PHOTO))).status_code == 404 and len(remote.asked) == asked <= 4


async def test_too_large_download_stops(anon_client, remote, monkeypatch):
    monkeypatch.setattr(web_images, 'MAX_BYTES', 1000)
    assert (await anon_client.get(signed_src(PHOTO))).status_code == 404


async def test_cache_drops_the_oldest_files(anon_client, remote, monkeypatch):
    monkeypatch.setattr(config, 'WEB_IMAGE_CACHE_BYTES', 1)
    await anon_client.get(signed_src(PHOTO))
    assert not [path for path in config.WEB_IMAGE_DIR.iterdir()]


@pytest.mark.parametrize('address, public', [
    ('8.8.8.8', True), ('2606:4700::1111', True), ('127.0.0.1', False), ('10.0.0.8', False), ('192.168.1.1', False),
    ('169.254.169.254', False), ('100.64.0.1', False), ('0.0.0.0', False), ('224.0.0.1', False), ('::1', False), ('fd00::1', False),
    ('::ffff:127.0.0.1', False), ('64:ff9b::7f00:1', False), ('2002:7f00:1::', False),
])
def test_private_network_addresses_are_refused(address, public):
    assert web_images._public(address) is public


async def test_real_transport_never_reaches_this_machine(monkeypatch):
    """Đi qua đúng lớp mạng thật: tên miền trỏ về máy này (hay chỉ một địa chỉ nội bộ lẫn trong đó) thì không nối."""
    reached = []
    server = await asyncio.start_server(lambda reader, writer: reached.append(1), '127.0.0.1', 0)
    port = server.sockets[0].getsockname()[1]
    async with server, httpx.AsyncClient(transport=web_images._transport()) as client:
        with pytest.raises(httpx.ConnectError, match='không công khai'):
            await client.get(f'http://localhost:{port}/')
    assert not reached
    assert not web_images._allowed(f'http://a.example:{port}/x.png') and not web_images._allowed('http://u:p@a.example/x.png')


async def test_mock_provider_shows_a_grid_without_network(client):
    events = await read_events(await client.post('/api/chat', json={'message': '__images__'}))
    images = [source for source in [event for event in events if event['type'] == 'sources'][-1]['sources'] if source['kind'] == 'image']
    assert len(images) == 4 and all(f"]({image['url']})" in ''.join(event.get('text', '') for event in events if event['type'] == 'delta')
                                    for image in images)
