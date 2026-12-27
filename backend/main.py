"""Khởi tạo ứng dụng và gắn các router; chạy bằng uvicorn main:app."""
from __future__ import annotations
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from features.agent import api as agent_api
from features.agent import gateway as agent_gateway
from features.agent import cli_release
from features.agent import desktop_release
from features.agent import desktop_update
from features.agent import install as agent_install
from features.accounts import auth, email_login
from features.documents import api as document_api
from features.imagine import api as imagine_api
from features.companion import memory_api
from features.companion import providers_api
from features.companion import player_api
from features.companion import cards_api
from features.accounts import profile as profile_api
from features.accounts import discord_memory_api
from features.accounts import deletion as account_deletion
from features.voice import api as voice_api
from core import static_files
from core import airi_static
from core import canonical_host, security_headers
from features.companion import airi_gateway
from features.companion import airi_sync
from ai import get_provider
from core.identity import get_app_identity
from core.config import AIRI_DIR, ALLOWED_ORIGINS, CANONICAL_ORIGIN, CSP_ENFORCE, STATIC_DIR
from features.docs import api as docs_api
from core.lifespan import lifespan
from features.chat import api as chat_api
from features.chat import sharing as chat_sharing
from features.chat import web_images as web_images_api
from features.companion import api as companion_api
from features.projects import api as project_api
from features.library import api as library_api
from features.connectors import api as connector_api
from features.admin import api as admin_api
from features.usage import api as usage_api

# Tắt trang tài liệu API tự sinh của FastAPI (/docs, /redoc, /openapi.json): /docs là trang hướng dẫn cho người dùng
# (docs_api, static_files), mà trang Swagger mặc định lại giành mất /docs không có dấu "/" cuối. Sơ đồ API cũng không
# cần công khai.
app = FastAPI(title="Peto Web", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)
app.include_router(auth.router)
app.include_router(email_login.router)
app.include_router(imagine_api.router)
app.include_router(profile_api.router)
app.include_router(discord_memory_api.router)
app.include_router(account_deletion.router)
app.include_router(memory_api.router)
app.include_router(providers_api.router)
app.include_router(player_api.router)
app.include_router(cards_api.router)
app.include_router(voice_api.router)
app.include_router(document_api.router)
app.include_router(agent_api.router)
app.include_router(agent_gateway.router)
app.include_router(desktop_release.router)
app.include_router(desktop_release.policy_router)
app.include_router(desktop_update.router)
# Header bảo mật cho mọi phản hồi, kể cả trang tĩnh và SSE (G3.4): bắt buộc nosniff, referrer, chống nhúng khung; CSP
# đầy đủ mới ở chế độ chỉ báo cáo, báo cáo về /api/csp-report.
# Trang mở bằng tên miền phụ chuyển sang tên miền chính (PETO_CANONICAL_ORIGIN); đăng ký trước để header bảo mật bọc ngoài.
app.add_middleware(canonical_host.CanonicalHost, origin=CANONICAL_ORIGIN)
app.add_middleware(security_headers.SecurityHeaders, static_dir=STATIC_DIR, airi_dir=AIRI_DIR, enforce=CSP_ENFORCE)
app.include_router(security_headers.router)
# /install.ps1, /install-moi.ps1 và /install-cu.ps1 nằm ngoài /api: phải đăng ký trước static_files.mount ở cuối tệp.
app.include_router(agent_install.router)
app.include_router(cli_release.router)
app.include_router(docs_api.router)

app.include_router(chat_api.router)
app.include_router(chat_sharing.router)
app.include_router(web_images_api.router)
app.include_router(project_api.router)
app.include_router(library_api.router)
app.include_router(connector_api.router)
app.include_router(companion_api.router)
app.include_router(admin_api.router)
app.include_router(usage_api.router)
# Companion bản AIRI (15/11/2026): cổng Chat Completions cho bộ não AIRI trong trình duyệt, và bản build AIRI làm
# Companion ở /companion/ khi PETO_AIRI_DIR được đặt (không đặt thì /companion vẫn là Companion React). /companion/ của
# AIRI phải gắn trước static_files.mount ở cuối tệp.
app.include_router(airi_gateway.router)
# Đồng bộ hội thoại của trang AIRI giữa các máy (17/11/2026): máy chủ Peto đóng vai máy chủ đám mây của AIRI.
app.include_router(airi_sync.router)
airi_static.mount(app, AIRI_DIR)

@app.api_route("/api/health", methods=["GET", "HEAD"])
async def health() -> dict:
    return {"ok": True, "provider": get_provider().name}



@app.get("/api/app-info")
async def app_info() -> dict:
    """Tên và avatar của Peto, lấy từ chính Discord application.

    Không yêu cầu đăng nhập vì màn hình đăng nhập cũng cần hiển thị, và nội
    dung trả về vốn đã là thông tin công khai của application.
    """
    return await get_app_identity()



# Phải gắn SAU mọi route API, vì nó bắt mọi đường dẫn còn lại.
static_files.mount(app, STATIC_DIR)
