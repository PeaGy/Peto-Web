"""Lấy ảnh tìm được trên web về máy chủ rồi mới đưa cho trình duyệt (27/12/2026).

Trình duyệt không tải thẳng từ trang lạ: trang đó sẽ thấy địa chỉ mạng của người xem, và CSP của Peto cũng chặn. Địa chỉ ảnh
do người khác quyết định, nên lúc tải:
- chỉ nhận địa chỉ có chữ ký của máy chủ (shared/web_images.py), không phải một proxy mở;
- chỉ nối tới địa chỉ mạng công khai, kiểm ngay lúc nối (kể cả sau khi trang chuyển hướng), nên không chạm được vào dịch vụ
  nội bộ của máy chủ như cổng trí nhớ Discord;
- giới hạn dung lượng, thời gian và số điểm ảnh, rồi vẽ lại thành WebP: tệp gốc không bao giờ tới trình duyệt.

Không cần đăng nhập: chữ ký chỉ có cho ảnh đã hiện trong một câu trả lời, và trang chia sẻ công khai cũng cần xem."""
from __future__ import annotations

import asyncio
import hashlib
from io import BytesIO
import ipaddress
import logging
import os
from pathlib import Path
import socket
import tempfile
from time import monotonic
from typing import Literal
from urllib.parse import urljoin, urlsplit
import warnings

import anyio
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
import httpcore
import httpx
from PIL import Image, ImageOps, UnidentifiedImageError

from core import config
from shared.web_images import PATH, signed_url

logger = logging.getLogger('peto_web.web_images')
router = APIRouter()

MAX_BYTES = 12 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_REDIRECTS = 3
TIMEOUT_SECONDS = 12.0
FORMATS = ('JPEG', 'PNG', 'WEBP', 'GIF', 'AVIF')
# Cạnh dài nhất của bản trong khung lưới và bản xem lớn.
SIZES = {'s': 900, 'l': 1920}
# Ảnh vừa hỏng thì không tải lại ngay: mỗi lần mở cuộc trò chuyện sẽ hỏi lại.
RETRY_SECONDS = 120.0
HEADERS = {'User-Agent': f"Mozilla/5.0 (compatible; ImagePreview/1.0{f'; +{config.WEB_IMAGE_CONTACT}' if config.WEB_IMAGE_CONTACT else ''})",
           'Accept': 'image/webp,image/avif,image/png,image/jpeg,image/gif;q=0.9,*/*;q=0.1'}

_downloads = asyncio.Semaphore(6)
# Ảnh lớn giải mã ra có thể hơn 100 MB: chỉ vẽ lại hai ảnh một lúc.
_redraws = asyncio.Semaphore(2)
_running: dict[str, asyncio.Task] = {}
_failed: dict[str, float] = {}


class ImageUnavailable(Exception):
    """Không lấy được ảnh này; lý do chỉ để ghi log."""


def _public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo or ip in ipaddress.ip_network('64:ff9b::/96')):
        return False  # Địa chỉ IPv4 nằm trong IPv6: có thể trỏ về mạng nội bộ.
    return ip.is_global and not ip.is_multicast


class _PublicNetwork(httpcore.AsyncNetworkBackend):
    """Nối thẳng tới địa chỉ vừa kiểm, nên tên miền không thể đổi sang địa chỉ nội bộ giữa lúc kiểm và lúc nối."""

    def __init__(self):
        self._inner = httpcore.AnyIOBackend()

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        try:
            found = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError as err:
            raise httpcore.ConnectError('không tìm thấy tên miền') from err
        addresses = list(dict.fromkeys(item[4][0] for item in found))
        if not addresses or not all(_public(address) for address in addresses):
            raise httpcore.ConnectError('địa chỉ không công khai')
        # IPv4 trước: nhiều máy chủ không có đường IPv6.
        addresses.sort(key=lambda address: ':' in address)
        error: Exception | None = None
        for address in addresses[:3]:
            try:
                return await self._inner.connect_tcp(address, port, timeout, local_address, socket_options)
            except httpcore.ConnectError as err:
                error = err
        raise error

    async def connect_unix_socket(self, *args, **kwargs):
        raise httpcore.ConnectError('không dùng')

    async def sleep(self, seconds):
        await self._inner.sleep(seconds)


def _transport() -> httpx.AsyncBaseTransport:
    transport = httpx.AsyncHTTPTransport(trust_env=False)
    transport._pool = httpcore.AsyncConnectionPool(ssl_context=httpx.create_ssl_context(trust_env=False),
                                                   network_backend=_PublicNetwork())
    return transport


def _allowed(url: str) -> bool:
    try:
        parts = urlsplit(url)
        return (parts.scheme in ('http', 'https') and bool(parts.hostname) and not parts.username and not parts.password
                and parts.port in (None, 80, 443))
    except ValueError:
        return False


async def _download(url: str) -> bytes:
    async with asyncio.timeout(TIMEOUT_SECONDS), httpx.AsyncClient(
            transport=_transport(), headers=HEADERS, follow_redirects=False, timeout=TIMEOUT_SECONDS, trust_env=False) as client:
        for _ in range(MAX_REDIRECTS + 1):
            if not _allowed(url):
                raise ImageUnavailable('địa chỉ không hợp lệ')
            async with client.stream('GET', url) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers['location'])
                    continue
                if response.status_code != 200:
                    raise ImageUnavailable(f'HTTP {response.status_code}')
                kind = response.headers.get('content-type', '').split(';')[0].strip().lower()
                if not (kind.startswith('image/') or kind in ('', 'application/octet-stream', 'binary/octet-stream')) or 'svg' in kind:
                    raise ImageUnavailable(f'không phải ảnh ({kind[:40]})')
                data = bytearray()
                async for piece in response.aiter_bytes():
                    data += piece
                    if len(data) > MAX_BYTES:
                        raise ImageUnavailable('ảnh quá lớn')
                return bytes(data)
    raise ImageUnavailable('chuyển hướng quá nhiều lần')


def _redraw(data: bytes) -> dict[str, bytes]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(data), formats=FORMATS) as source:
                if source.width * source.height > MAX_PIXELS or min(source.size) < 16:
                    raise ImageUnavailable('kích thước không dùng được')
                source.draft('RGB', (SIZES['l'], SIZES['l']))  # JPEG lớn: giải mã sẵn ở cỡ nhỏ, đỡ tốn bộ nhớ.
                picture = ImageOps.exif_transpose(source)
                picture = picture.convert('RGBA' if picture.has_transparency_data else 'RGB')
        result = {}
        for size, edge in sorted(SIZES.items(), key=lambda item: -item[1]):
            picture.thumbnail((edge, edge), Image.Resampling.LANCZOS)
            output = BytesIO()
            picture.save(output, 'WEBP', quality=82, method=4)
            result[size] = output.getvalue()
        return result
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombWarning, Image.DecompressionBombError) as err:
        raise ImageUnavailable('không đọc được ảnh') from err


def _path(key: str, size: str) -> Path:
    return config.WEB_IMAGE_DIR / f'{key}-{size}.webp'


def _store(key: str, versions: dict[str, bytes]) -> None:
    folder = config.WEB_IMAGE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    for size, data in versions.items():
        handle, temporary = tempfile.mkstemp(dir=folder, suffix='.tmp')
        with os.fdopen(handle, 'wb') as output:
            output.write(data)
        os.replace(temporary, _path(key, size))
    files = [(entry.stat().st_mtime, entry.stat().st_size, entry.path) for entry in os.scandir(folder) if entry.is_file()]
    extra = sum(size for _, size, _ in files) - config.WEB_IMAGE_CACHE_BYTES
    for _, size, path in sorted(files):
        if extra <= 0:
            break
        Path(path).unlink(missing_ok=True)
        extra -= size


async def _fetch(key: str, url: str) -> None:
    try:
        async with _downloads:
            data = await _download(url)
        async with _redraws:
            versions = await anyio.to_thread.run_sync(_redraw, data)
            await anyio.to_thread.run_sync(_store, key, versions)
    except (ImageUnavailable, httpx.HTTPError, httpx.InvalidURL, TimeoutError, UnicodeError, OSError) as err:
        # Chỉ ghi tên miền: đường dẫn có thể cho biết người dùng hỏi gì.
        logger.info('Không lấy được ảnh web từ %s: %s', urlsplit(url).hostname, str(err)[:120] or type(err).__name__)
        for old in [name for name, until in _failed.items() if until < monotonic()]:
            del _failed[old]
        _failed[key] = monotonic() + RETRY_SECONDS


@router.get(PATH + '/{signature}/{token}')
async def web_image(signature: str, token: str, size: Literal['s', 'l'] = 's'):
    url = signed_url(signature, token)
    if url is None:
        raise HTTPException(404, 'Không tìm thấy ảnh')
    key = hashlib.sha256(url.encode()).hexdigest()
    path = _path(key, size)
    if not path.is_file():
        if _failed.get(key, 0) < monotonic():
            # Nhiều nơi xin cùng một ảnh thì chỉ tải một lần; người xem đóng trang không làm hỏng lần tải của người khác.
            task = _running.get(key)
            if task is None:
                task = _running[key] = asyncio.create_task(_fetch(key, url))
                task.add_done_callback(lambda _: _running.pop(key, None))
            await asyncio.shield(task)
        if not path.is_file():
            raise HTTPException(404, 'Không lấy được ảnh này', headers={'Cache-Control': 'no-store'})
    return FileResponse(path, media_type='image/webp', headers={
        'Cache-Control': 'public, max-age=2592000, immutable', 'X-Content-Type-Options': 'nosniff'})
