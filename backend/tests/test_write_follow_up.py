"""Grok viết câu mở đầu rồi kết thúc lượt, không có bài viết (2/12/2026, model peto: xin truyện "khoảng 1200 từ" trên
peto.peagy.com, 4 trong 5 lượt định đếm từ bằng công cụ chạy mã rồi dừng ở "Mình đếm chữ cho đủ khoảng 1200 từ đã…").
Prompt cấm dùng mã để viết hay đếm từ; nhà cung cấp nhắc viết tiếp một lần, bài viết nối ngay sau câu mở đầu."""
import unicodedata
from types import SimpleNamespace

import pytest

from ai import xai
from ai.base import ChatMessage, StreamChunk
from core import config
from features.chat import request_context
from features.chat import service as chat_service
from prompts.chat import CODE_PROMPT
from conftest import read_events
from test_chat_request_context import snapshot
from test_clock_tools import FakeStream, call, done, fake_provider
from test_code_interpreter import code_stream
from test_follow_up import message, said, text

OPENING = 'Mình đếm chữ cho đủ khoảng 1200 từ đã, kẻo Peagy lại kêu ngắn ♡'
REQUEST = 'kể mình nghe một truyện ngắn khoảng 1200 từ về một chú mèo bán cà phê.'
STORY = ['**Quán của Mướp**\n\n', 'Hẻm số bảy hẹp. ', 'Mướp mở quán từ bốn giờ sáng.']


def thinking(delta):
    return SimpleNamespace(type='response.reasoning_summary_text.delta', delta=delta)


def story():
    return FakeStream([*(text(part) for part in STORY), done(message(''.join(STORY)))])


async def run(monkeypatch, streams, question=REQUEST, chat=True):
    provider, requests = fake_provider(monkeypatch, streams)
    token = request_context.current.set(snapshot()) if chat else None
    try:
        chunks = [chunk async for chunk in provider.stream(system_prompt='Peto', messages=[ChatMessage('user', question)])]
    finally:
        if token:
            request_context.current.reset(token)
    return chunks, requests


def answer(chunks) -> str:
    return ''.join(chunk for chunk in chunks if isinstance(chunk, str))


@pytest.mark.parametrize('question', [
    REQUEST, 'Viết bài luận 500 chữ về biển', 'Truyện đâu rồi? Kể luôn truyện đó đi, đủ 1200 từ nha.', 'viết cho mình 1.200 từ',
    'soạn bài 1k từ', 'viết 2 nghìn từ', 'Write a 300 words story', unicodedata.normalize('NFD', 'Kể chuyện 800 từ'),
])
def test_long_writing_requests_are_recognised(question):
    assert xai.asks_long_text(question)


@pytest.mark.parametrize('question', [
    'Kể mình nghe một truyện ngắn', 'Viết một câu 20 từ', 'Viết tiểu sử 150 ký tự', '1200 từ là mấy trang?', 'Chào Peto', '',
])
def test_other_messages_are_not_long_writing_requests(question):
    assert not xai.asks_long_text(question)


def test_code_prompt_forbids_drafting_and_counting_words():
    assert 'Never draft your own writing in code or count its words with it' in CODE_PROMPT


async def test_opening_line_alone_gets_one_reminder_and_the_story_streams_after_it(monkeypatch, caplog):
    with caplog.at_level('INFO', logger='peto_web.xai'):
        chunks, requests = await run(monkeypatch, [said(OPENING), story()])
    assert len(requests) == 2
    sent = requests[1]['input']
    reminder = {'role': 'user', 'content': [{'type': 'input_text', 'text': xai.WRITE_FOLLOW_UP}]}
    assert reminder in sent and sent[sent.index(reminder) - 1]['content'][0]['text'] == OPENING
    # Bài viết vẫn phát từng mảnh, không gộp lại chờ xong; không có mốc "round" thứ hai nên câu mở đầu ở lại.
    shape = [chunk if isinstance(chunk, str) else chunk.kind for chunk in chunks]
    assert shape == ['round', OPENING, '\n\n' + STORY[0], STORY[1], STORY[2]]
    assert any('Nhắc viết tiếp' in record.message and 'xin bài dài' in record.message for record in caplog.records)


async def test_the_reminder_is_sent_once(monkeypatch):
    chunks, requests = await run(monkeypatch, [said(OPENING), said('Đợi mình tí nha.')])
    assert len(requests) == 2 and answer(chunks) == OPENING + '\n\nĐợi mình tí nha.'


@pytest.mark.parametrize('pieces', [['XONG'], ['X', 'ON', 'G.'], [' xong ']])
async def test_a_complete_short_answer_stays_as_it_was(monkeypatch, pieces):
    reply = 'Bài 1200 từ chừng ba trang A4 nha.'
    done_stream = FakeStream([*(text(piece) for piece in pieces), done(message(''.join(pieces)))])
    chunks, requests = await run(monkeypatch, [said(reply), done_stream], question='làm bài 1200 từ thì mấy trang?')
    assert len(requests) == 2 and answer(chunks) == reply


async def test_planned_code_that_never_ran_gets_the_reminder(monkeypatch):
    opening = FakeStream([thinking('Sẽ dùng code_'), thinking('interpreter để tính.'), text('Để mình tính cho chắc.'),
                          done(message('Để mình tính cho chắc.'))])
    chunks, requests = await run(monkeypatch, [opening, code_stream(lead_in='')], question='161 có phải số trung bình không?')
    assert len(requests) == 2
    kinds = [chunk.kind if isinstance(chunk, StreamChunk) else 'text' for chunk in chunks]
    # Lần nhắc chạy mã thật: câu mở đầu thành câu dẫn trong nhật ký, câu trả lời viết sau không dính dòng trống ở đầu.
    assert kinds.index('replace') < kinds.index('code')
    assert [chunk for chunk in chunks if isinstance(chunk, str)][-1] == '161.00 và 21.19'


@pytest.mark.parametrize('streams, question', [
    ([said('Chào bạn nha.')], 'Chào Peto'),                                 # câu ngắn bình thường
    ([said('Một đoạn truyện thật. ' * 30)], REQUEST),                        # đã có bài viết
    ([code_stream(lead_in='')], 'viết kết quả thống kê bộ số này'),          # đã chạy mã thật
])
async def test_no_reminder_for_normal_turns(monkeypatch, streams, question):
    _, requests = await run(monkeypatch, streams, question=question)
    assert len(requests) == 1


async def test_no_reminder_after_a_tool_call(monkeypatch):
    """Đã gọi công cụ (như tạo tệp) thì câu trả lời ngắn sau đó là đúng."""
    tool = call()
    chunks, requests = await run(monkeypatch, [FakeStream([done(tool)]), said('Xong, bài nằm trong tệp nha.')])
    assert len(requests) == 2 and answer(chunks) == 'Xong, bài nằm trong tệp nha.'


async def test_no_reminder_outside_chat_or_without_the_code_tool(monkeypatch):
    _, requests = await run(monkeypatch, [said(OPENING)], chat=False)
    assert len(requests) == 1
    monkeypatch.setattr(config, 'XAI_CODE_EXECUTION', False)
    _, requests = await run(monkeypatch, [said(OPENING)])
    assert len(requests) == 1


async def test_chat_stores_the_opening_and_the_story_as_one_answer(client, monkeypatch):
    provider, requests = fake_provider(monkeypatch, [said(OPENING), story()])
    monkeypatch.setattr(chat_service, 'get_provider', lambda model='peto': provider)
    events = await read_events(await client.post('/api/chat', json={'message': REQUEST}))
    assert len(requests) == 2 and events[-1]['type'] == 'done'
    conversation = next(event['conversation_id'] for event in events if event['type'] == 'meta')
    stored = (await client.get(f'/api/conversations/{conversation}/messages')).json()['messages'][-1]
    assert stored['content'] == OPENING + '\n\n' + ''.join(STORY) and stored['status'] == 'complete'
