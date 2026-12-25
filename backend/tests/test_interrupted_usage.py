"""Lượt Chat, Nghiên cứu sâu và Companion bị ngắt vẫn vào mức dùng (25/12/2026). Không gọi AI thật."""
import asyncio
import uuid
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from ai.agent import AgentEvent
from ai.base import ChatMessage, ProviderError, billed_searches
from conftest import TEST_OWNER
from core import config
from features.agent import api as agent_api
from features.chat import service as chat_service, turn_control
from features.companion import airi_gateway, airi_request
from features.usage import limits
import storage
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


@pytest.mark.parametrize("service, slug, price", [("xai", "grok-4.7", .005), ("openai", "gpt-6-luna", .01),
                                                  ("anthropic", "claude-haiku-5-5", .01), ("byok", "byok/x", 0)])
def test_only_marked_searches_are_priced(service, slug, price):
    """Dòng ghi trước ngày 25/12/2026 chỉ có search_calls, bị đếm dồn qua các vòng, nên không được tính lại."""
    rates = {slug: {"input": 1, "cached_input": 1, "output": 1}}
    old = {"service": service, "slug": slug, "input_tokens": 1000, "output_tokens": 0, "search_calls": 4}
    plain = limits.row_cost(old, rates)
    assert plain == pytest.approx(.001)
    assert limits.row_cost({**old, "billed_searches": 4}, rates) == pytest.approx(plain + 4 * price)


def test_only_real_searches_are_billed():
    items = [vars(searched(1)), vars(searched(1)), vars(searched(2, action=None)), vars(searched(3, status="failed")),
             *(vars(searched(kind, action={"type": kind})) for kind in ("open_page", "find_in_page", "fetch")),
             {"type": "message", "id": "m"}]
    assert billed_searches(items) == 2


@pytest.mark.parametrize("ticks, billed", [(None, 2), (300_000_000, None)], ids=["luna-haiku", "grok"])
async def test_a_finished_chat_call_pays_for_its_searches(monkeypatch, recorder, ticks, billed):
    """Grok đã gồm tra web trong số tiền xAI báo thì không cộng nữa."""
    await reset()
    items = [searched(1), searched(2), searched(3, action={"type": "open_page"})]
    usage = {"input_tokens": 900, "output_tokens": 20, **({"cost_in_usd_ticks": ticks} if ticks else {})}
    provider, _ = fake_provider(monkeypatch, [FakeStream([text("Xong"), finished(*items, **usage)])])
    with recorder.account(TEST_OWNER, "chat"):
        async for _ in provider.stream(system_prompt="Peto", messages=[ChatMessage("user", "Tra giúp")]):
            pass
    await recorder.flush()
    row, = await ledger()
    assert row["search_calls"] == 3 and row["billed_searches"] == billed and row["estimated"] is None
    without = limits.row_cost({**row, "billed_searches": None}, {})
    assert limits.row_cost(row, {}) == pytest.approx(without + (.01 if billed else 0))


async def test_an_older_ledger_keeps_its_rows_unpriced(recorder):
    await reset()
    async with recorder.connect() as conn:
        await conn.execute("ALTER TABLE usage_ledger DROP COLUMN billed_searches")
        await conn.execute("INSERT INTO usage_ledger (owner, at, surface, service, slug, input_tokens, output_tokens, search_calls)"
                           " VALUES (?, strftime('%s', 'now'), 'chat', 'openai', 'gpt-6-luna', 1000, 0, 12)", (TEST_OWNER,))
        await conn.commit()
    await storage.init_db()
    row, = await ledger()
    assert row["billed_searches"] is None and limits.row_cost(row, {}) == pytest.approx(.0001)


async def test_the_older_cli_pays_for_its_searches(client, anon_client, monkeypatch, recorder):
    from test_agent_gateway import bearer, signed_in

    async def answer(**_):
        yield AgentEvent("done", output=(vars(searched(1)), vars(searched(2))), usage={"input_tokens": 10, "output_tokens": 5})

    monkeypatch.setattr(agent_api, "agent_step", answer)
    token = await signed_in(anon_client, client)
    sent = await anon_client.post("/api/agent/step", headers=bearer(token), json={
        "input": [{"role": "user", "content": "Tra giúp"}], "context": {}})
    assert sent.status_code == 200, sent.text
    await recorder.flush()
    async with recorder.connect() as conn:
        found = await (await conn.execute("SELECT billed_searches FROM usage_ledger WHERE surface='agent' ORDER BY id DESC LIMIT 1")).fetchone()
    assert found[0] == 2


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
    assert row["estimated"] == 1 and row["search_calls"] == row["billed_searches"] == 2 and row["input_tokens"] > 2000 and row["output_tokens"] > 0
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
