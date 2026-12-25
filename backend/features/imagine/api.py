"""HTTP API cho Peto tạo ảnh — tách khỏi /api/chat."""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import io
import logging
import sqlite3
import uuid
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.routing import APIRoute
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

import storage as db
from ai.base import ProviderError
from ai.imagine import (
    ASPECT_RATIOS,
    QUALITIES,
    RESOLUTIONS,
    GeneratedImage,
    ImagineResultUncertain,
    generate_images,
)
from shared.attachments import IMAGE_MIMES, sniff_image_mime
from features.accounts.auth import current_owner
from features.usage import limits as usage_limits
from core import usage_events
from core.config import IMAGINE_MAX_CONCURRENT, IMAGINE_MAX_QUEUE, IMAGINE_MODEL, IMAGINE_OWNER_QUEUE, IMAGINE_QUEUE_TIMEOUT_SECONDS, IMAGINE_TIMEOUT_SECONDS, MAX_IMAGINE_N, MAX_IMAGINE_PROMPT_CHARS, MAX_IMAGINE_SOURCE_BYTES, UPLOAD_DIR
from core.rate_limit import Admission, AdmissionDenied

# Hàng riêng của Tạo ảnh, không lấy chỗ của Chat (2/12/2026).
admission = Admission(max_concurrent=IMAGINE_MAX_CONCURRENT, max_queue=IMAGINE_MAX_QUEUE)

MAX_SOURCE_TOTAL_BYTES = 16 * 1024 * 1024
MAX_REQUEST_BYTES = 24 * 1024 * 1024  # 16 MiB ảnh sau base64, cùng JSON và mô tả.


class ImagineRoute(APIRoute):
    """Chặn thân yêu cầu quá lớn trước khi FastAPI giải mã JSON/base64."""
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def limited(request: Request):
            if request.method == "POST" and self.path.startswith("/api/imagine"):
                declared = request.headers.get("content-length", "")
                if declared.isdigit() and int(declared) > MAX_REQUEST_BYTES:
                    raise HTTPException(413, "Ảnh gửi lên quá lớn. Tổng ảnh tham chiếu tối đa 16 MB.")
                body = bytearray()
                async for chunk in request.stream():
                    if len(body) + len(chunk) > MAX_REQUEST_BYTES:
                        raise HTTPException(413, "Ảnh gửi lên quá lớn. Tổng ảnh tham chiếu tối đa 16 MB.")
                    body.extend(chunk)
                # Request.body() của Starlette dùng bộ đệm này; giữ nguyên kiểm tra Pydantic/OpenAPI.
                request._body = bytes(body)
            return await handler(request)

        return limited


router = APIRouter(tags=["imagine"], route_class=ImagineRoute)


class SourceImageUpload(BaseModel):
    data: str = Field(min_length=1, max_length=4 * ((MAX_IMAGINE_SOURCE_BYTES + 2) // 3))


class SourceImageReference(BaseModel):
    data: str | None = Field(default=None, min_length=1, max_length=4 * ((MAX_IMAGINE_SOURCE_BYTES + 2) // 3))
    image_id: str | None = Field(default=None, min_length=1, max_length=64)


class ImagineRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=MAX_IMAGINE_PROMPT_CHARS)
    quality: str = "low"
    resolution: str = "1k"
    aspect_ratio: str = "auto"
    n: int = Field(default=1, ge=1, le=MAX_IMAGINE_N)
    source_image: SourceImageUpload | None = None
    source_image_id: str | None = Field(default=None, min_length=1, max_length=64)
    source_images: list[SourceImageReference] | None = Field(default=None, min_length=1, max_length=5)
    background: bool = False
    request_id: str | None = Field(default=None, min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    edit_parent_image_id: str | None = Field(default=None, min_length=1, max_length=64)
    style: str | None = Field(default=None, max_length=32)
    variation: bool = False


# Chip Phong cách (28/11/2026). Bốn kiểu đầu trùng nhãn với cọ chỉnh ảnh; câu ghép vào mô tả chỉ lúc gọi nhà cung
# cấp, còn mô tả lưu lại vẫn là chữ người dùng gõ. API ảnh của xAI không có trường style riêng.
IMAGINE_STYLES = {
    "realistic": "Thể hiện kết quả theo phong cách ảnh chụp chân thực.",
    "manga": "Thể hiện kết quả theo phong cách manga.",
    "illustration": "Thể hiện kết quả theo phong cách minh họa.",
    "painting": "Thể hiện kết quả theo phong cách tranh vẽ.",
    "pixel": "Thể hiện kết quả theo phong cách pixel art.",
    "render3d": "Thể hiện kết quả theo phong cách ảnh dựng 3D dễ thương.",
}
# Biến thể: ảnh gốc làm ảnh tham chiếu cùng mô tả cũ. Đã thử thật trên xAI ngày 28/11/2026: ra ảnh cùng chủ đề và
# không khí nhưng khác góc nhìn, không phải bản chép lại.
VARIATION_INSTRUCTION = "Tạo một biến thể khác của ảnh này: giữ chủ đề và không khí chung, đổi góc nhìn và chi tiết."


def _style(request: ImagineRequest) -> str | None:
    style = (request.style or "").strip().lower() or None
    if style is not None and style not in IMAGINE_STYLES:
        raise HTTPException(400, "Phong cách ảnh không hợp lệ.")
    return style


def _provider_prompt(request: ImagineRequest) -> str:
    """Mô tả gửi nhà cung cấp: chữ người dùng, rồi câu biến thể và câu phong cách nếu có."""
    parts = [request.prompt.strip()]
    if request.variation:
        parts.append(VARIATION_INSTRUCTION)
    style = _style(request)
    if style:
        parts.append(IMAGINE_STYLES[style])
    return " ".join(parts)


async def _check_variation(request: ImagineRequest, parents: list[dict | None]) -> None:
    """Biến thể nhận đúng một ảnh kết quả có sẵn trong thư viện, và là một lượt mới chứ không phải bản sửa."""
    if not request.variation:
        return
    if request.edit_parent_image_id or len(parents) != 1 or not parents[0]:
        raise HTTPException(400, "Biến thể cần đúng một ảnh đã tạo trong thư viện.")
    if parents[0]["kind"] != "output" or parents[0]["status"] != "complete":
        raise HTTPException(404, "Không tìm thấy ảnh để tạo biến thể.")


def _check_source(data: bytes) -> GeneratedImage:
    if not data or len(data) > MAX_IMAGINE_SOURCE_BYTES:
        raise HTTPException(400, f"Ảnh gốc phải nhỏ hơn hoặc bằng {MAX_IMAGINE_SOURCE_BYTES / 1024 / 1024:g} MB.")
    mime = sniff_image_mime(data)
    if mime not in {"image/png", "image/jpeg", "image/webp"}:
        raise HTTPException(400, "Ảnh gốc không hợp lệ. Peto nhận ảnh PNG, JPEG hoặc WebP để chỉnh sửa.")
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.width * image.height > 40_000_000:
                raise HTTPException(400, "Ảnh tham chiếu không được vượt quá 40 triệu điểm ảnh.")
            image.load()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(400, "Ảnh bị hỏng hoặc không đọc được. Bạn chọn lại ảnh nhé.") from None
    return GeneratedImage(data=data, mime=mime)


async def _source_image(request: ImagineRequest, owner: str) -> GeneratedImage | None:
    if request.source_image is not None and request.source_image_id is not None:
        raise HTTPException(400, "Chỉ chọn một ảnh gốc cho mỗi lượt sửa.")
    if request.source_image is not None:
        try:
            data = base64.b64decode(request.source_image.data, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(400, "Không đọc được ảnh gốc. Bạn thử chọn lại ảnh nhé.") from None
        return _check_source(data)
    if request.source_image_id is not None:
        record = await db.get_imagine_image(owner, request.source_image_id)
        if not record:
            raise HTTPException(404, "Không tìm thấy ảnh gốc. Bạn chọn lại ảnh nhé.")
        try:
            # Giới hạn cả ảnh có sẵn; không đọc toàn bộ tệp quá lớn vào bộ nhớ.
            with Path(record["path"]).open("rb") as file:
                data = file.read(MAX_IMAGINE_SOURCE_BYTES + 1)
        except FileNotFoundError:
            raise HTTPException(404, "Ảnh gốc đã bị xóa. Bạn chọn lại ảnh nhé.") from None
        return _check_source(data)
    return None


async def _sources(request: ImagineRequest, owner: str) -> tuple[list[GeneratedImage], list[dict | None]]:
    if request.source_images is not None and (request.source_image is not None or request.source_image_id is not None):
        raise HTTPException(400, "Không trộn danh sách ảnh với trường ảnh gốc cũ.")
    refs = request.source_images
    if refs is None:
        refs = [SourceImageReference(data=request.source_image.data if request.source_image else None, image_id=request.source_image_id)] if request.source_image or request.source_image_id else []
    images, parents = [], []
    for ref in refs:
        if (ref.data is None) == (ref.image_id is None):
            raise HTTPException(400, "Mỗi ảnh cần dữ liệu ảnh hoặc mã ảnh trong thư viện.")
        image = await _source_image(ImagineRequest(prompt=request.prompt, source_image=SourceImageUpload(data=ref.data) if ref.data else None, source_image_id=ref.image_id), owner)
        images.append(image)
        parents.append(await db.get_imagine_image(owner, ref.image_id) if ref.image_id else None)
        if sum(len(image.data) for image in images) > MAX_SOURCE_TOTAL_BYTES:
            raise HTTPException(400, "Tổng ảnh tham chiếu không được vượt quá 16 MB.")
    return images, parents


def _public_job(row: dict) -> dict:
    all_images = row.get("images") or []
    source = next((image for image in all_images if image.get("kind") == "source"), None)
    def public_source(image: dict) -> dict:
        return {"id": image["id"], "mime": image["mime"], "url": f"/api/imagine/images/{image['id']}", "parent_image_id": image.get("parent_image_id"), "parent_job_id": image.get("parent_job_id")}
    return {
        "id": row["id"],
        "prompt": row["prompt"],
        "quality": row["quality"],
        "resolution": row["resolution"],
        "aspect_ratio": row["aspect_ratio"],
        "created_at": row["created_at"],
        "status": row.get("status", "complete"), "error": row.get("error"), "n": row.get("n", 1),
        "updated_at": row.get("updated_at"), "request_id": row.get("request_id"),
        "root_image_id": row.get("root_image_id"), "edit_parent_image_id": row.get("edit_parent_image_id"), "edit_kind": row.get("edit_kind"),
        "style": row.get("style"), "variation": bool(row.get("variation")),
        "source_image": public_source(source) if source else None,
        "source_images": [public_source(image) for image in all_images if image.get("kind") == "source"],
        "images": [
            {
                "id": image["id"],
                "mime": image["mime"],
                "url": f"/api/imagine/images/{image['id']}",
                "liked": bool(image.get("liked")),
                "width": image.get("width"), "height": image.get("height"),
            }
            for image in all_images if image.get("kind", "output") == "output" and row.get("status", "complete") == "complete"
        ],
    }


def _read_sizes(paths: dict[str, str]) -> dict[str, tuple[int, int]]:
    sizes = {}
    for image_id, path in paths.items():
        try:
            with Image.open(path) as image:  # Chỉ đọc phần đầu tệp, không giải mã ảnh.
                sizes[image_id] = image.size
        except (OSError, ValueError, Image.DecompressionBombError):
            continue
    return sizes


async def _with_sizes(owner: str, rows: list[dict]) -> list[dict]:
    """Kích thước thật để lưới ảnh giữ đúng chỗ trước khi ảnh tải xong. Mỗi ảnh chỉ đo một lần rồi lưu lại."""
    missing = [image for row in rows if row.get("status", "complete") == "complete" for image in row.get("images") or []
               if image.get("kind", "output") == "output" and not image.get("width")]
    if missing:
        sizes = await asyncio.to_thread(_read_sizes, await db.imagine_image_paths(owner, [image["id"] for image in missing]))
        for image in missing:
            image["width"], image["height"] = sizes.get(image["id"], (None, None))
        if sizes:
            await db.set_imagine_image_sizes(owner, sizes)
    return rows


def _validate(request: ImagineRequest) -> tuple[str, str, str, str, int]:
    prompt = request.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Bạn chưa nhập mô tả ảnh.")
    quality = request.quality.strip().lower()
    resolution = request.resolution.strip().lower()
    aspect = request.aspect_ratio.strip()
    if quality not in QUALITIES:
        raise HTTPException(status_code=400, detail="Chọn chế độ Nhanh hoặc Chi tiết để tạo ảnh.")
    if resolution not in RESOLUTIONS:
        raise HTTPException(status_code=400, detail="Độ phân giải phải là 1k hoặc 2k")
    if aspect not in ASPECT_RATIOS:
        raise HTTPException(status_code=400, detail="Tỉ lệ khung hình không hợp lệ")
    _style(request)
    return prompt, quality, resolution, aspect, int(request.n)


@router.get("/api/imagine")
async def list_jobs(response: Response, owner: str = Depends(current_owner), before: str | None = Query(default=None, max_length=64)) -> dict:
    response.headers['Cache-Control'] = 'private, no-store'
    rows = await _with_sizes(owner, await db.list_imagine_jobs(owner, before=before))
    active = await db.list_imagine_jobs(owner, active_edits=True) if not before else []
    return {"jobs": [_public_job(row) for row in rows], "active_edits": [_public_job(row) for row in active]}


_tasks: set[asyncio.Task] = set()
_accept_lock = asyncio.Lock()
logger = logging.getLogger("peto_web.imagine")


async def shutdown_jobs() -> None:
    for task in list(_tasks):
        task.cancel()
    if _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)


async def _save_images(owner: str, job_id: str, images: list[GeneratedImage], kind: str, parents: list[dict | None] | None = None) -> None:
    folder = UPLOAD_DIR / "imagine" / job_id
    folder.mkdir(parents=True, exist_ok=True)
    for position, image in enumerate(images):
        image_id = uuid.uuid4().hex
        path = folder / f"{image_id}{IMAGE_MIMES.get(image.mime, '.jpg')}"
        parent = parents[position] if parents else None
        try:
            path.write_bytes(image.data)
            await db.add_imagine_image(image_id=image_id, job_id=job_id, owner=owner, mime=image.mime,
                                       path=str(path), kind=kind, position=position,
                                       parent_image_id=parent["id"] if parent else None,
                                       parent_job_id=parent["job_id"] if parent else None)
        except BaseException:
            path.unlink(missing_ok=True)
            raise


async def _generate(request: ImagineRequest, owner: str, sources: list[GeneratedImage]) -> list[GeneratedImage]:
    _, quality, resolution, aspect, n = _validate(request)
    kwargs = {"source_images": sources} if len(sources) > 1 else {"source_image": sources[0] if sources else None}
    async with admission.slot(f"imagine:{owner}"):
        async with asyncio.timeout(IMAGINE_TIMEOUT_SECONDS):
            images = await generate_images(prompt=_provider_prompt(request), quality=quality, resolution=resolution, aspect_ratio=aspect, n=n, **kwargs)
    usage_events.charge_images(owner, service='xai', model=IMAGINE_MODEL, slug=IMAGINE_MODEL, images=len(images))
    return images


# Hàng chờ theo tài khoản (28/11/2026): các lượt của cùng một người chạy lần lượt theo thứ tự nhận (asyncio.Lock
# xếp hàng FIFO). Chỉ nằm trong tiến trình này, như mọi tác vụ nền khác của backend.
_owner_turns: dict[str, tuple[asyncio.Lock, int]] = {}


@asynccontextmanager
async def _owner_turn(owner: str):
    lock, users = _owner_turns.get(owner, (asyncio.Lock(), 0))
    _owner_turns[owner] = (lock, users + 1)
    try:
        async with lock:
            yield
    finally:
        lock, users = _owner_turns[owner]
        if users <= 1:
            _owner_turns.pop(owner, None)
        else:
            _owner_turns[owner] = (lock, users - 1)


async def _run_job(request: ImagineRequest, owner: str, job_id: str, sources: list[GeneratedImage]) -> None:
    claimed = False
    try:
        # Đang chờ: trước hết tới lượt của tài khoản, rồi tới lượt admission chung của máy chủ.
        _, quality, resolution, aspect, n = _validate(request)
        kwargs = {"source_images": sources} if len(sources) > 1 else {"source_image": sources[0] if sources else None}
        async with _owner_turn(owner):
            # Không tính cooldown: số lượt đã bị giới hạn lúc nhận, và lượt chờ nối ngay sau lượt trước. Chờ chỗ trên máy
            # chủ lâu hơn Chat (IMAGINE_QUEUE_TIMEOUT_SECONDS): trang hỏi lại trạng thái, không giữ kết nối.
            async with admission.slot(f"imagine:{owner}", cooldown=False, queue_timeout=IMAGINE_QUEUE_TIMEOUT_SECONDS):
                # Người dùng đã bỏ lượt trong lúc chờ: không gọi nhà cung cấp.
                claimed = await db.claim_imagine_job(owner, job_id)
                if not claimed:
                    return
                async with asyncio.timeout(IMAGINE_TIMEOUT_SECONDS):
                    images = await generate_images(prompt=_provider_prompt(request), quality=quality, resolution=resolution, aspect_ratio=aspect, n=n, **kwargs)
        usage_events.charge_images(owner, service='xai', model=IMAGINE_MODEL, slug=IMAGINE_MODEL, images=len(images))
        await _save_images(owner, job_id, images, "output")
        await db.update_imagine_job(owner, job_id, "complete")
    except AdmissionDenied as err:
        await db.update_imagine_job(owner, job_id, "failed", err.message)
    except ImagineResultUncertain as err:
        await db.update_imagine_job(owner, job_id, "unknown", str(err))
    except ProviderError as err:
        await db.update_imagine_job(owner, job_id, "failed", str(err))
    except (TimeoutError, asyncio.CancelledError):
        if not claimed:
            await db.update_imagine_job(owner, job_id, "failed", db.QUEUED_NOT_SENT)
            return
        await db.discard_imagine_outputs(owner, job_id)
        await db.update_imagine_job(owner, job_id, "unknown", "Chưa xác nhận được kết quả từ dịch vụ tạo ảnh. Peto không tự gửi lại lượt này.")
    except Exception:
        logger.exception("Không lưu được kết quả tạo ảnh")
        await db.discard_imagine_outputs(owner, job_id)
        await db.update_imagine_job(owner, job_id, "unknown", "Chưa lưu được kết quả. Peto không tự gửi lại lượt này để tránh tạo trùng.")


@router.post("/api/imagine")
async def create_job(request: ImagineRequest, owner: str = Depends(current_owner)):
    prompt, quality, resolution, aspect, n = _validate(request)
    if request.background:
        if not request.request_id:
            raise HTTPException(400, "Thiếu mã yêu cầu tạo ảnh.")
        fingerprint = hashlib.sha256(request.model_dump_json(exclude={"request_id", "background"}).encode()).hexdigest()
        async with _accept_lock:
            previous = await db.get_imagine_request(owner, request.request_id)
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise HTTPException(409, "Mã yêu cầu đã được dùng cho một lượt khác.")
                row = await db.get_imagine_job(owner, previous["job_id"])
                if not row:
                    raise HTTPException(410, "Lượt ảnh này đã bị xóa; yêu cầu cũ không được gửi lại.")
                return {"job": _public_job(row)}
            await usage_limits.guard(owner)
            sources, parents = await _sources(request, owner)
            await _check_variation(request, parents)
            revision = await _revision_context(request, owner, sources, parents)
            try:
                job_id = await db.create_imagine_job(owner=owner, prompt=prompt, quality=quality, resolution=resolution,
                    aspect_ratio=aspect, status="queued", n=n, request_id=request.request_id, fingerprint=fingerprint,
                    style=_style(request), variation=request.variation, **revision)
            except LookupError as err:
                raise HTTPException(404, str(err)) from err
            except db.ImagineQueueFull as err:
                raise HTTPException(429, _queue_full_message(err.reason)) from err
            except (ValueError, sqlite3.IntegrityError) as err:
                raise HTTPException(429, _queue_full_message("server")) from err
            try:
                await _save_images(owner, job_id, sources, "source", parents)
            except Exception:
                await db.update_imagine_job(owner, job_id, "failed")
                await db.delete_imagine_job(owner, job_id)
                raise
            row = await db.get_imagine_job(owner, job_id)
            options = request.model_copy(update={"source_images": None, "source_image": None, "source_image_id": None})
            task = asyncio.create_task(_run_job(options, owner, job_id, sources))
            _tasks.add(task)
            task.add_done_callback(_tasks.discard)
            return JSONResponse(status_code=202, content={"job": _public_job(row)})

    # Tương thích với bản frontend cũ: trả kết quả trong cùng request.
    await usage_limits.guard(owner)
    sources, parents = await _sources(request, owner)
    await _check_variation(request, parents)
    revision = await _revision_context(request, owner, sources, parents)
    try:
        images = await _generate(request, owner, sources)
    except AdmissionDenied as err:
        raise HTTPException(429, err.message) from err
    except ProviderError as err:
        raise HTTPException(502, str(err)) from err
    except TimeoutError as err:
        raise HTTPException(504, "Peto tạo ảnh lâu quá nên đã dừng lượt này. Bạn có thể thử lại.") from err
    try:
        job_id = await db.create_imagine_job(owner=owner, prompt=prompt, quality=quality, resolution=resolution, aspect_ratio=aspect, n=n,
                                             style=_style(request), variation=request.variation, **revision)
    except LookupError as err:
        raise HTTPException(404, str(err)) from err
    try:
        await _save_images(owner, job_id, sources, "source", parents)
        await _save_images(owner, job_id, images, "output")
    except Exception:
        await db.delete_imagine_job(owner, job_id)
        raise
    return {"job": _public_job(await db.get_imagine_job(owner, job_id))}


def _queue_full_message(reason: str) -> str:
    if reason == "owner":
        return (f"Bạn đã có {IMAGINE_OWNER_QUEUE + 1} lượt ảnh đang chạy và chờ. Đợi bớt một lượt nhé."
                if IMAGINE_OWNER_QUEUE else "Bạn đã có lượt ảnh đang chạy. Đợi lượt đó xong nhé.")
    return "Máy chủ đang tạo nhiều ảnh quá. Thử lại sau chút nhé."


async def _revision_context(request: ImagineRequest, owner: str, sources: list, parents: list) -> dict:
    if not request.edit_parent_image_id:
        return {}
    parent = await db.get_imagine_image(owner, request.edit_parent_image_id)
    if not parent or parent["kind"] != "output" or parent["status"] != "complete":
        raise HTTPException(404, "Không tìm thấy phiên bản ảnh để chỉnh sửa.")
    if not sources or (parents[0] and parents[0]["id"] != parent["id"]):
        raise HTTPException(400, "Ảnh tham chiếu đầu tiên phải là phiên bản đang chỉnh sửa.")
    return {"root_image_id": parent["root_image_id"] or parent["id"], "edit_parent_image_id": parent["id"], "edit_kind": "ai"}


@router.get("/api/imagine/images/{image_id}/workspace")
async def get_workspace(image_id: str, response: Response, owner: str = Depends(current_owner)):
    response.headers['Cache-Control'] = 'private, no-store'
    workspace = await db.get_imagine_workspace(owner, image_id)
    if not workspace:
        raise HTTPException(404, "Không tìm thấy ảnh hoặc lịch sử chỉnh sửa.")
    return {"root_image_id": workspace["root_image_id"], "root_job": _public_job(workspace["root_job"]),
            "jobs": [_public_job(job) for job in workspace["jobs"]]}


class RevisionRequest(SourceImageUpload):
    operation: Literal["crop", "brush"]
    request_id: str = Field(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")


@router.post("/api/imagine/images/{image_id}/revisions")
async def save_revision(image_id: str, request: RevisionRequest, owner: str = Depends(current_owner)):
    # Cắt/vẽ lưu ngay trên máy chủ, không gọi nhà cung cấp AI; mã yêu cầu tránh bản lưu trùng.
    fingerprint = hashlib.sha256((image_id + request.model_dump_json(exclude={"request_id"})).encode()).hexdigest()
    async with _accept_lock:
        previous = await db.get_imagine_request(owner, request.request_id)
        if previous:
            if previous["fingerprint"] != fingerprint:
                raise HTTPException(409, "Mã lưu đã được dùng cho một bản chỉnh sửa khác.")
            row = await db.get_imagine_job(owner, previous["job_id"])
            if not row:
                raise HTTPException(410, "Bản ảnh này đã bị xóa.")
            return {"job": _public_job(row)}
        parent = await db.get_imagine_image(owner, image_id)
        if not parent or parent["kind"] != "output" or parent["status"] != "complete":
            raise HTTPException(404, "Không tìm thấy phiên bản ảnh để lưu chỉnh sửa.")
        try:
            image = _check_source(base64.b64decode(request.data, validate=True))
        except (binascii.Error, ValueError):
            raise HTTPException(400, "Không đọc được bản chỉnh sửa.") from None
        job = await db.get_imagine_job(owner, parent["job_id"])
        try:
            job_id = await db.create_imagine_job(owner=owner, prompt=job["prompt"], quality=job["quality"],
                resolution=job["resolution"], aspect_ratio="auto", status="saving", request_id=request.request_id,
                fingerprint=fingerprint, root_image_id=parent["root_image_id"] or image_id,
                edit_parent_image_id=image_id, edit_kind=request.operation)
        except LookupError as err:
            raise HTTPException(404, str(err)) from err
        try:
            await _save_images(owner, job_id, [image], "output")
            await db.update_imagine_job(owner, job_id, "complete")
        except BaseException:
            await db.update_imagine_job(owner, job_id, "failed")
            await db.delete_imagine_job(owner, job_id)
            raise
        return {"job": _public_job(await db.get_imagine_job(owner, job_id))}


@router.get("/api/imagine/requests/{request_id}")
async def get_request(request_id: str, response: Response, owner: str = Depends(current_owner)):
    response.headers['Cache-Control'] = 'private, no-store'
    # Đợi lượt POST đang lưu ảnh tham chiếu, tránh báo chưa nhận khi lưu chưa xong.
    async with _accept_lock:
        previous = await db.get_imagine_request(owner, request_id)
    if not previous:
        raise HTTPException(404, "Máy chủ chưa nhận lượt tạo ảnh này.")
    row = await db.get_imagine_job(owner, previous["job_id"])
    if not row:
        raise HTTPException(410, "Lượt ảnh này đã bị xóa.")
    return {"job": _public_job(row)}


@router.get("/api/imagine/{job_id}")
async def get_job(job_id: str, response: Response, owner: str = Depends(current_owner)):
    response.headers['Cache-Control'] = 'private, no-store'
    row = await db.get_imagine_job(owner, job_id)
    if not row:
        raise HTTPException(404, "Không tìm thấy lượt ảnh.")
    await _with_sizes(owner, [row])
    result = _public_job(row)
    if row["status"] != "complete":
        result["images"] = []
    return {"job": result}


@router.get("/api/imagine/images/{image_id}")
async def get_image(
    image_id: str,
    owner: str = Depends(current_owner),
    download: int = Query(default=0),
):
    record = await db.get_imagine_image(owner, image_id)
    if not record:
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh")
    path = Path(record["path"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh")
    ext = path.suffix or ".jpg"
    return FileResponse(
        path,
        media_type=record["mime"],
        filename=f"peto-{image_id}{ext}",
        content_disposition_type="attachment" if download else "inline",
        headers={"Cache-Control": "private, max-age=3600"},
    )


class LikeRequest(BaseModel):
    liked: bool


@router.delete("/api/imagine/images/{image_id}")
async def delete_image(image_id: str, owner: str = Depends(current_owner)) -> dict:
    """Xóa một ảnh trong thư viện; lượt không còn ảnh nào thì bị xóa theo."""
    try:
        result = await db.delete_imagine_image(owner, image_id)
    except ValueError as err:
        raise HTTPException(409, str(err)) from err
    if result is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh")
    return {"deleted": True, "job_deleted": result == "job"}


@router.put("/api/imagine/images/{image_id}/like")
async def like_image(image_id: str, request: LikeRequest, owner: str = Depends(current_owner)) -> dict:
    if not await db.set_imagine_image_liked(owner, image_id, request.liked):
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh")
    return {"liked": request.liked}


@router.delete("/api/imagine/{job_id}")
async def delete_job(job_id: str, owner: str = Depends(current_owner)) -> dict:
    row = await db.get_imagine_job(owner, job_id)
    # Lượt còn chờ thì bỏ được ngay, chưa gửi đi nên không tốn gì; lượt vừa kịp bắt đầu thì phải đợi xong.
    if row and row["status"] == "queued" and await db.cancel_queued_imagine_job(owner, job_id):
        return {"deleted": True, "cancelled": True}
    if row and row["status"] in {"queued", "running"}:
        raise HTTPException(409, "Lượt này đang tạo ảnh. Đợi lượt tạo ảnh kết thúc trước khi xóa nhé.")
    try:
        deleted = await db.delete_imagine_job(owner, job_id)
    except ValueError as err:
        raise HTTPException(409, str(err)) from err
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh")
    return {"deleted": True}
