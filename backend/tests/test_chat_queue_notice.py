"""Chat báo đang xếp hàng, và Tạo ảnh không lấy chỗ của Chat (2/12/2026)."""
import asyncio

from core.rate_limit import Admission
from features.chat import service
from features.imagine import api as imagine_api

from conftest import read_events


async def test_queued_turn_tells_the_sender_its_place_before_meta(client, monkeypatch):
    monkeypatch.setattr("core.rate_limit.NOTICE_SECONDS", 0.02)
    gate = Admission(max_concurrent=1, max_queue=3, queue_timeout=5, cooldown=0)
    monkeypatch.setattr(service, "admission", gate)
    async with gate.slot("người khác"):
        sending = asyncio.create_task(client.post("/api/chat", json={"message": "Chào Peto"}))
        for _ in range(200):
            if gate._line:
                break
            await asyncio.sleep(0.01)
        assert gate._line
        await asyncio.sleep(0.1)
    events = await read_events(await asyncio.wait_for(sending, 10))
    kinds = [event["type"] for event in events]
    assert events[0] == {"type": "queue", "position": 1}
    assert kinds.count("queue") == 1 and kinds.index("queue") < kinds.index("meta") and kinds[-1] == "done"


async def test_turn_that_runs_at_once_says_nothing_about_the_queue(client):
    events = await read_events(await client.post("/api/chat", json={"message": "Chào Peto"}))
    assert all(event["type"] != "queue" for event in events)


async def test_busy_imagine_queue_does_not_block_chat(client, monkeypatch):
    assert imagine_api.admission is not service.admission
    gate = Admission(max_concurrent=1, max_queue=0, cooldown=0)
    monkeypatch.setattr(imagine_api, "admission", gate)
    async with gate.slot("imagine:người khác"):
        events = await read_events(await client.post("/api/chat", json={"message": "Chào Peto"}))
        assert events[-1]["type"] == "done"
        assert (await client.post("/api/imagine", json={"prompt": "mèo"})).status_code == 429
