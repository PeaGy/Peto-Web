"""Chọn model: Peto (xAI) và dòng GPT-6 của OpenAI.

6 Luna cho tài khoản Discord/Google trên web và trong Peto Agent; 6.1 Terra và 6.2 Sol chỉ cho chủ web trong Agent;
bước Agent tính theo giá. Không test nào gọi OpenAI thật: provider giả, hoặc client giả.
"""

from __future__ import annotations

import builtins
from types import SimpleNamespace

import pytest

import ai
from core import config
import storage as db
from features.chat import titles
from features.chat import conversations as conversation_actions
from ai.base import ChatMessage, ProviderError
from ai.mock import MockProvider
from conftest import TEST_OWNER, read_events
from test_agent_api import bearer, connect, events_of, login_as

openai = pytest.importorskip("openai")
httpx2 = pytest.importorskip("httpx2")


def spy_models(monkeypatch) -> list[str]:
    """Model của từng lượt trả lời (bỏ lượt đặt tên hội thoại)."""
    seen: list[str] = []
    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, effort="low", timezone=None, web_search="auto"):
        if titles.TITLE_MARKER not in system_prompt:
            seen.append(self.model)
        async for chunk in original(self, system_prompt=system_prompt, messages=messages, effort=effort,
                                    timezone=timezone, web_search=web_search):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", spy)
    return seen


def keys(models: list[dict]) -> list[str]:
    return [model["key"] for model in models]


async def test_web_offers_luna_to_signed_in_accounts(client, anon_client, monkeypatch):
    me = (await client.get("/api/auth/me")).json()["user"]
    assert me["models"] == [
        {"key": "peto", "label": "Peto", "description": "Mặc định", "efforts": ['low', 'medium', 'high']},
        {"key": "luna", "label": "6 Luna", "description": "Nhanh, của OpenAI", "efforts": ['none', 'low', 'medium', 'high', 'xhigh', 'max']},
        {"key": "haiku", "label": "Haiku 5.5", "description": "Nhanh, của Claude", "efforts": ['low', 'medium', 'high', 'xhigh', 'max']},
    ]
    seen = spy_models(monkeypatch)
    events = await read_events(await client.post("/api/chat", json={"message": "chào", "model": "luna"}))
    assert events[-1]["type"] == "done"
    events = await read_events(await client.post("/api/chat", json={
        "message": "tiếp nhé", "conversation_id": events[0]["conversation_id"]}))
    assert events[-1]["type"] == "done"
    assert seen == ["luna", "peto"], "mỗi tin theo model chọn lúc gửi, đổi giữa chừng được"

    # Tài khoản GitHub đủ quyền như Google (chủ web chốt ngày 6/10/2026, khi bỏ đăng nhập khách).
    from conftest import sign_in
    await sign_in(anon_client)
    assert keys((await anon_client.get("/api/auth/me")).json()["user"]["models"]) == ["peto", "luna", "haiku"]

    for model in ("sol", "terra", "gpt-6-luna", ""):
        assert (await client.post("/api/chat", json={"message": "chào", "model": model})).status_code == 400
    assert (await client.post("/api/chat", json={"message": "chào", "model": "luna", "mode": "companion"})).status_code == 400


async def test_old_roleplay_conversations_never_reach_any_model(client):
    """Chế độ nhập vai bỏ ngày 2026-10-18: hội thoại cũ chỉ còn để xem, lịch sử 18+ không đi tới Grok, GPT hay Claude."""
    conversation_id = await db.create_conversation(TEST_OWNER, persona="roleplay")
    for model in ("peto", "luna"):
        response = await client.post("/api/chat", json={"message": "chào", "conversation_id": conversation_id,
                                                        "model": model})
        assert response.status_code == 409 and response.json()["detail"] == conversation_actions.LEGACY_ROLEPLAY


async def test_openai_models_disappear_without_a_key(client, monkeypatch):
    monkeypatch.setattr(config, "AI_PROVIDER", "xai")
    monkeypatch.setattr(config, "OPENAI_API_KEY", "")
    assert keys((await client.get("/api/auth/me")).json()["user"]["models"]) == ["peto"]
    response = await client.post("/api/chat", json={"message": "chào", "model": "luna"})
    assert response.status_code == 503 and "chưa bật 6 Luna" in response.json()["detail"]


async def test_agent_models_for_accounts_and_owners(anon_client, client, monkeypatch):
    owner = await login_as(client, "discord")
    token = await connect(anon_client, client)
    me = (await anon_client.get("/api/agent/me", headers=bearer(token))).json()
    assert keys(me["models"]) == ["peto", "luna", "haiku"]
    task = {"type": "message", "role": "user", "content": "chào"}

    async def step(model: str, effort: str = "medium"):
        return await anon_client.post("/api/agent/step", headers=bearer(token),
                                      json={"input": [task], "model": model, "effort": effort})

    refused = await step("sol")
    assert refused.status_code == 403 and refused.json()["detail"] == "6.2 Sol chỉ dành cho chủ web."
    assert (await step("gpt")).status_code == 400

    monkeypatch.setattr(config, "OWNER_ACCOUNTS", frozenset({owner}))
    me = (await anon_client.get("/api/agent/me", headers=bearer(token))).json()
    assert keys(me["models"]) == ["peto", "luna", "terra", "sol", "haiku", "sonnet"]
    # Từ 11/12/2026 không còn số bước mỗi lần gọi: model đắt trừ mức dùng theo chi phí thật.
    assert all("step_cost" not in model for model in me["models"])
    for model, effort in (("luna", "medium"), ("terra", "medium"), ("sol", "high")):
        response = await step(model, effort)
        assert response.status_code == 200 and events_of(response)[-1]["type"] == "done"


def test_owner_accounts_accept_bare_discord_ids():
    assert config.parse_owner_accounts(" 123 , google:456,, discord:789") == frozenset(
        {"discord:123", "google:456", "discord:789"})


class FakeStream:
    def __init__(self, events):
        self.events = events

    def __aiter__(self):
        async def run():
            for event in self.events:
                yield event
        return run()

    async def close(self) -> None:
        pass


def completed(text: str):
    output = [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}]
    return [SimpleNamespace(type="response.output_text.delta", delta=text),
            SimpleNamespace(type="response.completed",
                            response=SimpleNamespace(status="completed", output=output, usage=None))]


@pytest.mark.parametrize('effort', ['none', 'low', 'medium', 'high', 'xhigh', 'max'])
async def test_luna_calls_openai_with_its_model_and_key(monkeypatch, effort):
    from ai import gpt

    monkeypatch.setattr(ai, "AI_PROVIDER", "xai")
    monkeypatch.setattr(ai, "_instances", {})
    provider = ai.get_provider("luna")
    assert isinstance(provider, gpt.GPTProvider) and provider.model == "gpt-6-luna"
    assert ai.get_provider("luna") is provider

    with pytest.raises(ProviderError, match="chưa có khóa OpenAI"):
        async for _ in provider.stream(system_prompt="chỉ dẫn", messages=[], web_search="off"):
            pass

    calls: list[dict] = []

    async def create(**kwargs):
        calls.append(kwargs)
        return FakeStream(completed("Chào bạn"))

    monkeypatch.setattr(gpt, "OPENAI_API_KEY", "khoa-thu")
    provider._client = SimpleNamespace(responses=SimpleNamespace(create=create))
    parts = [chunk async for chunk in provider.stream(
        system_prompt="chỉ dẫn", messages=[ChatMessage("user", "chào")], effort=effort, web_search="off")]
    assert [part for part in parts if isinstance(part, str)] == ["Chào bạn"]
    assert calls[0]["model"] == "gpt-6-luna" and calls[0]["max_output_tokens"] == config.OPENAI_MAX_OUTPUT_TOKENS
    # Tóm tắt suy nghĩ cho khối "Đang làm"; mức "Không" thì không có gì để tóm tắt.
    assert calls[0]["reasoning"] == {"effort": effort, **({} if effort == "none" else {"summary": "auto"})}
    assert calls[0]["store"] is False

    request = httpx2.Request("POST", "https://api.openai.com/v1/responses")
    response = httpx2.Response(429, request=request, json={"error": {"message": "quota"}})

    async def exhausted(**kwargs):
        raise openai.RateLimitError("quota", response=response, body=None)

    provider._client = SimpleNamespace(responses=SimpleNamespace(create=exhausted))
    with pytest.raises(ProviderError, match="^6 Luna đang bị OpenAI giới hạn lượt hoặc đã hết hạn mức. Chọn Peto"):
        async for _ in provider.stream(system_prompt="chỉ dẫn", messages=[ChatMessage("user", "chào")],
                                       web_search="off"):
            pass


async def test_luna_answers_without_a_summary_when_openai_refuses_it(monkeypatch):
    """Tổ chức chưa xác minh: OpenAI từ chối cả lần gọi có ``reasoning.summary``. Bỏ phần đó, gọi lại, và thôi xin."""
    from ai import gpt

    monkeypatch.setattr(ai, "AI_PROVIDER", "xai")
    monkeypatch.setattr(ai, "_instances", {})
    monkeypatch.setattr(gpt, "OPENAI_API_KEY", "khoa-thu")
    provider = ai.get_provider("luna")
    calls: list[dict] = []
    message = "Your organization must be verified to generate reasoning summaries."

    async def create(**kwargs):
        calls.append(kwargs["reasoning"])
        if "summary" in kwargs["reasoning"]:
            request = httpx2.Request("POST", "https://api.openai.com/v1/responses")
            raise openai.BadRequestError(message, response=httpx2.Response(400, request=request), body=None)
        return FakeStream(completed("Chào bạn"))

    provider._client = SimpleNamespace(responses=SimpleNamespace(create=create))

    async def turn():
        return [part async for part in provider.stream(system_prompt="", messages=[ChatMessage("user", "chào")],
                                                       web_search="off") if isinstance(part, str)]

    assert await turn() == ["Chào bạn"] and await turn() == ["Chào bạn"]
    assert calls == [{"effort": "low", "summary": "auto"}, {"effort": "low"}, {"effort": "low"}]
    # Lỗi 400 khác không được gọi lại.
    provider.thinking_summary, message = "auto", "Unsupported value"
    calls.clear()
    with pytest.raises(ProviderError):
        await turn()
    assert len(calls) == 1


async def test_summary_parts_are_separate_thoughts(monkeypatch):
    from ai import gpt

    monkeypatch.setattr(ai, "AI_PROVIDER", "xai")
    monkeypatch.setattr(ai, "_instances", {})
    monkeypatch.setattr(gpt, "OPENAI_API_KEY", "khoa-thu")
    provider = ai.get_provider("luna")
    part = SimpleNamespace(type="response.reasoning_summary_part.added")
    words = [SimpleNamespace(type="response.reasoning_summary_text.delta", delta=text) for text in ("**Xem ngày**", "**So bảng**")]

    async def create(**kwargs):
        return FakeStream([part, words[0], part, words[1], *completed("Chào bạn")])

    provider._client = SimpleNamespace(responses=SimpleNamespace(create=create))
    chunks = [chunk async for chunk in provider.stream(system_prompt="", messages=[ChatMessage("user", "chào")], web_search="off")]
    assert "".join(chunk.text for chunk in chunks if getattr(chunk, "kind", "") == "thinking") == "**Xem ngày**\n\n**So bảng**"


async def test_agent_steps_on_terra_go_to_openai(monkeypatch):
    from ai import agent

    calls: list[dict] = []

    async def create(**kwargs):
        calls.append(kwargs)
        return FakeStream(completed("Xong"))

    monkeypatch.setattr(agent, "AI_PROVIDER", "xai")
    monkeypatch.setattr(agent, "OPENAI_API_KEY", "khoa-thu")
    monkeypatch.setattr(agent, "_openai_client", SimpleNamespace(responses=SimpleNamespace(create=create)))
    events = [event async for event in agent.agent_step(
        instructions="chỉ dẫn", input_items=[{"role": "user", "content": "chào"}], tools=[], effort="high",
        model="terra")]
    assert events[-1].kind == "done" and calls[0]["model"] == "gpt-6.1-terra"

    monkeypatch.setattr(agent, "OPENAI_API_KEY", "")
    with pytest.raises(ProviderError, match="/model peto"):
        async for _ in agent.agent_step(instructions="", input_items=[], tools=[], model="luna"):
            pass


def agent_on_openai(monkeypatch, create):
    from ai import agent

    monkeypatch.setattr(agent, "AI_PROVIDER", "xai")
    monkeypatch.setattr(agent, "OPENAI_API_KEY", "khoa-thu")
    monkeypatch.setattr(agent, "_no_summary", set())
    monkeypatch.setattr(agent, "_openai_client", SimpleNamespace(responses=SimpleNamespace(create=create)))

    async def step(model="sol", effort="low", **options):
        return [event async for event in agent.agent_step(
            instructions="chỉ dẫn", input_items=[{"role": "user", "content": "chào"}], tools=[], effort=effort,
            model=model, **options)]
    return step


async def test_agent_asks_openai_for_thinking_text_and_separates_its_parts(monkeypatch):
    part = SimpleNamespace(type="response.reasoning_summary_part.added")
    words = [SimpleNamespace(type="response.reasoning_summary_text.delta", delta=text) for text in ("**Xem ngày**", "**So bảng**")]
    asked = []

    async def create(**kwargs):
        asked.append(kwargs["reasoning"])
        return FakeStream([part, words[0], part, words[1], *completed("Xong")])

    step = agent_on_openai(monkeypatch, create)
    events = await step()
    assert "".join(event.text for event in events if event.kind == "thinking") == "**Xem ngày**\n\n**So bảng**"
    await step(model="luna", effort="none")
    assert asked == [{"effort": "low", "summary": "auto"}, {"effort": "none"}]


async def test_agent_goes_on_without_thinking_text_when_openai_refuses_it(monkeypatch):
    import httpx
    from openai import BadRequestError

    asked = []

    async def create(**kwargs):
        asked.append((kwargs["model"], kwargs["reasoning"].get("summary"), len(kwargs["tools"])))
        if "summary" in kwargs["reasoning"] and kwargs["model"] == "gpt-6.2-sol":
            raise BadRequestError("Your organization must be verified to generate reasoning summaries.", body=None,
                                  response=httpx.Response(400, request=httpx.Request("POST", "https://example.test")))
        return FakeStream(completed("Xong"))

    step = agent_on_openai(monkeypatch, create)
    for model in ("sol", "sol", "terra"):
        assert (await step(model, web_search=True))[-1].kind == "done"
    # Chỉ gọi lại một lần, vẫn còn tìm web; lần sau thôi xin. Model khác vẫn được xin.
    assert asked == [("gpt-6.2-sol", "auto", 1), ("gpt-6.2-sol", None, 1), ("gpt-6.2-sol", None, 1),
                     ("gpt-6.1-terra", "auto", 1)]


@pytest.mark.parametrize('effort', ['none', 'xhigh', 'max'])
async def test_web_extended_effort_only_for_openai(client, effort):
    events = await read_events(await client.post('/api/chat', json={'message': 'chào', 'model': 'luna', 'effort': effort}))
    assert events[0]['effort'] == effort
    assert events[-1]['type'] == 'done'
    rejected = await client.post('/api/chat', json={'message': 'chào', 'model': 'peto', 'effort': effort})
    assert rejected.status_code == 400


def block_claude_import(monkeypatch):
    """Giả lập VPS có khóa nhưng chưa cài SDK mới trong đúng môi trường backend."""
    original = builtins.__import__

    def blocked(name, globals=None, locals=None, fromlist=(), level=0):
        if level == 1 and "claude" in fromlist and (globals or {}).get("__package__") == "ai":
            raise ModuleNotFoundError("không có thư viện", name="anthropic")
        return original(name, globals, locals, fromlist, level)

    monkeypatch.setattr(builtins, "__import__", blocked)


async def test_web_missing_claude_sdk_has_actionable_error(client, monkeypatch):
    block_claude_import(monkeypatch)
    monkeypatch.setattr(ai, "AI_PROVIDER", "xai")
    monkeypatch.setattr(ai, "_instances", {})
    events = await read_events(await client.post("/api/chat", json={"message": "chào", "model": "haiku"}))
    assert events[-1]["type"] == "error"
    assert "chưa cài đủ thư viện Claude" in events[-1]["message"]
    assert "backend/requirements.txt" in events[-1]["message"]


async def test_agent_missing_claude_sdk_has_same_error(monkeypatch):
    from ai import agent

    block_claude_import(monkeypatch)
    monkeypatch.setattr(agent, "AI_PROVIDER", "xai")
    monkeypatch.setattr(agent, "_claude_client", None)
    monkeypatch.setattr(config, "ANTHROPIC_API_KEY", "khoa-gia")
    with pytest.raises(ProviderError, match="chưa cài đủ thư viện Claude"):
        _ = [event async for event in agent.agent_step(instructions="chỉ dẫn", input_items=[], tools=[], model="haiku")]


async def test_agent_final_turn_forbids_tools_per_service(monkeypatch):
    """Lượt "wrapup" (CLI 0.25.0): OpenAI giữ công cụ kèm tool_choice none (lịch sử còn lời gọi công cụ); xAI từ chối
    none khi không có công cụ nên bỏ hẳn công cụ, như lượt tóm tắt ngữ cảnh."""
    from ai import agent

    calls: list[dict] = []

    async def create(**kwargs):
        calls.append(kwargs)
        return FakeStream(completed("Đã chạm giới hạn bước."))

    tool = {"type": "function", "name": "read_file", "parameters": {"type": "object", "properties": {}}}
    fake = SimpleNamespace(responses=SimpleNamespace(create=create))
    monkeypatch.setattr(agent, "AI_PROVIDER", "xai")
    monkeypatch.setattr(agent, "OPENAI_API_KEY", "khoa-thu")
    monkeypatch.setattr(agent, "_openai_client", fake)
    events = [event async for event in agent.agent_step(
        instructions="chỉ dẫn", input_items=[{"role": "user", "content": "chào"}], tools=[tool], model="luna",
        web_search=True, final=True)]
    assert events[-1].kind == "done"
    assert calls[0]["tool_choice"] == "none" and calls[0]["tools"] == [tool], "không kèm tìm web"

    class Auth:
        async def get_access_token(self):
            return "token-thu"

    monkeypatch.setattr(agent, "_client", fake)
    monkeypatch.setattr(agent, "_auth", Auth())
    [event async for event in agent.agent_step(
        instructions="chỉ dẫn", input_items=[{"role": "user", "content": "chào"}], tools=[tool], model="peto",
        web_search=True, final=True)]
    assert calls[1]["tools"] == [] and "tool_choice" not in calls[1]

    [event async for event in agent.agent_step(
        instructions="chỉ dẫn", input_items=[{"role": "user", "content": "chào"}], tools=[tool], model="luna")]
    assert "tool_choice" not in calls[2], "bước thường không đổi"


async def test_agent_transient_provider_failures_are_retryable(monkeypatch):
    from ai import agent

    request = httpx2.Request("POST", "https://api.openai.com/v1/responses")

    def raising(error):
        async def create(**kwargs):
            raise error
        return SimpleNamespace(responses=SimpleNamespace(create=create))

    async def run():
        async for _ in agent.agent_step(instructions="", input_items=[{"role": "user", "content": "chào"}],
                                        tools=[], model="luna"):
            pass

    monkeypatch.setattr(agent, "AI_PROVIDER", "xai")
    monkeypatch.setattr(agent, "OPENAI_API_KEY", "khoa-thu")
    cases = [
        (openai.RateLimitError("quota", response=httpx2.Response(429, request=request), body=None), True),
        (openai.APIConnectionError(request=request), True),
        (openai.InternalServerError("lỗi", response=httpx2.Response(503, request=request), body=None), True),
        (openai.BadRequestError("sai", response=httpx2.Response(400, request=request), body=None), False),
        (openai.AuthenticationError("khóa", response=httpx2.Response(401, request=request), body=None), False),
    ]
    for error, expected in cases:
        monkeypatch.setattr(agent, "_openai_client", raising(error))
        with pytest.raises(ProviderError) as caught:
            await run()
        assert caught.value.retryable is expected, type(error).__name__

    async def cut(**kwargs):
        return FakeStream([SimpleNamespace(type="response.output_text.delta", delta="Đang")])
    monkeypatch.setattr(agent, "_openai_client", SimpleNamespace(responses=SimpleNamespace(create=cut)))
    with pytest.raises(ProviderError, match="bị ngắt") as caught:
        await run()
    assert caught.value.retryable is True
