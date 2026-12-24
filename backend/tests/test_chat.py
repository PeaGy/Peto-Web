"""Kiểm thử luồng chat bằng nhà cung cấp giả."""

from __future__ import annotations

import sqlite3

import pytest

import storage as db
from storage import connection as db_connection
from features.chat import titles
from prompts import COMPANION_SYSTEM_PROMPT
from prompts.companion import COMPANION_EXAMPLES_PROMPT, COMPANION_PERSONA_PROMPT
from prompts.companion_runtime import COMPANION_RUNTIME_PROMPT
from conftest import read_events


async def _send(
    client,
    message: str,
    conversation_id: str | None = None,
    *,
    effort: str | None = None,
    attachments: list[dict] | None = None,
    mode: str | None = None,
):
    payload: dict = {"message": message}
    if mode is not None:
        payload["mode"] = mode
    if conversation_id:
        payload["conversation_id"] = conversation_id
    if effort is not None:
        payload["effort"] = effort
    if attachments:
        payload["attachments"] = attachments
    async with client.stream("POST", "/api/chat", json=payload) as response:
        assert response.status_code == 200
        return await read_events(response)


async def test_health(client):
    response = await client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "provider": "mock"}


@pytest.mark.parametrize("mode,search,expected", [
    ("companion", "off", True), ("companion", "auto", False), ("chat", "off", False),
])
async def test_voice_stream_only_for_stable_companion_reply(client, mode, search, expected):
    """Chỉ cho đọc sớm khi lượt Companion không có bản nháp bị thay bởi tra web."""
    async with client.stream("POST", "/api/chat", json={
        "message": "Hello", "mode": mode, "web_search": search,
    }) as response:
        assert response.status_code == 200
        events = await read_events(response)
    assert events[0]["type"] == "meta"
    assert events[0]["voice_stream"] is expected
    assert events[-1]["type"] == "done"


async def test_chat_streams_and_persists(client):
    events = await _send(client, "chào")

    assert events[0]["type"] == "meta"
    assert events[-1]["type"] == "done"
    conversation_id = events[0]["conversation_id"]

    deltas = [e["text"] for e in events if e["type"] == "delta"]
    assert len(deltas) > 1, "phải stream nhiều mảnh, không phải một cục"
    reply = "".join(deltas).strip()
    assert reply
    thinking = "".join(e["text"] for e in events if e["type"] == "thinking")
    assert "Đọc tin nhắn" in thinking
    assert thinking not in reply

    stored = await client.get(f"/api/conversations/{conversation_id}/messages")
    messages = stored.json()["messages"]
    assert [m["role"] for m in messages] == ["user", "assistant"]
    assert messages[0]["content"] == "chào"
    assert messages[1]["content"] == reply
    assert thinking not in messages[1]["content"]


async def test_history_is_reused_in_same_conversation(client):
    first = await _send(client, "chào")
    conversation_id = first[0]["conversation_id"]

    await _send(client, "cậu khỏe không", conversation_id)

    stored = await client.get(f"/api/conversations/{conversation_id}/messages")
    assert len(stored.json()["messages"]) == 4


async def test_conversation_list_has_generated_title(client):
    """Tên hội thoại là câu tóm tắt do AI đặt, không phải tin nhắn đầu bị cắt.

    Nhà cung cấp giả rút còn sáu từ đầu và viết hoa chữ cái đầu; phần đặt tên
    được kiểm kỹ ở test_titles.py.
    """
    await _send(client, "tiêu đề lấy từ đây")
    response = await client.get("/api/conversations")
    listed = [c["title"] for c in response.json()["conversations"]]
    assert listed[0] == "Tiêu đề lấy từ đây"


async def test_unknown_conversation_is_rejected(client):
    response = await client.post(
        "/api/chat", json={"message": "hi", "conversation_id": "khong-ton-tai"}
    )
    assert response.status_code == 404

    response = await client.get("/api/conversations/khong-ton-tai/messages")
    assert response.status_code == 404


async def test_provider_error_becomes_error_event(client):
    events = await _send(client, "__error__ thử lỗi")
    assert events[-1]["type"] == "error"
    assert "lỗi" in events[-1]["message"].casefold()
    assert not any(e["type"] == "done" for e in events)


async def test_empty_and_oversized_messages_rejected(client):
    from core.config import MAX_INPUT_CHARS
    assert (await client.post("/api/chat", json={"message": "   "})).status_code == 400
    assert (
        await client.post("/api/chat", json={"message": "a" * (MAX_INPUT_CHARS + 1)})
    ).status_code == 400


async def test_delete_conversation(client):
    events = await _send(client, "xóa tôi đi")
    conversation_id = events[0]["conversation_id"]

    assert (
        await client.delete(f"/api/conversations/{conversation_id}")
    ).status_code == 200
    assert (
        await client.delete(f"/api/conversations/{conversation_id}")
    ).status_code == 404
    assert (
        await client.get(f"/api/conversations/{conversation_id}/messages")
    ).status_code == 404


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("chào cậu", "low"),
        ("giải phương trình bậc hai giúp tao", "medium"),
        ("chứng minh giúp tao bất đẳng thức này", "high"),
        ("lỗi code python này là gì", "medium"),
    ],
)
def test_effort_routing(text, expected):
    from ai.routing import choose_effort

    assert choose_effort(text) == expected


async def test_effort_can_be_overridden(client, monkeypatch):
    seen: list[str] = []
    from ai.mock import MockProvider

    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, effort="low", timezone=None, web_search="auto"):
        # Lượt đặt tên hội thoại cũng đi qua đây; chỉ đếm lượt chat chính.
        if titles.TITLE_MARKER not in system_prompt:
            seen.append(effort)
        async for chunk in original(
            self, system_prompt=system_prompt, messages=messages, effort=effort, timezone=timezone, web_search=web_search
        ):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", spy)
    events = await _send(client, "chào cậu", effort="high")
    assert events[0]["effort"] == "high"
    assert seen == ["high"]


async def test_invalid_effort_is_rejected(client):
    response = await client.post(
        "/api/chat", json={"message": "hi", "effort": "ultra"}
    )
    assert response.status_code == 400


async def test_companion_mode_uses_its_persona_and_runtime(client, monkeypatch):
    """Companion nhận tính cách, giao thức và ví dụ riêng; vẫn suy nghĩ ít và tự quyết tra web."""
    calls: list[dict] = []
    from ai.mock import MockProvider

    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, effort="low", timezone=None, web_search="auto"):
        calls.append({"system_prompt": system_prompt, "effort": effort, "web_search": web_search})
        async for chunk in original(
            self, system_prompt=system_prompt, messages=messages, effort=effort, timezone=timezone, web_search=web_search
        ):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", spy)
    events = await _send(client, "chào", effort="high", mode="companion")
    assert events[0]["effort"] == "low"
    assert len(calls) == 1, "mạch Companion không hiện ở thanh bên nên không có lượt đặt tên"
    assert calls[0]["effort"] == "low"
    assert calls[0]["web_search"] == "auto"
    prompt = calls[0]["system_prompt"]
    assert prompt.startswith(COMPANION_SYSTEM_PROMPT)
    assert "Bạn là Peto, trợ lý AI của Peto Web" not in prompt
    assert "không giả vờ là bạn bè ngoài đời" not in prompt
    for part in (COMPANION_PERSONA_PROMPT, COMPANION_RUNTIME_PROMPT, COMPANION_EXAMPLES_PROMPT):
        assert prompt.count(part) == 1
    assert "Always respond in English" not in prompt

    calls.clear()
    await _send(client, "chào")
    chat_prompts = [call["system_prompt"] for call in calls if titles.TITLE_MARKER not in call["system_prompt"]]
    assert chat_prompts
    assert not chat_prompts[0].startswith(COMPANION_SYSTEM_PROMPT)


async def test_prompt_teaches_peto_agent_with_this_sites_install_command(client, monkeypatch):
    """Lệnh cài Peto Agent không công bố ở đâu khác: Peto phải biết đúng lệnh của trang đang mở, cả ở tab Companion.

    Từ G1.1b, tab Trò chuyện đưa hướng dẫn vào khối runtime (``RequestContext.guides``), không vào system; ``prompts``
    ghép cả hai để kiểm nội dung, ``systems`` giữ riêng system."""
    prompts: list[str] = []
    systems: list[str] = []
    from ai.mock import MockProvider
    from features.chat import request_context

    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, effort="low", timezone=None, web_search="auto"):
        if titles.TITLE_MARKER not in system_prompt:
            snapshot = request_context.current.get()
            systems.append(system_prompt)
            prompts.append(system_prompt + ("\n\n" + snapshot.guides if snapshot and snapshot.guides else ""))
        async for chunk in original(
            self, system_prompt=system_prompt, messages=messages, effort=effort, timezone=timezone, web_search=web_search
        ):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", spy)
    for mode in ("chat", "companion"):
        payload = {"message": "cài Peto Agent sao vậy?", "mode": mode}
        async with client.stream("POST", "https://peto.example/api/chat", json=payload) as response:
            assert response.status_code == 200
            await read_events(response)
    assert len(prompts) == 2
    for prompt in prompts:
        assert "`irm https://peto.example/install.ps1 | iex`" in prompt
    # Tab Trò chuyện: hướng dẫn bật theo từ khóa không nằm trong system, để system giữ nguyên giữa các lượt.
    assert "## Peto Agent" not in systems[0]
    # Companion vẫn ghép vào system: phần giống nhau với mọi người đứng trước phần riêng của từng người.
    assert systems[1].index("## Peto Agent") < systems[1].index("## Current user")

    prompts.clear()
    await _send(client, "chào")
    assert "## Peto Agent reference" not in prompts[0], "câu không nói tới Agent thì không tốn token cho hướng dẫn"
    await _send(client, "cài Peto Agent sao vậy?")
    assert "`irm https://<địa chỉ Peto>/install.ps1 | iex`" in prompts[1], "không có HTTPS thì không đưa tên miền"
    assert "http://test" not in prompts[1]
    assert 'C:/tools/server.js' not in prompts[1]
    for mode in ('chat', 'companion'):
        events = await _send(client, 'Peto Agent thêm MCP như thế nào?', mode=mode)
        assert '/mcp add tep node C:/tools/server.js' in prompts[-1]
        conversation = next(e['conversation_id'] for e in events if e['type'] == 'meta')
        await _send(client, 'Bước tiếp theo làm gì?', conversation, mode=mode)
        assert '/mcp add tai-lieu' in prompts[-1]
    await _send(client, 'chào')
    assert 'C:/tools/server.js' not in prompts[-1]


async def test_unknown_mode_is_rejected(client):
    response = await client.post("/api/chat", json={"message": "hi", "mode": "voice"})
    assert response.status_code == 400
    assert response.json()["detail"] == "Chế độ trò chuyện không hợp lệ"


async def test_companion_thread_stays_out_of_chat_list(client):
    companion_id = (await _send(client, "hello", mode="companion"))[0]["conversation_id"]
    chat_id = (await _send(client, "chào"))[0]["conversation_id"]

    listed = {row["id"] for row in (await client.get("/api/conversations?limit=100")).json()["conversations"]}
    assert chat_id in listed
    assert companion_id not in listed

    thread = (await client.get("/api/companion")).json()
    assert thread["conversation_id"] == companion_id
    assert [message["role"] for message in thread["messages"]] == ["user", "assistant"]

    # Không trộn hai tab: nhắn kiểu Companion vào cuộc Trò chuyện, hay ngược lại, đều bị từ chối.
    response = await client.post("/api/chat", json={"message": "hi", "conversation_id": chat_id, "mode": "companion"})
    assert response.status_code == 400
    response = await client.post("/api/chat", json={"message": "hi", "conversation_id": companion_id})
    assert response.status_code == 400


@pytest.mark.parametrize('text', ['What is in this picture?', ''])
async def test_companion_image_reaches_provider_and_survives_reload(client, monkeypatch, text):
    from ai.mock import MockProvider
    seen = []
    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, **kwargs):
        if COMPANION_SYSTEM_PROMPT in system_prompt:
            seen.append(messages)
        async for chunk in original(self, system_prompt=system_prompt, messages=messages, **kwargs):
            yield chunk

    monkeypatch.setattr(MockProvider, 'stream', spy)
    events = await _send(client, text, mode='companion', attachments=[
        {'name': 'cham.png', 'mime': 'image/png', 'data': PNG_1x1_B64},
    ])
    assert events[-1]['type'] == 'done'
    assert seen[0][-1].attachments[0].data_url.startswith('data:image/png;base64,')
    saved = (await client.get('/api/companion')).json()
    assert saved['conversation_id'] == events[0]['conversation_id']
    assert saved['messages'][0]['content'] == text
    image = saved['messages'][0]['attachments'][0]
    assert image['name'] == 'cham.png' and image['kind'] == 'image'
    assert events[0]['message']['attachments'][0]['url'] == image['url']
    assert (await client.get(image['url'])).content.startswith(b'\x89PNG')
    await _send(client, 'And what color is it?', saved['conversation_id'], mode='companion')
    assert any(a.data_url.startswith('data:image/png;base64,') for m in seen[-1] for a in m.attachments)
    assert saved['conversation_id'] not in {c['id'] for c in (await client.get('/api/conversations')).json()['conversations']}


async def test_companion_rejects_documents_without_creating_thread(client):
    import base64
    previous = (await client.get('/api/companion')).json()
    response = await client.post("/api/chat", json={
        "message": "xem tài liệu này",
        "mode": "companion",
        "attachments": [{"name": "note.txt", "mime": "text/plain", "data": base64.b64encode(b'Hello').decode()}],
    })
    assert response.status_code == 400
    assert 'chỉ nhận ảnh' in response.json()['detail']
    assert (await client.get('/api/companion')).json() == previous


async def test_schema_upgrade_marks_existing_conversations_as_chat(tmp_path, monkeypatch):
    path = tmp_path / "legacy-conversations.db"
    with sqlite3.connect(path) as connection:
        connection.execute(
            "CREATE TABLE conversations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, "
            "title TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL, updated_at REAL NOT NULL)"
        )
        connection.execute("INSERT INTO conversations VALUES ('cu', 'discord:1', 'Cũ', 0, 0)")
    monkeypatch.setattr(db_connection, "DB_PATH", path)
    await db.init_db()
    await db.init_db()
    with sqlite3.connect(path) as connection:
        assert connection.execute("SELECT mode FROM conversations").fetchone() == ("chat",)


async def test_auto_effort_still_uses_routing(client):
    events = await _send(
        client, "chứng minh giúp tao bất đẳng thức này", effort="auto"
    )
    assert events[0]["effort"] == "high"


PNG_1x1_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


async def test_image_reaches_the_provider(client, monkeypatch):
    seen: list = []
    from ai.mock import MockProvider

    original = MockProvider.stream

    async def spy(self, *, system_prompt, messages, effort="low", timezone=None, web_search="auto"):
        if titles.TITLE_MARKER not in system_prompt:
            seen.append(messages)
        async for chunk in original(
            self, system_prompt=system_prompt, messages=messages, effort=effort, timezone=timezone, web_search=web_search
        ):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", spy)
    await _send(
        client,
        "xem ảnh này",
        attachments=[
            {"name": "cham.png", "mime": "image/png", "data": PNG_1x1_B64},
        ],
    )
    assert seen
    last = seen[0][-1]
    assert last.attachments
    assert last.attachments[0].kind == "image"
    assert last.attachments[0].data_url.startswith("data:image/png;base64,")


async def test_image_attachment_is_persisted_and_served(client):
    events = await _send(
        client,
        "ảnh này là gì",
        attachments=[
            {"name": "cham.png", "mime": "image/png", "data": PNG_1x1_B64},
        ],
    )
    conversation_id = events[0]["conversation_id"]
    stored = await client.get(f"/api/conversations/{conversation_id}/messages")
    messages = stored.json()["messages"]
    assert messages[0]["content"] == "ảnh này là gì"
    assert len(messages[0]["attachments"]) == 1
    att = messages[0]["attachments"][0]
    assert att["kind"] == "image"
    assert att["name"] == "cham.png"
    assert att["url"].startswith("/api/attachments/")

    fetched = await client.get(att["url"])
    assert fetched.status_code == 200
    assert fetched.headers["content-type"].startswith("image/png")
    assert fetched.content.startswith(b"\x89PNG")

    reply = "".join(e["text"] for e in events if e["type"] == "delta")
    assert "cham.png" in reply


async def test_text_file_attachment_is_accepted(client):
    import base64

    payload = base64.b64encode("ghi chú của cậu".encode()).decode()
    events = await _send(
        client,
        "đọc giúp",
        attachments=[{"name": "note.txt", "mime": "text/plain", "data": payload}],
    )
    assert events[-1]["type"] == "done"
    conversation_id = next(event["conversation_id"] for event in events if event["type"] == "meta")
    stored = await client.get(f"/api/conversations/{conversation_id}/messages")
    att = stored.json()["messages"][0]["attachments"][0]
    assert att["kind"] == "file"
    assert att["name"] == "note.txt"


async def test_image_only_message_is_allowed(client):
    events = await _send(
        client,
        "   ",
        attachments=[
            {"name": "cham.png", "mime": "image/png", "data": PNG_1x1_B64},
        ],
    )
    assert events[-1]["type"] == "done"
    listed = await client.get("/api/conversations")
    # Tên tạm "Ảnh: cham.png" đã được thay bằng tên do model đặt (chi tiết: test_titles.py).
    assert listed.json()["conversations"][0]["title_state"] == "generated"


async def test_bad_attachment_is_rejected(client):
    import base64

    fake = base64.b64encode(b"not-an-image").decode()
    response = await client.post(
        "/api/chat",
        json={
            "message": "xem ảnh",
            "attachments": [{"name": "x.png", "mime": "image/png", "data": fake}],
        },
    )
    assert response.status_code == 400


@pytest.mark.parametrize('mode', ['chat', 'companion'])
async def test_attachment_is_not_visible_to_another_user(client, monkeypatch, mode):
    events = await _send(
        client,
        "bí mật",
        mode=mode,
        attachments=[
            {"name": "cham.png", "mime": "image/png", "data": PNG_1x1_B64},
        ],
    )
    conversation_id = events[0]["conversation_id"]
    stored = await client.get(f"/api/conversations/{conversation_id}/messages")
    url = stored.json()["messages"][0]["attachments"][0]["url"]

    from features.accounts import auth
    from core.config import SESSION_COOKIE, owner_key

    client.cookies.set(SESSION_COOKIE, auth._sign(owner_key("discord", "222222222222222222")))
    assert (await client.get(url)).status_code == 404


@pytest.mark.parametrize('mode', ['chat', 'companion'])
async def test_delete_conversation_removes_files(client, mode):
    from pathlib import Path

    from core.config import UPLOAD_DIR

    events = await _send(
        client,
        "xóa kèm ảnh",
        mode=mode,
        attachments=[
            {"name": "cham.png", "mime": "image/png", "data": PNG_1x1_B64},
        ],
    )
    conversation_id = events[0]["conversation_id"]
    folder = Path(UPLOAD_DIR) / conversation_id
    assert folder.exists()
    await client.delete(f"/api/conversations/{conversation_id}")
    assert not folder.exists()


def test_xai_payload_includes_image():
    from ai.base import ChatAttachment, ChatMessage
    from ai.xai import build_input_payload

    messages = [
        ChatMessage(
            role="user",
            content="đây là gì",
            attachments=(
                ChatAttachment(
                    kind="image",
                    name="a.png",
                    mime="image/png",
                    data_url="data:image/png;base64,xxx",
                ),
            ),
        )
    ]
    payload = build_input_payload(messages)
    types = [part["type"] for part in payload[0]["content"]]
    assert "input_image" in types
    assert payload[0]["content"][0]["image_url"].startswith("data:image/png")


async def test_health_accepts_head(client):
    """Giám sát uptime thường dùng HEAD chứ không phải GET."""
    assert (await client.head("/api/health")).status_code == 200
