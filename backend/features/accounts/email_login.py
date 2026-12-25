"""Đăng nhập hoặc tạo tài khoản bằng một lá thư, không mật khẩu, như Claude (chủ web chọn ngày 25/12/2026, thay cho luồng
email và mật khẩu kiểu AIRI của ngày 19/11/2026).

- ``POST /send``: gõ email rồi bấm "Tiếp tục bằng email": máy chủ gửi thư có một nút. Trả lời như nhau dù email đã có tài
  khoản hay chưa.
- ``POST /link``: trang mở từ nút đó gửi token lên. Mở ở đúng trình duyệt đã gõ email (nhận ra bằng cookie yêu cầu) thì
  vào luôn. Mở ở máy hay trình duyệt khác thì chưa ai được vào: trang hiện mã 6 số để nhập ở nơi đang chờ, hoặc "Đăng
  nhập ở đây" cho riêng trình duyệt vừa mở thư.
- ``POST /code``: nơi đang chờ gửi mã 6 số. Mã chỉ đúng với cookie yêu cầu của chính nơi đó, chỉ dùng được sau khi thư đã
  được mở ở nơi khác, và thư hết dùng được sau ``CODE_TRIES`` lần sai. Vì vậy kẻ gõ email của người khác rồi ngồi chờ
  không vào được: chủ hộp thư có lỡ bấm nút cũng chỉ thấy mã.
- ``POST /status``: trang "Kiểm tra email của bạn" hỏi thư đã được mở chưa và tự tiếp tục.

Tài khoản chỉ có khi thư được dùng. Token nằm sau dấu ``#`` nên không tới máy chủ, Cloudflare hay nhật ký truy cập lúc tải
trang; trình quét thư chỉ tải trang (GET) nên không dùng mất token. Không lưu địa chỉ email đầy đủ: chỉ dấu băm và phần
trước @ làm tên. Mã 6 số suy ra từ token, máy chủ chỉ giữ dấu băm của nó cùng mã yêu cầu. Tài khoản email không bao giờ có
Discord ID.
"""

from __future__ import annotations

import hashlib
import ipaddress
import logging
import re
import secrets
import time
from collections import deque
from datetime import datetime
from html import escape as html_escape
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Cookie, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

import storage as db
from core import config
from features.accounts import auth
from storage import email_login as store, usage_carry

logger = logging.getLogger("peto_web.auth.email")

router = APIRouter(prefix="/api/auth/email", tags=["auth"])

RESEND_URL = "https://api.resend.com/emails"
LINK_TTL = 10 * 60
CLAIM_WINDOW = 5 * 60
RESEND_COOLDOWN = 60
SENDS_PER_EMAIL_HOUR = 5
SENDS_PER_IP_HOUR = 10
LINKS_PER_IP_HOUR = 30
CODES_PER_IP_HOUR = 30
# Nhập sai mã bấy nhiêu lần thì thư đó hết dùng được.
CODE_TRIES = 5
KEEP_LINKS = 24 * 60 * 60
# Quả lê vẫy tay trong thư; tệp nằm ở frontend/public nên thư tải nó từ chính tên miền của Peto.
MAIL_PICTURE = "/account-assets/mail-pear.gif"
REQUEST_COOKIE = "peto_email_request"
REQUEST_COOKIE_PATH = "/api/auth/email"

EMAIL_RE = re.compile(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
# Hộp thư bỏ qua phần "+nhãn" (và Gmail bỏ cả dấu chấm): gộp về một tài khoản để một hộp thư không thành vô số tài
# khoản, mỗi cái một suất miễn phí. Chỉ áp dụng cho nhà cung cấp chắc chắn làm vậy; nơi khác "a+b" có thể là hộp thư
# của người khác.
GMAIL_DOMAINS = {"gmail.com", "googlemail.com"}
PLUS_DOMAINS = {"outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com", "mac.com",
                "proton.me", "protonmail.com", "pm.me", "fastmail.com"}


class EmailBody(BaseModel):
    email: str = ""


class LinkBody(BaseModel):
    token: str = ""
    here: bool = False


class CodeBody(BaseModel):
    code: str = ""


class EmailError(Exception):
    """Gửi thư thất bại; không mang địa chỉ hay token trong thông điệp."""


def configured() -> bool:
    return bool(config.RESEND_API_KEY)


def clean_address(raw: str) -> str | None:
    """Địa chỉ để gửi thư: bỏ khoảng trắng hai đầu, viết thường; None nếu sai dạng."""
    value = (raw or "").strip().lower()
    return value if len(value) <= 254 and EMAIL_RE.fullmatch(value) else None


def normalize(address: str) -> str:
    """Dạng chuẩn để nhận ra cùng một hộp thư (``address`` đã qua ``clean_address``)."""
    local, _, domain = address.rpartition("@")
    if domain in GMAIL_DOMAINS:
        local, domain = local.split("+", 1)[0].replace(".", ""), "gmail.com"
    elif domain in PLUS_DOMAINS:
        local = local.split("+", 1)[0]
    return f"{local or address.rpartition('@')[0]}@{domain}"


def email_hash(address: str) -> str:
    """Khóa của email. Không dùng bí mật nào, để đổi PETO_SESSION_SECRET không làm mất tài khoản."""
    return hashlib.sha256(f"peto-email-v1:{normalize(address)}".encode("utf-8")).hexdigest()


def _hash(kind: str, value: str) -> str:
    return hashlib.sha256(f"peto-email-{kind}:{value}".encode("utf-8")).hexdigest()


def display_name(address: str) -> str:
    """Tên hiển thị của tài khoản email: phần trước @, bỏ "+nhãn" (``an.nguyen+peto@example.com`` → ``an.nguyen``; chủ
    web chọn ngày 19/11/2026 thay cho dạng che ``an•••@example.com``)."""
    local = address.rpartition("@")[0].split("+", 1)[0]
    return local[:40] or "Bạn"


def device_label(user_agent: str) -> str:
    """Tên thiết bị đang chờ, cho trang hiện mã ("Chrome trên Windows"). Chỉ lưu nhãn này, không lưu User-Agent."""
    ua = user_agent or ""
    browser = next((name for pattern, name in (
        ("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("CriOS/", "Chrome"), ("Chrome/", "Chrome"),
        ("Safari/", "Safari"),
    ) if pattern in ua), "Trình duyệt")
    system = next((name for pattern, name in (
        ("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS X", "macOS"),
        ("CrOS", "ChromeOS"), ("Linux", "Linux"),
    ) if pattern in ua), "")
    return f"{browser} trên {system}" if system else browser


# --- Giới hạn theo IP (trong bộ nhớ) ---------------------------------------------------------------------------------

_hits: dict[str, deque[float]] = {}


def client_ip(request: Request) -> str:
    """IP người dùng. Sau Cloudflare Tunnel mọi kết nối đến từ loopback, nên chỉ khi đó mới tin CF-Connecting-IP."""
    host = request.client.host if request.client else ""
    try:
        loopback = ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = False
    forwarded = request.headers.get("cf-connecting-ip", "").strip()
    return forwarded[:64] if loopback and forwarded else host or "?"


def _limited(key: str, limit: int, window: float = 3600) -> int:
    """Số giây phải chờ nếu ``key`` đã đủ ``limit`` lần trong ``window``; 0 nếu còn được."""
    now = time.time()
    hits = _hits.get(key)
    if hits is None:
        return 0
    while hits and hits[0] <= now - window:
        hits.popleft()
    if not hits:
        _hits.pop(key, None)
        return 0
    return int(hits[0] + window - now) + 1 if len(hits) >= limit else 0


def _hit(key: str) -> None:
    _hits.setdefault(key, deque()).append(time.time())
    if len(_hits) > 50_000:
        # Chặn bộ nhớ phình vô hạn: bỏ các khóa đã cũ nhất.
        for stale in list(_hits)[:10_000]:
            _hits.pop(stale, None)


def _too_many(message: str, wait: int) -> HTTPException:
    return HTTPException(429, message, headers={"Retry-After": str(max(1, wait))})


def _wait_text(seconds: int) -> str:
    return f"{seconds} giây" if seconds < 120 else f"{(seconds + 59) // 60} phút"


# --- Gửi thư -------------------------------------------------------------------------------------------------------


def link_origin(request: Request) -> str | None:
    """Gốc của đường dẫn trong thư. Chỉ lấy từ cấu hình của chủ web (tên miền chính, callback OAuth, FRONTEND_URL),
    không bao giờ từ header Host/Origin tùy ý: kẻ gửi yêu cầu kèm Host giả sẽ khiến thư của nạn nhân trỏ về máy của
    hắn, và token sẽ lộ khi nạn nhân bấm."""
    allowed: list[str] = []
    for value in (config.CANONICAL_ORIGIN, config.FRONTEND_URL, config.DISCORD_REDIRECT_URI, config.GOOGLE_REDIRECT_URI,
                  config.GITHUB_LOGIN_REDIRECT_URI):
        for url in value.split(","):
            parts = urlsplit(url.strip())
            if parts.scheme in {"http", "https"} and parts.netloc:
                origin = f"{parts.scheme}://{parts.netloc.lower()}"
                if origin not in allowed:
                    allowed.append(origin)
    asked = request.headers.get("origin", "").strip().lower()
    if asked in allowed:
        return asked
    return allowed[0] if allowed else None


def _message(origin: str, token: str) -> tuple[str, str, str]:
    """Thư đăng nhập (tiêu đề, bản chữ, bản HTML): tên Peto, quả lê vẫy tay, một câu, một nút, một dòng cuối. Tiêu đề kèm
    giờ gửi để hộp thư không gộp các thư vào một cuộc trao đổi, khiến người ta bấm nhầm thư cũ. Bảng và style viết thẳng
    trong thẻ vì Outlook bỏ qua CSS thường."""
    link = f"{origin}/#email_token={token}"
    sent = datetime.now(ZoneInfo(config.DEFAULT_TIMEZONE)).strftime("%H:%M %d/%m")
    intro = f"Bấm nút dưới đây để vào Peto. Đường dẫn dùng được một lần, trong {LINK_TTL // 60} phút."
    footer = "Nếu bạn không yêu cầu thư này, cứ bỏ qua: không ai vào được tài khoản của bạn."
    text = f"Đăng nhập Peto\n\n{intro}\n{link}\n\n{footer}\n\nPeto"
    safe, picture = html_escape(link, quote=True), html_escape(f"{origin}{MAIL_PICTURE}", quote=True)
    html = (
        '<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">'
        '<title>Đăng nhập Peto</title></head>'
        '<body style="margin:0;padding:0;background:#ffffff">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"><tr>'
        '<td align="center" style="padding:32px 20px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0d0d0d">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:400px">'
        '<tr><td align="center" style="font-size:18px;font-weight:600">Peto</td></tr>'
        f'<tr><td align="center" style="padding:12px 0 4px"><img src="{picture}" width="140" height="140" alt="" '
        'style="display:block;border:0;width:140px;height:140px"></td></tr>'
        '<tr><td align="center"><h1 style="margin:0;font-size:24px;line-height:1.3">Đăng nhập Peto</h1></td></tr>'
        f'<tr><td align="center" style="padding:10px 0 22px;font-size:15px;line-height:1.55;color:#5c5c5c">{intro}</td></tr>'
        '<tr><td align="center"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        '<td align="center" bgcolor="#0d0d0d" style="border-radius:12px">'
        f'<a href="{safe}" style="display:inline-block;padding:13px 30px;border-radius:12px;color:#ffffff;font-size:15px;'
        'font-weight:600;text-decoration:none">Đăng nhập</a></td></tr></table></td></tr>'
        f'<tr><td align="center" style="padding:26px 0 0;font-size:13px;line-height:1.55;color:#7a7a7a">{footer}</td></tr>'
        '</table></td></tr></table></body></html>'
    )
    return f"Đường dẫn đăng nhập Peto | {sent}", text, html


def _code_of(token: str) -> str:
    """Mã 6 số của một lá thư: suy ra từ token nên trang mở từ thư hiện được mà máy chủ không phải lưu mã."""
    return f"{int(_hash('digits', token), 16) % 1_000_000:06d}"


async def deliver(to: str, subject: str, text: str, html: str, idempotency_key: str) -> None:
    """Gửi một thư qua Resend. Lỗi gì cũng thành ``EmailError``; log chỉ ghi mã HTTP, không ghi địa chỉ hay nội dung."""
    payload: dict = {"from": config.EMAIL_FROM, "to": [to], "subject": subject, "text": text, "html": html}
    if config.EMAIL_REPLY_TO:
        payload["reply_to"] = config.EMAIL_REPLY_TO
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.post(
                RESEND_URL, json=payload,
                headers={"Authorization": f"Bearer {config.RESEND_API_KEY}", "Idempotency-Key": idempotency_key},
            )
    except httpx.HTTPError as exc:
        logger.warning("Resend không phản hồi: %s", type(exc).__name__)
        raise EmailError from None
    if response.status_code >= 400:
        logger.warning("Resend từ chối gửi thư: HTTP %s", response.status_code)
        raise EmailError


# --- Route ---------------------------------------------------------------------------------------------------------


def _require_configured() -> None:
    if not configured():
        raise HTTPException(503, "Đăng nhập bằng email chưa được bật trên máy chủ này.")


def _address(raw: str) -> str:
    address = clean_address(raw)
    if not address:
        raise HTTPException(400, "Email chưa đúng dạng. Kiểm tra lại giúp mình nhé.")
    return address


def _limit(key: str, limit: int, message: str, window: float = 3600) -> None:
    wait = _limited(key, limit, window)
    if wait:
        raise _too_many(f"{message} Thử lại sau {_wait_text(wait)}.", wait)


async def _send_limits(request: Request, key: str) -> str:
    """Giới hạn gửi thư theo IP và theo email; trả về khóa IP để ghi lần gửi."""
    ip_key = f"send:{client_ip(request)}"
    _limit(ip_key, SENDS_PER_IP_HOUR, "Bạn yêu cầu gửi thư nhiều quá.")
    now = time.time()
    sends = await store.recent_sends(key, now - 3600)
    if sends and now - sends[0] < RESEND_COOLDOWN:
        wait = int(sends[0] + RESEND_COOLDOWN - now) + 1
        raise _too_many(f"Thư vừa được gửi. Đợi {_wait_text(wait)} rồi gửi lại nhé.", wait)
    if len(sends) >= SENDS_PER_EMAIL_HOUR:
        wait = int(sends[-1] + 3600 - now) + 1
        raise _too_many(f"Email này đã nhận nhiều thư quá. Thử lại sau {_wait_text(wait)}.", wait)
    return ip_key


@router.post("/send")
async def send_link(body: EmailBody, request: Request) -> JSONResponse:
    """Gửi thư đăng nhập và đặt cho trình duyệt này cookie yêu cầu."""
    _require_configured()
    address = _address(body.email)
    origin = link_origin(request)
    if not origin:
        raise HTTPException(503, "Đăng nhập bằng email chưa được bật trên máy chủ này.")
    key = email_hash(address)
    _hit(await _send_limits(request, key))
    token, request_id = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    link_id = await store.add_link(
        email_hash=key, masked=display_name(address), link_hash=_hash("link", token),
        request_hash=_hash("request", request_id), code_hash=_hash("code", f"{request_id}:{_code_of(token)}"),
        device=device_label(request.headers.get("user-agent", "")), ttl=LINK_TTL, keep_for=KEEP_LINKS,
    )
    try:
        await deliver(address, *_message(origin, token), f"peto-signin-{key[:16]}-{link_id}")
    except EmailError:
        await store.settle_link(link_id, "replaced")
        raise HTTPException(502, "Chưa gửi được thư. Thử lại sau ít phút nhé.") from None
    response = JSONResponse({"ok": True, "resend_after": RESEND_COOLDOWN, "expires_in": LINK_TTL})
    response.set_cookie(REQUEST_COOKIE, request_id, max_age=LINK_TTL + CLAIM_WINDOW, httponly=True, samesite="lax",
                        secure=config.SESSION_COOKIE_SECURE, path=REQUEST_COOKIE_PATH)
    return response


async def _signed_in(owner: str, link: dict, body: dict) -> JSONResponse:
    """Ghi lần đăng nhập, đưa lại mức đã dùng của tài khoản vừa xóa (nếu có) và đặt phiên cho trình duyệt này."""
    await _record_login(owner, link["masked"])
    await usage_carry.restore(owner, usage_carry.email_key(link["email_hash"]))
    response = JSONResponse(body)
    auth._set_session(response, owner)
    return response


@router.post("/link")
async def open_link(
    body: LinkBody,
    request: Request,
    peto_email_request: str | None = Cookie(default=None, alias=REQUEST_COOKIE),
) -> JSONResponse:
    """Trang mở từ nút trong thư gửi token lên đây; ``here`` là nút "Đăng nhập ở đây"."""
    _require_configured()
    ip_key = f"link:{client_ip(request)}"
    _limit(ip_key, LINKS_PER_IP_HOUR, "Bạn thử nhiều lần quá.")
    _hit(ip_key)
    expired = HTTPException(410, "Đường dẫn này đã hết hạn hoặc đã được dùng.")
    token = (body.token or "").strip()
    found = await store.pending_link(_hash("link", token)) if 20 <= len(token) <= 100 else None
    if not found:
        raise expired
    same_browser = bool(peto_email_request) and secrets.compare_digest(
        _hash("request", peto_email_request or ""), found["request_hash"])
    if not same_browser and not body.here:
        await store.show_code(found["id"], CLAIM_WINDOW)
        return JSONResponse({"state": "code", "code": _code_of(token), "device": found["device"],
                             "requested_at": found["created_at"]})
    owner = await store.email_owner(found["email_hash"])
    # "elsewhere": nơi đang chờ được báo là đã vào ở nơi mở thư, chứ không nhận phiên.
    if not await store.settle_link(found["id"], "approved" if same_browser else "elsewhere", owner):
        raise expired
    return await _signed_in(owner, found, {"state": "signed_in"})


@router.post("/code")
async def enter_code(
    body: CodeBody,
    request: Request,
    peto_email_request: str | None = Cookie(default=None, alias=REQUEST_COOKIE),
) -> JSONResponse:
    """Nơi đang chờ nhập mã 6 số đọc được ở trang mở từ thư."""
    _require_configured()
    ip_key = f"code:{client_ip(request)}"
    _limit(ip_key, CODES_PER_IP_HOUR, "Bạn thử nhiều mã quá.")
    code = re.sub(r"\s", "", body.code or "")
    if not re.fullmatch(r"[0-9]{6}", code):
        raise HTTPException(400, "Mã gồm 6 số. Xem lại giúp mình nhé.")
    _hit(ip_key)
    request_id = peto_email_request or ""
    result, link = await store.try_code(_hash("request", request_id) if request_id else "",
                                        _hash("code", f"{request_id}:{code}"), CODE_TRIES)
    if result == "wrong":
        raise HTTPException(400, "Mã chưa đúng. Xem lại giúp mình nhé.")
    if result != "right" or not link:
        message = ("Nhập sai mã nhiều lần quá. Gửi thư mới để lấy mã khác nhé." if result == "locked"
                   else "Mã này đã hết hạn. Gửi thư mới giúp mình nhé.")
        raise HTTPException(410, message)
    response = await _signed_in(await store.email_owner(link["email_hash"]), link, {"state": "signed_in"})
    response.delete_cookie(REQUEST_COOKIE, path=REQUEST_COOKIE_PATH)
    return response


@router.post("/status")
async def request_status(
    peto_email_request: str | None = Cookie(default=None, alias=REQUEST_COOKIE),
) -> JSONResponse:
    """Trang "Kiểm tra email của bạn" hỏi thư của trình duyệt này: ``waiting`` (chưa ai mở), ``code`` (đã mở ở nơi khác,
    đang hiện mã), ``signed_in`` (đặt phiên cho trình duyệt này), ``elsewhere`` (đã vào ở nơi mở thư) hoặc ``expired``."""
    request_hash = _hash("request", peto_email_request) if peto_email_request else ""
    state, owner = await store.request_state(request_hash, CLAIM_WINDOW)
    response = JSONResponse({"state": state})
    if state == "signed_in":
        auth._set_session(response, owner)
    if state not in {"waiting", "code"}:
        response.delete_cookie(REQUEST_COOKIE, path=REQUEST_COOKIE_PATH)
    return response


async def _record_login(owner: str, display: str) -> None:
    """Ghi lần đăng nhập. Owner đã có hồ sơ (kể cả tài khoản Google/GitHub đã gộp email) giữ nguyên tên và ảnh; chỉ tên
    dạng che cũ (bản đầu ngày 19/11/2026) được thay bằng phần trước @."""
    user = await db.get_user(owner)
    if user:
        name = display if "•••@" in (user["display_name"] or "") else user["display_name"]
        await db.upsert_user(owner=owner, provider="email", username=user["username"], display_name=name,
                             avatar_url=user["avatar_url"] or "")
    else:
        await db.upsert_user(owner=owner, provider="email", username="", display_name=display, avatar_url="")
