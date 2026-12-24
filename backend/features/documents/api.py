"""Create/version documents and export user-reviewed drafts."""
import io
import zipfile
from typing import Annotated, Literal
from urllib.parse import quote
import anyio
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from features.accounts.auth import current_owner
import storage as db
from storage import documents as store, page_suggestions
from features.documents.export import MAX_CONTENT, UNTITLED, clean_text, image_numbers, parse_blocks
from features.documents.jobs import (EXPORT_WAIT, PREVIEW_WAIT, HandPages, RenderBusy, build_presentation, build_spreadsheet, export_file,
                                     page_count, prepare_spreadsheet, render_page, render_queue)
from features.documents.sheets.view import grid as sheet_grid
from features.documents.tools import CHANGED_PREFIX, parse_changes, word_changes
from features.documents.workbook_edit.package import EditError
from features.documents.word_edit import package as word_package, preview as word_preview
from features.documents.workbook_grid import grid as workbook_grid
from features.documents.slides.spec import image_numbers as slide_images, load as load_deck
from features.documents import images as document_images

router = APIRouter(prefix='/api/documents', tags=['documents'])


class Draft(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=MAX_CONTENT)
    style: Literal['classic', 'band', 'minimal', 'essay', 'report'] = 'classic'


class NewDocument(Draft):
    conversation_id: str = Field(min_length=1, max_length=64)


class Revision(Draft):
    base_version: int = Field(ge=1)


class Page(BaseModel):
    """Trang người dùng soạn thẳng trong khung bên phải; đang viết dở nên được để trống."""
    title: str = Field('', max_length=200)
    content: str = Field('', max_length=MAX_CONTENT)
    style: Literal['classic', 'band', 'minimal', 'essay', 'report'] = 'classic'


class NewPage(Page):
    conversation_id: str | None = Field(None, min_length=1, max_length=64)
    project_id: str | None = Field(None, min_length=1, max_length=64)


class SavedPage(Page):
    base_version: int = Field(ge=1)
    base_revision: int = Field(ge=0)
    new_version: bool = False


class Decision(BaseModel):
    ids: list[Annotated[str, Field(max_length=64)]] = Field(min_length=1, max_length=page_suggestions.MAX_PENDING)
    state: Literal['accepted', 'dropped']


class Rename(BaseModel):
    title: str = Field(min_length=1, max_length=120)


def validate(draft):
    title = ' '.join(clean_text(draft.title).split())
    content = clean_text(draft.content)
    if not title: raise HTTPException(400, 'Hãy nhập tên tài liệu.')
    try: parse_blocks(content)
    except ValueError as error: raise HTTPException(400, str(error)) from error
    return title, content


FILE_ONLY = ('pptx', 'xlsx')
hand_pages = HandPages()


def page_text(page):
    """(tên, nội dung, lời báo). Lưu trước đã: công thức hay trang bìa đang viết dở chưa dựng được thì báo, không từ chối."""
    title = ' '.join(clean_text(page.title).split())[:120].strip() or UNTITLED
    content = clean_text(page.content)
    problem = None
    if content:
        try: parse_blocks(content)
        except ValueError as error: problem = str(error).replace(' Sửa công thức rồi gọi lại công cụ.', '')
    return title, content, problem


def require_editable(document):
    if document.get('format') in FILE_ONLY or document.get('style') in ('wordedit', 'workbook'):
        raise HTTPException(400, 'Tệp này không sửa thẳng trên trang được. Nhờ Peto sửa trong chat, Peto sẽ tạo phiên bản mới.')


@router.post('/pages')
async def new_page(page: NewPage, owner: str = Depends(current_owner)):
    """Trang trống người dùng tự viết. Chưa có cuộc trò chuyện thì tạo một cuộc: danh sách gọi nó bằng tên tài liệu
    cho tới khi tin nhắn đầu tiên đặt tên."""
    title, content, problem = page_text(page)
    created = None if page.conversation_id else await db.create_conversation(owner, project_id=page.project_id)
    try:
        saved = await store.save_document(owner, page.conversation_id or created, title, content, style=page.style, hand=True)
    except Exception:
        if created:
            await db.delete_conversation(owner, created)
        raise
    return {**saved, 'problem': problem}


@router.get('/images')
async def images(conversation_id: str = Query(max_length=64), owner: str = Depends(current_owner)):
    """Ảnh đã gửi trong cuộc trò chuyện, theo số "Ảnh N" mà tài liệu dùng để chèn."""
    return {'images': [{'number': index, 'id': row['id'], 'filename': row['filename']}
                       for index, row in enumerate(await db.conversation_images(owner, conversation_id), 1)]}


@router.put('/{document_id}/page')
async def save_page(document_id: str, page: SavedPage, owner: str = Depends(current_owner)):
    require_editable(await store.get_document(owner, document_id))
    title, content, problem = page_text(page)
    saved = await store.autosave(owner, document_id, title, content, page.style, page.base_version, page.base_revision,
                                 new_version=page.new_version)
    return {**saved, 'problem': problem}


@router.patch('/{document_id}')
async def rename(document_id: str, change: Rename, owner: str = Depends(current_owner)):
    title = ' '.join(clean_text(change.title).split())
    if not title: raise HTTPException(400, 'Hãy nhập tên tài liệu.')
    return await store.rename(owner, document_id, title)


@router.get('/{document_id}/suggestions')
async def suggestions(document_id: str, owner: str = Depends(current_owner)):
    """Gợi ý Peto để trên trang, còn chờ người dùng Nhận hoặc Bỏ."""
    return {'suggestions': await page_suggestions.pending(owner, document_id)}


@router.post('/{document_id}/suggestions')
async def decide(document_id: str, decision: Decision, owner: str = Depends(current_owner)):
    """Trang tự ghép gợi ý được nhận vào nội dung rồi tự lưu; ở đây chỉ ghi là đã quyết."""
    return {'suggestions': await page_suggestions.decide(owner, document_id, decision.ids, decision.state)}


@router.post('/{document_id}/copy')
async def duplicate(document_id: str, owner: str = Depends(current_owner)):
    """Bản sao của phiên bản mới nhất, trong cùng cuộc trò chuyện."""
    source = await store.get_document(owner, document_id)
    assets = await store.get_assets(owner, document_id, source['version'])
    return await store.save_document(owner, source['conversation_id'], f"{source['title'][:110]} (bản sao)", source['content'],
                                     style=source['style'], assets=assets, hand=not assets)


@router.get('/{document_id}/pages')
async def pages(document_id: str, version: int = Query(ge=1), owner: str = Depends(current_owner)):
    """Số trang của bản Word. Bản người dùng tự sửa chưa có tệp nên dựng PDF tại đây và nhớ tạm để lật trang."""
    document = await store.get_document(owner, document_id, version)
    require_editable(document)
    if document.get('pages'):
        return {'pages': document['pages'], 'revision': document['revision']}
    data = await hand_pdf(owner, document)
    return {'pages': await anyio.to_thread.run_sync(page_count, data), 'revision': document['revision']}


async def hand_pdf(owner, document):
    key = (owner, document['id'], document['version'], document['revision'], document['title'])
    data = hand_pages.get(key)
    if data is None:
        if not document['content'].strip():
            raise HTTPException(400, 'Tài liệu còn trống. Viết vài dòng rồi xem lại nhé.')
        data = await render_draft(owner, document, 'pdf')
        hand_pages.put(key, data)
    return data


@router.get('')
async def listing(conversation_id: str = Query(max_length=64), owner: str = Depends(current_owner)):
    return {'documents': await store.list_documents(owner, conversation_id)}


@router.post('')
async def create(draft: NewDocument, owner: str = Depends(current_owner)):
    title, content = validate(draft)
    return await store.save_document(owner, draft.conversation_id, title, content, style=draft.style)


@router.get('/{document_id}')
async def read(document_id: str, version: int | None = Query(None, ge=1), owner: str = Depends(current_owner)):
    return await store.get_document(owner, document_id, version)


@router.post('/{document_id}/versions')
async def revise(document_id: str, draft: Revision, owner: str = Depends(current_owner)):
    current = await store.get_document(owner, document_id)
    if current.get('format') == 'pptx':
        raise HTTPException(400, 'Bài thuyết trình chưa sửa tay được. Nhờ Peto sửa trong chat, Peto sẽ tạo phiên bản mới.')
    if current.get('format') == 'xlsx':
        raise HTTPException(400, 'Bảng tính chưa sửa tay được. Nhờ Peto sửa trong chat, Peto sẽ tạo phiên bản mới.')
    if current.get('style') == 'wordedit':
        raise HTTPException(400, 'Tệp Word Peto đã sửa không sửa tay ở đây được. Tải về sửa bằng Word, hoặc nhờ Peto sửa '
                                 'trong chat.')
    title, content = validate(draft)
    return await store.save_document(owner, None, title, content, document_id, draft.base_version, style=draft.style)


@router.delete('/{document_id}')
async def delete(document_id: str, owner: str = Depends(current_owner)):
    await store.delete_document(owner, document_id)
    return {'ok': True}


@router.get('/{document_id}/export/{format}')
async def export(document_id: str, format: Literal['docx', 'pdf', 'pptx', 'xlsx'], version: int = Query(ge=1), owner: str = Depends(current_owner)):
    draft = await store.get_document(owner, document_id, version)
    assets = await store.get_assets(owner, document_id, version)
    if draft.get('format') == 'pptx':
        return await export_presentation(owner, draft, assets, version, format)
    if draft.get('format') == 'xlsx':
        return await export_spreadsheet(draft, assets, version, format)
    if format in ('pptx', 'xlsx'):
        raise HTTPException(400, 'Tài liệu này không có bản PowerPoint.' if format == 'pptx' else 'Tài liệu này không có bản Excel.')
    if draft.get('style') == 'wordedit':
        # Tệp Word của người dùng Peto đã sửa: chỉ có chính tệp đó, máy chủ không có Word để xuất PDF.
        if format != 'docx':
            raise HTTPException(400, 'Tệp Word Peto đã sửa chỉ tải được DOCX.')
        if not assets or not assets.get('docx'):
            raise HTTPException(404, 'Không còn tệp của bản sửa này.')
        return file_response(draft, version, format, assets['docx'])
    if assets:
        data = assets[format]
        return file_response(draft, version, format, data)
    if format == 'pdf':
        return file_response(draft, version, format, await hand_pdf(owner, draft))
    return file_response(draft, version, format, await render_draft(owner, draft, format))


async def render_draft(owner, draft, format):
    """Dựng bản người dùng tự sửa. One render per process on the small VPS; later requests wait briefly in a short queue
    (document_jobs.RenderQueue)."""
    try:
        numbers = image_numbers(parse_blocks(draft['content']))
        raw_images = await document_images.load(owner, draft['conversation_id'], numbers, strict=False)
        async with render_queue.slot(EXPORT_WAIT):
            return await anyio.to_thread.run_sync(export_file, format, draft['title'], draft['content'], draft['style'], raw_images)
    except RenderBusy:
        raise HTTPException(429, 'Peto đang xuất tài liệu khác. Bạn thử lại sau vài giây nhé.') from None
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    except Exception as error:
        raise HTTPException(422, 'Chưa xuất được bố cục này. Hãy chia bảng hoặc đoạn quá dài rồi thử lại.') from error


async def export_presentation(owner, draft, assets, version, format):
    """Bài thuyết trình tải PPTX hoặc bản PDF cùng bố cục; không có bản Word."""
    if format == 'docx':
        raise HTTPException(400, 'Bài thuyết trình chỉ tải được PPTX hoặc PDF.')
    if assets and assets.get(format):
        return file_response(draft, version, format, assets[format])
    try:
        raw_images = await document_images.load(owner, draft['conversation_id'], slide_images(load_deck(draft['content'])), strict=False)
        async with render_queue.slot(EXPORT_WAIT):
            files = await anyio.to_thread.run_sync(build_presentation, draft['content'], raw_images)
    except RenderBusy:
        raise HTTPException(429, 'Peto đang xuất tài liệu khác. Bạn thử lại sau vài giây nhé.') from None
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    return file_response(draft, version, format, files[format])


async def export_spreadsheet(draft, assets, version, format):
    """Bảng tính chỉ tải được XLSX; dựng lại khi tệp đã lưu bị thiếu. Tệp Excel có macro (.xlsm) Peto đã sửa tải về
    đúng đuôi .xlsm, vì Excel không mở tệp có macro mang đuôi .xlsx."""
    if format != 'xlsx':
        raise HTTPException(400, 'Bảng tính chỉ tải được tệp XLSX.')
    if assets and assets.get('xlsx'):
        if macro_enabled(assets['xlsx']):
            return file_response(draft, version, 'xlsm', assets['xlsx'])
        return file_response(draft, version, format, assets['xlsx'])
    if draft.get('style') == 'workbook':
        raise HTTPException(404, 'Không còn tệp của bản sửa này.')
    try:
        async with render_queue.slot(EXPORT_WAIT):
            files = await anyio.to_thread.run_sync(build_spreadsheet, draft['content'])
    except RenderBusy:
        raise HTTPException(429, 'Peto đang xuất tài liệu khác. Bạn thử lại sau vài giây nhé.') from None
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    return file_response(draft, version, format, files['xlsx'])


@router.get('/{document_id}/word')
async def word(document_id: str, version: int = Query(ge=1), owner: str = Depends(current_owner)):
    """Bản xem tệp Word Peto đã sửa: đoạn và bảng theo thứ tự, phần chèn/xóa của Theo dõi thay đổi, công thức dạng
    LaTeX, cùng danh sách thay đổi. Đọc thẳng từ tệp đã lưu."""
    draft = await store.get_document(owner, document_id, version)
    if draft.get('style') != 'wordedit':
        raise HTTPException(404, 'Tài liệu này không phải tệp Word Peto đã sửa.')
    assets = await store.get_assets(owner, document_id, version)
    if not assets or not assets.get('docx'):
        raise HTTPException(404, 'Không còn tệp của bản sửa này.')

    def build(data: bytes) -> dict:
        package = word_package.Package(data)
        return word_preview.build(package.document(), package.optional('word/numbering.xml'),
                                  package.optional('word/styles.xml'))

    try:
        data = await anyio.to_thread.run_sync(build, assets['docx'])
    except ValueError as error:
        raise HTTPException(422, f'Chưa đọc lại được tệp Word: {error}') from error
    data['kind'] = 'word'
    data['title'] = draft['title']
    data['changes'] = word_changes(draft['content'])
    return JSONResponse(data, headers={'Cache-Control': 'private, no-store'})


@router.get('/{document_id}/sheet')
async def sheet(document_id: str, version: int = Query(ge=1), owner: str = Depends(current_owner)):
    """Số liệu cho lưới xem bảng tính: chữ đã định dạng, công thức từng ô, biểu đồ. Tính lại từ nội dung đã lưu."""
    draft = await store.get_document(owner, document_id, version)
    if draft.get('format') != 'xlsx':
        raise HTTPException(404, 'Tài liệu này không phải bảng tính.')
    try:
        if draft.get('style') == 'workbook':
            # Tệp người dùng Peto đã sửa: lưới đọc thẳng từ tệp đã lưu, kèm ô đã sửa ghi trong nội dung.
            assets = await store.get_assets(owner, document_id, version)
            if not assets or not assets.get('xlsx'):
                raise HTTPException(404, 'Không còn tệp của bản sửa này.')
            changed = next((line[len(CHANGED_PREFIX):] for line in draft['content'].splitlines()
                            if line.startswith(CHANGED_PREFIX)), '')
            data = await anyio.to_thread.run_sync(workbook_grid, assets['xlsx'], draft['title'], changed)
            data['changes'] = parse_changes(draft['content'])
        else:
            data = await anyio.to_thread.run_sync(lambda: sheet_grid(prepare_spreadsheet(draft['content'])))
    except (ValueError, EditError) as error:
        raise HTTPException(422, f'Chưa đọc lại được bảng tính: {error}') from error
    return JSONResponse(data, headers={'Cache-Control': 'private, no-store'})


def macro_enabled(data: bytes) -> bool:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            return b'macroEnabled.main+xml' in archive.read('[Content_Types].xml')
    except (zipfile.BadZipFile, KeyError, OSError):
        return False


MIME = {
    'pdf': 'application/pdf',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'xlsm': 'application/vnd.ms-excel.sheet.macroEnabled.12',
}


def file_response(draft, version, format, data):
    filename = ''.join(c for c in draft['title'] if c.isalnum() or c in ' -_').strip()[:90] or 'Tai lieu Peto'
    mime = MIME[format]
    return Response(data, media_type=mime, headers={
        'Content-Disposition': f"attachment; filename*=UTF-8''{quote(filename)}-v{version}.{format}",
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    })


@router.get('/{document_id}/preview')
async def preview(document_id: str, version: int = Query(ge=1), page: int = Query(1, ge=1, le=40), owner: str = Depends(current_owner)):
    assets = await store.get_assets(owner, document_id, version)
    if not assets:
        document = await store.get_document(owner, document_id, version)
        if document['style'] in ('wordedit', 'workbook'):
            raise HTTPException(404, 'Không tìm thấy bản xem trước này.')
        assets = {'pages': 40, 'format': 'docx', 'preview': b'', 'pdf': await hand_pdf(owner, document)}
        page_one = False
    else:
        page_one = page == 1
        if not assets['preview']:
            raise HTTPException(404, 'Không tìm thấy bản xem trước này.')
    if page > assets['pages'] or assets['format'] == 'xlsx':
        raise HTTPException(404, 'Không tìm thấy bản xem trước này.')
    if page_one:
        data = assets['preview']
    else:
        try:
            async with render_queue.slot(PREVIEW_WAIT):
                data = await anyio.to_thread.run_sync(render_page, assets['pdf'], page)
        except RenderBusy:
            raise HTTPException(429, 'Đang xử lý tài liệu khác. Thử lại sau vài giây nhé.') from None
        except ValueError:
            raise HTTPException(404, 'Không tìm thấy bản xem trước này.') from None
    return Response(data, media_type='image/png', headers={'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'})
