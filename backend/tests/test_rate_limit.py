"""Kiểm thử giới hạn tải — cooldown, đồng thời, hàng chờ."""

from __future__ import annotations

import asyncio

import pytest

from core.rate_limit import Admission, AdmissionDenied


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
