"""Lượt Chat, Nghiên cứu sâu và Companion bị ngắt vẫn vào mức dùng (25/12/2026). Không gọi AI thật."""
import asyncio
import uuid
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from ai.agent import AgentEvent
from ai.base import ChatMessage, ProviderError
from conftest import TEST_OWNER
from core import config
from features.chat import service as chat_service, turn_control
from features.companion import airi_gateway, airi_request
from features.usage import limits
from test_clock_tools import FakeStream, Item, call, fake_provider, fixed_clock  # noqa: F401
from test_usage_ledger import ledger, recorder, reset, tidy  # noqa: F401

QUESTION = "Kể một câu chuyện dài. " * 200


def event(kind, **values):
    return SimpleNamespace(type=kind, **values)


def text(value):
    return event("response.output_text.delta", delta=value)


class Hanging(FakeStream):
    """Phát các sự kiện rồi treo như model đang viết dở."""

    def __init__(self, *events):
        super().__init__(events)
        self.waiting = asyncio.Event()

    async def __aiter__(self):
        for item in self.events:
            yield item
        self.waiting.set()
        await asyncio.Event().wait()


async def cut(usage, provider, stream, *, stopped=False, seconds=None, tools_enabled=True):
    """Chạy một lần gọi rồi ngắt: người dùng bấm dừng, hết giờ (``seconds``) hoặc máy chủ tắt."""
    bound = {}

    async def run():
        with usage.account(TEST_OWNER, "chat") as found:
            bound["usage"] = found
            async with asyncio.timeout(seconds) if seconds else nullcontext():
                async for _ in provider.stream(system_prompt="Peto", messages=[ChatMessage("user", QUESTION)],
                                               tools_enabled=tools_enabled):
                    pass

    task = asyncio.create_task(run())
    await asyncio.wait_for(stream.waiting.wait(), 5)
    if stopped:
        usage.mark_stopped(bound["usage"])
    if not seconds:
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    await usage.flush()
    return await ledger()


@pytest.mark.parametrize("seen", [True, False], ids=["with-text", "silent"])
@pytest.mark.parametrize("how, silent_counts", [({"stopped": True}, True), ({"seconds": .05}, False), ({}, False)],
                         ids=["user", "timeout", "shutdown"])
async def test_a_cut_chat_call_is_charged_by_reason(monkeypatch, recorder, how, silent_counts, seen):
    await reset()
    stream = Hanging(*([text("Ngày xưa ")] if seen else []))
    provider, _ = fake_provider(monkeypatch, [stream])
    row, = await cut(recorder, provider, stream, **how)      # đúng một dòng cho mỗi lần gọi
    if seen or silent_counts:
        assert row["estimated"] == 1 and row["input_tokens"] > 1000 and row["surface"] == "chat"
        assert row["output_tokens"] == (3 if seen else 0)
        state = await limits.account(TEST_OWNER)
        assert state.spent(state.week_rows) > 0
    else:
        assert row["estimated"] is None and row["input_tokens"] is None
    async with recorder.connect() as db:
        kept = await (await db.execute("SELECT input_tokens, complete FROM usage_events ORDER BY id DESC LIMIT 1")).fetchone()
    assert tuple(kept) == (None, 0)                          # trang Quản trị không nhận số ước lượng


async def test_side_calls_and_own_keys_are_never_charged(monkeypatch, recorder):
    await reset()
    stream = Hanging(text("Tiêu đề"))
    provider, _ = fake_provider(monkeypatch, [stream])
    row, = await cut(recorder, provider, stream, stopped=True, tools_enabled=False)
    assert row["estimated"] is None and row["input_tokens"] is None
    await reset()
    stream = Hanging(text("Chào"))
    provider, _ = fake_provider(monkeypatch, [stream])
    monkeypatch.setattr(provider, "usage_service", "byok", raising=False)
    row, = await cut(recorder, provider, stream, stopped=True)
    assert row["service"] == "byok" and row["estimated"] is None and row["input_tokens"] is None


def searched(number, **values):
    return Item(**{"type": "web_search_call", "id": f"ws{number}", "status": "completed",
                   "action": {"type": "search", "query": "x"}, **values})


def finished(*items, **usage):
    return event("response.completed", response=SimpleNamespace(status="completed", output=list(items), usage=Item(**usage)))


async def test_each_call_reports_only_its_own_searches(monkeypatch, recorder, fixed_clock):
    """Vòng một tra sáu lần rồi gọi công cụ, vòng hai bị ngắt và không tra: sổ phải có sáu lượt, không phải mười hai."""
    await reset()
    tool, items = call(), [searched(number) for number in range(6)]
    first = FakeStream([*[event("response.output_item.done", item=item) for item in items],
                        event("response.output_item.done", item=tool),
                        finished(*items, tool, input_tokens=900, output_tokens=20, cost_in_usd_ticks=400_000_000)])
    second = Hanging(text("Bây giờ"))
    provider, requests = fake_provider(monkeypatch, [first, second])
    before = await counted(recorder)
    rows = await cut(recorder, provider, second, stopped=True)
    assert len(requests) == 2 and [row["search_calls"] for row in rows] == [6, 0]
    assert rows[0]["cost_ticks"] == 400_000_000 and rows[1]["estimated"] == 1
    assert await counted(recorder) - before == 6        # trang Quản trị cộng cột này
    alone = {**rows[1], "search_calls": 0}
    assert limits.row_cost(rows[1], {}) == limits.row_cost(alone, {})


async def counted(usage):
    async with usage.connect() as db:
        return (await (await db.execute("SELECT COALESCE(SUM(search_calls), 0) FROM usage_events")).fetchone())[0]


@pytest.mark.parametrize("kind", ["response.incomplete", "response.failed"])
async def test_tokens_the_provider_reports_win_over_the_estimate(monkeypatch, recorder, kind):
    await reset()
    usage = {"input_tokens": 70, "output_tokens": 9, "cost_in_usd_ticks": 5}
    reported = SimpleNamespace(**usage, model_dump=lambda **_: usage)
    provider, _ = fake_provider(monkeypatch, [FakeStream([text("Đang"), event(kind, response=SimpleNamespace(usage=reported))])])
    with recorder.account(TEST_OWNER, "chat"), pytest.raises(ProviderError):
        async for _ in provider.stream(system_prompt="Peto", messages=[ChatMessage("user", QUESTION)]):
            pass
    await recorder.flush()
    row, = await ledger()
    assert (row["input_tokens"], row["output_tokens"], row["cost_ticks"], row["estimated"]) == (70, 9, 5, None)


async def test_the_stop_button_reaches_the_model_call(client, monkeypatch, recorder):
    await reset()
    stream = Hanging()
    provider, _ = fake_provider(monkeypatch, [stream])
    monkeypatch.setattr(chat_service, "get_provider", lambda model="peto": provider)
    request_id = str(uuid.uuid4())
    turn = asyncio.create_task(client.post("/api/chat", json={"message": QUESTION, "web_search": "off",
                                                              "request_id": request_id}))
    await asyncio.wait_for(stream.waiting.wait(), 10)
    assert (await client.post("/api/chat/stop", json={"request_id": request_id})).json()["stopped"] is True
    await turn
    await chat_service.wait_detached_turns()
    await recorder.flush()
    row, = [item for item in await ledger() if item["estimated"]]
    assert row["input_tokens"] > 1000 and row["output_tokens"] == 0 and not turn_control.running


def test_stopping_only_covers_the_calls_inside(recorder):
    assert not recorder.user_stopped()
    with recorder.stopping():
        assert not recorder.user_stopped()       # không có tài khoản thì không có gì để đánh dấu
    with recorder.account(TEST_OWNER, "research"):
        with recorder.stopping():
            assert recorder.user_stopped()
        assert not recorder.user_stopped()


def test_searches_are_priced_only_in_estimated_rows():
    base = {"service": "xai", "slug": "grok-4.7", "input_tokens": 1000, "output_tokens": 0, "search_calls": 4}
    plain = limits.row_cost(base, {})
    assert limits.row_cost({**base, "estimated": 1}, {}) == pytest.approx(plain + .02)
    assert limits.row_cost({**base, "estimated": 1, "cost_ticks": 10_000_000}, {}) == pytest.approx(.001)
    other = {**base, "service": "anthropic", "slug": "claude-haiku-5-5"}
    assert limits.row_cost({**other, "estimated": 1}, {}) == pytest.approx(limits.row_cost(other, {}) + .04)


# --- Companion ------------------------------------------------------------------------------------------------------

async def companion(monkeypatch, recorder, *events, error=None):
    """Một lần gọi qua cổng AIRI bị ngắt sau ``events``; có ``error`` thì hỏng thay vì bị ngắt."""
    await reset()
    waiting = asyncio.Event()

    async def step(**_):
        for item in events:
            yield item
        if error:
            raise error
        waiting.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(airi_gateway, "agent_step", step)
    monkeypatch.setattr(config, "WEB_SEARCH_ENABLED", True)
    parsed = airi_request.parse(b'{"model": "peto", "stream": true, "peto_web_search": true, "messages": '
                                b'[{"role": "user", "content": "' + b"a" * 8000 + b'"}]}')
    task = asyncio.create_task(airi_gateway._pump(asyncio.Queue(), TEST_OWNER, parsed))
    if not error:
        await asyncio.wait_for(waiting.wait(), 5)
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    await recorder.flush()
    return await ledger()


async def test_leaving_companion_is_charged_with_its_searches(monkeypatch, recorder):
    searched = [AgentEvent("search", "searching"), AgentEvent("search", "completed")]
    row, = await companion(monkeypatch, recorder, *searched, *searched, AgentEvent("delta", "Chào bạn"))
    assert row["estimated"] == 1 and row["search_calls"] == 2 and row["input_tokens"] > 2000 and row["output_tokens"] > 0
    row, = await companion(monkeypatch, recorder)
    assert row["estimated"] == 1 and row["output_tokens"] == 0


async def test_a_companion_error_is_charged_only_after_text(monkeypatch, recorder):
    assert await companion(monkeypatch, recorder, error=ProviderError("hỏng")) == []
    row, = await companion(monkeypatch, recorder, AgentEvent("delta", "Chào"), error=ProviderError("hỏng"))
    assert row["estimated"] == 1
    known = ProviderError("chạm giới hạn")
    known.usage = {"input_tokens": 50, "output_tokens": 6}
    row, = await companion(monkeypatch, recorder, AgentEvent("delta", "Chào"), error=known)
    assert (row["input_tokens"], row["output_tokens"], row["estimated"]) == (50, 6, None)
