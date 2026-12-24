"""Nhắc Peto Agent khi mức dùng sắp hết: lúc nào nhắc, đặt ở đâu, và lịch sử giữ nguyên ở các bước sau."""
import time

import pytest

from ai.agent import AgentEvent
from ai.claude import prefix_digest, build_messages
from conftest import TEST_OWNER
from core import config
from features.agent import gateway, usage_notice
from features.usage import grok_pool, limits
from prompts.usage import usage_notice as notice_text
from test_agent_gateway import bearer, clear_pending_codes, signed_in  # noqa: F401
from test_usage_limits import DAY, HOUR, clean, grok, spend  # noqa: F401


@pytest.fixture(autouse=True)
def forget():
    usage_notice._placed.clear()
    yield
    usage_notice._placed.clear()


def user(text):
    return {"role": "user", "content": [{"type": "input_text", "text": text}]}


def call(call_id):
    return {"type": "function_call", "call_id": call_id, "name": "read", "arguments": "{}"}


def result(call_id, output="ok"):
    return {"type": "function_call_output", "call_id": call_id, "output": output}


def near(scope="session", resets_at=2_000_000_000.0, percent=92.0, steps=3):
    return limits.Near(scope, resets_at, percent, steps)


def notices(items):
    return [index for index, item in enumerate(items) if "Usage notice" in str(item.get("content"))]


async def test_near_follows_the_price_of_recent_steps(clean):
    now = time.time()
    # Phiên 0,30 USD (30% của 1 USD), mỗi bước 0,02 USD.
    for index in range(6):
        await spend(TEST_OWNER, 0.02, now - 600 + index, surface='agent')
    assert await limits.gate(TEST_OWNER, xai=True) == (None, None)          # còn 9 bước
    await spend(TEST_OWNER, 0.021, now - 60, surface='agent')
    block, warning = await limits.gate(TEST_OWNER, xai=True)
    assert block is None
    assert (warning.scope, warning.steps) == ('session', 7) and warning.percent == pytest.approx(47.0)
    assert warning.resets_at == pytest.approx(now - 600 + 5 * HOUR)
    await spend(TEST_OWNER, 0.2, now - 30, surface='agent')
    block, warning = await limits.gate(TEST_OWNER, xai=True)
    assert block.scope == 'session' and warning is None


async def test_cheap_steps_are_not_stopped_early(clean):
    now = time.time()
    await spend(TEST_OWNER, 0.275, now - 600)
    await spend(TEST_OWNER, 0.001, now - 60, surface='agent')
    assert await limits.gate(TEST_OWNER, xai=True) == (None, None)          # 92% nhưng vẫn đủ hơn 20 bước


async def test_percent_decides_when_no_step_has_a_price(clean):
    now = time.time()
    await spend(TEST_OWNER, 0.26, now - 600)
    assert (await limits.gate(TEST_OWNER, xai=True))[1] is None
    await spend(TEST_OWNER, 0.02, now - 60)
    warning = (await limits.gate(TEST_OWNER, xai=True))[1]
    assert warning.scope == 'session' and warning.steps is None


async def test_the_smaller_of_two_limits_is_named(clean):
    now = time.time()
    for days in (4, 3, 2):
        await spend(TEST_OWNER, 0.3, now - days * DAY)
    await spend(TEST_OWNER, 0.02, now - 60, surface='agent')
    assert (await limits.gate(TEST_OWNER, xai=True))[1].scope == 'week'


async def test_the_owner_is_told_only_when_grok_itself_runs_out(clean, grok, monkeypatch):
    now = time.time()
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    await spend(TEST_OWNER, 5, now - HOUR, surface='agent')
    grok['pool'] = grok_pool.Pool(percent=98.0, resets_at=now + DAY)
    grok_pool.clear()
    assert await limits.gate(TEST_OWNER, xai=True) == (None, None)
    grok['pool'] = grok_pool.Pool(percent=99.0, resets_at=now + DAY)
    grok_pool.clear()
    assert await limits.gate(TEST_OWNER, xai=False) == (None, None)         # Luna, Haiku không dùng hạn mức Grok
    block, warning = await limits.gate(TEST_OWNER, xai=True)
    assert block is None and warning == limits.Near('global', now + DAY, 99.0)


async def test_everyone_else_is_told_before_the_shared_grok_guard(clean, grok):
    grok['pool'] = grok_pool.Pool(percent=89.0, resets_at=time.time() + DAY)
    grok_pool.clear()
    assert (await limits.gate(TEST_OWNER, xai=False))[1].scope == 'global'


def test_only_a_job_in_progress_is_told():
    asked = [user("Sửa giúp mình")]
    assert usage_notice.place("a", asked, near()) == asked
    summary = [*asked, call("c1"), result("c1"), user("Tóm tắt cuộc trò chuyện")]
    assert usage_notice.place("a", summary, near()) == summary
    working = [*asked, call("c1"), result("c1")]
    placed = usage_notice.place("a", working, near())
    assert placed[:-1] == working and notices(placed) == [3]
    assert usage_notice.place("a", working, None) == placed                  # gửi lại bước vừa lỗi: vẫn y như cũ


def test_later_steps_keep_the_history_byte_for_byte_and_are_told_once():
    first = [user("Sửa giúp mình"), call("c1"), result("c1"), call("c2"), result("c2")]
    sent = usage_notice.place("a", first, near(steps=5))
    later = usage_notice.place("a", [*first, call("c3"), result("c3")], near(percent=96.0, steps=2))
    assert later[:len(sent)] == sent and notices(later) == [5]
    # Mức khác sắp hết sau đó thì nhắc thêm; tài khoản khác không thấy lời nhắc của tài khoản này.
    both = usage_notice.place("a", [*first, call("c3"), result("c3")], near("week"))
    assert notices(both) == [5, 8]
    assert notices(usage_notice.place("b", first, None)) == []


def test_claude_can_replay_its_thinking_after_the_notice():
    first = [user("Sửa giúp mình"), call("c1"), result("c1")]
    sent = build_messages(usage_notice.place("a", first, near()), "haiku")
    later = build_messages(usage_notice.place("a", [*first, call("c2"), result("c2")], None), "haiku")
    assert prefix_digest("", [], later[:len(sent)]) == prefix_digest("", [], sent)


def test_memory_is_bounded(monkeypatch):
    monkeypatch.setattr(usage_notice, "MAX_PLACED", 2)
    for index in range(4):
        usage_notice.place("a", [call(f"c{index}"), result(f"c{index}")], near())
    assert list(usage_notice._placed) == [("a", "c2"), ("a", "c3")]


@pytest.mark.parametrize("steps, words", [
    (None, "limit is used. It resets"), (0, "may not cover one more step"), (1, "about 1 more step like"),
    (4, "about 4 more steps like")])
def test_the_notice_says_how_much_is_left(steps, words):
    text = notice_text("week", 91.6, steps=steps, resets="20:00")
    assert words in text and "about 92% of the weekly usage limit" in text and "not written by the user" in text


async def test_the_gateway_puts_the_notice_after_tool_images(anon_client, client, monkeypatch):
    seen = []

    async def model(**kwargs):
        seen.append(kwargs["input_items"])
        yield AgentEvent("done", output=({"type": "message", "role": "assistant",
                                           "content": [{"type": "output_text", "text": "ok"}]},),
                         usage={"input_tokens": 10, "output_tokens": 1})

    async def nearly(owner, *, xai, now=None):
        return None, near()

    monkeypatch.setattr(gateway, "agent_step", model)
    monkeypatch.setattr(limits, "gate", nearly)
    token = await signed_in(anon_client, client)
    image = {"type": "input_image", "image_url": "data:image/png;base64,iVBORw0KGgo="}
    body = {"model": "peto", "stream": True, "input": [
        user("Xem ảnh"), call("c1"), result("c1", [{"type": "input_text", "text": "ảnh"}, image])]}
    assert (await anon_client.post("/api/agent/v1/responses", headers=bearer(token), json=body)).status_code == 200
    kinds = [item.get("type", "message") for item in seen[0]]
    assert kinds == ["message", "function_call", "function_call_output", "message", "message"]
    assert "input_image" in str(seen[0][3]) and notices(seen[0]) == [4]
