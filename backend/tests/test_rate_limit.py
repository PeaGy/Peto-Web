"""Kiểm thử giới hạn tải — cooldown, đồng thời, hàng chờ."""

from __future__ import annotations

import asyncio
import random

import pytest

from core.rate_limit import Admission, AdmissionDenied, FairAdmission


@pytest.mark.parametrize('seconds,shown', [(0, 1), (.01, 1), (1.01, 2), (2, 2)])
def test_cooldown_never_claims_zero_seconds_while_blocking(seconds, shown):
    assert f'{shown} giây' in AdmissionDenied('cooldown', seconds).message


async def test_cooldown_blocks_second_request():
    gate = Admission(max_concurrent=2, max_queue=2, queue_timeout=1, cooldown=10)
    async with gate.slot("ai"):
        pass

    with pytest.raises(AdmissionDenied) as excinfo:
        async with gate.slot("ai"):
            pass
    assert excinfo.value.reason == "cooldown"
    assert excinfo.value.retry_after > 0


async def test_slot_without_cooldown_neither_checks_nor_starts_one():
    gate = Admission(max_concurrent=2, max_queue=2, queue_timeout=1, cooldown=10)
    for _ in range(3):
        async with gate.slot("nguoi_a", cooldown=False):
            pass
    async with gate.slot("nguoi_a"):  # lần không cooldown không để lại mốc chờ
        pass
    async with gate.slot("nguoi_a", cooldown=False):  # và không bị mốc của lần thường chặn
        pass
    with pytest.raises(AdmissionDenied):
        async with gate.slot("nguoi_a"):
            pass


async def test_cooldown_is_per_user():
    gate = Admission(max_concurrent=2, max_queue=2, queue_timeout=1, cooldown=10)
    async with gate.slot("nguoi_a"):
        pass
    async with gate.slot("nguoi_b"):  # không được ảnh hưởng bởi người khác
        pass


async def test_queue_full_is_rejected():
    gate = Admission(max_concurrent=1, max_queue=0, queue_timeout=1, cooldown=0)
    started = asyncio.Event()
    release = asyncio.Event()

    async def hold():
        async with gate.slot("nguoi_a"):
            started.set()
            await release.wait()

    task = asyncio.create_task(hold())
    await started.wait()

    with pytest.raises(AdmissionDenied) as excinfo:
        async with gate.slot("nguoi_b"):
            pass
    assert excinfo.value.reason == "queue_full"

    release.set()
    await task


async def test_queue_timeout_gives_up():
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=0.05, cooldown=0)
    started = asyncio.Event()
    release = asyncio.Event()

    async def hold():
        async with gate.slot("nguoi_a"):
            started.set()
            await release.wait()

    task = asyncio.create_task(hold())
    await started.wait()

    with pytest.raises(AdmissionDenied) as excinfo:
        async with gate.slot("nguoi_b"):
            pass
    assert excinfo.value.reason == "queue_timeout"

    release.set()
    await task


async def test_slot_is_released_after_error():
    gate = Admission(max_concurrent=1, max_queue=1, queue_timeout=0.5, cooldown=0)
    with pytest.raises(RuntimeError):
        async with gate.slot("ai"):
            raise RuntimeError("hỏng giữa chừng")

    # Nếu semaphore không được trả lại, lệnh dưới đây sẽ timeout.
    async with gate.slot("ai"):
        pass


async def test_waiting_people_hear_their_place_in_order(monkeypatch):
    """2/12/2026: phải chờ thật thì được báo thứ tự; tới lượt rồi thì không báo nữa."""
    monkeypatch.setattr("core.rate_limit.NOTICE_SECONDS", 0.02)
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=5, cooldown=0)
    release = {name: asyncio.Event() for name in "abc"}
    places: dict[str, list[int]] = {name: [] for name in "abc"}
    entered: list[str] = []

    async def person(name: str):
        async with gate.slot(name, on_wait=places[name].append):
            entered.append(name)
            await release[name].wait()

    tasks = []
    for name in "abc":
        tasks.append(asyncio.create_task(person(name)))
        await asyncio.sleep(0)
    await asyncio.sleep(0.1)
    assert entered == ["a"] and places == {"a": [], "b": [1], "c": [2]}
    release["a"].set()
    await asyncio.sleep(0.1)
    assert entered == ["a", "b"] and places == {"a": [], "b": [1], "c": [2, 1]}
    release["b"].set()
    release["c"].set()
    await asyncio.gather(*tasks)
    assert entered == ["a", "b", "c"] and not gate._line


async def test_leaving_the_line_moves_the_others_up(monkeypatch):
    monkeypatch.setattr("core.rate_limit.NOTICE_SECONDS", 0.02)
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=5, cooldown=0)
    places: list[int] = []
    done = asyncio.Event()

    async def wait(on_wait=None):
        async with gate.slot("ai", on_wait=on_wait):
            done.set()

    async with gate.slot("giữ chỗ"):
        leaving = asyncio.create_task(wait())
        await asyncio.sleep(0)
        staying = asyncio.create_task(wait(places.append))
        await asyncio.sleep(0.06)
        leaving.cancel()
        await asyncio.gather(leaving, return_exceptions=True)
        await asyncio.sleep(0.06)
        assert places == [2, 1] and not done.is_set()
    await asyncio.wait_for(staying, 1)
    assert done.is_set() and not gate._line


async def test_one_slot_can_wait_longer_than_the_default():
    """5/12/2026: lượt Tạo ảnh chạy nền chờ lâu hơn giới hạn chung của Chat."""
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=0.05, cooldown=0)

    async def wait(timeout=None):
        async with gate.slot("ai", queue_timeout=timeout):
            return True

    async with gate.slot("giữ chỗ"):
        short = asyncio.create_task(wait())
        long = asyncio.create_task(wait(5))
        await asyncio.sleep(0.15)
        assert short.done() and isinstance(short.exception(), AdmissionDenied)
        assert not long.done()
    assert await asyncio.wait_for(long, 1)


# --- Suất chạy chia theo tài khoản (Peto Agent, 25/12/2026) --------------------------------------------------------


def fair(**changes):
    return FairAdmission(**{"max_concurrent": 6, "per_owner": 4, "max_queue": 48, "owner_queue": 16,
                            "queue_timeout": 5, "retry_after": 4, **changes})


class Caller:
    """Một lần gọi giữ suất tới khi được bảo xong; ``started`` ghi thứ tự được chạy."""

    def __init__(self, gate, key, started, name=None):
        self.release = asyncio.Event()
        self.waited = None
        self.task = asyncio.create_task(self._run(gate, key, started, name or key))

    async def _run(self, gate, key, started, name):
        async with gate.slot(key) as waited:
            self.waited = waited
            started.append(name)
            await self.release.wait()

    async def finish(self):
        self.release.set()
        await self.task
        await asyncio.sleep(0)


async def settle():
    for _ in range(5):
        await asyncio.sleep(0)


async def test_one_account_cannot_take_every_agent_slot():
    gate, started = fair(), []
    busy = [Caller(gate, "a", started) for _ in range(10)]
    await settle()
    other = Caller(gate, "b", started)
    await settle()
    assert started == ["a"] * 4 + ["b"]
    assert other.waited is False and busy[0].waited is False
    for caller in (*busy, other):
        await caller.finish()
    assert started.count("a") == 10 and busy[-1].waited is True
    assert not gate._running and not gate._line


async def test_a_freed_slot_goes_to_the_account_running_least():
    gate, started = fair(max_concurrent=4, per_owner=3), []
    a = [Caller(gate, "a", started) for _ in range(5)]
    b = [Caller(gate, "b", started) for _ in range(3)]
    await settle()
    c = Caller(gate, "c", started)
    await settle()
    assert started == ["a", "a", "a", "b"]
    await a[0].finish()          # a còn 2, b có 1, c có 0: tới c dù a và b chờ trước
    assert started[4:] == ["c"]
    await a[1].finish()          # a còn 1, b có 1: a chờ trước
    assert started[5:] == ["a"]
    for caller in (*a, *b, c):
        await caller.finish()
    assert not gate._running and not gate._line


async def test_queue_limits_never_shut_out_an_account_that_waits_for_nothing():
    gate, started = fair(max_concurrent=1, per_owner=1, max_queue=2, owner_queue=2), []
    running = Caller(gate, "a", started)
    await settle()
    waiting = [Caller(gate, "a", started) for _ in range(2)]
    await settle()
    with pytest.raises(AdmissionDenied) as denied:
        async with gate.slot("a"):
            pass
    assert denied.value.reason == "queue_full" and denied.value.retry_after == 4
    b = Caller(gate, "b", started)          # trần chung đã đầy nhưng b chưa có ai chờ
    await settle()
    with pytest.raises(AdmissionDenied):    # lần chờ thứ hai của b thì không
        async with gate.slot("b"):
            pass
    await running.finish()
    assert started == ["a", "a"]            # bằng nhau thì ai chờ trước được trước
    for caller in (*waiting, b):
        await caller.finish()
    assert not gate._running and not gate._line


async def test_leaving_the_queue_gives_nothing_away():
    gate, started = fair(max_concurrent=1, per_owner=1, queue_timeout=.05), []
    running = Caller(gate, "a", started)
    await settle()
    with pytest.raises(AdmissionDenied) as denied:
        async with gate.slot("b"):
            pass
    assert denied.value.reason == "queue_timeout"
    cancelled = Caller(gate, "b", started)
    await settle()
    cancelled.task.cancel()
    await asyncio.gather(cancelled.task, return_exceptions=True)
    assert not gate._line
    # Suất được trao đúng lúc người chờ bị hủy: phải quay lại hàng, không mất.
    await running.finish()
    async with gate.slot("a"):
        late, last = Caller(gate, "b", started), Caller(gate, "c", started)
        await settle()
    assert gate._running["b"] == 1   # vừa trao cho b, b chưa kịp chạy
    late.task.cancel()
    await asyncio.gather(late.task, return_exceptions=True)
    await settle()
    assert started == ["a", "c"]
    await last.finish()
    assert not gate._running and not gate._line


async def test_a_slot_is_never_handed_to_a_call_that_was_just_cancelled():
    gate, started = fair(max_concurrent=1, per_owner=1), []
    async with gate.slot("a"):
        gone, last = Caller(gate, "b", started), Caller(gate, "c", started)
        await settle()
        gone.task.cancel()           # ngắt cùng lúc với việc trả suất: b chưa kịp rời hàng
    await asyncio.gather(gone.task, return_exceptions=True)
    await settle()
    assert gone.task.cancelled() and started == ["c"]
    await last.finish()
    assert not gate._running and not gate._line


async def test_random_arrivals_and_cancellations_keep_the_count_right():
    gate, chance = fair(max_concurrent=3, per_owner=2, queue_timeout=.01), random.Random(7)
    top = {"all": 0, "one": 0}

    async def call(key):
        async with gate.slot(key):
            top["all"], top["one"] = max(top["all"], gate._running.total()), max(top["one"], *gate._running.values())
            await asyncio.sleep(chance.random() * .004)

    tasks = []
    for _ in range(600):
        tasks.append(asyncio.create_task(call(chance.choice("abcd"))))
        if chance.random() < .4:
            chance.choice(tasks).cancel()
        if chance.random() < .3:
            await asyncio.sleep(chance.random() * .002)
    results = await asyncio.gather(*tasks, return_exceptions=True)
    assert {type(item) for item in results} <= {type(None), AdmissionDenied, asyncio.CancelledError}
    assert top == {"all": 3, "one": 2} and not gate._running and not gate._line
