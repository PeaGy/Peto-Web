"""Các model GPT qua Responses API của OpenAI, dùng ``OPENAI_API_KEY`` của máy chủ.

Vòng công cụ, tìm web và nguồn tham khảo dùng chung với Peto (``ResponsesProvider`` trong ``ai/xai.py``). Ai được
chọn model nào thì ``ai_models.py`` kiểm trước khi tới đây.
"""

from __future__ import annotations

import logging

from openai import APIStatusError, AsyncOpenAI

from core.config import OPENAI_API_KEY, OPENAI_MAX_OUTPUT_TOKENS

from .base import ProviderError
from .xai import ResponsesProvider
from ai.models import OPENAI_EFFORTS, OPENAI_REASONING_REQUIRED

logger = logging.getLogger("peto_web.gpt")


class GPTProvider(ResponsesProvider):
    supported_efforts = OPENAI_EFFORTS
    name = "openai"
    service = "OpenAI"
    auth_error_message = "Khóa OpenAI của máy chủ Peto không dùng được. Chọn Peto để chat tiếp nhé."
    # Responses API của OpenAI nhận item vai developer trong input; hướng dẫn prompt caching khuyên dời phần đổi theo
    # lượt sang tin nhắn sau. Không gửi prompt_cache_key: từ GPT-5.6 OpenAI tự định tuyến cache, khóa không cần thiết.
    runtime_role = "developer"

    thinking_summary = "auto"

    def __init__(self, slug: str, label: str) -> None:
        self.model = slug
        if slug in OPENAI_REASONING_REQUIRED:
            self.supported_efforts = OPENAI_EFFORTS[1:]
        self.max_output_tokens = OPENAI_MAX_OUTPUT_TOKENS
        self.rate_limit_message = (f"{label} đang bị OpenAI giới hạn lượt hoặc đã hết hạn mức. Chọn Peto để chat tiếp, "
                                   "hoặc thử lại sau nhé.")
        # Thư viện openai báo lỗi ngay khi khóa rỗng, nên giữ chỗ; _prepare từ chối trước khi gọi.
        self._client = AsyncOpenAI(api_key=OPENAI_API_KEY or "chua-co-khoa")

    async def _prepare(self) -> None:
        if not OPENAI_API_KEY:
            raise ProviderError("Máy chủ Peto chưa có khóa OpenAI. Chọn Peto để chat tiếp nhé.")

    async def _open(self, kwargs: dict):
        """OpenAI có thể đòi xác minh tổ chức mới cho tóm tắt suy nghĩ, và từ chối cả lần gọi (HTTP 400, chưa tính phí).
        Khi đó gọi lại không xin tóm tắt và thôi xin tới khi máy chủ khởi động lại: thiếu dòng suy nghĩ còn hơn hỏng lượt."""
        try:
            return await super()._open(kwargs)
        except APIStatusError as err:
            reasoning = kwargs.get("reasoning") or {}
            if err.status_code not in {400, 403} or "summary" not in reasoning or "summar" not in err.message.lower():
                raise
            logger.warning("OpenAI từ chối tóm tắt suy nghĩ (HTTP %s); trả lời không có dòng suy nghĩ", err.status_code)
            self.thinking_summary = None
            plain = {key: value for key, value in reasoning.items() if key != "summary"}
            return await super()._open({**kwargs, "reasoning": plain})
