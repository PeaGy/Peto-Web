"""Hàng chờ theo tài khoản, chip Phong cách và Biến thể của Tạo ảnh (28/11/2026) — không gọi dịch vụ thật."""
import asyncio
import base64
import io
import uuid
from unittest.mock import AsyncMock

import pytest
from PIL import Image

import storage as db
from ai import imagine
from features.imagine import api
from conftest import sign_in


def upload(color: str = "red") -> dict:
    output = io.BytesIO()
    Image.new("RGB", (2, 3), color).save(output, format="PNG")
    return {"data": base64.b64encode(output.getvalue()).decode()}


def background(prompt: str, **extra) -> dict:
    return {"prompt": prompt, "background": True, "request_id": uuid.uuid4().hex, **extra}


async def wait_tasks():
    if api._tasks:
        await asyncio.wait_for(asyncio.gather(*list(api._tasks)), 3)


async def status_of(client, job_id: str) -> str:
    return (await client.get(f"/api/imagine/{job_id}")).json()["job"]["status"]


async def wait_status(client, job_id: str, status: str):
    for _ in range(100):
        if await status_of(client, job_id) == status:
            return
        await asyncio.sleep(.01)
    raise AssertionError(f"lượt {job_id} không tới trạng thái {status}")


def blocking_provider(release: asyncio.Event, seen: list[str]) -> AsyncMock:
    async def generate(**kwargs):
        seen.append(kwargs["prompt"])
        await release.wait()
        return [imagine.GeneratedImage(imagine._MOCK_PNG, "image/png")]
    return AsyncMock(side_effect=generate)


async def test_owner_queue_runs_in_order_and_caps_waiting(client, monkeypatch):
    await sign_in(client)
    release, seen = asyncio.Event(), []
    monkeypatch.setattr(api, "generate_images", blocking_provider(release, seen))
    monkeypatch.setattr("core.config.IMAGINE_OWNER_QUEUE", 3)
    try:
        jobs = []
        for index in range(4):
            response = await client.post("/api/imagine", json=background(f"ảnh {index}"))
            assert response.status_code == 202
            jobs.append(response.json()["job"])
        await wait_status(client, jobs[0]["id"], "running")
        assert [await status_of(client, job["id"]) for job in jobs[1:]] == ["queued"] * 3
        full = await client.post("/api/imagine", json=background("ảnh thứ năm"))
        assert full.status_code == 429 and "4 lượt" in full.json()["detail"]
        # Lượt chờ chưa được gửi đi: nhà cung cấp mới thấy đúng một lượt.
        assert seen == ["ảnh 0"]
    finally:
        release.set()
        await wait_tasks()
    assert seen == [f"ảnh {index}" for index in range(4)]
    assert [await status_of(client, job["id"]) for job in jobs] == ["complete"] * 4


async def test_cancelled_waiting_job_never_reaches_provider(client, monkeypatch):
    await sign_in(client)
    release, seen = asyncio.Event(), []
    monkeypatch.setattr(api, "generate_images", blocking_provider(release, seen))
    try:
        running = (await client.post("/api/imagine", json=background("đang chạy"))).json()["job"]
        waiting = (await client.post("/api/imagine", json=background("đang chờ", source_images=[upload()]))).json()["job"]
        await wait_status(client, running["id"], "running")
        source_url = waiting["source_images"][0]["url"]
        assert (await client.get(source_url)).status_code == 200
        response = await client.delete(f"/api/imagine/{waiting['id']}")
        assert response.status_code == 200 and response.json() == {"deleted": True, "cancelled": True}
        assert (await client.get(f"/api/imagine/{waiting['id']}")).status_code == 404
        assert (await client.get(source_url)).status_code == 404
        assert (await client.delete(f"/api/imagine/{running['id']}")).status_code == 409
    finally:
        release.set()
        await wait_tasks()
    assert seen == ["đang chạy"]


async def test_claim_and_cancel_cannot_both_win():
    owner = f"github:{uuid.uuid4().hex}"
    first = await db.create_imagine_job(owner=owner, prompt="một", quality="low", resolution="1k", aspect_ratio="auto", status="queued")
    assert await db.claim_imagine_job(owner, first)
    assert not await db.cancel_queued_imagine_job(owner, first)
    second = await db.create_imagine_job(owner=owner, prompt="hai", quality="low", resolution="1k", aspect_ratio="auto", status="queued")
    assert await db.cancel_queued_imagine_job(owner, second)
    assert not await db.claim_imagine_job(owner, second)


async def test_shutdown_while_waiting_marks_job_not_sent(client, monkeypatch):
    await sign_in(client)
    release, seen = asyncio.Event(), []
    monkeypatch.setattr(api, "generate_images", blocking_provider(release, seen))
    running = (await client.post("/api/imagine", json=background("đang chạy"))).json()["job"]
    waiting = (await client.post("/api/imagine", json=background("đang chờ"))).json()["job"]
    await wait_status(client, running["id"], "running")
    await api.shutdown_jobs()
    stopped = (await client.get(f"/api/imagine/{waiting['id']}")).json()["job"]
    assert stopped["status"] == "failed" and stopped["error"] == db.QUEUED_NOT_SENT
    assert await status_of(client, running["id"]) == "unknown"
    assert seen == ["đang chạy"]


async def test_style_is_appended_for_provider_and_stored_separately(client, monkeypatch):
    await sign_in(client)
    provider = AsyncMock(return_value=[imagine.GeneratedImage(imagine._MOCK_PNG, "image/png")])
    monkeypatch.setattr(api, "generate_images", provider)
    job = (await client.post("/api/imagine", json={"prompt": "  mèo ngủ  ", "style": "manga"})).json()["job"]
    assert provider.call_args.kwargs["prompt"] == "mèo ngủ " + api.IMAGINE_STYLES["manga"]
    assert job["prompt"] == "mèo ngủ" and job["style"] == "manga" and job["variation"] is False
    listed = (await client.get("/api/imagine")).json()["jobs"][0]
    assert listed["style"] == "manga"
    plain = (await client.post("/api/imagine", json={"prompt": "mèo"})).json()["job"]
    assert plain["style"] is None and provider.call_args.kwargs["prompt"] == "mèo"
    await wait_tasks()
    queued = await client.post("/api/imagine", json=background("mèo nền", style="pixel"))
    assert queued.status_code == 202 and queued.json()["job"]["style"] == "pixel"
    await wait_tasks()
    assert provider.call_args.kwargs["prompt"] == "mèo nền " + api.IMAGINE_STYLES["pixel"]


@pytest.mark.parametrize("style", ["anime", "MANGA ", "x" * 40])
async def test_unknown_style_never_calls_provider(client, monkeypatch, style):
    await sign_in(client)
    provider = AsyncMock()
    monkeypatch.setattr(api, "generate_images", provider)
    response = await client.post("/api/imagine", json={"prompt": "mèo", "style": style})
    if style == "MANGA ":
        # Chữ hoa và khoảng trắng thừa vẫn là cùng một phong cách.
        assert response.status_code == 200 and response.json()["job"]["style"] == "manga"
        return
    assert response.status_code in {400, 422}
    provider.assert_not_awaited()


async def test_variation_uses_library_output_as_reference(client, monkeypatch):
    await sign_in(client)
    first = (await client.post("/api/imagine", json={"prompt": "quán cà phê", "style": "painting"})).json()["job"]
    image_id = first["images"][0]["id"]
    provider = AsyncMock(return_value=[imagine.GeneratedImage(imagine._MOCK_PNG, "image/png")] * 2)
    monkeypatch.setattr(api, "generate_images", provider)
    response = await client.post("/api/imagine", json=background(
        "quán cà phê", n=2, variation=True, style="painting", source_image_id=image_id))
    assert response.status_code == 202
    await wait_tasks()
    job = (await client.get(f"/api/imagine/{response.json()['job']['id']}")).json()["job"]
    assert job["variation"] is True and job["root_image_id"] is None and len(job["images"]) == 2
    assert job["prompt"] == "quán cà phê" and job["source_images"][0]["parent_image_id"] == image_id
    sent = provider.call_args.kwargs
    assert sent["prompt"] == f"quán cà phê {api.VARIATION_INSTRUCTION} {api.IMAGINE_STYLES['painting']}"
    assert sent["source_image"].data == imagine._MOCK_PNG
    # Biến thể là lượt mới trong dòng ảnh, không phải bản sửa trong lịch sử của ảnh gốc.
    assert job["id"] in [row["id"] for row in (await client.get("/api/imagine")).json()["jobs"]]


async def test_bad_variation_requests_never_call_provider(client, monkeypatch):
    await sign_in(client)
    first = (await client.post("/api/imagine", json={"prompt": "gốc", "source_images": [upload()]})).json()["job"]
    output_id, source_id = first["images"][0]["id"], first["source_images"][0]["id"]
    provider = AsyncMock()
    monkeypatch.setattr(api, "generate_images", provider)
    cases = [
        {"source_images": [upload()]},
        {"source_images": [{"image_id": output_id}, {"image_id": output_id}]},
        {},
        {"source_image_id": source_id},
        {"source_image_id": output_id, "edit_parent_image_id": output_id},
    ]
    for extra in cases:
        response = await client.post("/api/imagine", json=background("biến thể", variation=True, **extra))
        assert response.status_code in {400, 404}, extra
    await wait_tasks()
    provider.assert_not_awaited()


async def test_background_job_waits_longer_than_chat_for_a_server_slot(client, monkeypatch):
    """5/12/2026: lượt ảnh chờ chỗ trên máy chủ quá 60 giây của Chat vẫn chạy, không báo "Đợi lâu quá"."""
    from core.rate_limit import Admission
    await sign_in(client)
    release, seen = asyncio.Event(), []
    monkeypatch.setattr(api, "generate_images", blocking_provider(release, seen))
    # Giới hạn chung rất ngắn, như 60 giây của Chat so với một lượt ảnh dài; lượt ảnh nền được chờ tới 5 giây.
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=0.05, cooldown=0)
    monkeypatch.setattr(api, "admission", gate)
    monkeypatch.setattr(api, "IMAGINE_QUEUE_TIMEOUT_SECONDS", 5)
    try:
        async with gate.slot("imagine:người khác"):
            job = (await client.post("/api/imagine", json=background("chờ lâu"))).json()["job"]
            await asyncio.sleep(0.2)
            assert await status_of(client, job["id"]) == "queued"
        await wait_status(client, job["id"], "running")
    finally:
        release.set()
        await wait_tasks()
    assert seen == ["chờ lâu"] and await status_of(client, job["id"]) == "complete"


async def test_background_job_still_gives_up_after_its_own_limit(client, monkeypatch):
    from core.rate_limit import Admission
    await sign_in(client)
    monkeypatch.setattr(api, "generate_images", blocking_provider(asyncio.Event(), []))
    gate = Admission(max_concurrent=1, max_queue=5, queue_timeout=5, cooldown=0)
    monkeypatch.setattr(api, "admission", gate)
    monkeypatch.setattr(api, "IMAGINE_QUEUE_TIMEOUT_SECONDS", 0.05)
    async with gate.slot("imagine:người khác"):
        job = (await client.post("/api/imagine", json=background("chờ quá lâu"))).json()["job"]
        await wait_status(client, job["id"], "failed")
    await wait_tasks()
    detail = (await client.get(f"/api/imagine/{job['id']}")).json()["job"]
    assert "Đợi lâu quá" in (detail.get("error") or "")
