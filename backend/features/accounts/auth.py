"""Đăng nhập bằng Discord, Google hoặc GitHub. Đăng nhập khách đã bỏ ngày 6/10/2026.

Đăng nhập bằng thư gửi qua email nằm ở ``email_login.py``, dùng chung cookie phiên ở đây.

Nguyên tắc lấy từ mục 8 của PETO_WEB_HANDOFF.md:
- Chỉ ánh xạ danh tính SAU KHI máy chủ tự đổi code lấy token và tự hỏi Discord
  "người này là ai". Không bao giờ tin Discord ID do trình duyệt gửi lên.
- KHÔNG có allowlist: ai đăng nhập được thì dùng được. Đây là lựa chọn có chủ
  đích của chủ máy chủ, đổi lại bất kỳ ai có địa chỉ đều tiêu quota AI — đừng
  "sửa lại cho an toàn" nếu không được yêu cầu.
- Access token của Discord/Google/GitHub chỉ dùng một lần để đọc hồ sơ rồi bỏ. Không
  lưu token, không lưu email, không xuống trình duyệt.
- Gộp tài khoản theo email (chủ web yêu cầu 19/11/2026, để một người không thành nhiều tài khoản): Google và GitHub đọc
  email ĐÃ XÁC MINH, chỉ giữ dấu băm của nó (``_linked_owner``). Discord không bao giờ gộp: owner Discord là lối duy nhất
  tới trí nhớ của bot.

Đăng nhập ở đây mới chỉ xác định "ai đang chat". Việc dùng chung trí nhớ với
bot Discord vẫn là một quyết định riêng và chưa được duyệt — lịch sử web hiện
vẫn tách hoàn toàn.
"""

from __future__ import annotations

import hashlib
import logging
import secrets
from urllib.parse import urlencode, urlsplit

import httpx
from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from ai import models as ai_models
import storage as db
from storage import usage_carry
from core import config
from core.config import DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_REDIRECT_URI, FRONTEND_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, GITHUB_LOGIN_CLIENT_ID, GITHUB_LOGIN_CLIENT_SECRET, GITHUB_LOGIN_REDIRECT_URI, SESSION_COOKIE, SESSION_COOKIE_SECURE, SESSION_MAX_AGE, SESSION_SECRET, owner_key, provider_from_owner

logger = logging.getLogger("peto_web.auth")

DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize"
DISCORD_TOKEN_URL = "https://discord.com/api/oauth2/token"
DISCORD_USER_URL = "https://discord.com/api/users/@me"
DISCORD_SCOPE = "identify"

GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USER_URL = "https://openidconnect.googleapis.com/v1/userinfo"
# "email" để gộp tài khoản Google với tài khoản email cùng địa chỉ (chỉ lưu dấu băm, xem _linked_owner).
GOOGLE_SCOPE = "openid profile email"

GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token"
GITHUB_USER_URL = "https://api.github.com/user"
GITHUB_EMAILS_URL = "https://api.github.com/user/emails"
# Chỉ đọc danh sách email (để gộp tài khoản theo email đã xác minh), không đụng repo.
GITHUB_SCOPE = "user:email"

STATE_COOKIE = "peto_oauth_state"
GITHUB_STATE_COOKIE = "peto_oauth_state_github"
GOOGLE_STATE_COOKIE = "peto_oauth_state_google"
STATE_MAX_AGE = 600

router = APIRouter(prefix="/api/auth", tags=["auth"])

if SESSION_SECRET:
    _secret = SESSION_SECRET
else:
    # Cho phép chạy local mà chưa cấu hình, nhưng nói rõ hậu quả: khởi động lại
    # server là mọi người phải đăng nhập lại.
    _secret = secrets.token_urlsafe(32)
    logger.warning(
        "PETO_SESSION_SECRET chưa đặt — dùng khóa tạm. "
        "Khởi động lại server sẽ đăng xuất tất cả. Đặt khóa thật trước khi deploy."
    )

_serializer = URLSafeTimedSerializer(_secret, salt="peto-session")


def signer(salt: str) -> URLSafeTimedSerializer:
    """Bộ ký cùng bí mật với cookie phiên nhưng ``salt`` riêng, nên chữ ký của mục đích này không dùng được cho mục
    đích khác (ví dụ mã đồng bộ hội thoại Companion không thành cookie phiên)."""
    if salt == "peto-session":
        raise ValueError("salt của cookie phiên chỉ dùng cho cookie phiên")
    return URLSafeTimedSerializer(_secret, salt=salt)


def is_configured() -> bool:
    """Discord đã cấu hình chưa."""
    return bool(DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET)


def google_configured() -> bool:
    return bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)


def github_configured() -> bool:
    return bool(GITHUB_LOGIN_CLIENT_ID and GITHUB_LOGIN_CLIENT_SECRET)


def available_providers() -> dict[str, bool]:
    """Cách nào đang dùng được (đã cấu hình khóa)."""
    from features.accounts import email_login
    return {"discord": is_configured(), "google": google_configured(), "github": github_configured(),
            "email": email_login.configured()}


def account_id(owner: str) -> str:
    """Mã tài khoản để frontend làm React key, không lộ khóa owner.

    """
    return hashlib.sha256(owner.encode("utf-8")).hexdigest()[:16]


def _sign(owner: str) -> str:
    return _serializer.dumps({"owner": owner})


def read_session(token: str | None) -> str | None:
    """Trả về owner nếu cookie hợp lệ và chưa hết hạn."""
    if not token:
        return None
    try:
        data = _serializer.loads(token, max_age=SESSION_MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None
    owner = data.get("owner") if isinstance(data, dict) else None
    return owner if isinstance(owner, str) and owner else None


def session_owner(token: str | None) -> str | None:
    """Owner trong cookie, hoặc None nếu cookie hỏng, hết hạn, hay khóa lạ. Chưa kiểm tài khoản đã bị xóa chưa: chỗ
    nào cho đọc hay ghi dữ liệu thì dùng ``live_session_owner``."""
    owner = read_session(token)
    return owner if owner and provider_from_owner(owner) else None


async def issued_after_deletion(owner: str, issued_at: float) -> bool:
    """Phiên (cookie hay mã đồng bộ) ký lúc ``issued_at`` còn dùng được không: sai khi nó có từ trước lần xóa tài khoản
    gần nhất của owner này (``storage.deleted_accounts``)."""
    from storage.deleted_accounts import deleted_at
    at = await deleted_at(owner)
    return at is None or issued_at > at


async def live_session_owner(token: str | None) -> str | None:
    """Như ``session_owner`` nhưng từ chối cookie ký trước khi tài khoản bị xóa. Cookie chỉ mang khóa owner có chữ ký,
    không có kho phiên để thu hồi; xóa tài khoản xong thì cookie còn hạn ở máy khác vẫn đúng chữ ký."""
    if not token:
        return None
    try:
        data, signed = _serializer.loads(token, max_age=SESSION_MAX_AGE, return_timestamp=True)
    except (BadSignature, SignatureExpired):
        return None
    owner = data.get("owner") if isinstance(data, dict) else None
    if not isinstance(owner, str) or not owner or not provider_from_owner(owner):
        return None
    return owner if await issued_after_deletion(owner, signed.timestamp()) else None


async def current_owner(request: Request) -> str:
    """Dependency: bắt buộc đã đăng nhập, bằng phiên có sau lần xóa tài khoản gần nhất (nếu có)."""
    owner = await live_session_owner(request.cookies.get(SESSION_COOKIE))
    if not owner:
        raise HTTPException(status_code=401, detail="Chưa đăng nhập")
    return owner


def _set_session(response: Response, owner: str) -> None:
    """Đặt cookie phiên. Mọi lối đăng nhập dùng chung đúng một chỗ này."""
    response.set_cookie(
        SESSION_COOKIE,
        _sign(owner),
        max_age=SESSION_MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE,
        path="/",
    )


def _set_state(response: Response, cookie_name: str, state: str) -> None:
    response.set_cookie(
        cookie_name,
        state,
        max_age=STATE_MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE,
        path="/api/auth",
    )


def _avatar_url(user: dict) -> str:
    user_id = str(user.get("id") or "")
    avatar = user.get("avatar")
    if avatar:
        ext = "gif" if str(avatar).startswith("a_") else "png"
        return f"https://cdn.discordapp.com/avatars/{user_id}/{avatar}.{ext}?size=128"
    # Avatar mặc định theo thuật toán mới của Discord.
    index = (int(user_id) >> 22) % 6 if user_id.isdigit() else 0
    return f"https://cdn.discordapp.com/embed/avatars/{index}.png"


def _select_callback(request: Request, value: str) -> str:
    """Chọn callback OAuth đã cấu hình cho origin đang truy cập."""
    callbacks = [url.strip() for url in value.split(",") if url.strip()]
    if len(callbacks) <= 1:
        # Giữ cấu hình một callback cho các bản cài có frontend riêng hoặc dev proxy.
        return next(iter(callbacks), "")

    host = request.headers.get("host", "").lower()
    scheme = request.scope["scheme"]
    for callback in callbacks:
        target = urlsplit(callback)
        if target.netloc.lower() == host and target.scheme == scheme:
            return callback

    raise HTTPException(400, "Tên miền này chưa được cấu hình callback OAuth.")


@router.get("/discord/login")
async def discord_login(request: Request) -> RedirectResponse:
    if not is_configured():
        raise HTTPException(
            status_code=503,
            detail="Chưa cấu hình DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET",
        )

    state = secrets.token_urlsafe(24)
    # Không đặt "prompt": Discord mặc định là "consent" và luôn hiện màn hình
    # xin quyền. Dùng prompt=none sẽ hỏng với người CHƯA từng cấp quyền cho
    # application này — mà lần đầu thì ai cũng chưa.
    params = {
        "client_id": DISCORD_CLIENT_ID,
        "redirect_uri": _select_callback(request, DISCORD_REDIRECT_URI),
        "response_type": "code",
        "scope": DISCORD_SCOPE,
        "state": state,
    }
    url = httpx.URL(DISCORD_AUTHORIZE_URL, params=params)

    response = RedirectResponse(str(url), status_code=307)
    # State chống CSRF: đặt trong cookie httponly, đối chiếu ở callback.
    _set_state(response, STATE_COOKIE, state)
    return response


async def _linked_owner(identity: str, verified_email: str | None) -> str:
    """Owner cho một lần đăng nhập Google/GitHub, có gộp theo email đã xác minh.

    - Danh tính đã từng vào thì giữ owner cũ (đổi email bên Google sau này cũng không tách tài khoản).
    - Danh tính có tài khoản từ trước khi có gộp thì giữ tài khoản đó: không bao giờ bỏ rơi dữ liệu đang có.
    - Danh tính mới tinh có email đã thuộc một tài khoản (email, Google hay GitHub) thì vào chính tài khoản đó.
    - Email đang thuộc một tài khoản email riêng (đăng nhập email trước, tài khoản Google/GitHub cũ chưa kịp gắn email)
      thì tài khoản email đó được nhập vào owner này, cả dữ liệu (chủ web thử thật ngày 19/11/2026 và thấy bị tách).
      Hai tài khoản Google/GitHub cũ cùng email thì không tự gộp.
    Email chưa ai nhận thì gắn cho owner này. Owner Discord không bao giờ có trong bảng email nên không ai gộp vào được.
    """
    from features.accounts import email_login
    from storage import email_login as email_store

    address = email_login.clean_address(verified_email or "") if verified_email else None
    key = email_login.email_hash(address) if address else None
    owner = await email_store.identity_owner(identity)
    if not owner:
        if await db.get_user(identity):
            owner = identity
        else:
            owner = (await email_store.owner_for_email(key) if key else None) or identity
        await email_store.link_identity(identity, owner)
    if key:
        # Email này đã có một tài khoản email riêng (người dùng đăng nhập bằng email trước khi tài khoản Google/GitHub
        # cũ kịp gắn email): nhập nó vào tài khoản này. Cả hai lối đều đã chứng minh làm chủ cùng một hộp thư.
        holder = await email_store.owner_for_email(key)
        if holder and holder != owner and holder.startswith("email:"):
            await email_store.move_email_account(holder, owner)
        await email_store.claim_email(key, owner)
    await usage_carry.restore(owner, identity, *([usage_carry.email_key(key)] if key else []))
    return owner


def _frontend_url(**params: str) -> str:
    """Địa chỉ đưa người dùng về sau khi xong việc ở Discord.

    Mặc định là đường dẫn tương đối, nên trình duyệt tự quay lại đúng origin
    vừa gọi callback — local ra local, domain thật ra domain thật. Không cấu
    hình gì thì không sai được.
    """
    base = FRONTEND_URL or "/"
    if not params:
        return base
    query = urlencode(params)
    return f"{base}{'&' if '?' in base else '?'}{query}"


def _fail(message: str) -> RedirectResponse:
    return RedirectResponse(_frontend_url(auth_error=message), status_code=307)


@router.get("/discord/callback")
async def discord_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    peto_oauth_state: str | None = Cookie(default=None, alias=STATE_COOKIE),
) -> RedirectResponse:
    if error:
        return _fail("Bạn đã hủy đăng nhập Discord.")
    if not code or not state:
        return _fail("Thiếu thông tin trả về từ Discord.")
    if not peto_oauth_state or not secrets.compare_digest(state, peto_oauth_state):
        return _fail("Phiên đăng nhập không khớp. Thử lại nhé.")

    redirect_uri = _select_callback(request, DISCORD_REDIRECT_URI)
    async with httpx.AsyncClient(timeout=20) as client:
        token_response = await client.post(
            DISCORD_TOKEN_URL,
            data={
                "client_id": DISCORD_CLIENT_ID,
                "client_secret": DISCORD_CLIENT_SECRET,
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        if token_response.status_code >= 400:
            logger.warning(
                "Discord đổi code thất bại: HTTP %s", token_response.status_code
            )
            return _fail("Discord từ chối đăng nhập. Thử lại nhé.")

        access_token = token_response.json().get("access_token")
        if not access_token:
            return _fail("Discord không trả access token.")

        user_response = await client.get(
            DISCORD_USER_URL, headers={"Authorization": f"Bearer {access_token}"}
        )
        if user_response.status_code >= 400:
            return _fail("Không đọc được hồ sơ Discord.")
        user = user_response.json()

    discord_id = str(user.get("id") or "")
    if not discord_id:
        return _fail("Hồ sơ Discord thiếu ID.")

    owner = owner_key("discord", discord_id)
    await db.upsert_user(
        owner=owner,
        provider="discord",
        discord_id=discord_id,
        username=str(user.get("username") or ""),
        display_name=str(user.get("global_name") or user.get("username") or ""),
        avatar_url=_avatar_url(user),
    )
    await usage_carry.restore(owner)

    response = RedirectResponse(_frontend_url(), status_code=307)
    _set_session(response, owner)
    response.delete_cookie(STATE_COOKIE, path="/api/auth")
    return response


@router.get("/google/login")
async def google_login(request: Request) -> RedirectResponse:
    if not google_configured():
        raise HTTPException(
            status_code=503,
            detail="Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET",
        )

    state = secrets.token_urlsafe(24)
    params = {
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": _select_callback(request, GOOGLE_REDIRECT_URI),
        "response_type": "code",
        "scope": GOOGLE_SCOPE,
        "state": state,
        # Không xin refresh token: hồ sơ chỉ đọc đúng một lần lúc đăng nhập.
        "access_type": "online",
        # Cho người đang có nhiều tài khoản Google được chọn, thay vì lặng lẽ
        # dùng tài khoản đăng nhập gần nhất.
        "prompt": "select_account",
    }
    response = RedirectResponse(
        str(httpx.URL(GOOGLE_AUTHORIZE_URL, params=params)), status_code=307
    )
    _set_state(response, GOOGLE_STATE_COOKIE, state)
    return response


@router.get("/google/callback")
async def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    peto_oauth_state_google: str | None = Cookie(default=None, alias=GOOGLE_STATE_COOKIE),
) -> RedirectResponse:
    if error:
        return _fail("Bạn đã hủy đăng nhập Google.")
    if not code or not state:
        return _fail("Thiếu thông tin trả về từ Google.")
    if not peto_oauth_state_google or not secrets.compare_digest(
        state, peto_oauth_state_google
    ):
        return _fail("Phiên đăng nhập không khớp. Thử lại nhé.")

    redirect_uri = _select_callback(request, GOOGLE_REDIRECT_URI)
    async with httpx.AsyncClient(timeout=20) as client:
        token_response = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        if token_response.status_code >= 400:
            logger.warning(
                "Google đổi code thất bại: HTTP %s", token_response.status_code
            )
            return _fail("Google từ chối đăng nhập. Thử lại nhé.")

        access_token = token_response.json().get("access_token")
        if not access_token:
            return _fail("Google không trả access token.")

        user_response = await client.get(
            GOOGLE_USER_URL, headers={"Authorization": f"Bearer {access_token}"}
        )
        if user_response.status_code >= 400:
            return _fail("Không đọc được hồ sơ Google.")
        user = user_response.json()

    # `sub` là mã tài khoản ổn định của Google; tên và ảnh đều đổi được nên
    # không bao giờ dùng chúng làm khóa.
    subject = str(user.get("sub") or "")
    if not subject:
        return _fail("Hồ sơ Google thiếu mã tài khoản.")

    display_name = str(user.get("name") or user.get("given_name") or "Bạn")
    # Chỉ email Google đã xác minh mới dùng để gộp tài khoản.
    verified = str(user.get("email") or "") if user.get("email_verified") is True else None
    owner = await _linked_owner(owner_key("google", subject), verified)
    await db.upsert_user(
        owner=owner,
        provider="google",
        username=display_name,
        display_name=display_name,
        avatar_url=str(user.get("picture") or ""),
    )

    response = RedirectResponse(_frontend_url(), status_code=307)
    _set_session(response, owner)
    response.delete_cookie(GOOGLE_STATE_COOKIE, path="/api/auth")
    return response


@router.get("/github/login")
async def github_login(request: Request) -> RedirectResponse:
    if not github_configured():
        raise HTTPException(
            status_code=503,
            detail="Chưa cấu hình GITHUB_LOGIN_CLIENT_ID / GITHUB_LOGIN_CLIENT_SECRET",
        )
    state = secrets.token_urlsafe(24)
    params = {
        "client_id": GITHUB_LOGIN_CLIENT_ID,
        "redirect_uri": _select_callback(request, GITHUB_LOGIN_REDIRECT_URI),
        # Hồ sơ công khai (mã số, tên, ảnh) và danh sách email để gộp tài khoản; không đụng repo.
        "scope": GITHUB_SCOPE,
        "state": state,
        "allow_signup": "true",
    }
    response = RedirectResponse(
        str(httpx.URL(GITHUB_AUTHORIZE_URL, params=params)), status_code=307
    )
    _set_state(response, GITHUB_STATE_COOKIE, state)
    return response


@router.get("/github/callback")
async def github_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    peto_oauth_state_github: str | None = Cookie(default=None, alias=GITHUB_STATE_COOKIE),
) -> RedirectResponse:
    if error:
        return _fail("Bạn đã hủy đăng nhập GitHub.")
    if not code or not state:
        return _fail("Thiếu thông tin trả về từ GitHub.")
    if not peto_oauth_state_github or not secrets.compare_digest(state, peto_oauth_state_github):
        return _fail("Phiên đăng nhập không khớp. Thử lại nhé.")

    redirect_uri = _select_callback(request, GITHUB_LOGIN_REDIRECT_URI)
    headers = {"Accept": "application/json", "User-Agent": "Peto-Web"}
    async with httpx.AsyncClient(timeout=20) as client:
        token_response = await client.post(
            GITHUB_TOKEN_URL,
            data={
                "client_id": GITHUB_LOGIN_CLIENT_ID,
                "client_secret": GITHUB_LOGIN_CLIENT_SECRET,
                "code": code,
                "redirect_uri": redirect_uri,
            },
            headers=headers,
        )
        # GitHub báo lỗi đổi code bằng HTTP 200 kèm trường "error", nên phải xem cả nội dung.
        payload = token_response.json() if token_response.status_code < 400 else {}
        access_token = payload.get("access_token") if isinstance(payload, dict) else None
        if not access_token:
            logger.warning("GitHub đổi code thất bại: HTTP %s %s", token_response.status_code,
                           str(payload.get("error") if isinstance(payload, dict) else "")[:60])
            return _fail("GitHub từ chối đăng nhập. Thử lại nhé.")

        user_response = await client.get(
            GITHUB_USER_URL,
            headers={**headers, "Accept": "application/vnd.github+json", "Authorization": f"Bearer {access_token}"},
        )
        user = user_response.json() if user_response.status_code < 400 else None
        verified = None
        try:
            emails_response = await client.get(
                GITHUB_EMAILS_URL,
                headers={**headers, "Accept": "application/vnd.github+json", "Authorization": f"Bearer {access_token}"},
            )
            emails = emails_response.json() if emails_response.status_code < 400 else []
            if isinstance(emails, list):
                primary = next((item for item in emails if isinstance(item, dict) and item.get("primary") is True
                                and item.get("verified") is True), None)
                verified = str(primary.get("email") or "") if primary else None
        except (httpx.HTTPError, ValueError):
            verified = None
        # Token chỉ để đọc hồ sơ một lần: thu hồi ngay (cố gắng hết sức, lỗi cũng không sao vì không lưu ở đâu).
        try:
            await client.request(
                "DELETE", f"https://api.github.com/applications/{GITHUB_LOGIN_CLIENT_ID}/token",
                auth=(GITHUB_LOGIN_CLIENT_ID, GITHUB_LOGIN_CLIENT_SECRET),
                json={"access_token": access_token},
                headers={**headers, "Accept": "application/vnd.github+json"},
            )
        except httpx.HTTPError:
            pass
    if not isinstance(user, dict):
        return _fail("Không đọc được hồ sơ GitHub.")

    # `id` là mã số ổn định; tên đăng nhập (login) đổi được nên không bao giờ dùng làm khóa.
    user_id = user.get("id")
    if not isinstance(user_id, int) or isinstance(user_id, bool):
        return _fail("Hồ sơ GitHub thiếu mã tài khoản.")
    login = str(user.get("login") or "")
    owner = await _linked_owner(owner_key("github", str(user_id)), verified)
    await db.upsert_user(
        owner=owner,
        provider="github",
        username=login,
        display_name=str(user.get("name") or login or "Bạn"),
        avatar_url=str(user.get("avatar_url") or ""),
    )

    response = RedirectResponse(_frontend_url(), status_code=307)
    _set_session(response, owner)
    response.delete_cookie(GITHUB_STATE_COOKIE, path="/api/auth")
    return response


@router.get("/me")
async def me(request: Request) -> dict:
    providers = available_providers()
    # Companion là bản AIRI ở /companion/ (PETO_AIRI_DIR): giao diện React mở Companion bằng điều hướng thật thay vì
    # dựng Companion React. Chỉ là một cờ, không có đường dẫn hay bí mật nào.
    from core import airi_static
    companion_airi = airi_static.active()
    anonymous = {
        "authenticated": False,
        "login_configured": any(providers.values()),
        "providers": providers,
        "companion_airi": companion_airi,
    }

    owner = await live_session_owner(request.cookies.get(SESSION_COOKIE))
    if not owner:
        return anonymous

    user = await db.get_user(owner)
    if not user:
        return anonymous
    profile = await db.get_profile(owner)
    from storage.avatars import info as avatar_info
    # Nhập lúc gọi: features.usage → features.admin → module này, nhập ở đầu tệp sẽ vòng.
    from features.usage import limits as usage_limits

    return {
        "authenticated": True,
        "login_configured": True,
        "providers": providers,
        "companion_airi": companion_airi,
        "user": {
            # Không gửi khóa owner xuống trình duyệt; đây là mã băm ổn định,
            # đủ để frontend biết "vẫn là tài khoản đó" khi đổi phiên.
            "id": account_id(owner),
            "provider": user["provider"],
            "username": user["username"],
            "display_name": user["display_name"],
            **avatar_info(user),
            # Tên tự đặt trong Cài đặt → Cá nhân hóa. Lời chào ở màn hình trống dùng
            # nó ngay lúc tải trang; gửi kèm ở đây thì khỏi tải hồ sơ riêng rồi
            # thấy tên nhảy từ tên Discord sang.
            "nickname": profile["nickname"],
            # Model tài khoản này chọn được ở nút cạnh nút Gửi; chỉ một model thì giao diện ẩn nút.
            "models": ai_models.public(ai_models.usable(owner, "web")),
            # Chỉ để hiện mục "Quản trị" trong menu tài khoản; API /api/admin vẫn tự kiểm quyền.
            "is_owner": owner in config.OWNER_ACCOUNTS,
            # Tên gói cạnh tên ở góc thanh bên, như Claude: Free, Plus, hoặc Owner cho chủ web.
            "plan": await usage_limits.plan_label(owner),
        },
    }


@router.post("/logout")
async def logout(response: Response) -> dict:
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}
