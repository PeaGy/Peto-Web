"""Bản phát hành của ``peto`` mới (viết bằng Rust, dùng chung engine với app Peto Agent), từ 13/12/2026.

Mã nguồn ở peto-harness, thư mục ``peto-cli``. Mỗi bản là một GitHub Release gắn thẻ ``cli-v<phiên bản>`` trong repo
``DESKTOP_RELEASES_REPO``, gồm ba tệp do ``peto-cli/scripts/build-release.mjs`` làm ra: chương trình
``peto-<bản>-win-x64.exe``, engine ``peto-engine-<mã>-win-x64.tar.zst`` và ``peto-cli.json`` ghi kích thước, SHA-256 của
hai tệp kia. Thẻ bắt đầu bằng ``cli-`` nên trang /download/ và nguồn cập nhật của app không nhầm nó là bản của app.

- ``GET /api/agent/cli/release``: bản mới nhất. Máy chủ đọc ``peto-cli.json``, đối chiếu với danh sách tệp thật của bản
  phát hành rồi trả link tải trên github.com. ``peto`` hỏi ở đây khi cài, khi gõ ``/update``, và vài lần mỗi ngày để báo
  có bản mới. Tệp không đi qua máy chủ.
- ``GET /install-moi.ps1``: cài bản thử một dòng, ``irm https://<địa chỉ Peto>/install-moi.ps1 | iex``. Lệnh cài ra tên
  ``peto-moi`` và không đụng tới ``peto`` đang dùng; ``/install.ps1`` vẫn cài bản Python cho tới khi bản mới thay nó.

Muốn ngừng phát một bản hỏng thì chuyển bản đó về nháp trên GitHub: tối đa 10 phút sau máy chủ quay về bản trước. Máy đã
lên bản hỏng thì ở lại đó tới bản sau, vì ``peto`` không hạ phiên bản.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from pathlib import Path

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from core import config
from features.agent import desktop_release, desktop_update
from features.agent import install as agent_install

logger = logging.getLogger("peto_web")

router = APIRouter()

TAG = re.compile(r"cli-v([0-9][0-9A-Za-z.+-]{0,63})\Z")
ENGINE_ID = re.compile(r"[0-9A-Za-z][0-9A-Za-z.+_-]{0,99}\Z")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
MANIFEST_NAME = "peto-cli.json"
MAX_CANDIDATES = 3
TEMPLATE = Path(__file__).with_name("cli_install.ps1")
NOT_RELEASED = "Bản thử peto chưa được phát hành. Trong lúc chờ, bạn cài peto hiện có bằng lệnh ở trang tải nhé."

_cache: dict[str, tuple[float, dict | None]] = {}
_lock = asyncio.Lock()


def _file(described: object, assets: dict[str, dict], pattern: str) -> dict:
    """Một tệp ghi trong peto-cli.json, kèm link tải thật; không khớp bản phát hành thì raise ValueError."""
    if not isinstance(described, dict):
        raise ValueError("thiếu mô tả tệp")
    name, size, sha256 = described.get("url"), described.get("size"), described.get("sha256")
    if not isinstance(name, str) or not re.fullmatch(pattern, name) or name not in assets:
        raise ValueError("tệp không có trong bản phát hành")
    if not isinstance(size, int) or isinstance(size, bool) or size != assets[name]["size"]:
        raise ValueError("kích thước không khớp")
    if not isinstance(sha256, str) or not SHA256.match(sha256):
        raise ValueError("SHA-256 lạ")
    return {"url": assets[name]["url"], "size": size, "sha256": sha256}


def _release(raw: bytes, version: str, assets: dict[str, dict]) -> dict:
    manifest = json.loads(raw.decode("utf-8"))
    if not isinstance(manifest, dict) or manifest.get("version") != version:
        raise ValueError("phiên bản không khớp thẻ")
    engine = manifest.get("engine")
    engine_id = engine.get("id") if isinstance(engine, dict) else None
    if not isinstance(engine_id, str) or not ENGINE_ID.match(engine_id):
        raise ValueError("mã engine lạ")
    return {"available": True, "version": version,
            "peto": _file(manifest.get("peto"), assets, r"peto-[0-9A-Za-z.+-]{1,64}-win-x64\.exe"),
            "engine": {"id": engine_id,
                       **_file(engine, assets, r"peto-engine-[0-9A-Za-z.+_-]{1,100}-win-x64\.tar\.zst")}}


async def _fetch(repo: str) -> dict | None:
    tried = 0
    for item in await desktop_release.fetch_releases(repo) or []:
        tag = item.get("tag_name") if isinstance(item, dict) and not item.get("draft") else None
        version = TAG.match(tag) if isinstance(tag, str) else None
        assets = desktop_update._assets(item, repo) if version else {}
        if not version or MANIFEST_NAME not in assets:
            continue
        if tried == MAX_CANDIDATES:
            break
        tried += 1
        try:
            return _release(await desktop_update._download(assets[MANIFEST_NAME]["url"]), version.group(1), assets)
        except (httpx.HTTPError, ValueError) as err:
            logger.warning("Bỏ qua %s của bản %s: %s", MANIFEST_NAME, tag, err)
    return None


async def latest() -> dict | None:
    """Bản mới nhất, hoặc None (chưa có bản nào, GitHub lỗi). Không bao giờ raise."""
    repo = config.DESKTOP_RELEASES_REPO
    if not repo:
        return None
    async with _lock:
        cached = _cache.get(repo)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        try:
            found = await _fetch(repo)
        except (httpx.HTTPError, ValueError) as err:
            logger.warning("Không đọc được GitHub Releases cho peto: %s", type(err).__name__)
            found = None
        _cache.clear()
        _cache[repo] = (time.monotonic() + (desktop_release.FOUND_SECONDS if found else desktop_release.MISSING_SECONDS),
                        found)
        return found


@router.get("/api/agent/cli/release")
async def release() -> JSONResponse:
    """Công khai, không cần đăng nhập."""
    return JSONResponse(await latest() or {"available": False}, headers={"Cache-Control": "public, max-age=60"})


@router.get("/install-moi.ps1", include_in_schema=False)
async def install_script(request: Request) -> Response:
    server = agent_install.install_origin(request)
    if server is None:
        return agent_install._script(agent_install._error_script(agent_install.NOT_HTTPS))
    found = await latest()
    if found is None:
        return agent_install._script(agent_install._error_script(NOT_RELEASED))
    script = TEMPLATE.read_text(encoding="utf-8")
    values = {"__PETO_SERVER__": server, "__PETO_VERSION__": found["version"], "__PETO_URL__": found["peto"]["url"],
              "__PETO_SHA256__": found["peto"]["sha256"]}
    for placeholder, value in values.items():
        script = script.replace(placeholder, agent_install._ps_quoted(value))
    return agent_install._script(script)
