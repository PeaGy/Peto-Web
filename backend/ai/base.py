"""Giao diện chung cho mọi nhà cung cấp AI.

Toàn bộ phần còn lại của backend chỉ nói chuyện qua ``ChatProvider``. Khi chốt
nhà cung cấp thật, chỉ cần thêm một file cài đặt interface này — không phải sửa
route, database hay giới hạn tải.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field


@dataclass(frozen=True)
class ChatAttachment:
    """Một tệp đính kèm đã được máy chủ kiểm tra.

    ``data_url`` dùng cho ảnh gửi sang xAI; ``text_excerpt`` dùng cho tệp chữ.
    """

    kind: str  # "image" | "file"
    name: str
    mime: str
    data_url: str = ""
    text_excerpt: str = ""
    # Ảnh: số "Ảnh N" trong hội thoại (0 khi không rõ), để model chèn đúng ảnh vào tài liệu.
    number: int = 0
    # Hình trong Word: nhãn vị trí riêng, không dùng số "Ảnh N" của tệp ảnh gửi độc lập.
    source_label: str = ''


@dataclass(frozen=True)
class ChatMessage:
    role: str  # "user" | "assistant"
    content: str
    attachments: tuple[ChatAttachment, ...] = field(default_factory=tuple)
    sources: tuple[dict, ...] = field(default_factory=tuple)
    # Khối runtime nguyên văn máy chủ đã gắn vào tin người dùng này khi gửi Grok (G1.1c); chỉ provider gắn khối vào tin
    # người dùng (xAI) gửi lại, để request lượt trước vẫn là phần đầu của lượt sau. Không phải chữ của người dùng.
    runtime: str = ''


@dataclass(frozen=True)
class StreamChunk:
    """Một mảnh stream từ nhà cung cấp.

    ``text`` là câu trả lời sẽ lưu. ``thinking`` là tóm tắt suy nghĩ của Grok,
    chỉ hiện lúc đang trả lời, không trộn vào tin nhắn.
    ``search`` là tiến trình tra web; ``sources`` là nguồn tham khảo để lưu và hiển thị riêng.
    ``source_activity`` là metadata call/query/source chỉ dành cho bảng nguồn Web Chat, nằm trong ``info``;
    không thêm metadata này vào prompt hoặc giao thức Companion/Agent.
    ``page`` là Claude mở một link có trong hội thoại (web_fetch): ``fetching``, rồi ``fetched`` hoặc ``failed``.
    ``file_lookup`` / ``file_lookup_done`` là lúc Peto bắt đầu và xong một lần tìm/đọc trong tệp đã gửi.
    ``connector_lookup`` / ``connector_lookup_done`` là tiến trình đọc dịch vụ đã kết nối.
    ``pulse`` không mang gì: dịch vụ AI vẫn đang gửi (soạn lệnh công cụ dài, suy nghĩ) dù chưa có gì để hiện.
    Các mốc cho nhật ký "Đang làm" (``features/chat/work_log.py``): ``round`` là một lần gọi mô hình bắt đầu; ``tool``
    là mô hình bắt đầu viết lệnh gọi công cụ (``text`` là tên công cụ); ``note`` là lượt gọi vừa xong có chữ rồi mới gọi
    công cụ (chữ đó là câu dẫn); ``tool_result`` là kết quả gọn của một công cụ tạo/sửa tệp trong ``info``.
    ``code`` là dịch vụ AI chạy mã trong sandbox của nó (Peto/xAI): ``running``, rồi ``done`` với mã, chữ in ra và mã
    thoát trong ``info`` (ai/xai.code_result).
    ``page_suggestion`` là Peto vừa để gợi ý trên trang có mã ở ``text`` (features/documents/page_ask.py).
    ``player_command`` là yêu cầu gửi riêng tới trình duyệt của lượt Companion; provider chờ kết quả đọc lại trước khi
    tiếp tục. Không lưu sự kiện này trong lịch sử hoặc phát lại khi khôi phục lượt chat.
    """

    # "text" | "thinking" | "search" | "sources" | "document_status" | "artifact" | "replace" | "file_lookup"
    # | "file_lookup_done" | "connector_lookup" | "connector_lookup_done" | "pulse" | "round" | "tool" | "note"
    # | "tool_result" | "page" | "code" | "page_suggestion"
    kind: str
    text: str = ""
    sources: tuple[dict, ...] = field(default_factory=tuple)
    artifact: dict | None = None
    info: dict | None = None


def billed_searches(items) -> int:
    """Số lượt tra web mà nhà cung cấp tính phí theo lượt trong các item ``web_search_call``: chỉ thao tác "search" không
    hỏng. Mở trang, tìm trong trang (OpenAI), đọc trang (Claude) và lượt tra lỗi thì không."""
    found = {}
    for item in items:
        if (item.get("type") == "web_search_call" and item.get("status") != "failed"
                and (item.get("action") or {}).get("type", "search") == "search"):
            found[item.get("id") or len(found)] = item
    return len(found)


class ProviderError(RuntimeError):
    """Lỗi từ nhà cung cấp AI, đã được diễn đạt để hiển thị cho người dùng."""

    def __init__(self, message: str, *, retryable: bool = False, code: str | None = None, usage: dict | None = None):
        super().__init__(message)
        self.retryable = retryable
        self.code = code
        # Token của lần gọi hỏng, khi nhà cung cấp vẫn báo (chạm giới hạn độ dài): lần gọi đó vẫn tốn tiền.
        self.usage = usage


class ChatProvider(ABC):
    """Một nhà cung cấp có khả năng stream câu trả lời theo từng mảnh."""

    name: str = "base"

    @abstractmethod
    async def stream(
        self,
        *,
        system_prompt: str,
        messages: list[ChatMessage],
        effort: str = "low",
        timezone: str | None = None,
        web_search: str = "auto",
        tools_enabled: bool = True,
    ) -> AsyncIterator[str | StreamChunk]:
        """Sinh ra các mảnh text nối tiếp nhau tạo thành câu trả lời.

        Có thể yield ``str`` (câu trả lời) hoặc ``StreamChunk``. Phải raise
        ``ProviderError`` cho lỗi đã biết cách diễn đạt; các lỗi khác để nguyên
        cho tầng trên bắt và ghi log.
        """
        raise NotImplementedError
        yield ""  # pragma: no cover - giữ chữ ký async generator
