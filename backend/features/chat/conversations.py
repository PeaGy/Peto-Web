"""Owned conversation metadata and lossless branches for edits/regeneration."""
import json
import shutil
import time
import uuid
from pathlib import Path

import aiosqlite
import anyio
from fastapi import HTTPException

from storage import connection as db_connection
from core.config import UPLOAD_DIR
from ai import models as ai_models
from storage.conversations import GROUP_MEMBERS, conversation_settings, set_chat_selection
from storage import chat_quotes, chat_lineage, chat_turns


# Chế độ nhập vai bỏ ngày 2026-10-18 (đã có Companion). Hội thoại nhập vai cũ chỉ còn để xem: lịch sử có thể có nội dung
# 18+, nên không gửi tiếp tới model nào, không đổi model, không tách phiên bản.
LEGACY_ROLEPLAY = ("Hội thoại nhập vai cũ chỉ còn để xem vì chế độ nhập vai đã bỏ. Bắt đầu hội thoại mới, hoặc dùng tab "
                   "Companion.")


class RevisionTargetMissing(HTTPException):
    def __init__(self):
        super().__init__(404, 'Không tìm thấy tin nhắn')


def validate_selection(owner, settings, model, effort):
    """Kiểm tra cả model, quyền tài khoản và mức suy nghĩ trước khi lưu."""
    if settings['mode'] != 'chat':
        raise HTTPException(400, 'Lựa chọn model chỉ dùng trong tab Trò chuyện.')
    try:
        ai_models.resolve(owner, model, 'web')
    except ai_models.ModelUnavailable as err:
        raise HTTPException(err.status, err.message) from None
    if effort != 'auto' and effort not in ai_models.supported_efforts(model):
        raise HTTPException(400, 'Model này không hỗ trợ mức suy nghĩ đã chọn.')


def public_selection(owner, settings):
    """Khôi phục lựa chọn hợp lệ; đọc không ghi đè lựa chọn cũ khi provider tạm bị tắt."""
    model, effort = settings['model'], settings['effort']
    notice = None
    if settings['mode'] != 'chat':
        return {}
    try:
        validate_selection(owner, settings, model, effort)
    except HTTPException:
        allowed = {item.key for item in ai_models.usable(owner, 'web')}
        if model not in allowed:
            model = 'peto'
            notice = 'Model đã lưu hiện không dùng được. Peto được chọn để tiếp tục.'
        if effort != 'auto' and effort not in ai_models.supported_efforts(model):
            effort = 'auto'
            notice = (notice + ' ' if notice else '') + 'Mức suy nghĩ đã lưu không được hỗ trợ; đã chuyển sang Tự động.'
    return {'model': model, 'effort': effort, 'selection_notice': notice}


async def update_selection(owner, conversation_id, model, effort):
    settings = await conversation_settings(owner, conversation_id)
    if not settings:
        raise HTTPException(404, 'Không tìm thấy hội thoại')
    if settings['archived']:
        raise HTTPException(409, 'Hãy khôi phục hội thoại đã lưu trữ trước khi đổi model.')
    if settings['persona'] == 'roleplay':
        raise HTTPException(409, LEGACY_ROLEPLAY)
    validate_selection(owner, settings, model, effort)
    await set_chat_selection(owner, conversation_id, model, effort)


async def update(owner, conversation_id, title=None, pinned=None, archived=None):
    async with db_connection.connect() as connection:
        fields, values = [], []
        if title is not None:
            title = ' '.join(title.split())
            if not title:
                raise HTTPException(400, 'Tên hội thoại không được để trống')
            fields.extend(['title=?', "title_state='locked'"])
            values.append(title)
        if pinned is not None:
            fields.append('pinned=?')
            values.append(int(pinned))
        if archived is not None:
            fields.append('archived=?')
            values.append(int(archived))
        if not fields:
            raise HTTPException(400, 'Chưa có thay đổi')
        result = await connection.execute(
            f"UPDATE conversations SET {', '.join(fields)} WHERE owner=? AND mode='chat' AND id IN ({GROUP_MEMBERS})",
            (*values, owner, owner, conversation_id, owner, conversation_id))
        if not result.rowcount:
            raise HTTPException(404, 'Không tìm thấy hội thoại')
        await connection.commit()


async def versions(owner, conversation_id):
    async with db_connection.connect() as connection:
        connection.row_factory = aiosqlite.Row
        row = await (await connection.execute("SELECT branch_group FROM conversations WHERE id=? AND owner=? AND mode='chat'", (conversation_id, owner))).fetchone()
        if row is None:
            raise HTTPException(404, 'Không tìm thấy hội thoại')
        result = await (await connection.execute("""SELECT id, title, created_at FROM conversations
            WHERE owner=? AND mode='chat' AND archived=0 AND (id=? OR (branch_group<>'' AND branch_group=?))
            ORDER BY created_at, id""", (owner, conversation_id, row['branch_group']))).fetchall()
        return [dict(item) for item in result]


async def retry_in_place(owner, conversation_id, message_id, text, quoted_source=chat_quotes.UNSET, *, request_id,
                         model='', effort=''):
    """Bind a retry of the last unfinished turn in the same chat, or return None to fork.

    A user-stopped question can also be edited if its unfinished reply has no generated files.
    The edit replaces the question with a fresh ID and retains its input attachments.
    """
    async with db_connection.connect() as connection:
        connection.row_factory = aiosqlite.Row
        await connection.execute('BEGIN IMMEDIATE')
        source = await (await connection.execute("SELECT archived FROM conversations WHERE id=? AND owner=? AND mode='chat'",
                                                  (conversation_id, owner))).fetchone()
        if source is None or source['archived']:
            await connection.rollback()
            return None
        turn = await (await connection.execute("""SELECT state FROM chat_turns
            WHERE owner=? AND conversation_id=? AND user_message_id=?
            ORDER BY (state='running') DESC, id DESC LIMIT 1""", (owner, conversation_id, message_id))).fetchone()
        if turn and turn['state'] == 'running':
            raise HTTPException(409, 'Lượt này vẫn đang chạy. Dừng hoặc kiểm tra lịch sử trước khi thử lại nhé.')
        rows = await (await connection.execute('SELECT id, role, content, status, artifacts, quoted_source, created_at FROM messages WHERE conversation_id=? AND id>=? ORDER BY id',
                                               (conversation_id, message_id))).fetchall()
        if not rows or rows[0]['id'] != message_id or rows[0]['role'] != 'user':
            await connection.rollback()
            return None
        later = rows[1:]
        # Câu trả lời đã xong nhưng rỗng (Peto im lặng, không tệp) không có gì để giữ: tạo lại thì thay ngay tại chỗ,
        # không tách hội thoại mới (17/11/2026: Grok nghĩ 25 giây không viết chữ nào, bấm tạo lại thành hai chat trùng tên).
        if any(row['role'] != 'assistant' or (row['status'] == 'complete' and (row['content'] or '').strip())
               or json.loads(row['artifacts'] or '[]') for row in later):
            await connection.rollback()
            return None
        if not text.strip():
            has_files = await (await connection.execute('SELECT 1 FROM attachments WHERE owner=? AND message_id=? LIMIT 1',
                                                        (owner, message_id))).fetchone()
            if not has_files:
                await connection.rollback()
                raise HTTPException(400, 'Tin nhắn trống')
        old_quote = chat_quotes.normalize(rows[0]['quoted_source'])
        quote = old_quote if quoted_source is chat_quotes.UNSET else (
            await chat_quotes.validate(connection, owner, conversation_id, quoted_source) if quoted_source is not None else None)
        changed = text != rows[0]['content'] or quote != old_quote
        if changed and (not turn or turn['state'] != 'stopped'):
            await connection.rollback()
            return None
        for row in later:
            await connection.execute('DELETE FROM messages WHERE id=? AND conversation_id=?', (row['id'], conversation_id))
        if changed:
            # A fresh ID keeps earlier response families separate and prevents late writes from the stopped turn.
            if quote and any(row['id'] == quote['message_id'] for row in later):
                quote = {**quote, 'message_id': None}
            now = time.time()
            # Giữ giờ gửi của câu cũ như fork: chat_lineage nhận ra các bản của một câu hỏi đã sửa nhờ mốc này.
            cursor = await connection.execute("""INSERT INTO messages(conversation_id,role,content,created_at,quoted_source)
                VALUES(?,'user',?,?,?)""", (conversation_id, text, rows[0]['created_at'], chat_quotes.encode(quote)))
            await connection.execute('UPDATE attachments SET message_id=? WHERE owner=? AND conversation_id=? AND message_id=?',
                                     (cursor.lastrowid, owner, conversation_id, message_id))
            await connection.execute('DELETE FROM messages WHERE id=? AND conversation_id=?', (message_id, conversation_id))
            await connection.execute('UPDATE conversations SET updated_at=? WHERE id=?', (now, conversation_id))
            message_id = cursor.lastrowid
        await chat_turns.bind_in_transaction(connection, owner, request_id, conversation_id, message_id,
                                             model=model, effort=effort)
        await connection.commit()
        return message_id


async def _copy_page(connection, owner, source_id, target_id, page_id, document_ids, now):
    """Trang người dùng đã hỏi trong đoạn được chép: mang theo bản họ đang viết, để hỏi tiếp được ở hội thoại mới."""
    if not await (await connection.execute('SELECT 1 FROM chat_documents WHERE id=? AND owner=? AND conversation_id=?',
                                           (page_id, owner, source_id))).fetchone():
        return
    if page_id not in document_ids:
        document_ids[page_id] = uuid.uuid4().hex
        await connection.execute('INSERT INTO chat_documents VALUES(?,?,?,?)', (document_ids[page_id], owner, target_id, now))
    await connection.execute('''INSERT OR IGNORE INTO chat_document_versions(document_id,version,title,content,created_at,style,hand,revision,updated_at)
        SELECT ?,version,title,content,created_at,style,hand,revision,updated_at FROM chat_document_versions WHERE document_id=?''', (document_ids[page_id], page_id))
    await connection.execute('''INSERT OR IGNORE INTO document_assets(document_id,version,format,pages,docx,pdf,preview,pptx,xlsx)
        SELECT ?,version,format,pages,docx,pdf,preview,pptx,xlsx FROM document_assets WHERE document_id=?''', (document_ids[page_id], page_id))


async def fork(owner, conversation_id, message_id, text, quoted_source=chat_quotes.UNSET):
    """Copy only the selected prefix, including independent attachments and document versions.

    The original remains untouched. SQL rollback and copied-file cleanup cover a failed fork.
    Call within the chat's shielded admission section.
    """
    new_id, copied = uuid.uuid4().hex, []
    try:
        async with db_connection.connect() as connection:
            connection.row_factory = aiosqlite.Row
            await connection.execute('BEGIN IMMEDIATE')
            source = await (await connection.execute("SELECT * FROM conversations WHERE id=? AND owner=? AND mode='chat'", (conversation_id, owner))).fetchone()
            if source and source['archived']:
                raise HTTPException(409, 'Hãy khôi phục hội thoại đã lưu trữ trước khi sửa tin nhắn.')
            if source and source['persona'] == 'roleplay':
                raise HTTPException(409, LEGACY_ROLEPLAY)
            rows = await (await connection.execute('SELECT * FROM messages WHERE conversation_id=? AND id<=? ORDER BY id', (conversation_id, message_id))).fetchall() if source else []
            if not rows or rows[-1]['id'] != message_id or rows[-1]['role'] != 'user':
                raise RevisionTargetMissing()
            # Chép theo thứ tự gửi để "Ảnh N" trong bản mới trỏ đúng ảnh cũ (tài liệu chép sang dùng số này).
            attachments = await (await connection.execute('SELECT * FROM attachments WHERE owner=? AND conversation_id=? AND message_id<=? ORDER BY created_at, rowid', (owner, conversation_id, message_id))).fetchall()
            if not text.strip() and not any(a['message_id'] == message_id for a in attachments):
                raise HTTPException(400, 'Tin nhắn trống')
            old_quote = chat_quotes.normalize(rows[-1]['quoted_source'])
            target_quote = old_quote if quoted_source is chat_quotes.UNSET else (
                await chat_quotes.validate(connection, owner, conversation_id, quoted_source) if quoted_source is not None else None)
            changed = text != rows[-1]['content'] or target_quote != old_quote
            group = source['branch_group'] or conversation_id
            now = time.time()
            await connection.execute('UPDATE conversations SET branch_group=? WHERE id=?', (group, conversation_id))
            await connection.execute("""INSERT INTO conversations(id,owner,title,created_at,updated_at,mode,persona,title_state,branch_group,project_id,model,effort,pinned)
                VALUES(?,?,?,?,?,'chat',?,'locked',?,?,?,?,?)""", (new_id,owner,source['title'],now,now,source['persona'],group,source['project_id'],source['model'],source['effort'],source['pinned']))
            document_ids, message_ids = {}, {}
            last_user = None
            for row in rows:
                if row['role'] == 'user':
                    last_user = row['id']
                    await chat_lineage.user(connection, row['id'])
                elif row['role'] == 'assistant' and last_user is not None:
                    # Legacy originals gain explicit provenance only when copied, never from text equality.
                    await chat_lineage.reply(connection, row['id'], last_user)
                lineage = await (await connection.execute('SELECT * FROM chat_message_lineage WHERE message_id=?', (row['id'],))).fetchone()
                artifacts = json.loads(row['artifacts'] or '[]')
                for artifact in artifacts:
                    old_id = artifact['id']
                    if old_id not in document_ids:
                        document = await (await connection.execute('SELECT id FROM chat_documents WHERE id=? AND owner=? AND conversation_id=?', (old_id, owner, conversation_id))).fetchone()
                        if not document:
                            continue
                        new_doc = document_ids[old_id] = uuid.uuid4().hex
                        await connection.execute('INSERT INTO chat_documents VALUES(?,?,?,?)', (new_doc, owner, new_id, now))
                    new_doc = document_ids.get(old_id)
                    if new_doc:
                        # Never bring later, unselected document versions into the new branch.
                        await connection.execute('''INSERT OR IGNORE INTO chat_document_versions(document_id,version,title,content,created_at,style)
                            SELECT ?,version,title,content,created_at,style FROM chat_document_versions WHERE document_id=? AND version<=?''', (new_doc,old_id,artifact['version']))
                        await connection.execute('''INSERT OR IGNORE INTO document_assets(document_id,version,format,pages,docx,pdf,preview,pptx,xlsx)
                            SELECT ?,version,format,pages,docx,pdf,preview,pptx,xlsx
                            FROM document_assets WHERE document_id=? AND version<=?''', (new_doc,old_id,artifact['version']))
                        artifact['id'] = new_doc
                quote = chat_quotes.normalize(target_quote if row['id'] == message_id else row['quoted_source'])
                if quote and 'page' in quote:
                    await _copy_page(connection, owner, conversation_id, new_id, quote['page']['id'], document_ids, now)
                quote = chat_quotes.rebind(quote, message_ids, document_ids)
                cursor = await connection.execute('''INSERT INTO messages(conversation_id,role,content,created_at,status,sources,artifacts,work,provider,quote_id,quoted_source)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)''', (new_id,row['role'],text if row['id']==message_id else row['content'],row['created_at'],row['status'],row['sources'],json.dumps(artifacts),row['work'],row['provider'],message_ids.get(row['quote_id']),chat_quotes.encode(quote)))
                message_ids[row['id']] = cursor.lastrowid
                origin = cursor.lastrowid if row['id'] == message_id and changed else lineage['origin_id'] if lineage else row['id']
                await connection.execute('''INSERT INTO chat_message_lineage(message_id,origin_id,question_origin_id,model,effort)
                    VALUES(?,?,?,?,?)''', (cursor.lastrowid, origin, lineage['question_origin_id'] if lineage else None,
                                          lineage['model'] if lineage else '', lineage['effort'] if lineage else ''))
            # Lượt dừng ở phần lịch sử chép sang không được sống lại thành yêu cầu đang chờ.
            for old_user_id, new_user_id in message_ids.items():
                if old_user_id == message_id:
                    continue
                turn = await (await connection.execute('''SELECT state,assistant_message_id,outcome,model,effort FROM chat_turns
                    WHERE owner=? AND user_message_id=? ORDER BY id DESC LIMIT 1''', (owner, old_user_id))).fetchone()
                if turn:
                    await connection.execute('''INSERT INTO chat_turns(owner,request_id,state,conversation_id,user_message_id,assistant_message_id,created_at,outcome,model,effort)
                        VALUES(?,?,?,?,?,?,?,?,?,?)''', (owner, uuid.uuid4().hex, 'interrupted' if turn['state'] == 'running' else turn['state'], new_id, new_user_id,
                                                  message_ids.get(turn['assistant_message_id']), now, turn['outcome'],turn['model'],turn['effort']))
            for item in attachments:
                aid = uuid.uuid4().hex
                path = UPLOAD_DIR / new_id / (aid + Path(item['path']).suffix)
                path.parent.mkdir(parents=True, exist_ok=True)
                copied.append(path)
                await anyio.to_thread.run_sync(shutil.copyfile, item['path'], path)
                await connection.execute('''INSERT INTO attachments(id,owner,conversation_id,message_id,filename,mime,kind,size,path,created_at,document)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)''', (aid,owner,new_id,message_ids[item['message_id']],item['filename'],item['mime'],item['kind'],item['size'],str(path),item['created_at'],item['document']))
            await connection.commit()
            return new_id, message_ids[message_id]
    except BaseException:
        from shared.attachments import delete_files
        delete_files(copied)
        raise
