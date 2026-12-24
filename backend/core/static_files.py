"""Phục vụ frontend đã build từ chính backend.

Chỉ bật khi `frontend/dist` tồn tại. Lúc dev không có thư mục đó, nên Vite vẫn
lo phần giao diện và module này đứng ngoài.

Trên VPS, cách này giúp chỉ cần một tiến trình và một cổng cho Cloudflare
Tunnel trỏ tới, thay vì phải dựng thêm nginx.

Các đường dẫn ứng dụng được khai báo nhận index.html để mở trực tiếp hoặc F5.
Đường dẫn lạ và tài nguyên không tồn tại vẫn nhận 404; API và Docs giữ xử lý riêng.
Khi Companion là bản AIRI (``PETO_AIRI_DIR``, xem ``core/airi_static.py``), ``/companion…`` không còn là trang của
React: ``airi_static`` gắn trước và trả lời các đường dẫn đó.

Riêng trang chủ không trả nguyên file: nó được chèn ảnh xem trước link
(``og:image``) lúc phục vụ, xem ``_with_preview_image``. Ảnh đó là
``og.png`` trong bản build (ảnh banner ngang). URL tuyệt đối lấy từ chính yêu
cầu, không ghi cứng domain. Không có file, hoặc không biết địa chỉ https công
khai, thì mới dùng avatar Discord.
"""

from __future__ import annotations

import html
import logging
import re
import struct
from pathlib import Path

import anyio
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse

from features.agent.install import public_origin
from core import airi_static
from core.identity import get_app_identity

logger = logging.getLogger("peto_web.static")

# File có hash trong tên (do Vite sinh) thì cache lâu được; các file khác thì
# không, để lần deploy sau người dùng không dính bản cũ.
_IMMUTABLE_DIRS = {"assets"}
# Ảnh banner trong frontend/public; Vite chép ra gốc bản build. Discord cần ảnh
# ngang khoảng 1.9:1 thì mới hiện khung lớn. Avatar vuông chỉ thành thumbnail.
_BANNER_NAME = "og.png"
_PNG_SIG = b"\x89PNG\r\n\x1a\n"
# Chỉ fallback cho các trang thật; không nuốt API, Docs hay file tĩnh bị thiếu.
# Trang cài đặt Companion (từ 13/10/2026): chỉ các trang có thật, khớp COMPANION_SETTINGS_PATHS của frontend/src/app/routes.ts.
# Trang cài đặt Companion, khớp app/routes.ts (COMPANION_SETTINGS_PATHS, COMPANION_PROVIDER_IDS, CARD_PATH).
_COMPANION_PROVIDERS = (r"xai|anthropic|openai|gemini|deepseek|mistral|azure-openai|ollama|elevenlabs|azure|minimax|qwen|stepfun"
                        r"|compat|groq|deepgram")
# Trang thẻ nhân vật (25/10/2026): danh sách, thẻ mới, một thẻ ("peto" hay mã 32 chữ hex) và trình sửa của nó.
_COMPANION_CARDS = r"cards(?:/(?:new|(?:peto|[0-9a-f]{32})(?:/edit)?))?"
_COMPANION_SETTINGS = (r"companion/settings(?:/(?:modules(?:/(?:brain|voice|hearing|web-search|beat-sync))?"
                       r"|providers(?:/(?:%s))?|%s|character|scene|memory|diagnostics))?" % (_COMPANION_PROVIDERS, _COMPANION_CARDS))
_APP_PATH = re.compile(r"(?:chat/[^/.]+|companion|%s|admin|projects(?:/[^/.]+)?|library(?:/(?:chats|archived|documents|images))?|imagine(?:/[^/.]+/[^/.]+)?)/?\Z" % _COMPANION_SETTINGS)


_SHARE_PATH = re.compile(r"s/[A-Za-z0-9_-]{16,64}/?")
_SHARE_TITLE = "Cuộc trò chuyện với Peto"
_SHARE_DESCRIPTION = "Một cuộc trò chuyện với Peto, trợ lý AI, được chia sẻ bằng link."

_DOWNLOAD_TITLE = "Tải Peto Agent · Peto"
_DOWNLOAD_DESCRIPTION = ("Tải Peto Agent cho Windows: trợ lý đọc, sửa tệp và chạy lệnh ngay trong thư mục dự án của bạn. "
                         "Đăng nhập bằng tài khoản Peto, không cần khóa API.")


def _public_page(page: str, title: str, description: str) -> str:
    """Trang công khai (Docs, trang tải): tiêu đề và mô tả riêng cho thẻ trình duyệt và ảnh xem trước link, bỏ tải sẵn
    /api/auth/me vì trang không cần đăng nhập."""
    page = re.sub(r"<title>.*?</title>", "<title>" + html.escape(title) + "</title>", page)
    for name in ("description", "og:description"):
        page = re.sub(r'(<meta (?:name|property)="' + name + r'" content=")[^"]*',
                      lambda m: m[1] + html.escape(description, quote=True), page)
    page = re.sub(r'(<meta property="og:title" content=")[^"]*', lambda m: m[1] + html.escape(title, quote=True), page)
    return page.replace('<link rel="preload" href="/api/auth/me" as="fetch" crossorigin />', "")


def _download_text(origin: str | None) -> str:
    """Chữ của trang tải cho máy đọc không chạy JavaScript (features/docs/snapshot.page_text). Chỉ dùng bản phát hành đã nhớ
    sẵn: không bắt trang chờ GitHub."""
    from features.agent import desktop_release
    from features.docs import snapshot
    release = desktop_release.peek()
    parts = ["<main><h1>Peto Agent</h1>",
             "<p>" + html.escape(_DOWNLOAD_DESCRIPTION) + "</p>"]
    if release and release.get("available"):
        for item in release["installers"]:
            parts.append(f'<p><a href="{html.escape(item["url"], quote=True)}">Tải {html.escape(item["name"])}</a> '
                         f'(bản {html.escape(release["version"])})</p>')
    if release and release.get("releases_url"):
        parts.append(f'<p><a href="{html.escape(release["releases_url"], quote=True)}">Mọi bản phát hành</a></p>')
    if origin:
        parts.append("<p>Bản dòng lệnh: mở PowerShell rồi chạy <code>irm "
                     + html.escape(origin) + "/install.ps1 | iex</code></p>")
    return snapshot.page_text("".join(parts) + "</main>")


def _safe_path(static_dir: Path, relative: str) -> Path | None:
    """Chặn path traversal: kết quả phải nằm trong ``static_dir``."""
    candidate = (static_dir / relative).resolve()
    try:
        candidate.relative_to(static_dir)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def _png_size(path: Path) -> tuple[int, int] | None:
    """Đọc rộng × cao từ header PNG. File lạ thì bỏ qua, không đoán."""
    try:
        with path.open("rb") as handle:
            header = handle.read(24)
    except OSError:
        return None
    if len(header) < 24 or not header.startswith(_PNG_SIG):
        return None
    width, height = struct.unpack(">II", header[16:24])
    if not (1 <= width <= 8192 and 1 <= height <= 8192):
        return None
    return width, height


def _with_preview_image(
    page: str,
    image_url: str | None,
    name: str,
    *,
    width: int | None = None,
    height: int | None = None,
    image_type: str | None = None,
    alt: str | None = None,
) -> str:
    """Chèn ``og:image`` vào trang chủ, để link dán vào Discord có ảnh lớn.

    Các thẻ xem trước còn lại nằm sẵn trong ``frontend/index.html``. Open Graph
    đòi URL tuyệt đối, mà domain không ghi cứng trong bản build: chèn lúc phục
    vụ. Ảnh banner là ``/og.png``; không có thì dùng avatar Discord. Không có
    ảnh nào dùng được thì trang vẫn nguyên, chỉ thiếu ảnh xem trước.
    """
    if not image_url or not image_url.startswith(("https://", "http://")):
        return page
    head_end = page.find("</head>")
    if head_end < 0:
        return page
    shown = alt or f"Ảnh đại diện của {name}"
    escaped = html.escape(image_url)
    tags = (
        f'<meta property="og:image" content="{escaped}" />'
        f'<meta property="og:image:alt" content="{html.escape(shown)}" />'
    )
    if width and height:
        tags += (
            f'<meta property="og:image:width" content="{width}" />'
            f'<meta property="og:image:height" content="{height}" />'
        )
    if image_type:
        tags += f'<meta property="og:image:type" content="{html.escape(image_type)}" />'
    tags += f'<meta name="twitter:image" content="{escaped}" />'
    return page[:head_end] + tags + page[head_end:]


def mount(app: FastAPI, static_dir: Path) -> bool:
    """Gắn phần phục vụ file tĩnh. Trả về True nếu đã bật."""
    static_dir = static_dir.resolve()
    index = static_dir / "index.html"
    not_found = static_dir / "404.html"
    if not index.is_file():
        logger.info(
            "Không thấy %s — backend chỉ phục vụ API. "
            "Chạy `npm run build` nếu muốn phục vụ cả giao diện.",
            index,
        )
        return False

    async def with_preview(page: str, request: Request) -> str:
        """Chèn ảnh xem trước link: banner og.png khi biết địa chỉ công khai, không thì avatar Discord của bot.

        Dùng cho trang chủ và mọi trang /docs. get_app_identity có cache và không
        bao giờ raise, nên Discord trục trặc thì trang chỉ thiếu ảnh xem trước chứ
        không sập.
        """
        identity = await get_app_identity()
        name = identity["name"] or "Peto"
        banner = static_dir / _BANNER_NAME
        origin = public_origin(request) if banner.is_file() else None
        if origin:
            size = _png_size(banner)
            return _with_preview_image(
                page,
                f"{origin}/{_BANNER_NAME}",
                name,
                width=size[0] if size else None,
                height=size[1] if size else None,
                image_type="image/png",
                alt=f"{name}, trợ lý AI",
            )
        return _with_preview_image(page, identity["avatar_url"], name)

    async def index_page(request: Request) -> HTMLResponse:
        # Đọc lại file mỗi lượt như FileResponse trước đây, để build lại là có
        # ngay.
        page = await anyio.Path(index).read_text(encoding="utf-8")
        page = await with_preview(page, request)
        return HTMLResponse(page, headers={"Cache-Control": "no-cache"})

    # Nhận cả HEAD: công cụ giám sát uptime và `curl -I` dùng HEAD, và FastAPI
    # không tự thêm method này cho route GET.
    @app.api_route(
        "/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False
    )
    async def spa(full_path: str, request: Request) -> Response:
        # Route API đã được đăng ký trước nên tới được đây nghĩa là không khớp;
        # đừng trả index.html cho chúng, kẻo lỗi 404 hiện ra thành trang web.
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")

        if full_path in ("", "index.html"):
            return await index_page(request)

        if full_path == 'docs' or full_path.startswith('docs/'):
            import html
            from features.docs import api as docs_api
            slug = full_path.removeprefix('docs').strip('/')
            if slug in docs_api.MOVED:
                return RedirectResponse(f'/docs/{docs_api.MOVED[slug]}/', 301)
            article = next((p for p in docs_api.pages() if p['slug'] == slug), None)
            if slug and article is None:
                raise HTTPException(404, 'Không tìm thấy bài hướng dẫn.')
            title = article['title'] + ' · Peto Docs' if article else 'Peto Docs · Cùng Peto, bắt đầu điều mới'
            description = article['description'] if article else 'Hướng dẫn tiếng Việt cho Peto Web, Companion và Agent CLI.'
            page = _public_page(await anyio.Path(index).read_text(encoding='utf-8'), title, description)
            # Máy đọc không chạy JavaScript (tra web, Google) thấy chữ của bài; trình duyệt ẩn nó khi React vẽ xong.
            from features.docs import snapshot
            page = page.replace('</body>', snapshot.docs_text(article, docs_api.pages()) + '</body>', 1)
            if article:
                page = page.replace('</head>', f'<link rel="alternate" type="text/markdown" '
                                    f'href="/api/docs/{html.escape(article["slug"], quote=True)}.md" />\n</head>', 1)
            # Link /docs dán vào Discord hay Messenger cũng hiện banner og.png như trang chủ.
            page = await with_preview(page, request)
            return HTMLResponse(page, headers={'Cache-Control': 'no-cache'})

        # Link chia sẻ cuộc trò chuyện (28/11/2026): trang công khai, chỉ đọc, không cho máy tìm kiếm lập chỉ mục. Tiêu đề
        # chung chung, không đọc cơ sở dữ liệu ở đây; trang tự tải bản chụp qua /api/shared/{id}.
        if _SHARE_PATH.fullmatch(full_path):
            page = _public_page(await anyio.Path(index).read_text(encoding='utf-8'), _SHARE_TITLE, _SHARE_DESCRIPTION)
            page = page.replace('</head>', '<meta name="robots" content="noindex, nofollow" />\n</head>', 1)
            page = await with_preview(page, request)
            return HTMLResponse(page, headers={'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow',
                                               'Referrer-Policy': 'no-referrer'})

        if full_path in ('download', 'download/'):
            page = _public_page(await anyio.Path(index).read_text(encoding='utf-8'), _DOWNLOAD_TITLE, _DOWNLOAD_DESCRIPTION)
            page = page.replace('</body>', _download_text(public_origin(request)) + '</body>', 1)
            page = await with_preview(page, request)
            return HTMLResponse(page, headers={'Cache-Control': 'no-cache'})

        target = _safe_path(static_dir, full_path)
        if target is not None:
            top = target.relative_to(static_dir).parts[0]
            cache = (
                "public, max-age=31536000, immutable"
                if top in _IMMUTABLE_DIRS
                else "no-cache"
            )
            return FileResponse(target, headers={"Cache-Control": cache})

        # Companion là bản AIRI (PETO_AIRI_DIR, từ 15/11/2026): /companion… thuộc về airi_static, gắn trước route này.
        # Tới được đây thì không bao giờ trả index.html của Companion React.
        if airi_static.is_companion_path(full_path) and airi_static.active():
            raise HTTPException(status_code=404, detail="Không tìm thấy trang")

        if _APP_PATH.fullmatch(full_path):
            return await index_page(request)

        # URL ngoài danh sách trang ứng dụng là 404 thật, không biến đường dẫn
        # gõ nhầm hoặc tài nguyên mất sau deploy thành trang chủ có status 200.
        if not_found.is_file():
            return FileResponse(
                not_found, status_code=404, headers={"Cache-Control": "no-cache"}
            )
        raise HTTPException(status_code=404, detail="Not found")

    logger.info("Phục vụ giao diện từ %s", static_dir)
    return True
