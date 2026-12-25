"""Ước mức dùng của một lần gọi model bị dở (25/12/2026).

Nhà cung cấp chỉ báo số token ở cuối lần gọi, nên lần gọi bị dừng hay đứt giữa chừng trước đây không vào sổ mức dùng: ai
bấm dừng trước khi xong thì dùng miễn phí. Ở đây ước từ thứ máy chủ biết chắc: yêu cầu đã gửi và chữ đã nhận.

Phần lịch sử đứng trước lượt viết gần nhất của model đã được gửi ở bước trước nên coi là đọc từ cache (rẻ hơn nhiều). Phần
suy nghĩ mà nhà cung cấp không gửi ra thì không biết được, nên con số thường thấp hơn thật một chút.
"""
from __future__ import annotations

import math

from features.agent.assembly import estimate

# Item do model viết ra ở bước trước, dạng của Responses API.
MODEL_TYPES = {"function_call", "reasoning"}


def _written_by_model(item: dict) -> bool:
    return item.get("type") in MODEL_TYPES or item.get("role") == "assistant"


def _plain(items: list[dict]) -> list[dict]:
    """Bỏ bản sao nguyên gốc của Claude: chữ trong đó đã có ở các item khác, còn chữ ký không phải chữ thường. Đếm cả nó
    thì lần gọi Haiku, Sonnet bị dở tính dư gấp mấy lần. Không sửa ``estimate``: nơi khác dùng nó để đo ngữ cảnh."""
    return [{key: value for key, value in item.items() if not key.startswith("anthropic_")} for item in items]


def tokens(instructions: str, tools: list[dict], items: list[dict], written: int) -> dict:
    """Token của lần gọi bị dở; ``written`` là số byte chữ, suy nghĩ và đối số công cụ đã nhận."""
    items = _plain(items)
    last = next((index for index in range(len(items) - 1, -1, -1) if _written_by_model(items[index])), None)
    cached = 0
    if last is not None:
        # Lùi về đầu lượt viết đó: các item liền nhau của model là kết quả của cùng một lần gọi.
        while last and _written_by_model(items[last - 1]):
            last -= 1
        cached = estimate(instructions) + estimate(tools) + estimate(items[:last])
    return {"input_tokens": max(cached, estimate(instructions) + estimate(tools) + estimate(items)),
            "cached_tokens": cached, "output_tokens": math.ceil(written / 4)}
