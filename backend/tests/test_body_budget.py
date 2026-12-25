"""Trần bộ nhớ của thân yêu cầu đang đọc, đang chờ và đang chạy, và trả chỗ khi ứng dụng bỏ đi ở bất kỳ lúc nào (25/12/2026)."""
import asyncio
import gzip
import json

import pytest
from starlette.datastructures import Headers
from starlette.requests import ClientDisconnect

from ai.agent import AgentEvent
from core import config
from core.body_budget import BodyBudget
from core.rate_limit import AdmissionDenied, FairAdmission
from features.agent import api, gateway
from features.companion import airi_gateway

KB = 1024


def budget(monkeypatch=None, **changes):
    found = BodyBudget(**{"per_owner": 64 * KB, "total": 96 * KB, "small": 0, "owner_requests": 3, "retry_after": 4, **changes})
    if monkeypatch:
        for module in (api, gateway, airi_gateway):
            monkeypatch.setattr(module, "request_bodies", found)
    return found


async def until(ready, seconds=5):
    async with asyncio.timeout(seconds):
        while not ready():
            await asyncio.sleep(.005)


async def test_the_place_is_given_back_when_the_answer_is_complete(monkeypatch):
    found, model, gate = budget(monkeypatch), Model(monkeypatch, "chào"), slots(monkeypatch)
    for name in ("responses", "step"):
        task, _, _ = await serve(await ENDPOINTS[name](Request("a", body(KB))))
        await until(lambda: model.running == 1)
        assert found._bytes["a"] > KB
        model.go.set()
        await asyncio.wait_for(task, 5)
        await until(lambda: empty(found) and not gate._running)
        model.go.clear()


def empty(found):
    return not found._bytes and not found._requests


def body(size=0, **extra):
    return json.dumps({"model": "peto", "stream": True, **extra,
                       "input": [{"role": "user", "content": [{"type": "input_text", "text": "a" * size}]}]}).encode()


class Request:
    """Yêu cầu HTTP tối thiểu: gửi từng đoạn, có thể ngắt giữa chừng hoặc bất cứ lúc nào sau đó."""

    def __init__(self, owner, *chunks, cut=False, headers=None):
        self.owner, self.chunks, self.cut, self.gone, self.read = owner, chunks, cut, False, 0
        self.headers = Headers(headers or {})
        self.pause = asyncio.Event()

    async def stream(self):
        for chunk in self.chunks:
            self.read += 1
            yield chunk
        if self.cut:
            await self.pause.wait()
            raise ClientDisconnect

    async def is_disconnected(self):
        return self.gone


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    """Danh tính lấy từ yêu cầu giả, mức dùng luôn còn, model chờ tới khi được bảo xong."""
    async def device(request):
        return {"owner": request.owner}

    async def owner(request):
        return request.owner

    async def free(*_, **__):
        return None

    monkeypatch.setattr(gateway, "_device", device)
    monkeypatch.setattr(airi_gateway, "_owner", owner)
    monkeypatch.setattr(gateway, "_usage_guard", free)
    monkeypatch.setattr(api.usage_limits, "guard", free)
    monkeypatch.setattr(airi_gateway.usage_limits, "check", free)
    monkeypatch.setattr(config, "AIRI_DIR", "x")
    for module in (gateway, airi_gateway):
        monkeypatch.setattr(module, "DISCONNECT_POLL_SECONDS", .02)


class Model:
    def __init__(self, monkeypatch, text=""):
        self.text, self.go, self.running, self.calls = text, asyncio.Event(), 0, 0
        for module in (api, gateway, airi_gateway):
            monkeypatch.setattr(module, "agent_step", self)

    async def __call__(self, **_):
        self.calls += 1
        self.running += 1
        try:
            if self.text:
                yield AgentEvent("delta", self.text)
            await self.go.wait()
            yield AgentEvent("done", output=(), usage={"input_tokens": 1, "output_tokens": 1})
        finally:
            self.running -= 1


def slots(monkeypatch, **changes):
    found = FairAdmission(**{"max_concurrent": 1, "per_owner": 1, "max_queue": 8, "owner_queue": 8, "queue_timeout": 5,
                             "retry_after": 4, **changes})
    monkeypatch.setattr(api, "admission", found)
    monkeypatch.setattr(gateway, "admission", found)
    monkeypatch.setattr(gateway, "search_admission", found)
    return found


async def step(request):
    return await api.step(request, {"owner": request.owner})


ENDPOINTS = {"responses": gateway.create_response, "search": gateway.search, "step": step,
             "airi": airi_gateway.chat_completions}


def test_an_account_and_the_server_each_have_a_ceiling():
    found = budget()
    first, second = found.hold("a"), found.hold("a")
    first.reach(40 * KB)
    first.reach(30 * KB)            # không lùi
    with pytest.raises(AdmissionDenied) as denied:
        second.reach(25 * KB)
    assert denied.value.reason == "memory_full" and 0 < denied.value.retry_after <= 10
    second.reach(24 * KB)
    other = found.hold("b")
    other.reach(32 * KB)            # a đầy, b vẫn được
    with pytest.raises(AdmissionDenied):
        other.reach(33 * KB)        # trần của cả máy chủ
    first.release()
    first.release()
    first.reach(60 * KB)            # đã trả chỗ thì không tính nữa
    assert found._bytes == {"a": 24 * KB, "b": 32 * KB} and found._requests == {"a": 1, "b": 1}
    second.release()
    other.release()
    assert empty(found)


async def test_a_full_server_still_takes_small_requests_from_others(monkeypatch):
    """Trần chung đầy: yêu cầu nhỏ của tài khoản khác vẫn qua, yêu cầu nở to thì không, kể cả nở trong một đoạn."""
    found, model = budget(monkeypatch, small=4 * KB), Model(monkeypatch)
    slots(monkeypatch)
    hogs = [found.hold("a"), found.hold("b")]
    hogs[0].reach(64 * KB)
    hogs[1].reach(32 * KB)
    bomb = gzip.compress(body(30 * KB))
    assert len(bomb) < KB
    answer = await gateway.create_response(Request("c", bomb, headers={"content-encoding": "gzip"}))
    assert answer.status_code == 429 and "c" not in found._requests
    small = Request("c", body(KB))
    task = asyncio.create_task(gateway.create_response(small))
    await until(lambda: model.running == 1)
    # Tính cả phần tài khoản đang giữ: nhiều yêu cầu nhỏ cộng lại quá mức thì hết được miễn.
    again = found.hold("c")
    with pytest.raises(AdmissionDenied):
        again.reach(3 * KB)
    again.release()
    # Tài khoản đang giữ nhiều không được miễn.
    with pytest.raises(AdmissionDenied):
        hogs[1].reach(33 * KB)
    small.gone = True
    assert (await task).status_code == 499
    for item in hogs:
        item.release()
    assert empty(found)


def test_the_default_ceiling_covers_every_slot_of_an_account():
    assert config.AGENT_OWNER_BODY_BYTES >= config.AGENT_OWNER_CONCURRENT * gateway.MAX_REQUEST_BYTES
    assert config.AGENT_TOTAL_BODY_BYTES >= 2 * config.AGENT_OWNER_BODY_BYTES


@pytest.mark.parametrize("name", ENDPOINTS)
async def test_a_place_is_taken_before_the_body_is_read(monkeypatch, name):
    found = budget(monkeypatch)
    Model(monkeypatch)
    slots(monkeypatch)
    reading = [Request("a", b"{", cut=True) for _ in range(3)]
    tasks = [asyncio.create_task(ENDPOINTS["responses"](item)) for item in reading]
    await asyncio.sleep(.02)
    late = Request("a", body())
    if name == "step":
        with pytest.raises(api.HTTPException) as refused:
            await step(late)
        status, headers = refused.value.status_code, refused.value.headers
    else:
        answer = await ENDPOINTS[name](late)
        status, headers = answer.status_code, answer.headers
        assert json.loads(answer.body)["error"]["code"] == "rate_limit_exceeded"
    assert status == 429 and 0 < float(headers["Retry-After"]) <= 10 and late.read == 0
    for item in reading:
        item.pause.set()
    assert [answer.status_code for answer in await asyncio.gather(*tasks)] == [499] * 3 and empty(found)


class Slow(Request):
    """Gửi từng đoạn, cách nhau ``gap`` giây, rồi im luôn nếu ``stall``."""

    def __init__(self, owner, *chunks, gap=0.0, stall=False, headers=None):
        super().__init__(owner, *chunks, headers=headers)
        self.gap, self.stall = gap, stall

    async def stream(self):
        for chunk in self.chunks:
            await asyncio.sleep(self.gap)
            yield chunk
        if self.stall:
            await asyncio.Event().wait()


async def test_a_declared_length_takes_no_room_until_the_bytes_arrive(monkeypatch):
    """Khai lớn mà gửi ít không được chiếm chỗ của tài khoản khác."""
    found, model = budget(monkeypatch), Model(monkeypatch)
    slots(monkeypatch)
    liars = [asyncio.create_task(gateway.create_response(
        Slow(owner, b"{", stall=True, headers={"content-length": str(60 * KB)}))) for owner in ("a", "b", "c") for _ in range(3)]
    await until(lambda: found._requests.total() == 9)
    await asyncio.sleep(.02)
    assert found._bytes.total() == 9
    honest = Request("d", body(30 * KB))
    task = asyncio.create_task(gateway.create_response(honest))
    await until(lambda: model.running == 1)
    honest.gone = True
    assert (await task).status_code == 499
    # Chắc chắn không còn chỗ thì vẫn từ chối ngay, không đọc byte nào và không giữ gì.
    late = Request("e", body(), headers={"content-length": str(65 * KB)})
    assert (await gateway.create_response(late)).status_code == 429 and late.read == 0
    for item in liars:
        item.cancel()
    await asyncio.gather(*liars, return_exceptions=True)
    assert empty(found)


@pytest.mark.parametrize("packed", [False, True], ids=["plain", "gzip"])
@pytest.mark.parametrize("name", ENDPOINTS)
async def test_a_body_that_stops_arriving_is_dropped(monkeypatch, name, packed):
    found, model = budget(monkeypatch), Model(monkeypatch)
    slots(monkeypatch)
    monkeypatch.setattr(api, "AGENT_BODY_IDLE_SECONDS", .05)
    raw = gzip.compress(body(KB))[:-9] if packed else body(KB)[:KB]
    request = Slow("a", raw, stall=True, headers={"content-encoding": "gzip"} if packed else None)
    async with asyncio.timeout(2):
        if name == "step":
            with pytest.raises(api.HTTPException) as refused:
                await step(request)
            status = refused.value.status_code
        else:
            status = (await ENDPOINTS[name](request)).status_code
    assert status == 408 and empty(found) and model.calls == 0


async def test_a_slow_body_that_keeps_arriving_is_accepted(monkeypatch):
    """Tổng thời gian gửi dài gấp nhiều lần giới hạn im lặng vẫn được, miễn là byte còn tới."""
    budget(monkeypatch)
    model = Model(monkeypatch)
    slots(monkeypatch)
    monkeypatch.setattr(api, "AGENT_BODY_IDLE_SECONDS", .2)
    raw = body(10 * KB)
    request = Slow("a", *(raw[at:at + 512] for at in range(0, len(raw), 512)), gap=.03)
    loop = asyncio.get_running_loop()
    started = loop.time()
    task = asyncio.create_task(gateway.create_response(request))
    await until(lambda: model.running == 1)
    assert loop.time() - started > .5
    request.gone = True
    assert (await task).status_code == 499


@pytest.mark.parametrize("name", ENDPOINTS)
async def test_leaving_while_the_body_is_read_gives_everything_back(monkeypatch, name):
    found, model, gate = budget(monkeypatch), Model(monkeypatch), slots(monkeypatch)
    request = Request("a", b"{" * KB, cut=True)
    task = asyncio.create_task(ENDPOINTS[name](request))
    await asyncio.sleep(.02)
    assert found._bytes["a"] == KB
    request.pause.set()
    assert (await task).status_code == 499
    # Tác vụ bị hủy (máy chủ tắt) lúc đang đọc cũng vậy.
    task = asyncio.create_task(ENDPOINTS[name](Request("a", b"{" * KB, cut=True)))
    await asyncio.sleep(.02)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    assert empty(found) and model.calls == 0 and not gate._running


async def test_only_the_account_over_its_ceiling_is_refused(monkeypatch):
    found, model, gate = budget(monkeypatch), Model(monkeypatch), slots(monkeypatch)
    running, waiting = Request("a", body(30 * KB)), Request("a", body(30 * KB))
    tasks = [asyncio.create_task(gateway.create_response(item)) for item in (running, waiting)]
    await until(lambda: model.running == 1 and len(gate._line) == 1)
    assert found._requests["a"] == 2 and found._bytes["a"] > 60 * KB      # lượt đang chạy vẫn tính
    # Khai trước độ dài, gửi dần, và nén nhỏ mà nở to: cách nào cũng bị chặn, và không giữ lại gì.
    raw = body(30 * KB)
    for refused in (Request("a", raw, headers={"content-length": str(len(raw))}),
                    Request("a", raw[:20 * KB], raw[20 * KB:]),
                    Request("a", gzip.compress(raw), headers={"content-encoding": "gzip"})):
        answer = await gateway.create_response(refused)
        assert answer.status_code == 429 and answer.headers["x-should-retry"] == "true"
        assert found._requests["a"] == 2
    b = Request("b", body(20 * KB))
    tasks.append(asyncio.create_task(gateway.create_response(b)))
    await until(lambda: len(gate._line) == 2)
    assert found._requests == {"a": 2, "b": 1} and [key for key, _ in gate._line] == ["agent:a", "agent:b"]
    waiting.gone = b.gone = True
    await until(lambda: not gate._line)
    running.gone = True
    assert [answer.status_code for answer in await asyncio.gather(*tasks)] == [499] * 3
    assert empty(found) and not gate._line and not gate._running and model.running == 0 and model.calls == 1


@pytest.mark.parametrize("payload", [b"not json", b'{"stream": false}', b"x" * (70 * KB)], ids=["text", "no-stream", "too-big"])
@pytest.mark.parametrize("name", ENDPOINTS)
async def test_a_bad_request_keeps_nothing(monkeypatch, name, payload):
    found = budget(monkeypatch)
    Model(monkeypatch)
    try:
        assert (await ENDPOINTS[name](Request("a", payload))).status_code in {400, 413, 429}
    except api.HTTPException as err:
        assert err.status_code in {400, 413, 429}
    assert empty(found)


async def serve(response):
    """Chạy phản hồi như máy chủ ASGI; trả (tác vụ, những gì đã gửi, nút ngắt kết nối)."""
    sent, gone = [], asyncio.Event()

    async def receive():
        await gone.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    return asyncio.create_task(response({"type": "http", "asgi": {"spec_version": "2.0"}}, receive, send)), sent, gone


@pytest.mark.parametrize("name", ["responses", "step", "airi"])
async def test_leaving_while_the_answer_is_written_frees_the_slot(monkeypatch, name):
    found, model, gate = budget(monkeypatch), Model(monkeypatch, "chào"), slots(monkeypatch)
    raw = body() if name != "airi" else json.dumps({"model": "peto", "stream": True, "messages": [
        {"role": "user", "content": "chào"}]}).encode()
    task, sent, gone = await serve(await ENDPOINTS[name](Request("a", raw)))
    await until(lambda: "chào" in b"".join(item.get("body", b"") for item in sent).decode())
    assert model.running == 1 and found._requests["a"] == 1
    gone.set()
    await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 1)
    assert model.running == 0 and not gate._running and empty(found)


async def test_the_older_cli_leaving_in_the_queue_or_before_the_stream(monkeypatch):
    found, model, gate = budget(monkeypatch), Model(monkeypatch), slots(monkeypatch)
    gate._running["agent:khac"] = 1
    task, _, gone = await serve(await step(Request("a", body(KB))))
    await until(lambda: len(gate._line) == 1)
    assert found._requests["a"] == 1
    gone.set()
    await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 1)
    assert empty(found) and not gate._line and model.calls == 0
    response = await step(Request("a", body(KB)))

    async def broken(_):
        raise OSError

    with pytest.raises(BaseException):       # kết nối đứt ngay lúc gửi header: phần stream chưa hề chạy
        await response({"type": "http", "asgi": {"spec_version": "2.0"}}, asyncio.Event().wait, broken)
    assert empty(found)
