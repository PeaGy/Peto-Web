"""Nhật ký "Đang làm" của một lượt chat, kiểu Dòng thời gian chủ dự án chọn ngày 5/10/2026.

Máy chủ ghi từng bước từ các mảnh provider gửi về: đọc tệp, suy nghĩ (kèm tóm tắt suy nghĩ Grok gửi), câu ngắn Peto nói
trước khi dùng công cụ, soạn lệnh, chạy công cụ (sửa/tạo tệp, tra trong tệp, đọc GitHub, tra web). Mỗi bước có giờ bắt
đầu và kết thúc, tính bằng mili giây từ đầu lượt. Trình duyệt nhận từng bước qua sự kiện "step" để vẽ dòng thời gian có
đồng hồ; cuối lượt cả nhật ký lưu cùng tin nhắn (cột ``messages.work``), nên tải lại trang vẫn thấy.

Trước đây nhật ký chỉ dựng ở trình duyệt, chỉ hiện thời gian tổng tính bằng giây, mất khi tải lại trang, và biến mất
cùng bong bóng khi lượt hỏng mà chưa có chữ: lượt sửa Excel bị dừng ở phút thứ năm không để lại gì để biết Peto đã thử gì.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from time import perf_counter

from shared.events import sse
from shared.source_activity import SourceActivity

MAX_STEPS = 80
# Bước tìm cuộc trò chuyện cũ: tối đa chừng này cuộc mở lại được và chừng này từ khóa ở dòng phụ.
MAX_CHATS = 6
MAX_CHAT_QUERIES = 4
# Grok ở mức Cao nghĩ vài phút là quá 4.000 ký tự (mức cũ, tới 25/12/2026): phần sau bị bỏ và hàng suy nghĩ cụt giữa chữ.
MAX_SUMMARY_CHARS = 16_000      # mỗi bước suy nghĩ
MAX_TOTAL_SUMMARY = 48_000      # cả lượt
MAX_PROBLEMS = 8
MAX_PROBLEM_CHARS = 300
# Chữ Peto viết trước khi gọi công cụ thường là một câu dẫn ("Mình sửa bảng lương trước…"): đưa vào dòng thời gian
# thay vì câu trả lời. Dài hơn chừng này thì là nội dung thật, giữ trong câu trả lời.
NOTE_LIMIT = 600
# Bước suy nghĩ không có tóm tắt mà ngắn hơn chừng này (chỉ là thời gian chờ chữ đầu tiên) thì bỏ khi lưu.
SHORT_THOUGHT_MS = 1_500
# Chạy mã (Peto/xAI): mã và chữ in ra của mỗi lần chạy, giữ nguyên dòng; cả lượt có giới hạn để cột work không phình.
MAX_CODE_CHARS = 4_000
MAX_TOTAL_CODE = 24_000

# Công cụ có tham số dài: Grok soạn lệnh mất thời gian thấy được, nên có bước "soạn" riêng.
COMPOSE = {
    'edit_spreadsheet': 'Đang soạn lệnh sửa tệp Excel…',
    'edit_document': 'Đang soạn phần sửa tệp Word…',
    'create_document': 'Đang soạn tài liệu…',
    'suggest_page_edit': 'Đang viết gợi ý sửa trang…',
    'create_presentation': 'Đang soạn slide…',
    'create_spreadsheet': 'Đang soạn bảng tính…',
}


def _done_label(label: str) -> str:
    """"Đang sửa tệp Excel…" → "Đã sửa tệp Excel"."""
    text = label.rstrip('…').rstrip('.')
    return 'Đã ' + text[5:] if text.startswith('Đang ') else text


def _clip(text: str, limit: int) -> str:
    text = ' '.join(str(text or '').split())
    return text if len(text) <= limit else text[:limit - 1] + '…'


def _keep(text: str, limit: int) -> str:
    """Cắt nhưng giữ xuống dòng và thụt lề (mã, chữ in ra), khác ``_clip`` gộp khoảng trắng."""
    text = str(text or '').rstrip()
    if limit <= 0:
        return ''
    return text if len(text) <= limit else text[:max(0, limit - 1)] + '…'


def _number(value: int) -> str:
    return f'{value:,}'.replace(',', '.')


def read_detail(document: dict | None) -> str:
    """Một dòng về tệp vừa đọc: "5 trang tính · 152 công thức", "12 trang · có OCR", "đọc được một phần"…"""
    if not document:
        return ''
    parts = []
    if document.get('sheets'):
        parts.append(f'{_number(document["sheets"])} trang tính')
        if document.get('formulas'):
            parts.append(f'{_number(document["formulas"])} công thức')
    elif document.get('pages'):
        parts.append(f'{_number(document["pages"])} trang')
    if document.get('ocr_pages'):
        parts.append('có OCR')
    if document.get('images_prepared'):
        parts.append(f'{_number(document["images_prepared"])} ảnh nhúng')
    status = document.get('status')
    if status == 'partial':
        parts.append('đọc được một phần')
    elif status in ('unreadable', 'no_text'):
        parts.append('chưa đọc được chữ')
    return ' · '.join(parts)


@dataclass
class Step:
    id: str
    kind: str                  # read | think | note | compose | tool | lookup | github | search | page | code | chats
    label: str
    start: int
    state: str = 'live'        # live | done | failed | stopped
    end: int | None = None
    detail: str = ''
    summary: str = ''
    summary_full: bool = False  # chữ suy nghĩ đã chạm trần, không nhận thêm
    problems: list[str] = field(default_factory=list)
    # Bước chạy mã: mã đã chạy và chữ in ra (stdout, stderr) đã cắt.
    code: str = ''
    output: str = ''
    # Bước tìm cuộc trò chuyện cũ: các cuộc tìm thấy ({id, title, at}) để mở lại, và từ khóa đã tìm.
    chats: list[dict] = field(default_factory=list)
    queries: list[str] = field(default_factory=list)
    reads: int = 0
    # Bước tìm web/đọc trang: id các lần gọi trong ``work.web.calls`` thuộc bước này, để hàng hiện đúng từ khóa và nguồn.
    calls: list[str] = field(default_factory=list)

    def public(self) -> dict:
        data = {'id': self.id, 'kind': self.kind, 'label': self.label, 'state': self.state, 'start': self.start}
        if self.end is not None:
            data['end'] = self.end
        if self.detail:
            data['detail'] = self.detail
        if self.summary:
            data['summary'] = self.summary
        if self.problems:
            data['problems'] = self.problems
        if self.code:
            data['code'] = self.code
        if self.output:
            data['output'] = self.output
        if self.chats:
            data['chats'] = self.chats
        if self.calls:
            data['calls'] = self.calls
        return data


def _whole_thoughts(text: str) -> str:
    """Chữ suy nghĩ đã chạm trần: bỏ ý cuối đang viết dở. Mỗi ý một đoạn; chỉ có một đoạn dài thì dừng ở hết câu."""
    if text.endswith('\n'):
        return text.rstrip()
    head = text[:text.rfind('\n') + 1].rstrip()
    if head:
        return head
    end = max(text.rfind(mark) for mark in ('. ', '! ', '? ', '… '))
    return text[:end + 1] if end > 0 else _keep(text, len(text) - 1)


class WorkLog:
    """Các hàm trả về chuỗi sự kiện SSE cần gửi (có thể rỗng); ``close`` trả nhật ký để lưu."""

    def __init__(self, started: float | None = None, clock=perf_counter):
        self.clock = clock
        self.started = clock() if started is None else started
        self.steps: list[Step] = []
        self.web = SourceActivity()
        self.count = 0
        self.summary_chars = 0
        self.text_at: int | None = None
        self.github_read = self.github_failed = 0
        self.searches = 0
        self.pages_read = self.pages_failed = 0
        self.code_chars = 0
        self.linked_calls: set[str] = set()
        self.waiting_calls: list[str] = []

    def now(self) -> int:
        return max(0, round((self.clock() - self.started) * 1000))

    # ---------- dùng chung ----------

    @staticmethod
    def _event(step: Step | None) -> str:
        return sse({'type': 'step', 'step': step.public()}) if step else ''

    def _live(self, kind: str) -> Step | None:
        return next((step for step in reversed(self.steps) if step.kind == kind and step.state == 'live'), None)

    def _begin(self, kind: str, label: str, at: int | None = None, state: str = 'live', **fields) -> tuple[Step | None, str]:
        if len(self.steps) >= MAX_STEPS:
            return None, ''
        events = ''
        github = self._live('github')
        if github and kind != 'github':
            events += self._finish(github)
        self.count += 1
        step = Step(f'{kind}-{self.count}', kind, label, self.now() if at is None else at, state, **fields)
        if state != 'live':
            step.end = step.start
        self.steps.append(step)
        return step, events + self._event(step)

    def _finish(self, step: Step | None, label: str | None = None, state: str = 'done', **fields) -> str:
        if step is None or step.state != 'live':
            return ''
        step.state, step.end = state, self.now()
        if label:
            step.label = label
        for name, value in fields.items():
            setattr(step, name, value)
        return self._event(step)

    # ---------- đọc tệp gửi kèm ----------

    def read_start(self, label: str) -> str:
        return self._begin('read', label)[1]

    def read_done(self, label: str, detail: str = '') -> str:
        return self._finish(self._live('read'), label, detail=detail)

    # ---------- mô hình ----------

    def round(self) -> str:
        """Một lần gọi mô hình bắt đầu: thời gian tới chữ hay lệnh đầu tiên là thời gian suy nghĩ."""
        self.text_at = None
        if self._live('think'):
            return ''
        return self._begin('think', 'Đang suy nghĩ…')[1]

    def thinking(self, delta: str) -> str:
        step = self._live('think')
        events = ''
        if step is None:
            step, events = self._begin('think', 'Đang suy nghĩ…')
        if step is None or not delta or step.summary_full:
            return events
        room = max(0, min(MAX_SUMMARY_CHARS - len(step.summary), MAX_TOTAL_SUMMARY - self.summary_chars))
        piece = delta[:room]
        step.summary += piece
        self.summary_chars += len(piece)
        if len(delta) > room:
            step.summary_full = True
            if not step.summary:
                return events
            # Gửi lại cả bước: trình duyệt thay chữ cũ bằng bản đã bỏ ý dở.
            step.summary = _whole_thoughts(step.summary)
            return events + self._event(step)
        return events + sse({'type': 'thinking', 'step': step.id, 'text': piece})

    def text(self) -> str:
        events = ''
        if self.text_at is None:
            self.text_at = self.now()
            events = self._silent_thought()
        return events + self._finish(self._live('think'), 'Đã suy nghĩ')

    def _silent_thought(self) -> str:
        """Grok tìm web xong hay im lặng nghĩ tiếp trong cùng một lần gọi, không gửi gì cho tới khi viết (đo 24/12/2026: 44
        giây). Ghi khoảng đó thành một bước suy nghĩ, nếu không thời gian của lượt dừng ở lần tìm cuối."""
        last = self.steps[-1] if self.steps else None
        if last is None or last.end is None or self._live('think') or self.now() - last.end < SHORT_THOUGHT_MS:
            return ''
        step, events = self._begin('think', 'Đang suy nghĩ…', at=last.end)
        return events + self._finish(step, 'Đã suy nghĩ')

    def tool(self, name: str) -> str:
        """Mô hình bắt đầu viết lệnh gọi công cụ ``name``."""
        events = self._finish(self._live('think'), 'Đã suy nghĩ')
        if name in COMPOSE and not self._live('compose'):
            events += self._begin('compose', COMPOSE[name])[1]
        return events

    def note(self, text: str) -> str:
        """Chữ Peto viết trước khi gọi công cụ: một câu dẫn trong dòng thời gian, đặt đúng lúc bắt đầu viết."""
        at = self.text_at if self.text_at is not None else self.now()
        self.text_at = None
        return self._begin('note', _clip(text, NOTE_LIMIT), at=at, state='done')[1]

    def replace(self) -> None:
        self.text_at = None

    # ---------- công cụ ----------

    def tool_start(self, label: str) -> str:
        compose = self._live('compose')
        events = self._finish(compose, _done_label(compose.label) if compose else None)
        return events + self._begin('tool', label)[1]

    def tool_result(self, info: dict, artifact: dict | None = None) -> str:
        """Kết quả gọn của công cụ tạo/sửa tệp: tên tệp và quy mô khi xong, từng lỗi khi bị từ chối."""
        step = self._live('tool')
        if step is None:
            return ''
        if info.get('ok'):
            label, detail = info.get('label'), info.get('detail') or ''
            if not label and artifact:
                label = f'Đã tạo {artifact.get("filename") or "tệp"}'
                pages, unit = artifact.get('pages'), {'pptx': 'slide', 'xlsx': 'trang tính'}.get(artifact.get('format'), 'trang')
                detail = detail or (f'{pages} {unit}' if pages else '')
            return self._finish(step, label or _done_label(step.label), detail=_clip(detail, 200))
        problems = [_clip(item, MAX_PROBLEM_CHARS) for item in (info.get('problems') or [info.get('error') or ''])
                    if str(item).strip()][:MAX_PROBLEMS]
        label = info.get('label') or ('Chưa sửa được tệp' if info.get('tool') in {'edit_spreadsheet', 'edit_document'} else 'Chưa tạo được tệp')
        return self._finish(step, label, state='failed', problems=problems, detail=_clip(info.get('detail') or '', 200))

    def tool_end(self) -> str:
        step = self._live('tool')
        return self._finish(step, _done_label(step.label)) if step else ''

    def lookup(self, text: str, live: bool) -> str:
        if live:
            return self._begin('lookup', text)[1]
        step = self._live('lookup')
        if step is None:
            return self._begin('lookup', text, state='done')[1]
        return self._finish(step, text)

    def past_chats(self, text: str, live: bool, info: dict | None = None) -> str:
        """Tìm/đọc cuộc Trò chuyện cũ (shared/past_chat_tools.py). Mọi lần trong một lượt gom vào một bước (chủ web thấy
        ba bước lặp lại cùng danh sách là quá dài, 24/11/2026): từ khóa và số cuộc đã đọc lại ở dòng phụ, các cuộc tìm
        thấy thành danh sách mở lại được (cách 1)."""
        step = next((item for item in reversed(self.steps) if item.kind == 'chats'), None)
        if live:
            if step is None:
                return self._begin('chats', 'Đang tìm trong cuộc trò chuyện cũ…')[1]
            step.state, step.end, step.label = 'live', None, 'Đang tìm trong cuộc trò chuyện cũ…'
            return self._event(step)
        events = ''
        if step is None or step.state != 'live':
            step, events = self._begin('chats', text)
            if step is None:
                return events
        info = info or {}
        if info.get('read') and info.get('ok'):
            step.reads += 1
        query = info.get('query')
        if isinstance(query, str) and query.strip() and query.strip() not in step.queries and len(step.queries) < MAX_CHAT_QUERIES:
            step.queries.append(_clip(query.strip(), 60))
        chats = list(step.chats)
        for item in info.get('chats') or []:
            if not isinstance(item, dict) or not isinstance(item.get('id'), str) or len(chats) >= MAX_CHATS:
                continue
            if any(chat['id'] == item['id'] for chat in chats):
                continue
            at = item.get('at')
            chats.append({'id': item['id'][:64], 'title': _clip(str(item.get('title') or 'Chưa có tiêu đề'), 120),
                          'at': at if isinstance(at, (int, float)) and not isinstance(at, bool) else None})
        failed = not info.get('ok') and not chats
        label = text if failed else 'Đã tìm trong cuộc trò chuyện cũ' if chats else 'Không có cuộc trò chuyện cũ nào khớp'
        detail = ' · '.join(part for part in (', '.join(f'“{item}”' for item in step.queries),
                                                 f'đọc lại {step.reads} cuộc' if step.reads else '') if part)
        return events + self._finish(step, label, state='failed' if failed else 'done', detail=detail, chats=chats)

    def github(self, text: str, live: bool) -> str:
        """Gom các lần đọc GitHub liền nhau thành một bước, như danh sách cũ ("GitHub · 11 mục đã đọc")."""
        step = self._live('github')
        events = ''
        if step is None:
            self.github_read = self.github_failed = 0
            step, events = self._begin('github', 'Đang đọc GitHub…')
            if step is None:
                return events
        if not live:
            if text.startswith('Đã đọc GitHub'):
                self.github_read += 1
            else:
                self.github_failed += 1
                issue = _clip(text, MAX_PROBLEM_CHARS)
                if issue not in step.problems and len(step.problems) < MAX_PROBLEMS:
                    step.problems.append(issue)
        parts = [f'{self.github_read} mục đã đọc'] + ([f'{self.github_failed} mục chưa đọc được'] if self.github_failed else [])
        step.label = ('Đang đọc GitHub' if live else 'Đọc GitHub') + ' · ' + ' · '.join(parts)
        return events + self._event(step)

    def search(self, status: str) -> str:
        """Các lần tra web liền nhau (chỉ cách nhau lúc suy nghĩ) gom một dòng, như đọc GitHub: Grok hay tra 5–6 lần
        liền, và mỗi lần một dòng "Đã tìm trên web" thì danh sách dài mà không nói thêm gì (6/10/2026)."""
        step = self._live('search')
        if status == 'failed':
            step = step or next((item for item in reversed(self.steps) if item.kind == 'search'), None)
            label = 'Tìm trên web · lượt bổ sung lỗi'
            if step is None:
                return self._begin('search', label, state='failed')[1]
            step.state, step.end, step.label = 'failed', self.now(), label
            step.problems.append('Lượt tìm bổ sung bị lỗi; tổng hợp từ kết quả đã lấy được.')
            return self._event(step)
        if status == 'completed':
            if step is None:
                return ''
            return self._finish(step, 'Đã tìm trên web' + (f' · {self.searches} lần' if self.searches > 1 else ''))
        if step:
            return ''
        last = next((item for item in reversed(self.steps) if item.kind != 'think'), None)
        if last is not None and last.kind == 'search':
            self.searches += 1
            last.state, last.end, last.label = 'live', None, f'Đang tìm trên web · lần {self.searches}…'
            last.calls = last.calls + self._take_calls()
            return self._event(last)
        self.searches = 1
        return self._begin('search', 'Đang tìm trên web…', calls=self._take_calls())[1]

    def page(self, status: str) -> str:
        """Claude mở link có trong hội thoại (web_fetch). Bước riêng, không gom vào "Đã tìm trên web": ngày 11/10/2026
        chủ web thấy Haiku đọc trang mà nhật ký ghi là tìm web. Các lần đọc liền nhau gom một dòng như tra web."""
        step = self._live('page')
        if status == 'fetching':
            if step:
                return ''
            last = next((item for item in reversed(self.steps) if item.kind != 'think'), None)
            if last is not None and last.kind == 'page':
                last.state, last.end, last.label = 'live', None, 'Đang đọc trang…'
                last.calls = last.calls + self._take_calls()
                return self._event(last)
            self.pages_read = self.pages_failed = 0
            return self._begin('page', 'Đang đọc trang…', calls=self._take_calls())[1]
        if step is None:
            return ''
        if status == 'fetched':
            self.pages_read += 1
        else:
            self.pages_failed += 1
            problem = 'Trang chặn truy cập hoặc cần JavaScript; Peto trả lời tiếp từ phần đã có.'
            if problem not in step.problems:
                step.problems.append(problem)
        return self._finish(step, self._page_label(), state='done' if self.pages_read else 'failed')

    def _page_label(self) -> str:
        if not self.pages_read:
            return 'Không đọc được trang' if self.pages_failed <= 1 else f'Không đọc được {self.pages_failed} trang'
        label = 'Đã đọc trang' if self.pages_read == 1 else f'Đã đọc {self.pages_read} trang'
        return label + (f' · {self.pages_failed} trang không đọc được' if self.pages_failed else '')

    def code(self, status: str, info: dict | None = None) -> str:
        """Peto chạy mã trong sandbox của xAI (thí điểm 21/10/2026): ``running`` mở bước, ``done`` ghi mã, chữ in ra và
        mã thoát. Mỗi lần chạy một bước riêng; mã lỗi, hết giờ hay thoát khác 0 là bước lỗi, Peto không coi là kết quả."""
        step = self._live('code')
        if status == 'running':
            return '' if step else self._begin('code', 'Đang chạy mã…')[1]
        events = ''
        if step is None:
            step, events = self._begin('code', 'Đang chạy mã…')
            if step is None:
                return events
        info = info or {}
        code = _keep(info.get('code'), min(MAX_CODE_CHARS, MAX_TOTAL_CODE - self.code_chars))
        self.code_chars += len(code)
        printed = str(info.get('stdout') or '').rstrip()
        if str(info.get('stderr') or '').strip():
            printed += ('\n' if printed else '') + '[stderr]\n' + str(info['stderr']).rstrip()
        output = _keep(printed, min(MAX_CODE_CHARS, MAX_TOTAL_CODE - self.code_chars))
        self.code_chars += len(output)
        exit_code, timed_out = info.get('exit_code'), info.get('timed_out') is True
        failed = timed_out or info.get('status') not in (None, 'completed') or exit_code not in (None, 0)
        lines = len(str(info.get('code') or '').splitlines())
        detail = ' · '.join(part for part in (
            'Python', f'{lines} dòng' if lines else '', f'mã thoát {exit_code}' if exit_code not in (None, 0) else '',
            f'{info["images"]} hình không hiển thị' if info.get('images') else '') if part)
        label = 'Mã chạy quá thời gian' if timed_out else 'Mã chạy lỗi' if failed else 'Đã chạy mã'
        return events + self._finish(step, label, state='failed' if failed else 'done', detail=detail, code=code,
                                     output=output)

    def sources(self, count: int) -> str:
        step = next((item for item in reversed(self.steps) if item.kind == 'search'), None)
        detail = f'{count} nguồn' if count else ''
        if step is None or step.detail == detail:
            return ''
        step.detail = detail
        return self._event(step)

    # ---------- cuối lượt ----------

    def source_activity(self, info: dict | None) -> str:
        """Display-only native search calls; separate from the compact timeline and model context."""
        web = self.web.update(info)
        return (sse({'type': 'source_activity', 'web': web}) if web else '') + self._link_call(info)

    def _take_calls(self) -> list[str]:
        calls, self.waiting_calls = self.waiting_calls, []
        return calls

    def _link_call(self, info: dict | None) -> str:
        """Gắn một lần gọi mới vào bước của nó. Claude báo lần gọi ngay trước khi bước mở (chờ bước tới); Grok và GPT báo
        lúc đã xong, có thể sau khi bước đóng. Grok mở trang ngay trong bước tìm web nên không có bước "page" riêng."""
        call = info.get('call') if isinstance(info, dict) else None
        ident = call.get('id') if isinstance(call, dict) else None
        if not isinstance(ident, str) or ident in self.linked_calls or not self.web.has_call(ident):
            return ''
        kind, other = ('page', 'search') if call.get('kind') == 'page' else ('search', 'page')
        self.linked_calls.add(ident)
        step = self._live(kind)
        if step is None and call.get('state') == 'live':
            self.waiting_calls.append(ident)
            return ''
        step = step or self._live(other) or next(
            (item for wanted in (kind, other) for item in reversed(self.steps) if item.kind == wanted), None)
        if step is None:
            self.waiting_calls.append(ident)
            return ''
        step.calls = [*step.calls, ident]
        return self._event(step)

    def snapshot(self) -> dict:
        """Checkpoint không đóng bước đang chạy và không thay đổi nhật ký của luồng SSE."""
        data = {'ms': self.now(), 'steps': [step.public() for step in self.steps], 'complete': False}
        if web := self.web.snapshot():
            data['web'] = web
        return data

    def close(self, complete: bool) -> dict:
        """Kết thúc các bước còn dở (xong, hoặc dừng nếu lượt hỏng/bị ngắt) và trả nhật ký để lưu cùng tin nhắn."""
        end = self.now()
        for step in self.steps:
            if step.state == 'live':
                step.state = 'done' if complete else 'stopped'
                step.end = end
                if step.state == 'done':
                    step.label = 'Đã suy nghĩ' if step.kind == 'think' else \
                        'Đã tìm trên web' + (f' · {self.searches} lần' if self.searches > 1 else '') \
                        if step.kind == 'search' else self._page_label() \
                        if step.kind == 'page' and (self.pages_read or self.pages_failed) else _done_label(step.label)
        # Giữ thứ tự tới (provider báo câu dẫn trước lệnh công cụ), đúng như trình duyệt đã vẽ trong lúc chạy.
        kept = [step for step in self.steps if not (
            step.kind == 'think' and not step.summary and step.state == 'done'
            and (step.end or 0) - step.start < SHORT_THOUGHT_MS)]
        data = {'ms': end, 'steps': [step.public() for step in kept], 'complete': complete}
        if web := self.web.close(complete):
            data['web'] = web
        return data
