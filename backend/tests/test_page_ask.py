""""Hỏi Peto" trên trang (24/12/2026): trích từ trang, công cụ gợi ý, chờ Nhận hoặc Bỏ."""
import json
from types import SimpleNamespace
import unicodedata

import pytest

import storage as db
from ai.mock import MockProvider
from conftest import TEST_OWNER, read_events
from features.chat import service as chat_service
from features.documents import page_ask
from storage import chat_quotes, page_suggestions
from test_clock_tools import FakeStream, call, done, fake_provider
from test_follow_up import said, started

BODY = 'Mở đầu của bài.\n\n## Phần một\n\nĐoạn cần viết lại nằm ở đây.\n\n- Mục một\n- Mục hai\n- Mục ba\n\n| A | B |\n|---|---|\n| 1 | 2 |'


async def page(client, content=BODY, **extra):
    response = await client.post('/api/documents/pages', json={'title': 'Kế hoạch', 'content': content, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def quote(item, text='Đoạn cần viết lại nằm ở đây.', **extra):
    return {'message_id': None, 'text': text, 'page': {'id': item['id'], 'title': item['title'], 'markdown': text,
                                                        'before': 'Phần một', 'after': 'Mục một', 'inline': False, **extra}}


async def ask(client, item, message, source):
    response = await client.post('/api/chat', json={'message': message, 'conversation_id': item['conversation_id'], 'quoted_source': source})
    assert response.status_code == 200, response.text
    return await read_events(response)


async def waiting(client, item):
    return (await client.get(f"/api/documents/{item['id']}/suggestions")).json()['suggestions']


async def test_selection_becomes_a_suggestion_and_the_page_stays_as_it_was(client):
    item = await page(client)
    events = await ask(client, item, '__goiy__ viết hay hơn', quote(item))
    assert next(event for event in events if event['type'] == 'page_suggestion')['document_id'] == item['id']
    meta = next(event for event in events if event['type'] == 'meta')
    assert meta['message']['quoted_source']['page']['id'] == item['id']
    assert not (meta['message'].get('attachments') or [])
    steps = next(event for event in events if event['type'] == 'work')['work']['steps']
    assert any(step['label'] == 'Đã để gợi ý trên trang' for step in steps)
    suggestion, = await waiting(client, item)
    assert suggestion['original'] == 'Đoạn cần viết lại nằm ở đây.' and 'Peto' in suggestion['replacement']
    assert suggestion['quote'] == {'text': 'Đoạn cần viết lại nằm ở đây.', 'before': 'Phần một', 'after': 'Mục một', 'inline': False}
    assert (await client.get(f"/api/documents/{item['id']}")).json()['content'] == BODY
    # Hỏi tiếp không chọn gì: viết lại chính gợi ý đang chờ, không thêm cái thứ hai.
    response = await client.post('/api/chat', json={'message': '__goiy__:ngan', 'conversation_id': item['conversation_id']})
    assert any(event['type'] == 'page_suggestion' for event in await read_events(response))
    shorter, = await waiting(client, item)
    assert 'ngắn hơn' in shorter['replacement'] and shorter['quote'] == suggestion['quote'] and shorter['id'] != suggestion['id']
    decided = await client.post(f"/api/documents/{item['id']}/suggestions", json={'ids': [shorter['id'], suggestion['id']], 'state': 'accepted'})
    assert decided.json()['suggestions'] == [] and await waiting(client, item) == []


async def test_model_reads_the_current_page_only_with_the_latest_message(client, monkeypatch):
    seen = []
    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, **options):
        from ai.xai import request_context
        from features.documents.tools import current_session
        snapshot = request_context.current.get()
        if snapshot:
            seen.append((messages, snapshot.guides, current_session.get().page, system_prompt))
        async for chunk in original(self, system_prompt=system_prompt, messages=messages, **options):
            yield chunk
    monkeypatch.setattr(MockProvider, 'stream', spy)
    item = await page(client)
    await ask(client, item, 'Đoạn này nói gì?', quote(item))
    messages, guides, opened, system = seen[-1]
    assert messages[-1].content.startswith('User-selected passage from their page "Kế hoạch"') and messages[-1].content.endswith('Đoạn này nói gì?')
    assert '| 1 | 2 |' in messages[-1].attachments[0].text_excerpt
    assert 'suggest_page_edit' in guides and 'suggest_page_edit' not in system and opened.quote
    # Tin ngay sau vẫn thấy trang; tin sau nữa thì thôi, nhưng công cụ vẫn còn để danh sách công cụ không đổi.
    for expected in (True, False):
        await client.post('/api/chat', json={'message': 'Cảm ơn', 'conversation_id': item['conversation_id']})
        messages, guides, opened, _ = seen[-1]
        assert bool(messages[-1].attachments) is expected and ('## Open page' in guides) is expected
        assert opened and opened.quote is None
        assert not any(message.attachments for message in messages[:-1])


async def test_whole_page_question_adds_at_the_end(client):
    item = await page(client)
    await ask(client, item, '__goiy__ viết tiếp', quote(item, '', before='', after=''))
    await ask(client, item, '__goiy__ viết tiếp nữa', quote(item, '', before='', after=''))
    assert [(s['original'], s['quote']) for s in await waiting(client, item)] == [('', None)] * 2


async def test_blocks_must_be_whole_and_only_the_new_version_of_a_place_waits(client):
    item = await page(client)
    await ask(client, item, 'Xem giúp', quote(item, '', before='', after=''))
    rows = await db.get_messages(TEST_OWNER, item['conversation_id'])
    opened = await page_ask.open_page(TEST_OWNER, item['conversation_id'], rows)

    async def suggest(*edits):
        return await opened.suggest(json.dumps({'edits': [{'place': 'blocks', 'find': '', 'replacement': 'x', **edit} for edit in edits]}))
    assert (await suggest({'find': '## Phần một', 'replacement': '## Phần 1'}, {'find': '- Mục hai\n- Mục ba', 'replacement': '- Hai'},
                          {'find': '|A|B|', 'replacement': ''})).get('error')
    assert await waiting(client, item) == []
    assert (await suggest({'find': '## Phần một', 'replacement': '## Phần 1'}, {'find': '-  Mục hai \n- Mục ba', 'replacement': '- Hai'}))['suggestions'] == 2
    assert [s['original'] for s in await waiting(client, item)] == ['## Phần một', '- Mục hai\n- Mục ba']
    # Viết lại cả danh sách thì gợi ý nằm trong đó được thay, gợi ý ở chỗ khác vẫn chờ.
    assert (await suggest({'find': '- Mục một\n- Mục hai\n- Mục ba', 'replacement': '1. Một'}))['ok']
    assert [s['replacement'] for s in await waiting(client, item)] == ['## Phần 1', '1. Một']
    for bad in ({'find': 'cần viết lại'}, {'find': 'Không có trong trang'}, {'find': '  '}, {'place': 'selection'}, {'place': 'end', 'replacement': ' '},
                {'place': 'suggestion', 'find': 'G9'}, {'find': '## Phần một', 'replacement': '$\\khongcolenh{$'}, {'find': '## Phần một', 'replacement': '## Phần một'}):
        result = await suggest(bad)
        assert result['error'] and result['_ui']['label'] == 'Chưa để được gợi ý', bad
    assert (await suggest({'find': '## Phần một'}, {'find': '## Phần một\n\nĐoạn cần viết lại nằm ở đây.'}))['error'].startswith('Hai chỗ sửa')
    assert len(await waiting(client, item)) == 2


async def test_cover_is_not_a_block():
    body = page_ask.split_cover_text('---\ntrường: Đại học\n---\n\nThân bài')
    assert page_ask.find_blocks(body, 'Thân bài')
    with pytest.raises(ValueError):
        page_ask.find_blocks(body, 'trường: Đại học')


async def test_refuses_pages_from_elsewhere_and_bad_quotes(client):
    item, other = await page(client), await page(client)
    foreign = {**item, 'conversation_id': other['conversation_id']}

    async def status(source, chat):
        return (await client.post('/api/chat', json={'message': 'hi', 'conversation_id': chat, 'quoted_source': source})).status_code
    assert await status(quote(item), foreign['conversation_id']) == 404
    good = quote(item)
    for bad in ({**good, 'message_id': 3}, {**good, 'text': ''}, {**good, 'page': None}, quote(item, 'a' * 8001),
                quote(item, before='x' * 81), quote(item, markdown=''), quote(item, unknown=1), quote(item, 'a\x00b')):
        assert await status(bad, item['conversation_id']) == 422, bad
    await page_suggestions.add(TEST_OWNER, item['id'], [{'original': '', 'quote': None, 'replacement': 'x', 'replaces': None}])
    assert await page_suggestions.pending('google:khac', item['id']) == []
    with pytest.raises(Exception):
        await page_suggestions.decide('google:khac', item['id'], ['x'], 'accepted')
    with pytest.raises(Exception):
        await page_suggestions.add('google:khac', item['id'], [])


async def test_deleted_page_leaves_the_message_and_takes_its_suggestions(client):
    item = await page(client)
    await ask(client, item, '__goiy__', quote(item))
    await client.delete(f"/api/documents/{item['id']}")
    assert await waiting(client, item) == []
    response = await client.post('/api/chat', json={'message': '__goiy__:ngan', 'conversation_id': item['conversation_id']})
    assert 'chưa hỏi từ trang nào' in ''.join(event.get('text', '') for event in await read_events(response) if event['type'] == 'delta')
    messages = (await client.get(f"/api/conversations/{item['conversation_id']}/messages")).json()['messages']
    assert messages[0]['quoted_source']['page']['title'] == 'Kế hoạch'


async def test_editing_the_question_takes_the_page_along(client):
    item = await page(client)
    events = await ask(client, item, 'Đoạn này nói gì?', quote(item))
    asked = next(event for event in events if event['type'] == 'meta')['message']['id']
    response = await client.post('/api/chat', json={'message': '__goiy__ viết lại đi', 'conversation_id': item['conversation_id'], 'branch_message_id': asked})
    events = await read_events(response)
    meta = next(event for event in events if event['type'] == 'meta')
    copied = next(event for event in events if event['type'] == 'page_suggestion')['document_id']
    assert meta['conversation_id'] != item['conversation_id'] and copied != item['id']
    assert meta['message']['quoted_source']['page']['id'] == copied
    assert (await client.get(f'/api/documents/{copied}')).json()['content'] == BODY
    assert await waiting(client, item) == []


def test_summary_keeps_only_the_passage_and_the_page_name():
    source = quote({'id': 'a', 'title': 'Kế hoạch'})
    assert chat_quotes.brief(chat_quotes.encode(source)) == {'text': 'Đoạn cần viết lại nằm ở đây.', 'page_title': 'Kế hoạch'}
    assert chat_quotes.model_content('Hỏi', quote({'id': 'a', 'title': 'T'}, '')) == 'The user is asking about their whole page "T".\n\nHỏi'


PROMISE = 'Đoạn đó nghe cứng quá, để mình sửa cho mượt nha~'


def grok(monkeypatch, streams):
    provider, requests = fake_provider(monkeypatch, streams)
    monkeypatch.setattr(chat_service, 'get_provider', lambda model='peto': provider)
    return requests


async def stored_reply(client, item):
    return (await client.get(f"/api/conversations/{item['conversation_id']}/messages")).json()['messages'][-1]


def asked_for(request) -> str:
    """Lời nhắn của lần gọi lại: khối runtime cuối cùng."""
    return request['input'][-1]['content'][-1]['text']


async def test_a_promise_without_the_tool_still_puts_the_new_text_on_the_page(client, monkeypatch):
    """24/12/2026, bản thật: Grok viết "để mình sửa…" rồi dừng. Nhắc bằng lời nó bỏ qua, ép tool_choice nó viết mãi không dừng,
    nên lần gọi lại chỉ xin chữ mới và máy chủ tự để gợi ý."""
    item = await page(client)
    requests = grok(monkeypatch, [said(PROMISE), said('<page_text>Đoạn này "đã" mượt hơn.\n\nCâu thứ hai.</page_text>')])
    events = await ask(client, item, 'Viết lại đoạn này cho tự nhiên hơn', quote(item))
    assert len(requests) == 2
    assert requests[1]['tools'] == [] and 'tool_choice' not in requests[1] and requests[1]['max_output_tokens'] < 4000
    assert '<page_text>' in asked_for(requests[1]) and 'XONG' not in asked_for(requests[1])
    assert next(event for event in events if event['type'] == 'page_suggestion')['document_id'] == item['id']
    suggestion, = await waiting(client, item)
    assert suggestion['original'] == 'Đoạn cần viết lại nằm ở đây.' and suggestion['replacement'] == 'Đoạn này "đã" mượt hơn.\n\nCâu thứ hai.'
    reply = await stored_reply(client, item)
    assert reply['content'] == f'{PROMISE}\n\n{page_ask.LOOK_AT_PAGE}' and reply['status'] == 'complete'
    assert any(step['label'] == 'Đã để gợi ý trên trang' for step in reply['work']['steps'])
    assert all('page_text' not in event.get('text', '') for event in events if event['type'] == 'delta')


async def test_a_false_done_becomes_true_or_is_corrected(client, monkeypatch):
    """24/12/2026, bản thật: "sửa cho nghe người hơn rồi đó, bấm Nhận đi" mà trang không có gì."""
    false_done = 'Peto sửa cho nghe người hơn rồi đó~ ♡ Bấm Nhận đi.'
    item = await page(client)
    grok(monkeypatch, [said(false_done), said('<page_text>Bản mới.</page_text>')])
    await ask(client, item, 'Nghe tự nhiên hơn được không?', quote(item))
    assert (await stored_reply(client, item))['content'] == false_done and len(await waiting(client, item)) == 1
    # Không có chữ mới, hay lần gọi lại bị lỗi giữa chừng: câu trả lời giữ lại và nói thật.
    cut = FakeStream([SimpleNamespace(type='response.incomplete')])
    for second in (said('Xong rồi mà.'), cut):
        other = await page(client)
        grok(monkeypatch, [said(false_done), second])
        await ask(client, other, 'Viết lại đoạn này', quote(other))
        reply = await stored_reply(client, other)
        assert reply['content'] == f'{false_done}\n\n{page_ask.NOTHING_ON_PAGE}' and reply['status'] == 'complete'
        assert await waiting(client, other) == []


async def test_without_a_selection_the_second_call_names_the_place(client, monkeypatch):
    item = await page(client)
    whole = quote(item, '', markdown='', before='', after='')
    edits = {'edits': [{'place': 'blocks', 'find': 'Mở đầu của bài.', 'replacement': 'Mở đầu mới.'}, {'place': 'end', 'find': '', 'replacement': 'Kết bài.'}]}
    requests = grok(monkeypatch, [said('Để Peto thêm phần kết nha.'), said(f'<page_edits>{json.dumps(edits, ensure_ascii=False)}</page_edits>')])
    await ask(client, item, 'Viết lại mở đầu và thêm phần kết', whole)
    assert '<page_edits>' in asked_for(requests[1])
    assert [(row['original'], row['replacement']) for row in await waiting(client, item)] == [('Mở đầu của bài.', 'Mở đầu mới.'), ('', 'Kết bài.')]
    # JSON hỏng hay chỗ sửa không có trên trang: bị từ chối và nói thật.
    for bad in ('<page_edits>{"edits": [</page_edits>', '<page_edits>{"edits":[{"place":"blocks","find":"Không có.","replacement":"x"}]}</page_edits>'):
        other = await page(client)
        grok(monkeypatch, [said('Để Peto sửa nha.'), said(bad)])
        await ask(client, other, 'Viết lại mở đầu', quote(other, '', markdown='', before='', after=''))
        assert (await stored_reply(client, other))['content'].endswith(page_ask.NOTHING_ON_PAGE) and await waiting(client, other) == []


async def test_a_question_keeps_its_answer(client, monkeypatch):
    item = await page(client)
    requests = grok(monkeypatch, [said('Đoạn này không cần sửa gì.'), said('XONG')])
    await ask(client, item, 'Đoạn này có cần sửa gì không?', quote(item))
    assert len(requests) == 2 and 'XONG' in asked_for(requests[1])
    assert (await stored_reply(client, item))['content'] == 'Đoạn này không cần sửa gì.' and await waiting(client, item) == []


async def test_no_reminder_for_a_question_or_away_from_the_page(client, monkeypatch):
    item = await page(client)
    requests = grok(monkeypatch, [said('Nói về phần một.')])
    await ask(client, item, 'Đoạn này nói gì?', quote(item))
    assert len(requests) == 1
    # Ngoài trang: lời nhờ viết ngắn bình thường không bị nhắc.
    requests = grok(monkeypatch, [said('Chúc mừng năm mới!')])
    await read_events(await client.post('/api/chat', json={'message': 'Viết lời chúc ngắn'}))
    assert len(requests) == 1


async def test_a_planned_edit_in_the_reasoning_also_gets_the_reminder(client, monkeypatch):
    item = await page(client)
    thinking = SimpleNamespace(type='response.reasoning_summary_text.delta', delta='Sẽ dùng công cụ suggest_page_edit để thay đoạn.')
    reply = said(PROMISE)
    requests = grok(monkeypatch, [FakeStream([thinking, *reply.events]), said('XONG')])
    await ask(client, item, 'Nghe chưa tự nhiên lắm', quote(item))
    assert len(requests) == 2


def test_change_requests_are_recognised():
    for text in ('Viết lại đoạn này', 'viết gọn đoạn này', 'dịch sang tiếng Anh', 'ngắn hơn nữa', 'Thêm một ví dụ', 'make it shorter',
                 unicodedata.normalize('NFD', 'Rút gọn giúp mình')):
        assert page_ask.asks_change(text), text
    for text in ('Đoạn này nói gì?', 'Bài này đủ ý chưa?', 'Giải thích giúp mình'):
        assert not page_ask.asks_change(text), text


def test_orders_questions_and_claims_are_told_apart():
    for text in ('Viết lại đoạn này cho tự nhiên hơn, khoảng hai câu ngắn', 'viết gọn đoạn này', 'dịch sang tiếng Anh nha', 'Viết lại, đừng đổi ý'):
        assert page_ask.orders_change(text), text
    for text in ('Đoạn này có cần sửa gì không?', 'nên viết lại sao', 'ngắn hơn nữa được không', 'Dịch đoạn này, trả lời trong chat thôi',
                 'Góp ý đoạn này, đừng sửa', 'Đoạn này nói gì?'):
        assert not page_ask.orders_change(text), text
    for reply in (PROMISE, 'Peto sửa cho nghe người hơn rồi đó~ ♡ Bấm Nhận đi, đồ ngốc.', 'Mình đã rút gọn đoạn này.', 'Xong rồi nha.'):
        assert page_ask.claims_change(reply), reply
    for reply in ('Đoạn này viết ổn rồi.', 'Tác giả đã viết về lợi ích của học nhóm.', 'Đoạn này không cần sửa gì.', 'Bạn nên thêm một ví dụ.'):
        assert not page_ask.claims_change(reply), reply
