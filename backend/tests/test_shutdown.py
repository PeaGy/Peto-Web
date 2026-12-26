"""Tắt máy chủ êm (core/shutdown.py), chạy bằng uvicorn thật trên cổng tạm: tab đang mở không giữ máy chủ lại, lượt đang
chạy có vài giây để xong, quá thì phần đã viết và mức dùng vẫn được ghi."""
import asyncio
import logging
import time
import uuid
from types import SimpleNamespace

import httpx
import pytest
import uvicorn

import storage as db
from ai.agent import AgentEvent
from ai.mock import MockProvider
from conftest import TEST_OWNER, app
from core import shutdown
from core.config import SESSION_COOKIE
from features.accounts import auth
from features.agent import api as agent_api
from features.chat import service
from storage import chat_turns
from storage import connection as db_connection
from test_usage_ledger import reset


@pytest.fixture
async def served(client, monkeypatch):
    """Máy chủ thật, đủ lifespan. ``stop()`` ra lệnh dừng và trả về số giây tới khi máy chủ tắt hẳn."""
    monkeypatch.setattr(shutdown, "FINISH_SECONDS", 0.6)
    monkeypatch.setattr(shutdown, "GRACE_SECONDS", 1.2)
    log = logging.getLogger("peto_web")
    before = (log.level, log.propagate, list(log.handlers))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_config=None, lifespan="on"))
    running = asyncio.create_task(server.serve())
    while not server.started:
        assert not running.done()
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    web = httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", cookies={SESSION_COOKIE: auth._sign(TEST_OWNER)}, timeout=30)

    async def stop() -> float:
        started = time.monotonic()
        server.should_exit = True
        await asyncio.wait_for(asyncio.shield(running), 15)
        return time.monotonic() - started

    yield SimpleNamespace(web=web, stop=stop, server=server)
    server.should_exit = server.force_exit = True
    await running
    await web.aclose()
    log.setLevel(before[0])
    log.propagate, log.handlers = before[1], before[2]
    await reset()  # Mức dùng còn lại trong sổ làm tài khoản thử hết hạn mức ở các tệp kiểm sau.


def reading(web, method, url, **options) -> tuple[asyncio.Task, asyncio.Event]:
    """Mở một luồng và đọc tới hết; ``opened`` bật khi có dòng dữ liệu đầu tiên."""
    opened = asyncio.Event()

    async def read() -> str:
        got = []
        async with web.stream(method, url, **options) as response:
            assert response.status_code == 200
            async for line in response.aiter_lines():
                got.append(line)
                if line.startswith("data:"):
                    opened.set()
        return "\n".join(got)

    return asyncio.create_task(read()), opened


async def rows(query: str) -> list[tuple]:
    async with db_connection.connect() as connection:
        return [tuple(row) for row in await (await connection.execute(query)).fetchall()]


async def test_open_tabs_do_not_hold_the_server(served):
    tabs = [reading(served.web, "GET", "/api/chat/live") for _ in range(3)]
    for _, opened in tabs:
        await opened.wait()
    assert await served.stop() < 0.6
    # Luồng kết thúc bình thường, không phải đứt kết nối.
    for task, _ in tabs:
        assert "live_ready" in await task


async def test_a_turn_about_to_end_is_allowed_to_finish(served, monkeypatch):
    async def stream(self, **kwargs):
        yield "Gần "
        await asyncio.sleep(0.3)
        yield "xong rồi."

    monkeypatch.setattr(MockProvider, "stream", stream)
    # Hạn như máy chủ thật: hạn ngắn của ``served`` chỉ dư 0,3 giây để lưu, máy đang bận là lượt bị cắt oan.
    monkeypatch.setattr(shutdown, "FINISH_SECONDS", 4)
    served.server.config.timeout_graceful_shutdown = 5
    request_id = uuid.uuid4().hex
    task, opened = reading(served.web, "POST", "/api/chat", json={"message": "Kể đi", "request_id": request_id})
    await opened.wait()
    assert await served.stop() < 4                          # xong thì tắt luôn, không ngồi đợi hết hạn
    assert '"done"' in await task
    turn = await chat_turns.get(TEST_OWNER, request_id)
    assert turn["state"] == "complete"
    assert (await db.get_messages(TEST_OWNER, turn["conversation_id"]))[-1]["content"] == "Gần xong rồi."


async def test_a_long_turn_is_saved_before_the_server_stops(served, monkeypatch):
    writing = asyncio.Event()

    async def stream(self, **kwargs):
        yield "Phần đã viết."
        writing.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(MockProvider, "stream", stream)
    persist = chat_turns.persist

    async def slow_persist(*args, **kwargs):
        # Lưu chậm hơn hạn chót của uvicorn: lifespan gọi dừng lượt lần nữa, và lần đó không được cắt ngang việc lưu.
        if kwargs.get("state") != "running" and "state" in kwargs:
            await asyncio.sleep(0.9)
        return await persist(*args, **kwargs)

    monkeypatch.setattr(service.chat_turns, "persist", slow_persist)
    request_id = uuid.uuid4().hex
    task, _ = reading(served.web, "POST", "/api/chat", json={"message": "Kể thật dài", "request_id": request_id})
    await writing.wait()
    assert await served.stop() < 4
    await asyncio.gather(task, return_exceptions=True)
    turn = await chat_turns.get(TEST_OWNER, request_id)
    assert (turn["state"], turn["outcome"]) == ("interrupted", "stream_interrupted")
    assert (await db.get_messages(TEST_OWNER, turn["conversation_id"]))[-1]["content"] == "Phần đã viết."
    assert ("turn", "stream_interrupted") in await rows("SELECT kind, outcome FROM usage_events")


async def test_a_cut_agent_step_is_charged(served, monkeypatch):
    calling = asyncio.Event()

    async def step(**kwargs):
        yield AgentEvent("delta", text="Đang làm")
        calling.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(agent_api, "agent_step", step)
    app.dependency_overrides[agent_api.device_auth] = lambda: {"owner": TEST_OWNER}
    try:
        task, _ = reading(served.web, "POST", "/api/agent/step", json={
            "input": [{"role": "user", "content": "Làm đi"}], "effort": "low", "context": {}})
        await calling.wait()
        assert await served.stop() < 4
        await asyncio.gather(task, return_exceptions=True)
    finally:
        app.dependency_overrides.clear()
    assert (TEST_OWNER, "agent", 1) in await rows("SELECT owner, surface, estimated FROM usage_ledger")


async def test_without_uvicorn_nothing_changes():
    called = []

    async def deadline():
        called.append("deadline")

    assert shutdown.running_server() is None
    async with shutdown.graceful(lambda: called.append("stop"), deadline):
        pass
    assert called == []
