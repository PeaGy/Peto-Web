"""Nghiên cứu sâu (5/12/2026): kế hoạch chờ duyệt, Bắt đầu / Sửa / Hủy / Dừng, tự bắt đầu, tra nhiều bước và báo cáo."""
import asyncio
import json
import uuid

import pytest

from core import config
from features.chat import schemas, service
from features.research import control, run as research_run
from conftest import TEST_OWNER


async def consume(response, events):
    async for chunk in response.body_iterator:
        events.extend(json.loads(line[6:]) for line in chunk.splitlines() if line.startswith('data: '))


async def begin(message='So sánh VF 5 và xe xăng để đi làm', **fields):
    request_id = uuid.uuid4().hex
    response = await service.chat(schemas.ChatRequest(message=message, request_id=request_id, research=True, **fields),
                                  owner=TEST_OWNER)
    events: list[dict] = []
    return request_id, events, asyncio.create_task(consume(response, events))


def states(events):
    return [event['research'] for event in events if event['type'] == 'research']


async def reach(events, phase, steps=None, timeout=5):
    async def check():
        while not any(state['phase'] == phase and (steps is None or len(state['steps']) == steps) for state in states(events)):
            await asyncio.sleep(0.01)
    await asyncio.wait_for(check(), timeout)


async def saved_reply(client, events):
    conversation = next(event['conversation_id'] for event in events if event['type'] == 'meta')
    return (await client.get(f'/api/conversations/{conversation}/messages')).json()['messages'][-1]


async def test_plan_waits_for_start_then_searches_and_writes_cited_report(client):
    request_id, events, task = await begin()
    await reach(events, 'awaiting')
    plan = states(events)[-1]
    assert plan['title'].startswith('Nghiên cứu:') and len(plan['steps']) == 4 and plan['deadline'] > 0
    assert all(step['status'] == 'wait' for step in plan['steps'])
    assert (await client.post('/api/chat/research', json={'request_id': request_id, 'action': 'start'})).status_code == 200
    await asyncio.wait_for(task, 10)
    phases = [state['phase'] for state in states(events)]
    assert phases.index('awaiting') < phases.index('searching') < phases.index('writing') < phases.index('done')
    final = states(events)[-1]
    # Bước "Tra giá" nêu một câu đào sâu: chèn trước bước tổng hợp; mọi bước đều xong.
    assert any(step.get('deep') for step in final['steps']) and final['steps'][-1]['text'].startswith('Tổng hợp')
    assert all(step['status'] == 'done' for step in final['steps']) and final['searches'] >= 3
    # Nguồn chung đánh số lại web:1, web:2… và báo cáo trích đúng các số đó.
    sources = [event for event in events if event['type'] == 'sources'][-1]['sources']
    assert [source['citation_ids'] for source in sources[:2]] == [['web:1'], ['web:2']]
    text = ''.join(event['text'] for event in events if event['type'] == 'delta')
    assert text.startswith('# Báo cáo mẫu') and '[web:1]' in text
    assert events[-1]['type'] == 'done'
    saved = await saved_reply(client, events)
    assert saved['content'].startswith('# Báo cáo mẫu') and saved['work']['research']['phase'] == 'done'
    assert len(saved['sources']) == len(sources)
    # Giai đoạn 3: báo cáo cũng là một tài liệu Word của hội thoại, gắn vào trạng thái nghiên cứu.
    artifacts = [event['artifact'] for event in events if event['type'] == 'artifact']
    assert len(artifacts) == 1 and artifacts[0]['format'] == 'docx' and artifacts[0]['title'].startswith('Nghiên cứu:')
    assert final['document'] == {'id': artifacts[0]['id'], 'version': artifacts[0]['version']}
    assert [item['id'] for item in saved['artifacts']] == [artifacts[0]['id']]


async def test_plan_starts_by_itself_after_the_deadline(client, monkeypatch):
    monkeypatch.setattr(config, 'RESEARCH_AUTO_START_SECONDS', 0.2)
    _, events, task = await begin()
    await asyncio.wait_for(task, 10)
    assert states(events)[-1]['phase'] == 'done'


async def test_revise_rewrites_the_plan_then_cancel_ends_without_searching(client):
    request_id, events, task = await begin()
    await reach(events, 'awaiting')
    answer = await client.post('/api/chat/research', json={'request_id': request_id, 'action': 'revise',
                                                         'feedback': 'so với Honda City'})
    assert answer.status_code == 200
    await reach(events, 'awaiting', steps=5)
    revised = states(events)[-1]
    assert [step['added'] for step in revised['steps']] == [False, False, False, True, False]
    assert 'Honda City' in revised['steps'][3]['text']
    assert any(state['phase'] == 'revising' for state in states(events))
    assert (await client.post('/api/chat/research', json={'request_id': request_id, 'action': 'cancel'})).status_code == 200
    await asyncio.wait_for(task, 5)
    assert states(events)[-1]['phase'] == 'cancelled'
    assert not any(state['phase'] == 'searching' for state in states(events))
    saved = await saved_reply(client, events)
    assert saved['content'] == research_run.CANCELLED_TEXT and saved['work']['research']['phase'] == 'cancelled'


async def test_actions_check_owner_and_phase(client):
    assert (await client.post('/api/chat/research', json={'request_id': uuid.uuid4().hex, 'action': 'start'})).status_code == 404
    request_id, events, task = await begin()
    await reach(events, 'awaiting')
    # Người khác không ra lệnh được; Dừng chưa hợp lúc chờ duyệt; Sửa phải có góp ý.
    assert control.deliver('discord:999', request_id, 'start') == 'missing'
    post = lambda **body: client.post('/api/chat/research', json={'request_id': request_id, **body})
    assert (await post(action='stop')).status_code == 409
    assert (await post(action='revise', feedback='   ')).status_code == 409
    # Bấm đúp: lệnh thứ hai bị từ chối (gọi liền nhau, không chờ, vì bản giả tra xong rất nhanh).
    assert control.deliver(TEST_OWNER, request_id, 'start') == 'ok'
    assert control.deliver(TEST_OWNER, request_id, 'start') == 'conflict'
    await asyncio.wait_for(task, 10)
    assert (await post(action='stop')).status_code == 404


async def test_stop_while_searching_writes_a_short_partial_report(client):
    request_id, events, task = await begin('Nghiên cứu __research_slow__ giá xe điện')
    await reach(events, 'awaiting')
    await client.post('/api/chat/research', json={'request_id': request_id, 'action': 'start'})
    await reach(events, 'searching')
    await asyncio.sleep(0.2)
    assert (await client.post('/api/chat/research', json={'request_id': request_id, 'action': 'stop'})).status_code == 200
    await asyncio.wait_for(task, 10)
    final = states(events)[-1]
    assert final['phase'] == 'done' and final['partial'] is True
    text = ''.join(event['text'] for event in events if event['type'] == 'delta')
    assert text.startswith('*Báo cáo chưa đầy đủ')


async def test_a_plan_in_the_wrong_shape_still_researches_the_question(client, monkeypatch):
    monkeypatch.setattr(config, 'RESEARCH_AUTO_START_SECONDS', 0.1)
    _, events, task = await begin('__research_bad_plan__ xe điện')
    await asyncio.wait_for(task, 10)
    steps = states(events)[-1]['steps']
    assert [step['text'] for step in steps] == ['__research_bad_plan__ xe điện', 'Tổng hợp những gì tìm được thành câu trả lời.']


@pytest.mark.parametrize('extra, detail', [
    ({'mode': 'companion'}, 'tab Trò chuyện'),
    ({'model': 'luna'}, 'model Peto'),
])
async def test_research_only_in_chat_with_peto(client, extra, detail):
    response = await client.post('/api/chat', json={'message': 'Nghiên cứu giá vàng', 'research': True, **extra})
    assert response.status_code in (400, 403) and detail in response.json()['detail'] or response.status_code == 403


async def test_daily_cap_counts_research_replies(client, monkeypatch):
    from storage import research as research_storage
    import time
    monkeypatch.setattr(config, 'RESEARCH_AUTO_START_SECONDS', 0.1)
    # Database thử dùng chung giữa các test: giới hạn là số lượt đã có cộng một.
    cap = await research_storage.count_since(TEST_OWNER, time.time() - 24 * 3600) + 1
    monkeypatch.setattr(config, 'RESEARCH_DAILY', cap)
    _, events, task = await begin()
    await asyncio.wait_for(task, 10)
    response = await client.post('/api/chat', json={'message': 'Nghiên cứu lần hai', 'research': True})
    assert response.status_code == 429 and f'{cap} lượt' in response.json()['detail']
    # Tài khoản quản trị không bị giới hạn.
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    _, events, task = await begin()
    await asyncio.wait_for(task, 10)
    # Chat thường không bị tính.
    assert (await client.post('/api/chat', json={'message': 'Chào Peto'})).status_code == 200


def test_sources_that_learnings_cite_are_numbered_first():
    """Thử thật 6/12/2026: 206 trang; điều tìm được ở bước sau không được rơi ra ngoài 30 nguồn đầu."""
    from shared.web_search import MAX_SOURCES
    found = {f'https://example.com/{index}': {'url': f'https://example.com/{index}', 'title': f'Trang {index}'}
             for index in range(80)}
    learnings = [{'text': 'Giá xăng RON 95', 'url': 'https://example.com/70'},
                 {'text': 'Giá điện', 'url': 'https://example.com/3'},
                 {'text': 'Lặp lại', 'url': 'https://example.com/70'},
                 {'text': 'Không có nguồn', 'url': None}]
    sources = research_run.number_sources(found, learnings)
    assert len(sources) == MAX_SOURCES
    assert [source['url'] for source in sources[:3]] == ['https://example.com/70', 'https://example.com/3',
                                                          'https://example.com/0']
    assert [source['citation_ids'] for source in sources[:2]] == [['web:1'], ['web:2']]
    assert len({source['url'] for source in sources}) == MAX_SOURCES


def test_document_content_numbers_citations_and_lists_only_cited_sources():
    sources = [{'title': 'Trang A', 'url': 'https://a.example'}, {'title': 'Trang B', 'url': 'https://b.example'},
               {'title': 'Trang C', 'url': 'https://c.example'}]
    content = research_run.document_content('# Tiêu đề\n\nĐiện rẻ hơn [web:3].\n\nXăng đắt [web:1][web:3].', sources)
    assert content.startswith('Điện rẻ hơn [3].')
    assert '[web:' not in content and 'Tiêu đề' not in content
    assert content.endswith('## Nguồn\n\n1. Trang A — https://a.example\n3. Trang C — https://c.example')


@pytest.mark.parametrize('url, search', [
    ('https://viettel.vn/vx/ket-qua-tim-kiem?key=d%E1%BB%B1%20%C4%91o%C3%A1n%20b%C3%B3ng%20%C4%91%C3%A1%2024club', True),
    ('https://example.com/search?q=gi%C3%A1+v%C3%A0ng', True),
    ('https://shop.example.vn/tim-kiem?tu-khoa=sim', True),
    ('https://news.example.com/list?q=' + 'a' * 40, True),
    ('https://viettel.vn/di-dong/goi-data/5G150', False),
    ('https://vnexpress.net/nha-mang-ban-goi-5g-5128237.html?utm_source=x', False),
    ('https://example.com/article?id=123&page=2', False),
    ('https://example.com/research/5g', False),
])
def test_site_search_result_pages_are_not_sources(url, search):
    """Thử thật 6/12/2026: một trang tìm kiếm viettel.vn có từ khóa rác (cá cược) được trích hai lần."""
    assert research_run.is_search_page(url) is search

