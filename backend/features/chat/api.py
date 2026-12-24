"""API lịch sử hội thoại, tệp đính kèm và đăng ký luồng chat."""

from __future__ import annotations
from pathlib import Path
from typing import Literal
from pydantic import BaseModel, Field
from time import perf_counter
from core import usage_events
from fastapi import Depends, HTTPException, Query, Response
from fastapi.responses import FileResponse
import storage as db
from features.accounts.auth import current_owner
from features.chat import conversations as conversation_actions
from features.chat.history import _public_message
from features.chat.schemas import ConversationUpdate, REQUEST_ID_PATTERN, StopRequest
from fastapi import APIRouter
from features.chat import service
from storage import projects, chat_lineage, chat_turns
router = APIRouter()
router.add_api_route("/api/chat", service.chat, methods=["POST"])


@router.post('/api/chat/stop')
async def stop_chat(body: StopRequest, owner: str = Depends(current_owner)):
    from features.chat import turn_control
    row = await turn_control.stop(owner, body.request_id)
    message = None
    if row['conversation_id'] and row['user_message_id']:
        rows = await db.get_messages(owner, row['conversation_id'])
        message = next((_public_message(item) for item in rows if item['id'] == row['user_message_id']), None)
    return {'stopped': row['state'] == 'stopped', 'state': row['state'],
            'conversation_id': row['conversation_id'], 'message': message}


class ResearchAction(BaseModel):
    request_id: str = Field(pattern=REQUEST_ID_PATTERN)
    action: Literal['start', 'revise', 'cancel', 'stop']
    feedback: str = Field(default='', max_length=2000)


@router.post('/api/chat/research')
async def research_action(body: ResearchAction, owner: str = Depends(current_owner)):
    """Lệnh cho lượt Nghiên cứu sâu đang chờ duyệt hay đang tra (5/12/2026): Bắt đầu, Sửa kế hoạch, Hủy, Dừng."""
    from features.research import control
    result = control.deliver(owner, body.request_id, body.action, body.feedback)
    if result == 'missing':
        raise HTTPException(404, 'Không tìm thấy lượt nghiên cứu đang chạy.')
    if result == 'conflict':
        raise HTTPException(409, 'Lượt nghiên cứu không nhận lệnh này lúc này.')
    return {'ok': True}


@router.get('/api/chat/turn')
async def chat_turn_receipt(response: Response, request_id: str = Query(pattern=REQUEST_ID_PATTERN),
                            owner: str = Depends(current_owner)):
    response.headers['Cache-Control'] = 'private, no-store'
    return await chat_turns.web_receipt(owner, request_id)

@router.get("/api/conversations")
async def list_conversations(
    owner: str = Depends(current_owner),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    q: str = Query(default='', max_length=200),
    project_id: str | None = Query(default=None, max_length=64),
    unassigned: bool = False,
    archived: bool = False,
) -> dict:
    if project_id:
        await projects.get_project(owner, project_id)
    rows = await db.list_conversations(owner, limit=limit + 1, offset=offset, query=q.strip(), project_id=project_id, unassigned=unassigned, archived=archived)
    return {"conversations": rows[:limit], "has_more": len(rows) > limit}


@router.patch('/api/conversations/{conversation_id}')
async def update_conversation(conversation_id: str, body: ConversationUpdate, owner: str = Depends(current_owner)):
    if {'model', 'effort'} & body.model_fields_set:
        if body.model_fields_set != {'model', 'effort'} or body.model is None or body.effort is None:
            raise HTTPException(400, 'Gửi model và mức suy nghĩ cùng nhau, riêng với thay đổi hội thoại khác.')
        await conversation_actions.update_selection(owner, conversation_id, body.model, body.effort)
    elif 'project_id' in body.model_fields_set:
        if body.title is not None or body.pinned is not None or body.archived is not None:
            raise HTTPException(400, 'Chuyển dự án riêng với thay đổi tên, ghim hoặc lưu trữ')
        await projects.move_conversation(owner, conversation_id, body.project_id)
    else:
        await conversation_actions.update(owner, conversation_id, body.title, body.pinned, body.archived)
    return {'updated': True}


@router.get('/api/conversations/{conversation_id}/versions')
async def conversation_versions(conversation_id: str, owner: str = Depends(current_owner)):
    return {'versions': await conversation_actions.versions(owner, conversation_id)}


@router.get('/api/conversations/{conversation_id}/settings')
async def get_conversation_settings(conversation_id: str, owner: str = Depends(current_owner)):
    settings = await db.conversation_settings(owner, conversation_id)
    if not settings:
        raise HTTPException(404, 'Không tìm thấy hội thoại')
    return {'persona': settings['persona'], **conversation_actions.public_selection(owner, settings)}


@router.get('/api/conversations/{conversation_id}/preview')
async def conversation_preview(conversation_id: str, owner: str = Depends(current_owner)):
    from features.chat import preview
    return await preview.read(owner, conversation_id)


@router.get("/api/conversations/{conversation_id}/messages")
async def get_messages(
    conversation_id: str, owner: str = Depends(current_owner),
    recovery_for: int | None = Query(default=None, gt=0, le=9223372036854775807),
) -> dict:
    started = perf_counter()
    settings = await db.conversation_settings(owner, conversation_id)
    if not settings:
        raise HTTPException(status_code=404, detail="Không tìm thấy hội thoại")
    rows = await db.get_messages(owner, conversation_id)
    if recovery_for is not None:
        source = next((row for row in rows if row['id'] == recovery_for and row['role'] == 'user'), None)
        if source is None:
            raise HTTPException(404, 'Không tìm thấy lượt cần đồng bộ trong hội thoại này.')
        reply = next((row for row in rows if row['role'] == 'assistant' and row.get('turn_user_id') == recovery_for), None)
        # Chat legacy chưa có turn link: chỉ nhận assistant kế tiếp, không đoán reply của tin khác.
        if not reply and not source.get('turn_state'):
            index = rows.index(source)
            candidate = rows[index + 1] if index + 1 < len(rows) else None
            if candidate and candidate['role'] == 'assistant' and not candidate.get('turn_user_id'):
                reply = candidate
        outcome = 'pending' if source.get('turn_state') == 'running' else 'missing' if not reply else \
                  'complete' if reply['status'] == 'complete' else 'partial'
        if settings['mode'] == 'chat':
            usage_events.record('chat_event', service='web', surface='chat', purpose='recovery', outcome=outcome,
                elapsed_ms=round((perf_counter() - started) * 1000))
    companion = settings["mode"] == "companion"
    if not companion:
        rows = await chat_lineage.decorate(owner, conversation_id, rows)
    return {"messages": [_public_message(row, companion) for row in rows], 'project_id': settings.get('project_id'), 'persona': settings['persona'], 'archived': settings['archived'],
            'title': settings['title'], 'pinned': settings['pinned'],
            **conversation_actions.public_selection(owner, settings)}


@router.get("/api/attachments/{attachment_id}")
async def get_attachment(attachment_id: str, owner: str = Depends(current_owner)):
    record = await db.get_attachment(owner, attachment_id)
    if not record:
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp")
    path = Path(record["path"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp")
    inline = record["kind"] == "image"
    return FileResponse(
        path,
        media_type=record["mime"],
        filename=record["filename"],
        content_disposition_type="inline" if inline else "attachment",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/api/conversations/{conversation_id}")
async def delete_conversation(
    conversation_id: str, owner: str = Depends(current_owner)
) -> dict:
    if not await db.delete_conversation_group(owner, conversation_id):
        raise HTTPException(status_code=404, detail="Không tìm thấy hội thoại")
    return {"deleted": True}


@router.get('/api/chat/live')
async def chat_live(owner: str = Depends(current_owner)):
    """Đồng bộ trực tiếp tab Trò chuyện (features/chat/live.py): một luồng SSE cho mọi hội thoại của tài khoản."""
    from fastapi.responses import StreamingResponse
    from features.chat import live
    if live.full(owner):
        raise HTTPException(429, 'Tài khoản đang mở quá nhiều tab Peto. Đóng bớt tab rồi tải lại trang.')
    return StreamingResponse(live.stream(owner), media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no'})
