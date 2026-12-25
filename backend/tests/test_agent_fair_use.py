"""Peto Agent chia suất theo tài khoản, trả suất ngay khi ứng dụng bỏ đi, và lần gọi bị dở vẫn vào sổ mức dùng
(25/12/2026). Không gọi AI thật."""
import asyncio
import json
import time
from types import SimpleNamespace

import pytest
from starlette.datastructures import Headers

from ai.agent import AgentEvent, _known_usage
from ai.base import ProviderError
from core import config, usage_events
from core.rate_limit import FairAdmission
from features.agent import api, gateway, partial_usage
from features.usage import limits
from test_agent_gateway import bearer, clear_pending_codes, signed_in  # noqa: F401
from test_usage_limits import clean  # noqa: F401

DONE = AgentEvent("done", output=({"type": "message", "role": "assistant",
                                   "content": [{"type": "output_text", "text": "ok"}]},),
                  usage={"input_tokens": 10, "output_tokens": 1})
BODY = {"model": "peto", "stream": True, "instructions": "Bạn là Peto.",
        "input": [{"role": "user", "content": [{"type": "input_text", "text": "Sửa giúp mình"}]}]}
URL = "/api/agent/v1/responses"


@pytest.fixture
def ledger():
    """Bật ghi sổ; trả hàm đọc các dòng đang chờ ghi."""
    usage_events.enable()
    yield lambda: [dict(zip(usage_events.LEDGER_COLUMNS, row)) for row in usage_events._ledger]
    usage_events.disable()


def gate(monkeypatch, **changes):
    found = FairAdmission(**{"max_concurrent": 1, "per_owner": 1, "max_queue": 8, "owner_queue": 1,
                             "queue_timeout": 5, "retry_after": 4, **changes})
    for module in (gateway, api):
        monkeypatch.setattr(module, "admission", found)
    monkeypatch.setattr(gateway, "search_admission", found)
    return found


class Model:
    """Model giả: báo khi được gọi, viết ``text`` rồi chờ ``go``."""

    def __init__(self, text="", error=None):
        self.text, self.error = text, error
        self.go, self.called, self.calls, self.closed = asyncio.Event(), asyncio.Event(), 0, 0

    async def __call__(self, **kwargs):
        self.calls += 1
        self.called.set()
        try:
            if self.text:
                yield AgentEvent("delta", self.text)
            if self.error:
                raise self.error
            await self.go.wait()
            yield DONE
        finally:
            self.closed += 1


class Gone:
    """Yêu cầu HTTP tối thiểu mà ứng dụng có thể ngắt kết nối bất cứ lúc nào."""

    def __init__(self, body, token):
        self.gone = False
        self.headers = Headers(bearer(token))
        self.body = json.dumps(body).encode()

    async def stream(self):
        yield self.body

    async def is_disconnected(self):
        return self.gone


async def owner_of(token):
    return (await gateway._device(Gone({}, token)))["owner"]


@pytest.fixture
def quick(monkeypatch):
    monkeypatch.setattr(gateway, "DISCONNECT_POLL_SECONDS", .02)


async def test_busy_answers_before_the_stream_opens(anon_client, client, monkeypatch, quick):
    monkeypatch.setattr(gateway, "FIRST_EVENT_SECONDS", .05)
    model = Model()
    monkeypatch.setattr(gateway, "agent_step", model)
    gate(monkeypatch, queue_timeout=.4)
    headers = bearer(await signed_in(anon_client, client))
    first = asyncio.create_task(anon_client.post(URL, headers=headers, json=BODY))
    await model.called.wait()
    waiting = asyncio.create_task(anon_client.post(URL, headers=headers, json=BODY))
    await asyncio.sleep(.1)
    full = await anon_client.post(URL, headers=headers, json=BODY)
    assert full.status_code == 429 and full.json()["error"]["code"] == "rate_limit_exceeded"
    # Ứng dụng bỏ cuộc luôn khi bị bảo chờ quá 10 giây.
    assert 0 < float(full.headers["retry-after"]) < 10 and full.headers["x-should-retry"] == "true"
    # Chờ suất lâu hơn FIRST_EVENT_SECONDS mà vẫn trả mã HTTP, không phải lỗi giữa stream.
    late = await waiting
    assert late.status_code == 503 and late.headers["x-should-retry"] == "true"
    model.go.set()
    assert (await first).status_code == 200 and model.calls == 1


async def test_the_limit_is_checked_again_after_waiting(anon_client, client, monkeypatch, quick):
    model = Model()
    monkeypatch.setattr(gateway, "agent_step", model)
    found = gate(monkeypatch)
    seen = []

    async def spent(owner, *, xai, now=None):
        seen.append(owner)
        block = limits.Block("session", time.time() + 900, "Bạn đã dùng hết mức của phiên.") if len(seen) > 2 else None
        return block, None

    monkeypatch.setattr(limits, "gate", spent)
    headers = bearer(await signed_in(anon_client, client))
    first = asyncio.create_task(anon_client.post(URL, headers=headers, json=BODY))
    await model.called.wait()
    waiting = asyncio.create_task(anon_client.post(URL, headers=headers, json=BODY))
    await asyncio.sleep(.1)
    model.go.set()
    assert (await first).status_code == 200
    late = await waiting
    assert late.status_code == 429 and late.json()["error"]["code"] == "usage_session"
    assert late.headers["x-should-retry"] == "false" and model.calls == 1 and len(seen) == 3
    assert not found._running


@pytest.mark.parametrize("last", [("event", AgentEvent("delta", "chào")), ("end", None),
                                  ("error", gateway.GatewayError(502, "hỏng"))], ids=lambda item: item[0])
async def test_an_event_that_lands_at_the_deadline_is_not_lost(monkeypatch, last):
    """Sự kiện tới đúng lúc cổng đang hỏi ứng dụng còn đó không, ở mốc hết giờ. Mất sự kiện cuối thì stream ping mãi."""
    monkeypatch.setattr(gateway, "FIRST_EVENT_SECONDS", .02)
    monkeypatch.setattr(gateway, "DISCONNECT_POLL_SECONDS", 1)
    queue = asyncio.Queue()
    queue.put_nowait(("running", None))

    class Busy:
        async def is_disconnected(self):
            queue.put_nowait(last)
            await asyncio.sleep(.03)
            return False

    assert await asyncio.wait_for(gateway._first(Busy(), queue), 1) is last
    assert queue.empty()


@pytest.mark.parametrize("queued", [False, True])
async def test_stopping_before_any_text_frees_the_slot(anon_client, client, monkeypatch, quick, ledger, queued):
    model = Model()
    monkeypatch.setattr(gateway, "agent_step", model)
    found = gate(monkeypatch)
    token = await signed_in(anon_client, client)
    if queued:
        found._running["google:khac"] = 1
    request = Gone(BODY, token)
    task = asyncio.create_task(gateway.create_response(request))
    async with asyncio.timeout(5):
        while not (found._line if queued else model.calls):
            await asyncio.sleep(.01)
    assert model.calls == (0 if queued else 1)
    request.gone = True
    response = await asyncio.wait_for(task, 1)
    assert response.status_code == 499 and not found._line and found._running[f"agent:{await owner_of(token)}"] == 0
    if queued:
        assert ledger() == []                       # chưa tới lượt thì chưa tốn gì
    else:
        row, = ledger()
        assert model.closed == 1 and row["estimated"] == 1 and row["input_tokens"] > 0 and row["output_tokens"] == 0


async def test_an_abandoned_search_stops_and_is_charged(anon_client, client, monkeypatch, quick, ledger):
    ended = asyncio.Event()

    async def lookup(*_):
        try:
            await asyncio.sleep(30)
        finally:
            ended.set()

    monkeypatch.setattr(gateway, "web_lookup", lookup)
    found = gate(monkeypatch)
    request = Gone({"query": "giá vàng"}, await signed_in(anon_client, client))
    task = asyncio.create_task(gateway.search(request))
    await asyncio.sleep(.1)
    request.gone = True
    assert (await asyncio.wait_for(task, 1)).status_code == 499
    row, = ledger()
    assert ended.is_set() and not found._running and row["cost_ticks"] == gateway.SEARCH_COST_TICKS


async def test_searches_do_not_take_model_slots():
    assert gateway.search_admission is not gateway.admission and gateway.admission is api.admission


@pytest.mark.parametrize("surface", ["gateway", "step"])
@pytest.mark.parametrize("text, usage, expected", [
    ("", None, None),                                                         # hỏng trước khi có chữ: không tính
    ("x" * 400, None, (1, 100)),                                              # đứt giữa chừng: ước lượng
    ("x" * 400, {"input_tokens": 900, "output_tokens": 70}, (None, 70)),      # nhà cung cấp vẫn báo số
], ids=["nothing", "estimated", "reported"])
async def test_a_broken_call_is_charged_once(anon_client, client, monkeypatch, ledger, surface, text, usage, expected):
    model = Model(text, ProviderError("hỏng", usage=usage))
    monkeypatch.setattr(gateway, "agent_step", model)
    monkeypatch.setattr(api, "agent_step", model)
    token = await signed_in(anon_client, client)
    if surface == "gateway":
        await anon_client.post(URL, headers=bearer(token), json=BODY)
    else:
        await anon_client.post("/api/agent/step", headers=bearer(token), json={"input": BODY["input"]})
    assert model.calls == 1
    rows = ledger()
    if expected is None:
        assert rows == []
        return
    row, = rows
    assert (row["estimated"], row["output_tokens"], row["owner"]) == (*expected, await owner_of(token))


def test_estimate_counts_earlier_history_as_cached():
    asked = {"role": "user", "content": [{"type": "input_text", "text": "a" * 4000}]}
    called = [{"type": "reasoning", "summary": []},
              {"type": "function_call", "call_id": "c", "name": "read", "arguments": "{}"}]
    result = {"type": "function_call_output", "call_id": "c", "output": "b" * 4000}
    first = partial_usage.tokens("chỉ dẫn", [], [asked], 0)
    assert first["cached_tokens"] == 0 and 1000 < first["input_tokens"] < 1100
    later = partial_usage.tokens("chỉ dẫn", [], [asked, *called, result], 10)
    assert later["cached_tokens"] == first["input_tokens"] and later["output_tokens"] == 3
    assert later["input_tokens"] > later["cached_tokens"] + 1000


def test_the_copy_kept_for_claude_is_not_counted_twice():
    plain = [{"role": "user", "content": [{"type": "input_text", "text": "a" * 4000}]},
             {"type": "reasoning", "summary": []},
             {"role": "assistant", "content": [{"type": "output_text", "text": "b" * 4000}]},
             {"role": "user", "content": [{"type": "input_text", "text": "tiếp"}]}]
    copy = [{"type": "thinking", "thinking": "c" * 2000, "signature": "d" * 8000}, {"type": "text", "text": "b" * 4000}]
    claude = [dict(item) for item in plain]
    claude[1].update(anthropic_content=copy, anthropic_output_count=1)
    assert partial_usage.tokens("chỉ dẫn", [], claude, 40) == partial_usage.tokens("chỉ dẫn", [], plain, 40)
    assert claude[1]["anthropic_content"] is copy       # yêu cầu gửi đi giữ nguyên


def test_a_truncated_call_keeps_the_reported_tokens():
    usage = SimpleNamespace(input_tokens=5, output_tokens=7, cost_in_usd_ticks=9)
    assert _known_usage(SimpleNamespace(usage=usage)) == {"input_tokens": 5, "output_tokens": 7, "cost_ticks": 9}
    assert _known_usage(None) is None and _known_usage(SimpleNamespace()) is None


@pytest.mark.parametrize("rates", [{}, {"gpt-6-luna": {"input": 1, "cached_input": 1, "output": 1}}])
def test_missing_prices_use_the_fallback(rates):
    def cost(slug, service="openai", **extra):
        return limits.row_cost({"slug": slug, "service": service, "input_tokens": 1_000_000, "output_tokens": 0, **extra}, rates)

    assert cost("gpt-6-luna") == (1 if rates else pytest.approx(.2))
    assert cost("model-la") == pytest.approx(4)
    assert cost("grok-4.7", "xai") == pytest.approx(1.5)
    assert cost("grok-4.7", "xai", cost_ticks=5) == 5 / 1e10
    assert cost("byok/x", "byok") is None


def test_pictures_have_a_price_by_default():
    assert config.USAGE_IMAGE_USD > 0
