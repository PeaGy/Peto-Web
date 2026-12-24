"""Dữ liệu yêu cầu chat và các lựa chọn được chấp nhận."""

from __future__ import annotations
from typing import Literal, Annotated
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from fastapi import HTTPException
from ai import models as ai_models
from storage import chat_quotes


class AttachmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=180)
    mime: str = Field(default="", max_length=120)
    data: str = Field(min_length=8)


class ProviderChoiceIn(BaseModel):
    """Bộ não Companion dùng khóa API riêng (Cài đặt Companion → Mô-đun → Bộ não). Khóa không nằm ở đây mà trong header
    X-Peto-Provider-Key (khóa Tavily: X-Peto-Search-Key), dùng cho đúng lượt này rồi bỏ."""
    id: str = Field(min_length=1, max_length=32)
    model: str = Field(default="", max_length=100)
    # Chỉ Azure OpenAI: địa chỉ tài nguyên https://<tên>.openai.azure.com.
    endpoint: str | None = Field(default=None, max_length=200)


def _unbroken(value):
    if isinstance(value, str) and any(0xD800 <= ord(c) <= 0xDFFF for c in value):
        # FastAPI's default validation response echoes invalid input, which itself cannot encode to UTF-8.
        raise HTTPException(400, 'Đoạn trích chứa ký tự không hợp lệ.')
    return value


class QuotedPageIn(BaseModel):
    """Trang người dùng đang hỏi ("Hỏi Peto" trong khung bên phải); xem ``storage.chat_quotes``."""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64)
    title: str = Field(max_length=200)
    markdown: str = Field('', max_length=chat_quotes.PAGE_LIMIT * 2)
    before: str = Field('', max_length=chat_quotes.CONTEXT_LIMIT)
    after: str = Field('', max_length=chat_quotes.CONTEXT_LIMIT)
    inline: bool = Field(False, strict=True)

    @field_validator('id', 'title', 'markdown', 'before', 'after', mode='before')
    @classmethod
    def valid_unicode(cls, value):
        return _unbroken(value)


class QuotedSourceIn(BaseModel):
    message_id: int | None = Field(default=None, gt=0, le=9223372036854775807, strict=True)
    text: str = Field(max_length=chat_quotes.PAGE_LIMIT, strict=True)
    page: QuotedPageIn | None = None

    @model_validator(mode='after')
    def one_source(self):
        if chat_quotes.normalize(self.model_dump()) is None or (self.message_id is None) != (self.page is not None):
            raise ValueError('Đoạn trích không hợp lệ.')
        return self

    @field_validator('text', mode='before')
    @classmethod
    def valid_unicode(cls, value):
        return _unbroken(value)


REQUEST_ID_PATTERN = r'^[a-zA-Z0-9-]{16,64}$'


class ChatRequest(BaseModel):
    @model_validator(mode='before')
    @classmethod
    def reject_unsupported_privacy(cls, data):
        if isinstance(data, dict) and set(data) & {'temporary', 'temporary_chat', 'retention', 'memory_scope'}:
            raise ValueError('Chat tạm và chính sách lưu riêng chưa được hỗ trợ. Yêu cầu này chưa được gửi tới AI.')
        return data

    request_id: str | None = Field(default=None, pattern=REQUEST_ID_PATTERN)
    project_id: str | None = Field(default=None, max_length=64)
    project_file_ids: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=4)
    branch_message_id: int | None = Field(default=None, gt=0)
    message: str = ""
    conversation_id: str | None = None
    effort: str | None = None
    timezone: str | None = Field(default=None, max_length=100)
    attachments: list[AttachmentIn] = Field(default_factory=list)
    web_search: Literal["auto", "on", "off"] = "auto"
    # Nghiên cứu sâu (5/12/2026): lập kế hoạch, chờ duyệt rồi tra web nhiều bước (features/research). Chỉ tab Trò chuyện.
    research: bool = False
    # "companion" khi nhắn từ tab Companion: persona và mạch trò chuyện riêng.
    mode: str = Field(default="chat", max_length=16)
    # Chỉ còn "assistant": chế độ nhập vai đã bỏ ngày 2026-10-18; giữ trường để trang cũ gửi lên nhận lời báo rõ ràng.
    persona: str = Field(default="assistant", max_length=16)
    document_mode: bool = False
    # Model chọn ở nút cạnh nút Gửi (ai_models.MODELS); mỗi tin một lựa chọn, đổi giữa chừng được.
    model: str = Field(default=ai_models.DEFAULT_MODEL, max_length=16)
    # Chỉ Companion: dùng khóa riêng của người dùng thay cho Grok của Peto.
    provider: ProviderChoiceIn | None = None
    # Chỉ Companion: thẻ nhân vật cho mạch mới (None là thẻ đang dùng). Mạch đã có luôn giữ thẻ lúc tạo.
    card_id: str | None = Field(default=None, max_length=32)
    # Chỉ Companion: tin trong mạch mà tin mới trả lời (Reply của AIRI). Tin đó không còn thì lượt vẫn gửi, không trích.
    quote_id: int | None = Field(default=None, gt=0)
    # Web Chat only: user-selected text, not a system instruction or a verified transcription.
    quoted_source: QuotedSourceIn | None = None
    # Only the sending Companion browser implements the action/ack protocol. Older clients have no tools.
    player_control: Literal[1, 2, 3, 4, 5] | None = None


class StopRequest(BaseModel):
    request_id: str = Field(pattern=REQUEST_ID_PATTERN)


class ConversationUpdate(BaseModel):
    model: str | None = Field(default=None, max_length=16)
    effort: str | None = Field(default=None, max_length=16)
    project_id: str | None = Field(default=None, max_length=64)
    title: str | None = Field(default=None, max_length=120)
    pinned: bool | None = None
    archived: bool | None = None


ALLOWED_EFFORTS = {"auto", *ai_models.OPENAI_EFFORTS}


CONVERSATION_MODES = {"chat", "companion"}

