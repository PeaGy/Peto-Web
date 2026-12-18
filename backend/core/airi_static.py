"""Phục vụ bản build AIRI stage-web (bản fork của Peto) làm Companion, dưới ``/companion/`` (từ 15/11/2026).

Chỉ bật khi ``PETO_AIRI_DIR`` trỏ tới một thư mục build có ``index.html`` (build với ``--base=/companion/``); không đặt
thì không đăng ký route nào và ``/companion`` vẫn là Companion React như cũ. Bỏ biến rồi khởi động lại là quay về bản
React. Phải gắn TRƯỚC ``static_files.mount`` trong ``main.py``, vì route bắt mọi đường dẫn của trang chính nằm cuối cùng;
khi bật, ``static_files`` cũng không trả ``index.html`` của React cho ``/companion…`` nữa (xem ``active``).

Tệp có thật thì trả tệp (``assets/`` có hash trong tên nên cache lâu). Đường dẫn không phải tệp mà đoạn cuối không có
dấu chấm là một trang của router AIRI (``/companion/settings/modules``…): trả ``index.html`` để mở thẳng hay F5 vẫn
được. Đường dẫn cũ của Companion React (``/companion/settings/modules/voice``…) cũng nhận ``index.html``; AIRI tự hiện
trang "Không tìm thấy trang này" với lối về. Tài nguyên thiếu (có phần mở rộng) là 404 thật, không biến thành trang.

``PETO_AIRI_DIR`` thường là symlink ``current`` mà ``deploy/update-companion.sh`` đổi sang bản build mới (từ 16/11/2026).
Thư mục gốc được giải lại ở MỖI yêu cầu, nên đổi symlink là có hiệu lực ngay, không cần khởi động lại dịch vụ; chặn
path traversal so với đúng bản build mà yêu cầu đó thấy. ``peto-build.json`` trong bản build (commit của bản fork, giờ
build) được phục vụ ở ``/companion/peto-build.json``, không cache, để ai cũng xem được bản nào đang chạy.

Người chưa đăng nhập không nhận trang nào của Companion mà được chuyển về trang đăng nhập (từ 18/12/2026, chủ web chọn).
Chat và khóa riêng nằm trong trình duyệt, theo tài khoản dùng máy gần nhất; AIRI mở chúng cả khi không ai đăng nhập, nên
người mở máy sau lần đăng xuất vẫn đọc được. Chặn ở đây thì trang không chạy dòng mã nào.
"""

from __future__ import annotations

import logging
from pathlib import Path

import anyio
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response

from core import config

logger = logging.getLogger("peto_web.airi")

PREFIX = "/companion"
# Trang đăng nhập; ``tiep`` để ứng dụng React quay lại Companion sau khi đăng nhập (``chatLoginReturn.ts``).
LOGIN_URL = "/?tiep=companion"
# Trang báo khi bản build đang được thay (index.html tạm thời không có): không script, không tài nguyên ngoài.
UNAVAILABLE_PAGE = ("<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\">"
                    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
                    "<title>Companion đang cập nhật · Peto</title></head>"
                    "<body style=\"font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px;"
                    "line-height:1.5\"><h1 style=\"font-size:1.4rem\">Companion đang cập nhật</h1>"
                    "<p>Peto đang thay bản Companion mới. Đợi chừng một phút rồi tải lại trang nhé.</p>"
                    "<p><a href=\"/companion/\">Tải lại Companion</a> · <a href=\"/\">Về Peto Web</a></p>"
                    "</body></html>")
# Kiểu MIME mà bảng của hệ điều hành có thể thiếu (Windows): WebAssembly phải đúng application/wasm thì trình duyệt mới
# biên dịch theo luồng; mô hình Live2D/VRM là nhị phân.
_TYPES = {
    ".wasm": "application/wasm",
    ".mjs": "text/javascript",
    ".js": "text/javascript",
    ".webmanifest": "application/manifest+json",
    ".vrm": "application/octet-stream",
    ".vrma": "application/octet-stream",
    ".moc3": "application/octet-stream",
    ".onnx": "application/octet-stream",
}


def usable(airi_dir: Path | None) -> bool:
    """Thư mục build dùng được: có đặt và có ``index.html``."""
    return airi_dir is not None and (airi_dir / "index.html").is_file()


def active() -> bool:
    """Companion có phải là bản AIRI không (đọc ``config.AIRI_DIR`` lúc gọi). Frontend React nhận cờ này qua
    ``/api/auth/me`` (``companion_airi``) và ``static_files`` dùng nó để nhường ``/companion…``."""
    return usable(config.AIRI_DIR)


def is_companion_path(path: str) -> bool:
    """``companion`` hoặc ``companion/…`` (đường dẫn không có dấu "/" đầu, như route bắt mọi đường dẫn nhận)."""
    return path == PREFIX[1:] or path.startswith(PREFIX[1:] + "/")


# Tệp mô tả bản build do workflow của bản fork ghi vào; phải luôn là bản đang chạy, không bao giờ lấy từ cache.
BUILD_INFO = "peto-build.json"


def _safe_file(root: Path, relative: str) -> Path | None:
    """Chặn path traversal: tệp phải nằm trong ``root``."""
    candidate = (root / relative).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def mount(app: FastAPI, airi_dir: Path | None) -> bool:
    """Gắn ``/companion/`` cho bản AIRI. Trả về True nếu đã bật."""
    if airi_dir is None:
        return False
    if not (airi_dir / "index.html").is_file():
        logger.warning("PETO_AIRI_DIR=%s không có index.html — Companion giữ bản React.", airi_dir)
        return False

    def current_root() -> Path:
        # Giải lại mỗi lần: PETO_AIRI_DIR có thể là symlink vừa được đổi sang bản build khác.
        return airi_dir.resolve()

    async def index_page(request: Request, root: Path) -> Response:
        from features.accounts.auth import live_session_owner

        if not await live_session_owner(request.cookies.get(config.SESSION_COOKIE)):
            return RedirectResponse(LOGIN_URL, status_code=303, headers={"Cache-Control": "no-store"})
        try:
            page = await anyio.Path(root / "index.html").read_text(encoding="utf-8")
        except OSError:
            # index.html biến mất sau khi khởi động (đang build lại, chép bản mới vào thư mục, hay symlink trỏ vào thư
            # mục không dùng được): báo tạm thời không dùng được thay vì lỗi 500.
            logger.warning("Không đọc được index.html của Companion bản AIRI ở %s.", root)
            return HTMLResponse(UNAVAILABLE_PAGE, status_code=503,
                                headers={"Cache-Control": "no-store", "Retry-After": "30"})
        # no-store: bấm Back sau khi đăng xuất phải hỏi lại máy chủ, không mở lại trang đã giữ.
        return HTMLResponse(page, headers={"Cache-Control": "no-store"})

    @app.api_route(PREFIX, methods=["GET", "HEAD"], include_in_schema=False)
    async def airi_root() -> Response:
        return RedirectResponse(PREFIX + "/", status_code=308)

    @app.api_route(PREFIX + "/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def airi(request: Request, full_path: str) -> Response:
        root = current_root()
        if full_path in ("", "index.html"):
            return await index_page(request, root)
        target = _safe_file(root, full_path)
        if target is not None:
            parts = target.relative_to(root).parts
            if parts[0] == "assets" and len(parts) > 1:
                cache = "public, max-age=31536000, immutable"
            elif parts == (BUILD_INFO,):
                cache = "no-store"
            else:
                cache = "no-cache"
            return FileResponse(target, media_type=_TYPES.get(target.suffix.lower()), headers={"Cache-Control": cache})
        last = full_path.rstrip("/").rsplit("/", 1)[-1]
        if last and "." not in last and ".." not in full_path.split("/"):
            return await index_page(request, root)
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp")

    logger.info("Companion là bản AIRI từ %s (hiện là %s) tại %s/", airi_dir, current_root(), PREFIX)
    return True
