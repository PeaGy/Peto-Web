"""API trang Thư viện và ô Tìm kiếm: danh sách gộp và ảnh thu nhỏ. Chỉ của tài khoản đã đăng nhập."""
from __future__ import annotations

import io
from pathlib import Path
from typing import Literal

import anyio
import anyio.to_thread
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from PIL import Image, ImageOps

import storage as db
from features.accounts.auth import current_owner
from features.documents.images import MAX_PIXELS
from storage import documents, library, search

router = APIRouter(prefix='/api/library')
TABS = {'recent': library.KINDS, 'documents': ('document', 'file'), 'images': ('image', 'imagine')}
SEARCH_KINDS = {'all': search.KINDS, 'chats': ('chat',), 'documents': ('document', 'file'), 'images': ('image', 'imagine'), 'projects': ('project',)}
THUMB_SIDE = 480
# Ảnh lớn bung ra tốn hàng chục MB: mỗi lúc chỉ thu nhỏ hai ảnh.
_resizing = anyio.CapacityLimiter(2)


@router.get('')
async def listing(response: Response, tab: Literal['recent', 'documents', 'images'] = 'recent', q: str = Query('', max_length=200),
                  offset: int = Query(0, ge=0), limit: int = Query(40, ge=1, le=100), owner: str = Depends(current_owner)) -> dict:
    response.headers['Cache-Control'] = 'private, no-store'
    rows = await library.list_items(owner, TABS[tab], q.strip(), limit + 1, offset)
    return {'items': rows[:limit], 'has_more': len(rows) > limit}


@router.get('/search')
async def find(response: Response, kind: Literal['all', 'chats', 'documents', 'images', 'projects'] = 'all', q: str = Query('', max_length=200),
               offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=50), owner: str = Depends(current_owner)) -> dict:
    """Ô Tìm kiếm: khớp nhiều đứng trước, kèm câu trích. Không gõ gì thì là những thứ mới nhất."""
    response.headers['Cache-Control'] = 'private, no-store'
    rows = await search.find(owner, q.strip(), SEARCH_KINDS[kind], limit + 1, offset)
    return {'items': rows[:limit], 'has_more': len(rows) > limit}


def shrink(source: Path | bytes) -> bytes:
    with Image.open(io.BytesIO(source) if isinstance(source, bytes) else source) as image:
        if image.width * image.height > MAX_PIXELS:
            raise ValueError('Ảnh quá lớn')
        image.draft('RGB', (THUMB_SIDE, THUMB_SIDE))
        image = ImageOps.exif_transpose(image)
        image.thumbnail((THUMB_SIDE, THUMB_SIDE))
        image = image.convert('RGBA' if 'A' in image.getbands() or 'transparency' in image.info else 'RGB')
        out = io.BytesIO()
        image.save(out, 'WEBP', quality=80)
        return out.getvalue()


@router.get('/thumbs/{source}/{image_id}')
async def thumb(source: Literal['image', 'imagine'], image_id: str, owner: str = Depends(current_owner)):
    """Ảnh thu nhỏ cho lưới. Ảnh không bao giờ đổi nội dung nên trình duyệt được giữ lại."""
    record = await (db.get_attachment if source == 'image' else db.get_imagine_image)(owner, image_id)
    if not record or source == 'image' and record['kind'] != 'image' or not Path(record['path']).is_file():
        raise HTTPException(404, 'Không tìm thấy ảnh')
    return await small(Path(record['path']))


@router.get('/thumbs/document/{document_id}/{version}')
async def document_thumb(document_id: str, version: int, owner: str = Depends(current_owner)):
    """Trang đầu của tệp Peto đã xuất, thu nhỏ. Mỗi phiên bản có đường dẫn riêng nên cũng giữ lại được."""
    assets = await documents.get_assets(owner, document_id, version)
    if not assets or not assets['preview']:
        raise HTTPException(404, 'Không tìm thấy bản xem trước này.')
    return await small(assets['preview'])


async def small(source: Path | bytes) -> Response:
    try:
        data = await anyio.to_thread.run_sync(shrink, source, limiter=_resizing)
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(415, 'Không đọc được ảnh này.') from None
    return Response(data, media_type='image/webp', headers={'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff'})
