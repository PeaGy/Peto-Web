"""Peto Agent: đăng nhập CLI bằng mã thiết bị và gọi mô hình từng bước cho CLI trên máy người dùng.

CLI giữ vòng lặp và chạy công cụ ngay trên máy người dùng. Máy chủ chỉ:
- cấp token cho từng máy khi người dùng bấm Cho phép trên web, và chỉ lưu mã băm của token;
- kiểm mức dùng của tài khoản (phiên 5 giờ, tuần) như Chat; từ 11/12/2026 không còn hạn mức bước theo ngày;
- gọi mô hình bằng token xAI của máy chủ, không bao giờ gửi token đó xuống CLI.

Mã thiết bị đang chờ nằm trong RAM như hàng chờ giọng nói, nên backend chạy
một tiến trình; khởi động lại giữa lúc đăng nhập thì CLI phải chạy lại lệnh login.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import json
import logging
import secrets
import time
import zlib
from collections.abc import AsyncIterator
from datetime import datetime
from zoneinfo import ZoneInfo

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect

from ai import models as ai_models
from features.accounts import auth
import storage as db
from features.agent.cli_release import old_cli_version
from features.agent.tools import FEATURES, explore_schemas, tool_schemas
from features.agent import assembly, budget, partial_usage
from features.agent.step_limits import StepLimits, ticking
from features.usage import limits as usage_limits
from ai.agent import agent_step
from shared.attachments import sniff_image_mime
from ai.base import ProviderError, billed_searches
from shared.time_tools import agent_time_context, resolve_timezone
from core import usage_events
from core.body_budget import BodyBudget, Hold
from core.config import (
    AGENT_BODY_IDLE_SECONDS, AGENT_DISABLED_SOURCES, AGENT_MAX_CONCURRENT, AGENT_MAX_QUEUE, AGENT_MAX_REQUEST_BYTES,
    AGENT_MODEL, AGENT_OWNER_BODY_BYTES, AGENT_OWNER_CONCURRENT, AGENT_OWNER_QUEUE, AGENT_QUEUE_TIMEOUT_SECONDS,
    AGENT_REASONING, AGENT_SLOW_STEP_SECONDS, AGENT_TOKEN_IDLE_DAYS, AGENT_TOTAL_BODY_BYTES, AGENT_WEB_SEARCH, provider_from_owner,
)
from prompts import agent as agent_prompts  # noqa: F401 - test và module khác lấy qua đây
from core.rate_limit import AdmissionDenied, FairAdmission

logger = logging.getLogger("peto_web.agent")
router = APIRouter(prefix="/api/agent", tags=["agent"])

CODE_NOT_FOUND = "Yêu cầu kết nối này không đúng hoặc đã hết hạn. Đăng nhập lại từ Peto Agent để có yêu cầu mới."
CODE_TTL_SECONDS = 600
POLL_INTERVAL_SECONDS = 3
MAX_PENDING_CODES = 50
MAX_ITEMS = 300
# web_search_call là mục do chính dịch vụ AI sinh ra khi tìm web; CLI gửi lại nguyên văn để hội thoại không hụt mục.
ALLOWED_ITEM_TYPES = {"message", "function_call", "function_call_output", "reasoning", "web_search_call"}
# Ảnh CLI dán kèm tin (Alt+V, kéo thả). CLI giữ 4 ảnh gần nhất và thu nhỏ mỗi ảnh dưới 2 MB; máy chủ nới hơn một chút.
MAX_STEP_IMAGES = 8
MAX_STEP_IMAGE_BYTES = 3 * 1024 * 1024
STEP_IMAGE_MIMES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
BAD_IMAGE = "Ảnh gửi kèm không hợp lệ. Peto nhận ảnh PNG, JPEG, GIF hoặc WebP."
# Mức suy nghĩ CLI chọn bằng /effort. Từ 11/12/2026 không còn tính bước: mọi lần gọi trừ vào mức dùng theo chi phí thật.
EFFORTS = frozenset({"none", "low", "medium", "high", "xhigh", "max"})
# Bỏ các ký tự dễ đọc nhầm như O/0 và I/1.
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# Báo cho ứng dụng chờ chừng này giây rồi gửi lại khi hàng đầy. Phải dưới 10: ứng dụng bỏ cuộc luôn khi máy chủ bảo chờ
# lâu hơn.
BUSY_RETRY_SECONDS = 4.0
# Hàng chờ riêng: một tác vụ agent nhiều bước không được chiếm suất chạy của chat, và mỗi tài khoản có phần của mình.
admission = FairAdmission(max_concurrent=AGENT_MAX_CONCURRENT, per_owner=AGENT_OWNER_CONCURRENT,
                          max_queue=AGENT_MAX_QUEUE, owner_queue=AGENT_OWNER_QUEUE,
                          queue_timeout=AGENT_QUEUE_TIMEOUT_SECONDS, retry_after=BUSY_RETRY_SECONDS)
# Bộ nhớ của thân yêu cầu đang đọc, đang chờ và đang chạy, dùng chung cho /step, cổng của ứng dụng và cổng AIRI.
# Tài khoản giữ không quá ngần này thì không bị trần chung từ chối: đủ cho một bước thường, vốn chỉ vài trăm KB.
SMALL_BODY_BYTES = 4 * 1024 * 1024
request_bodies = BodyBudget(per_owner=AGENT_OWNER_BODY_BYTES, total=AGENT_TOTAL_BODY_BYTES, small=SMALL_BODY_BYTES,
                            owner_requests=AGENT_OWNER_CONCURRENT + AGENT_OWNER_QUEUE, retry_after=BUSY_RETRY_SECONDS)
BODY_STALLED = "Peto chờ mãi không nhận được phần còn lại của yêu cầu. Kiểm tra mạng rồi thử lại nhé."
MEMORY_FULL = "Peto đang giữ nhiều yêu cầu lớn cùng lúc, thử lại sau chút nhé."
# Dòng giữ kết nối khi dịch vụ AI im (Cloudflare cắt luồng im khoảng 100 giây; xAI im suốt lúc viết lời gọi công cụ).
STEP_PING_SECONDS = 15.0
# device_code -> {user_code, name, expires_at, status: pending|approved|denied, owner}
pending_codes: dict[str, dict] = {}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _today() -> str:
    return datetime.now(ZoneInfo(resolve_timezone())).date().isoformat()


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _purge_codes() -> None:
    now = time.monotonic()
    for code in [code for code, entry in pending_codes.items() if entry["expires_at"] <= now]:
        del pending_codes[code]


def _new_user_code() -> str:
    while True:
        raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        code = f"{raw[:4]}-{raw[4:]}"
        if all(entry["user_code"] != code for entry in pending_codes.values()):
            return code


def _find_pending(user_code: str) -> dict | None:
    _purge_codes()
    compact = "".join(char for char in user_code.upper() if char.isalnum())
    if len(compact) != 8:
        return None
    code = f"{compact[:4]}-{compact[4:]}"
    return next(
        (entry for entry in pending_codes.values() if entry["user_code"] == code and entry["status"] == "pending"),
        None,
    )


def _clean_name(value: str) -> str:
    name = " ".join("".join(char if char.isprintable() else " " for char in value).split())
    return name[:60] or "Máy chưa đặt tên"


def _account_name(user: dict | None) -> str:
    if not user:
        return "tài khoản của bạn"
    return user.get("display_name") or user.get("username") or "tài khoản của bạn"


async def web_owner(owner: str = Depends(auth.current_owner)) -> str:
    """Dependency cho các thao tác trên web: đã đăng nhập."""
    return owner


async def device_auth(request: Request) -> dict:
    """Dependency cho CLI: token Bearer còn hiệu lực."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Máy này chưa đăng nhập Peto Agent. Chạy peto login.")
    device = await db.find_agent_device(_hash(token), idle_seconds=AGENT_TOKEN_IDLE_DAYS * 86400)
    if not device:
        raise HTTPException(
            status_code=401,
            detail="Phiên Peto Agent đã hết hạn hoặc máy đã bị ngắt kết nối. Chạy peto login để đăng nhập lại.",
        )
    # Token của khóa không còn hợp lệ (tài khoản khách cũ, đã bỏ) coi như đã thu hồi.
    if not provider_from_owner(device["owner"]):
        raise HTTPException(status_code=401, detail="Phiên Peto Agent đã hết hạn. Chạy peto login để đăng nhập lại.")
    # Chỉ ghi lần dùng cuối khi đã cách hơn một phút, đỡ ghi SQLite ở mỗi bước.
    if time.time() - device["last_used_at"] > 60:
        await db.touch_agent_device(device["owner"], device["id"])
    return device


# --- Mã thiết bị -----------------------------------------------------------
# Hai route có đường dẫn cố định phải khai trước /device/{user_code}, không thì "start" và "token" bị hiểu là mã.

class DeviceStart(BaseModel):
    name: str = Field(default="", max_length=200)


class DeviceToken(BaseModel):
    device_code: str = Field(min_length=16, max_length=200)


class DeviceAnswer(BaseModel):
    allow: bool


@router.post("/device/start")
async def device_start(body: DeviceStart) -> dict:
    _purge_codes()
    if len(pending_codes) >= MAX_PENDING_CODES:
        raise HTTPException(status_code=429, detail="Đang có quá nhiều yêu cầu kết nối. Thử lại sau vài phút nhé.")
    device_code = secrets.token_urlsafe(32)
    user_code = _new_user_code()
    pending_codes[device_code] = {
        "user_code": user_code,
        "name": _clean_name(body.name),
        "requested_at": time.time(),
        "expires_at": time.monotonic() + CODE_TTL_SECONDS,
        "status": "pending",
        "owner": None,
    }
    # Chỉ trả liên kết khi PETO_FRONTEND_URL là địa chỉ tuyệt đối; không thì CLI tự ghép từ địa chỉ máy chủ.
    link = auth._frontend_url(agent_code=user_code)
    return {
        "device_code": device_code,
        "user_code": user_code,
        "verification_url": link if link.startswith(("http://", "https://")) else None,
        "expires_in": CODE_TTL_SECONDS,
        "interval": POLL_INTERVAL_SECONDS,
    }


@router.post("/device/token")
async def device_token(body: DeviceToken) -> dict:
    _purge_codes()
    entry = pending_codes.get(body.device_code)
    if not entry:
        raise HTTPException(status_code=410, detail="Mã kết nối đã hết hạn. Chạy lại peto login nhé.")
    if entry["status"] == "pending":
        raise HTTPException(status_code=428, detail="Đang chờ bạn bấm Cho phép trên web.")
    # Token chỉ cấp đúng một lần: lấy xong là mã biến mất.
    del pending_codes[body.device_code]
    owner = entry["owner"]
    if entry["status"] != "approved" or not owner:
        raise HTTPException(status_code=403, detail="Kết nối đã bị từ chối trên web.")
    token = "peto_" + secrets.token_urlsafe(32)
    device = await db.create_agent_device(owner=owner, name=entry["name"], token_hash=_hash(token))
    return {
        "token": token,
        "device_id": device["id"],
        "device_name": device["name"],
        "account": _account_name(await db.get_user(owner)),
    }


@router.get("/device/{user_code}")
async def device_info(user_code: str, owner: str = Depends(web_owner)) -> dict:
    entry = _find_pending(user_code)
    if not entry:
        raise HTTPException(status_code=404, detail=CODE_NOT_FOUND)
    return {
        "user_code": entry["user_code"],
        "name": entry["name"],
        "requested_at": entry["requested_at"],
        "expires_in": max(0, int(entry["expires_at"] - time.monotonic())),
    }


@router.post("/device/{user_code}")
async def device_answer(user_code: str, body: DeviceAnswer, owner: str = Depends(web_owner)) -> dict:
    entry = _find_pending(user_code)
    if not entry:
        raise HTTPException(status_code=404, detail=CODE_NOT_FOUND)
    entry["status"] = "approved" if body.allow else "denied"
    entry["owner"] = owner if body.allow else None
    return {"allowed": body.allow, "name": entry["name"]}


# --- Quản lý máy trên web -------------------------------------------------

@router.get("/devices")
async def list_devices(owner: str = Depends(web_owner)) -> dict:
    return {
        "devices": await db.list_agent_devices(owner),
    }


@router.delete("/devices")
async def revoke_all_devices(owner: str = Depends(web_owner)) -> dict:
    """Ngắt mọi máy đã kết nối, như "Log out of all devices" của Claude (chủ web chọn 11/12/2026)."""
    return {"revoked": await db.revoke_all_agent_devices(owner)}


@router.delete("/devices/{device_id}")
async def revoke_device(device_id: str, owner: str = Depends(web_owner)) -> dict:
    if not await db.revoke_agent_device(owner, device_id):
        raise HTTPException(status_code=404, detail="Không tìm thấy máy này.")
    return {"revoked": True}


# --- Dành cho CLI ----------------------------------------------------------

async def _usage(owner: str) -> dict:
    """Phần mức dùng của /me, rút từ đúng số liệu trang Cài đặt → Mức dùng đọc (features/usage/api.py)."""
    from features.usage.api import weekly_usage

    full = await weekly_usage(owner)
    session = full["session"]
    return {
        "plan": full["tier_label"],
        "unlimited": full["unlimited"],
        "measuring": full["measuring"],
        "session": {"hours": session["hours"], "used_percent": session["used_percent"],
                    "resets_at": session["resets_at"]},
        "week": {"used_percent": full["used_percent"], "started_at": full["started_at"], "resets_at": full["resets_at"]},
        "blocked": full["blocked"],
    }


@router.get("/me")
async def me(device: dict = Depends(device_auth)) -> dict:
    owner = device["owner"]
    usage = await db.get_agent_usage(owner, _today())
    return {
        "account": _account_name(await db.get_user(owner)),
        "device_name": device["name"],
        # Mức dùng phiên 5 giờ và tuần, chung với Chat, Companion và Tạo ảnh (chỉ phần trăm, không số tiền). Từ
        # 11/12/2026 thay cho số bước trong ngày; CLI và bản desktop cũ không thấy steps_* thì ẩn phần bước.
        "usage": await _usage(owner),
        # Tổng token cả ngày, tính cả phần hội thoại gửi lại ở mỗi bước: đúng lượng dịch vụ AI tính.
        "tokens_used": usage["input_tokens"] + usage["output_tokens"],
        # CLI dùng mức này khi người dùng chưa chọn bằng /effort.
        "default_effort": AGENT_REASONING,
        # Bản peto mới nhất; peto cũ (Python) thấy cao hơn mình thì mời cập nhật. peto mới hỏi /api/agent/cli/release.
        "cli_version": await old_cli_version(),
        # Model tài khoản này chọn được bằng /model.
        "models": [{**row, "context_limits": budget.limits(row["key"])}
                   for row in ai_models.public(ai_models.usable(owner, "agent"))],
        # Khả năng máy chủ hiểu: CLI chỉ khai báo khả năng mới khi máy chủ có trong danh sách, để CLI mới gặp máy chủ
        # chưa cập nhật vẫn chạy như cũ (kết quả công cụ do CLI dựng phải khớp mô tả do máy chủ gửi).
        "agent_features": sorted(FEATURES),
        "context_transport": {"max_items": MAX_ITEMS, "max_request_bytes": AGENT_MAX_REQUEST_BYTES},
        # Nguồn trực tiếp chủ web đang tạm tắt (PETO_AGENT_DISABLED_SOURCES); CLI ẩn model của chúng khi mở phiên.
        "disabled_sources": list(AGENT_DISABLED_SOURCES),
    }


@router.post("/logout")
async def logout(device: dict = Depends(device_auth)) -> dict:
    await db.revoke_agent_device(device["owner"], device["id"])
    return {"revoked": True}


TOO_LARGE = "Bước gửi lên quá lớn. Gõ /new (bản cũ: /moi) để bắt đầu hội thoại mới, hoặc đọc ít tệp và gửi ít ảnh hơn mỗi lần."


BAD_ENCODING = "Cổng agent chỉ nhận thân yêu cầu không nén hoặc nén gzip."
BAD_GZIP = "Thân yêu cầu nén gzip bị hỏng hoặc bị cắt dở."


async def _chunks(request: Request) -> AsyncIterator[bytes]:
    """Các đoạn thân yêu cầu; lỗi 408 khi AGENT_BODY_IDLE_SECONDS giây liền không nhận thêm byte nào."""
    stream = request.stream()
    while True:
        try:
            async with asyncio.timeout(AGENT_BODY_IDLE_SECONDS):
                chunk = await anext(stream, None)
        except TimeoutError:
            raise HTTPException(status_code=408, detail=BODY_STALLED) from None
        if chunk is None:
            return
        yield chunk


async def _read_body(request: Request, limit: int | None = None, message: str = TOO_LARGE, *,
                     hold: Hold | None = None) -> bytes:
    """Đọc thân yêu cầu, dừng ngay khi quá ``limit`` byte (mặc định trần của /step).

    Peto Harness nén gzip các bước lớn để đường gửi lên ngắn hơn. Trần áp cho cả phần nén lẫn phần đã giải nén, nên một
    thân nén nhỏ nhưng nở to ("bom nén") cũng bị từ chối trước khi chiếm bộ nhớ.

    ``hold``: chỗ trong trần bộ nhớ chung; cộng dần số byte đã đọc, AdmissionDenied khi vượt trần.
    """
    limit = AGENT_MAX_REQUEST_BYTES if limit is None else limit
    too_large = HTTPException(status_code=413, detail=message)
    encoding = request.headers.get("content-encoding", "").strip().lower()
    if encoding not in ("", "identity", "gzip"):
        raise HTTPException(status_code=415, detail=BAD_ENCODING)
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise too_large
    body = bytearray()
    if encoding != "gzip":
        if hold and declared.isdigit():
            hold.expect(int(declared))  # không còn chỗ thì từ chối ngay, khỏi đọc dở
        async for chunk in _chunks(request):
            body.extend(chunk)
            if len(body) > limit:
                raise too_large
            if hold:
                hold.reach(len(body))
        return bytes(body)
    inflater = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)  # chỉ nhận khung gzip
    received = 0
    try:
        async for chunk in _chunks(request):
            if not chunk:  # Starlette kết thúc luồng bằng một đoạn rỗng
                continue
            received += len(chunk)
            if received > limit or inflater.eof:
                raise too_large if received > limit else HTTPException(status_code=400, detail=BAD_GZIP)
            # Giải nén tối đa limit + 1 byte: chạm mức đó nghĩa là thân thật vượt trần.
            body.extend(inflater.decompress(chunk, limit + 1 - len(body)))
            if len(body) > limit or inflater.unconsumed_tail:
                raise too_large
            if hold:
                hold.reach(len(body))
    except zlib.error:
        raise HTTPException(status_code=400, detail=BAD_GZIP) from None
    if not inflater.eof or inflater.unused_data:
        raise HTTPException(status_code=400, detail=BAD_GZIP)
    return bytes(body)


def _check_image(part: dict) -> None:
    """Ảnh chỉ nhận dạng data URL đúng loại: không nhận địa chỉ web, để dịch vụ AI không phải tải gì theo lệnh của CLI."""
    url = part.get("image_url")
    if set(part) - {"type", "image_url", "detail"} or part.get("detail", "auto") not in {"auto", "low", "high"}:
        raise HTTPException(status_code=400, detail=BAD_IMAGE)
    if not isinstance(url, str) or not url.startswith("data:"):
        raise HTTPException(status_code=400, detail=BAD_IMAGE)
    header, separator, encoded = url.partition(",")
    mime = header[len("data:"):].removesuffix(";base64")
    if not separator or not header.endswith(";base64") or mime not in STEP_IMAGE_MIMES:
        raise HTTPException(status_code=400, detail=BAD_IMAGE)
    if len(encoded) // 4 * 3 > MAX_STEP_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail=f"Mỗi ảnh gửi kèm tối đa {MAX_STEP_IMAGE_BYTES // 1024 // 1024} MB.")
    try:
        data = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail=BAD_IMAGE) from None
    if sniff_image_mime(data) != mime:
        raise HTTPException(status_code=400, detail=BAD_IMAGE)


def _count_images(content) -> int:
    """Kiểm nội dung tin của người dùng: chữ, hoặc danh sách phần chữ và ảnh. Trả số ảnh."""
    if isinstance(content, str):
        return 0
    if not isinstance(content, list):
        raise HTTPException(status_code=400, detail="Tin của người dùng không đúng định dạng.")
    images = 0
    for part in content:
        kind = part.get("type") if isinstance(part, dict) else None
        if kind == "input_text" and isinstance(part.get("text"), str):
            continue
        if kind != "input_image":
            raise HTTPException(status_code=400, detail="Tin của người dùng chỉ được có chữ và ảnh.")
        _check_image(part)
        images += 1
    return images


def _parse_step(raw: bytes) -> tuple[list[dict], dict, str]:
    try:
        payload = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Dữ liệu bước gửi lên không phải JSON hợp lệ.") from None
    items = payload.get("input") if isinstance(payload, dict) else None
    if not isinstance(items, list) or not items:
        raise HTTPException(status_code=400, detail="Bước gửi lên chưa có nội dung.")
    if len(items) > MAX_ITEMS:
        raise HTTPException(status_code=400, detail=f"Hội thoại đã quá {MAX_ITEMS} mục. Gõ /new (bản cũ: /moi) để bắt đầu hội thoại mới nhé.")
    images = 0
    for item in items:
        kind = item.get("type", "message") if isinstance(item, dict) else None
        if kind not in ALLOWED_ITEM_TYPES:
            raise HTTPException(status_code=400, detail="Bước gửi lên có mục không hợp lệ.")
        # Chỉ dẫn hệ thống do máy chủ viết; CLI không được chèn vai system hay developer.
        if kind == "message" and item.get("role") not in {"user", "assistant"}:
            raise HTTPException(status_code=400, detail="Chỉ nhận tin của người dùng hoặc của Peto trong bước gửi lên.")
        if kind == "message" and item.get("role") == "user":
            images += _count_images(item.get("content"))
    if images > MAX_STEP_IMAGES:
        raise HTTPException(status_code=400, detail=f"Mỗi bước gửi kèm tối đa {MAX_STEP_IMAGES} ảnh. Gõ /new (bản cũ: /moi) để bắt đầu "
                                                    "hội thoại mới nhé.")
    # CLI cũ không gửi mức suy nghĩ thì dùng mức mặc định của máy chủ.
    effort = payload.get("effort") or AGENT_REASONING
    if not isinstance(effort, str) or effort not in EFFORTS:
        raise HTTPException(status_code=400, detail="Mức suy nghĩ không hợp lệ.")
    context = payload.get("context")
    # CLI cũ không gửi model thì dùng Peto.
    model = payload.get("model") or ai_models.DEFAULT_MODEL
    return items, context if isinstance(context, dict) else {}, effort, model


def _features(context: dict) -> frozenset[str]:
    """Khả năng CLI khai báo, ví dụ "cwd". CLI cũ không gửi gì nên nhận schema cũ; tên lạ thì bỏ qua."""
    return assembly.features(context)


def _service(model: str) -> str:
    return ai_models.MODELS[model].service


def _patch_model(model: str) -> bool:
    """GPT (Luna, Terra, Sol) sửa tệp bằng apply_patch khi CLI hiểu nó, như opencode (CLI 0.21.0)."""
    found = ai_models.MODELS.get(model)
    return found is not None and assembly.patch_service(found.service)


# Ghép chỉ dẫn nằm ở features/agent/assembly.py (thuần, dùng chung với CLI qua peto_agent/bundle). Các hàm dưới chỉ đưa
# vào dịch vụ của model và mốc thời gian của máy chủ.
SPECIAL_PURPOSES = assembly.SPECIAL_PURPOSES
NO_TOOL_PURPOSES = assembly.NO_TOOL_PURPOSES
MAX_USER_GUIDANCE_CHARS = assembly.MAX_USER_GUIDANCE_CHARS
_guide_text = assembly.guide_text
_user_guidance = assembly.user_guidance
_check_observations = assembly.check_observations
_task_state = assembly.task_state


def _explore_instructions(context: dict, web_search: bool, model: str, *, final: bool) -> str:
    return assembly.explore_instructions(context, web_search, _service(model), final=final, clock=agent_time_context())


def _btw_instructions(model: str) -> str:
    return assembly.btw_instructions(_service(model), clock=agent_time_context())


def _instructions(context: dict, web_search: bool, model: str = "peto", *, extra: str = "") -> str:
    return assembly.work_instructions(context, web_search, _service(model), clock=agent_time_context(), extra=extra)


class _HeldResponse(StreamingResponse):
    """Trả chỗ bộ nhớ của yêu cầu khi phản hồi kết thúc, kể cả khi CLI ngắt trước lúc stream kịp chạy."""

    def __init__(self, hold: Hold, content: AsyncIterator[str], **options):
        super().__init__(content, **options)
        self._hold = hold

    async def __call__(self, scope, receive, send) -> None:
        with self._hold:
            await super().__call__(scope, receive, send)


@router.post("/step")
async def step(request: Request, device: dict = Depends(device_auth)):
    try:
        hold = request_bodies.hold(device["owner"])
    except AdmissionDenied as denied:
        raise _memory_full(denied) from None
    try:
        return await _step(request, device["owner"], hold)
    except BaseException as err:
        hold.release()
        if isinstance(err, ClientDisconnect):
            return Response(status_code=499)
        if isinstance(err, AdmissionDenied):
            raise _memory_full(err) from None
        raise


def _memory_full(denied: AdmissionDenied) -> HTTPException:
    return HTTPException(status_code=429, detail=MEMORY_FULL, headers={"Retry-After": f"{denied.retry_after:g}"})


async def _step(request: Request, owner: str, hold: Hold) -> StreamingResponse:
    items, context, effort, model_key = _parse_step(await _read_body(request, hold=hold))
    try:
        model = ai_models.resolve(owner, model_key, "agent")
    except ai_models.ModelUnavailable as err:
        raise HTTPException(status_code=err.status, detail=err.message) from None
    if effort not in ai_models.supported_efforts(model.key):
        raise HTTPException(status_code=400, detail="Model này không hỗ trợ mức suy nghĩ đã chọn.")
    # Mức dùng theo phiên 5 giờ, tuần và hạn mức Grok thật (features/usage/limits.py). Từ 11/12/2026 đây là giới hạn
    # duy nhất của Peto Agent: chủ web bỏ hạn mức bước theo ngày, chuyển sang mức dùng như Chat (giống Claude, ChatGPT).
    await usage_limits.guard(owner)
    day = _today()
    prepared = assembly.prepare(context, service=model.service, web_search=AGENT_WEB_SEARCH,
                                clock=agent_time_context())
    special, exploring, final = prepared.special, prepared.exploring, prepared.final
    searching, instructions, step_tools = prepared.searching, prepared.instructions, prepared.tools
    usage_purpose = {"compact": "compact", "title": "side", "btw": "side"}.get(special or "", "agent")
    budgeting = "context_budget" in _features(context)

    async def event_stream() -> AsyncIterator[str]:
        failure: str | None = None
        # Lỗi tạm thời mà bước chưa có phản hồi (chưa tốn token): CLI 0.25.0 tự thử lại.
        retryable = False
        error_code = None
        produced = False
        completed = False
        outcome = "cancelled"
        started = time.monotonic()
        first_at: float | None = None
        limits: StepLimits | None = None
        written = 0
        calling = False
        # Lần gọi không xong nhưng đã tốn token: vào sổ mức dùng như ở cổng (features/agent/gateway.py).
        charge = False
        known: dict | None = None
        try:
            window = budget.request_budget(model.key, instructions, step_tools, items, compact=special == "compact",
                                           web_search=searching and not final) if budgeting else None
            yield _sse({"type": "meta", **({"context_budget": window} if window else {})})
            if window and (window["max_output_tokens"] < 1024 or
                           (special is None and window["request_tokens"] >= window["ceiling"])):
                raise ProviderError("Ngữ cảnh đã tới ngân sách model; cần tóm tắt trước khi tiếp tục.", code="context_overflow")
            async with admission.slot(f"agent:{owner}") as waited:
                if waited:
                    # Trong lúc chờ, các bước khác của tài khoản này có thể đã dùng hết mức.
                    await usage_limits.guard(owner)
                calling = True
                # Dừng khi dịch vụ AI im lặng quá lâu, không cắt lần đang viết đều (features/agent/step_limits.py).
                limits = StepLimits(model.service)
                async with asyncio.timeout_at(limits.next()) as scope:
                    async for event in ticking(agent_step(instructions=instructions, input_items=items,
                                                          tools=step_tools,
                                                          effort=effort, model=model.key, web_search=searching,
                                                          final=final, **({"max_output_tokens": window["max_output_tokens"]} if window else {})),
                                               STEP_PING_SECONDS):
                        if event.kind == "tick":
                            # Đồng hồ máy chủ, không phải dấu hiệu dịch vụ AI còn sống: chỉ giữ kết nối, không gia hạn.
                            yield ": ping\n\n"
                            continue
                        scope.reschedule(limits.next())
                        written += len(event.text.encode("utf-8"))
                        if event.kind == "pulse":
                            # Giữ kết nối (Cloudflare cắt luồng im lặng); CLI bỏ qua dòng chú thích SSE.
                            yield ": ping\n\n"
                            continue
                        if event.kind in {"tool_start", "tool_delta"}:
                            # CLI chỉ đọc lời gọi công cụ trong "done"; đoạn đang viết chỉ cho ứng dụng máy tính. Model
                            # đã bắt đầu viết nên bước đã có phản hồi (không tự thử lại), như ở cổng.
                            if not produced:
                                first_at = time.monotonic()
                            produced = True
                            continue
                        if not produced:
                            first_at = time.monotonic()
                        produced = True
                        if event.kind == "done":
                            with anyio.CancelScope(shield=True):
                                await db.add_agent_tokens(
                                    owner, day, event.usage.get("input_tokens", 0), event.usage.get("output_tokens", 0)
                                )
                            completed = True
                            outcome = "complete"
                            # Chi phí là số liệu của chủ web, không gửi xuống CLI.
                            cost_ticks = event.usage.pop("cost_ticks", None)
                            usage_events.record(
                                "call", owner=owner, service=model.service, model=model.key, slug=model.slug or AGENT_MODEL,
                                surface="agent", purpose=usage_purpose, complete=True,
                                elapsed_ms=round((time.monotonic() - started) * 1000),
                                input_tokens=event.usage.get("input_tokens"), output_tokens=event.usage.get("output_tokens"),
                                cached_tokens=event.usage.get("cached_tokens"),
                                cache_write_tokens=event.usage.get("cache_write_tokens"), cost_ticks=cost_ticks,
                                billed_searches=billed_searches(event.output),
                            )
                            purpose = special or ("explore" if exploring else None)
                            yield _sse({"type": "done", "output": list(event.output), "usage": event.usage,
                                        **({"purpose": purpose} if purpose else {})})
                        else:
                            yield _sse({"type": event.kind, "text": event.text})
                    if not completed:
                        outcome = "empty"
                        charge = produced
        except (asyncio.CancelledError, GeneratorExit):
            charge = calling
            raise
        except HTTPException as err:
            outcome = "usage_limit"
            failure = str(err.detail)
        except AdmissionDenied as denied:
            outcome = denied.reason
            retryable = denied.reason == "queue_full"
            failure = ("Peto Agent đang chạy nhiều việc cùng lúc, thử lại sau chút nhé." if denied.reason == "queue_full"
                       else "Đợi lâu quá nên Peto bỏ bước này. Thử lại nhé.")
        except ProviderError as err:
            outcome = "provider_error"
            retryable = err.retryable
            error_code = err.code
            known, charge = err.usage, produced
            logger.warning("Bước agent lỗi từ nhà cung cấp: %s", err)
            failure = str(err)
        except TimeoutError:
            code, failure = (limits.failure(produced) if limits is not None else
                             ("timeout", "Dịch vụ AI im lặng quá lâu nên Peto dừng bước này."))
            outcome = "too_long" if code == "step_too_long" else "timeout"
            retryable = code == "timeout"
            charge = produced
        except Exception:
            outcome = "internal_error"
            charge = produced
            logger.exception("Lỗi không mong đợi ở bước agent")
            failure = "Có lỗi ở phía máy chủ. Thử lại sau nhé."
        finally:
            # Một bước chậm có thể do dịch vụ AI lâu mới trả lời, hoặc do SDK lặng lẽ gửi lại sau lỗi (móc HTTP trong
            # ai/agent.py ghi riêng mã lỗi đó). Tách thời gian chờ chữ đầu ra khỏi tổng thời gian để phân biệt.
            elapsed = time.monotonic() - started
            logger.info("agent_timing model=%s effort=%s mode=agent first_text_ms=%s total_ms=%d complete=%s outcome=%s",
                        model.key, effort, round((first_at - started) * 1000) if first_at is not None else None,
                        round(elapsed * 1000), completed, outcome)
            usage_events.record(
                "turn", service=model.service, model=model.key, slug=model.slug or AGENT_MODEL, surface="agent",
                purpose=usage_purpose, outcome=outcome, complete=completed,
                elapsed_ms=round(elapsed * 1000),
                first_text_ms=round((first_at - started) * 1000) if first_at is not None else None,
            )
            if not completed and known:
                usage_events.record("call", owner=owner, service=model.service, model=model.key,
                                    slug=model.slug or AGENT_MODEL, surface="agent", purpose=usage_purpose, complete=False,
                                    outcome=outcome, elapsed_ms=round(elapsed * 1000), **known)
            elif not completed and charge:
                usage_events.charge_partial(owner, surface="agent", service=model.service, model=model.key,
                                            slug=model.slug or AGENT_MODEL,
                                            **partial_usage.tokens(instructions, step_tools, items, written))
            if elapsed >= AGENT_SLOW_STEP_SECONDS:
                logger.warning("Bước agent chậm: model %s · mức %s · %d mục vào · chờ phản hồi đầu %.1fs · tổng "
                               "%.1fs%s", model.key, effort, len(items),
                               (first_at - started) if first_at else elapsed, elapsed,
                               f" · kết thúc bằng lỗi: {failure}" if failure else "")
        if failure:
            yield _sse({"type": "error", "message": failure, **({"retryable": True} if retryable and not produced else {}),
                        **({"code": error_code} if budgeting and error_code and not produced else {})})

    return _HeldResponse(
        hold,
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )
