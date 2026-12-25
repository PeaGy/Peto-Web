"""Một lượt Nghiên cứu sâu (5/12/2026, chủ web chọn mẫu "Duyệt kế hoạch" giống ChatGPT).

Chạy bên trong một lượt chat (``_ChatTurn._reply``) thay cho một lần gọi model, nên dùng lại luồng SSE của tab gửi,
đồng bộ sang tab khác, chạy tiếp khi đóng tab và cách lưu tin nhắn:

1. lập kế hoạch (một lần gọi, không tra web) → ``awaiting`` kèm hạn tự bắt đầu;
2. chờ lệnh (``control.py``): Bắt đầu, Sửa kế hoạch (gọi lại với góp ý), Hủy, hay hết giờ thì tự bắt đầu;
3. tra web từng bước của kế hoạch (hai bước một lúc, bước cuối là tổng hợp nên không tra), rồi tối đa hai câu hỏi đào
   sâu; Dừng thì chuyển ngay sang viết bản ngắn;
4. viết báo cáo từ những điều đã tìm được, trích dẫn bằng ``[web:N]`` trên danh sách nguồn chung, stream như chữ
   trả lời thường.

Trạng thái (``state``) gửi về trình duyệt bằng sự kiện ``research`` và lưu trong ``work["research"]`` của tin nhắn.
Nguồn của từng lần tra bỏ mã trích dẫn riêng của dịch vụ AI (mỗi lần gọi đánh số lại từ đầu, gộp sẽ trùng); lúc viết,
Peto đánh số lại ``web:1``, ``web:2``… cho cả danh sách.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from urllib.parse import parse_qsl, urlsplit
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing, nullcontext

from ai import ChatMessage, ProviderError, StreamChunk
from core import config, usage_events
from core.rate_limit import Admission
from prompts import research as prompts
from shared.events import sse
from features.documents.tools import MAX_CONTENT as MAX_DOCUMENT
from shared.web_search import MAX_SOURCES, normalize_sources

from .control import register

logger = logging.getLogger('peto_web.research')

admission = Admission(max_concurrent=config.RESEARCH_MAX_CONCURRENT, max_queue=config.RESEARCH_MAX_QUEUE)

MAX_STEPS = 6
PARALLEL = 2
MAX_FOLLOW_UPS = 2
MAX_REVISIONS = 3
MAX_LEARNINGS = 6
CANCELLED_TEXT = 'Đã hủy nghiên cứu. Bạn có thể hỏi lại bình thường hoặc chọn Nghiên cứu sâu lần nữa.'


def _json(text: str) -> dict | None:
    """Đối tượng JSON đầu tiên trong chữ của model (có khi bọc trong ```json)."""
    start, end = text.find('{'), text.rfind('}')
    if start < 0 or end <= start:
        return None
    try:
        value = json.loads(text[start:end + 1])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _line(value: object, limit: int) -> str:
    return ' '.join(value.split())[:limit] if isinstance(value, str) else ''


def parse_plan(text: str, question: str) -> tuple[str, list[str]]:
    data = _json(text) or {}
    steps = [step for step in (_line(item, 300) for item in data.get('steps') or []) if step][:MAX_STEPS]
    title = _line(data.get('title'), 80)
    if len(steps) < 2:
        # Model trả sai dạng: vẫn nghiên cứu được với một bước là chính câu hỏi.
        steps = [_line(question, 300), 'Tổng hợp những gì tìm được thành câu trả lời.']
    return title or _line(question, 70), steps


# Trang kết quả tìm kiếm của một website: không có nội dung riêng, và từ khóa trong địa chỉ có thể là chữ rác.
SEARCH_PATH = re.compile(r'(^|/)(search|tim-?kiem|ket-qua-tim-kiem|find)(/|$|\.)', re.I)
SEARCH_KEYS = {'q', 'query', 'key', 'keyword', 'keywords', 'search', 's', 'k', 'tukhoa', 'tu-khoa', 'term'}


def is_search_page(url: str) -> bool:
    """Trang kết quả tìm kiếm của một website (6/12/2026, thử thật: một trang tìm kiếm viettel.vn có từ khóa là quảng cáo
    cá cược được trích hai lần). Không phải nguồn: bỏ khỏi danh sách để điều tìm được không dẫn tới nó."""
    parts = urlsplit(url)
    if SEARCH_PATH.search(parts.path):
        return True
    return any(name.lower() in SEARCH_KEYS and len(value) > 30 for name, value in parse_qsl(parts.query))


def number_sources(found: dict[str, dict], learnings: list[dict]) -> list[dict]:
    """Danh sách nguồn cho báo cáo, đánh số ``web:1``…: nguồn mà các điều tìm được dẫn tới đứng trước, rồi mới tới trang
    khác đã lướt qua, tối đa MAX_SOURCES. Thử thật 6/12/2026: một lượt lướt 206 trang; đánh số theo thứ tự gặp thì các
    điều tìm được ở bước sau (giá xăng…) rơi ra ngoài 30 nguồn đầu, mất trích dẫn, và báo cáo coi chúng là chưa có nguồn."""
    cited = [url for url in dict.fromkeys(item['url'] for item in learnings if item.get('url')) if url in found]
    rest = [url for url in found if url not in set(cited)]
    chosen = [found[url] for url in [*cited, *rest][:MAX_SOURCES]]
    return [{**source, 'citation_ids': [f'web:{index}']} for index, source in enumerate(chosen, 1)]


def document_content(report: str, sources: list[dict]) -> str:
    """Báo cáo cho tệp Word: bỏ dòng tiêu đề (tài liệu có tên riêng), dấu ``[web:N]`` thành ``[N]``, và cuối bài là mục
    "Nguồn" chỉ gồm các nguồn được trích, theo đúng số."""
    lines = report.strip().splitlines()
    if lines and lines[0].startswith('# '):
        lines = lines[1:]
    body = '\n'.join(lines).strip()
    cited = sorted({int(number) for number in re.findall(r'\[web:(\d+)\]', body)})
    body = re.sub(r'\[web:(\d+)\]', r'[\1]', body)
    listed = {index: source for index, source in enumerate(sources, 1)}
    references = [f"{number}. {listed[number]['title']} — {listed[number]['url']}" for number in cited if number in listed]
    if references:
        body += '\n\n## Nguồn\n\n' + '\n'.join(references)
    return body


class Research:
    def __init__(self, turn, stream_reply: Callable):
        self.turn = turn
        self.s = turn.s
        self.stream_reply = stream_reply
        self.question = turn.s.request.message.strip()
        self.state: dict = {'phase': 'planning', 'title': '', 'steps': [], 'deadline': None, 'can_revise': True,
                            'sources': 0, 'searches': 0, 'started_at': None, 'finished_at': None, 'partial': False,
                            # Trang gửi lệnh theo mã lượt; có trong trạng thái để tải lại trang vẫn bấm được.
                            'request_id': turn.s.request_id}
        turn.research = self.state
        self.learnings: list[dict] = []
        self.found: dict[str, dict] = {}
        self.follow_ups: list[str] = []
        self.updates: asyncio.Queue[str] = asyncio.Queue()
        self.last_emitted = ''
        self.sent_sources = 0

    def emit(self) -> str:
        self.last_emitted = json.dumps(self.state, ensure_ascii=False, sort_keys=True)
        return sse({'type': 'research', 'research': json.loads(self.last_emitted)})

    def changes(self) -> list[str]:
        """Sự kiện cho những gì đổi từ lần gửi trước: nguồn mới và trạng thái (không gửi lặp mỗi giây)."""
        events = []
        if len(self.found) != self.sent_sources:
            self.sent_sources = len(self.found)
            event = self.turn.chunk_event(StreamChunk('sources', sources=tuple(self.found.values())))
            if event:
                events.append(event)
        if json.dumps(self.state, ensure_ascii=False, sort_keys=True) != self.last_emitted:
            events.append(self.emit())
        return events

    async def call(self, system_prompt: str, text: str, *, web: bool, purpose: str) -> str:
        """Một lần gọi model; trả về chữ. Nguồn tra được gom vào ``found`` (bỏ mã trích dẫn riêng)."""
        parts: list[str] = []
        stream = self.stream_reply(system_prompt, [ChatMessage(role='user', content=text)], 'low', self.s.timezone,
                                   'on' if web else 'off', model=self.s.model, surface='research', purpose=purpose)
        async with aclosing(stream) as chunks:
            async for chunk in chunks:
                if chunk.kind == 'text':
                    parts.append(chunk.text)
                elif chunk.kind == 'sources':
                    for source in normalize_sources(list(chunk.sources)):
                        if is_search_page(source['url']):
                            continue
                        source.pop('citation_ids', None)
                        self.found.setdefault(source['url'], source)
                elif chunk.kind == 'search' and chunk.text == 'completed':
                    self.state['searches'] += 1
        return ''.join(parts)

    async def plan(self, feedback: str = '') -> None:
        old = [step['text'] for step in self.state['steps']]
        text = f"User's question:\n{self.question}"
        if feedback:
            current = '\n'.join(f'- {step}' for step in old)
            text += f"\n\nCurrent plan:\n{current}\n\nUser's feedback on the plan:\n{feedback}"
        title, steps = parse_plan(await self.call(prompts.PLAN_PROMPT, text, web=False, purpose='research_plan'),
                                  self.question)
        self.state['title'] = title
        self.state['steps'] = [{'text': step, 'status': 'wait', 'sources': 0,
                                'added': bool(feedback) and step not in old} for step in steps]

    async def run(self) -> AsyncIterator[str]:
        s, state = self.s, self.state
        with register(s.owner, s.request_id) as control:
            yield self.emit()
            await self.plan()
            revisions = 0
            while True:
                control.phase = 'awaiting' if revisions < MAX_REVISIONS else 'awaiting_final'
                state.update(phase='awaiting', deadline=time.time() + config.RESEARCH_AUTO_START_SECONDS,
                             can_revise=revisions < MAX_REVISIONS)
                await self.turn.checkpoint(force=True)
                yield self.emit()
                action, feedback = await control.wait(state['deadline'] - time.time())
                if action == 'cancel':
                    state.update(phase='cancelled', deadline=None)
                    yield self.emit()
                    event = self.turn.chunk_event(StreamChunk('text', CANCELLED_TEXT))
                    if event:
                        yield event
                    return
                if action != 'revise':
                    break
                state.update(phase='revising', deadline=None)
                yield self.emit()
                await self.plan(feedback)
                revisions += 1
            control.phase = 'searching'
            state.update(phase='searching', deadline=None, can_revise=False, started_at=time.time())
            yield self.emit()
            async with aclosing(self.search(control)) as events:
                async for event in events:
                    yield event
            control.phase = 'writing'
            report_start = len(self.turn.collected)
            async with aclosing(self.write()) as events:
                async for event in events:
                    yield event
            async with aclosing(self.save_document(''.join(self.turn.collected[report_start:]))) as events:
                async for event in events:
                    yield event
            state.update(phase='done', finished_at=time.time())
            yield self.emit()

    async def search_step(self, index: int, text: str) -> None:
        step = self.state['steps'][index]
        step['status'] = 'live'
        self.updates.put_nowait('')
        try:
            reply = await self.call(prompts.STEP_PROMPT,
                                    f'Research question: {self.question}\nPlan step: {text}', web=True,
                                    purpose='research_search')
        except (ProviderError, TimeoutError) as error:
            logger.warning('Nghiên cứu sâu: một bước tra lỗi: %s', error)
            step['status'] = 'failed'
            self.updates.put_nowait('')
            return
        data = _json(reply) or {}
        urls = set()
        for item in (data.get('learnings') or [])[:MAX_LEARNINGS]:
            if not isinstance(item, dict) or not _line(item.get('text'), 600):
                continue
            url = item.get('url') if item.get('url') in self.found else None
            self.learnings.append({'text': _line(item['text'], 600), 'url': url, 'step': index})
            if url:
                urls.add(url)
        for question in data.get('follow_ups') or []:
            question = _line(question, 300)
            if question and question not in self.follow_ups:
                self.follow_ups.append(question)
        step.update(status='done', sources=len(urls))
        self.state['sources'] = len(self.found)
        self.updates.put_nowait('')

    async def search(self, control) -> AsyncIterator[str]:
        steps = self.state['steps']
        budget_end = time.monotonic() + config.RESEARCH_BUDGET_SECONDS
        semaphore = asyncio.Semaphore(PARALLEL)

        async def guarded(index: int, text: str):
            async with semaphore:
                if not stopped:
                    await self.search_step(index, text)

        stopped = deepened = False
        # Bước cuối của kế hoạch là tổng hợp: làm lúc viết báo cáo, không tra.
        rounds = [[(index, step['text']) for index, step in enumerate(steps[:-1])]]
        while rounds and not stopped:
            batch = rounds.pop(0)
            tasks = [asyncio.create_task(guarded(index, text)) for index, text in batch]
            try:
                while not all(task.done() for task in tasks):
                    pending = [task for task in tasks if not task.done()]
                    getter = asyncio.ensure_future(self.updates.get())
                    timeout = max(0.0, min(1.0, budget_end - time.monotonic()))
                    await asyncio.wait([*pending, getter], timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
                    getter.cancel()
                    order = control.take()
                    if order and order[0] == 'stop':
                        stopped = self.state['partial'] = True
                    if stopped or time.monotonic() >= budget_end:
                        # Người dùng bấm Dừng thì bước đang tra dở vẫn tính vào mức dùng; hết giờ thì theo luật chung.
                        with usage_events.stopping() if stopped else nullcontext():
                            for task in tasks:
                                task.cancel()
                            await asyncio.gather(*tasks, return_exceptions=True)
                        stopped = True
                    while not self.updates.empty():
                        self.updates.get_nowait()
                    for event in self.changes():
                        yield event
                    await self.turn.checkpoint()
                await asyncio.gather(*tasks, return_exceptions=True)
            finally:
                for task in tasks:
                    task.cancel()
            for step in steps:
                if step['status'] == 'live':
                    step['status'] = 'wait'
            for event in self.changes():
                yield event
            await self.turn.checkpoint(force=True)
            if not stopped and not deepened and self.follow_ups:
                # Đào sâu một vòng: tối đa hai câu hỏi các bước vừa nêu, chèn trước bước tổng hợp.
                deepened = True
                extra = self.follow_ups[:MAX_FOLLOW_UPS]
                start = len(steps) - 1
                for offset, question in enumerate(extra):
                    steps.insert(start + offset, {'text': question, 'status': 'wait', 'sources': 0, 'deep': True})
                rounds.append([(start + offset, question) for offset, question in enumerate(extra)])
                yield self.emit()

    def numbered_sources(self) -> list[dict]:
        return number_sources(self.found, self.learnings)

    async def save_document(self, report: str) -> AsyncIterator[str]:
        """Lưu báo cáo thành tài liệu Word của hội thoại (giai đoạn 3): bảng tài liệu bên phải, tải Word/PDF. Không tạo
        được thì báo cáo vẫn là chữ của câu trả lời như trước."""
        session = self.turn.document_session
        if session is None or not report.strip():
            return
        title = _line(self.state['title'], 120) or _line(self.question, 120)
        content = document_content(report, self.turn.sources)[:MAX_DOCUMENT]
        result = await session.create(json.dumps({'title': title, 'content': content, 'format': 'docx',
                                                  'style': 'classic'}, ensure_ascii=False))
        artifact = result.get('artifact') if isinstance(result, dict) else None
        if not artifact:
            logger.warning('Nghiên cứu sâu: chưa lưu được báo cáo thành tài liệu: %s', (result or {}).get('error'))
            return
        self.state['document'] = {'id': artifact['id'], 'version': artifact['version']}
        event = self.turn.chunk_event(StreamChunk('artifact', artifact=artifact))
        await self.turn.checkpoint(force=True)
        if event:
            yield event

    async def write(self) -> AsyncIterator[str]:
        state = self.state
        state['phase'] = 'writing'
        if state['steps']:
            state['steps'][-1]['status'] = 'live'
        sources = self.numbered_sources()
        # Từ đây "nguồn" là số nguồn trong danh sách trích dẫn (tối đa MAX_SOURCES), không phải mọi trang đã lướt qua.
        state['sources'] = len(sources)
        # Danh sách nguồn chung, đánh số lại: chip trích dẫn [web:N] của báo cáo trỏ đúng vào đây.
        self.turn.sources = []
        event = self.turn.chunk_event(StreamChunk('sources', sources=tuple(sources)))
        if event:
            yield event
        yield self.emit()
        number = {source['url']: index for index, source in enumerate(sources, 1)}
        plan = '\n'.join(f"- {step['text']}" for step in state['steps'])
        listed = '\n'.join(f"[web:{index}] {source['title']} — {source['url']}" for index, source in enumerate(sources, 1))
        notes = '\n'.join(f"- {item['text']}" + (f" [web:{number[item['url']]}]" if item['url'] in number else ' (no source)')
                          for item in self.learnings) or '(nothing was found)'
        text = (f'Research question: {self.question}\n\nTitle: {state["title"]}\n\nPlan:\n{plan}\n\n'
                f'Sources:\n{listed or "(none)"}\n\nLearnings:\n{notes}')
        system_prompt = prompts.WRITE_PROMPT + ('\n' + prompts.PARTIAL_NOTE if state['partial'] else '')
        stream = self.stream_reply(system_prompt, [ChatMessage(role='user', content=text)], 'low', self.s.timezone,
                                   'off', model=self.s.model, surface='research', purpose='research_write')
        async with aclosing(stream) as chunks:
            async for chunk in chunks:
                if chunk.kind != 'text' or not chunk.text:
                    continue
                event = self.turn.chunk_event(chunk)
                await self.turn.checkpoint()
                if event:
                    yield event
        if state['steps']:
            state['steps'][-1]['status'] = 'done'


async def run(turn, stream_reply: Callable) -> AsyncIterator[str]:
    async with aclosing(Research(turn, stream_reply).run()) as events:
        async for event in events:
            yield event
