"""Nhắc Peto Agent khi mức dùng sắp hết, để kịp làm xong phần đang dở và ghi lại việc còn thiếu.

Máy chủ chặn trước mỗi bước, nên việc dài có thể dừng khi đang sửa dở; model lại không tự biết mức dùng. Lời nhắc là một
tin đặt ngay sau kết quả công cụ cuối cùng. Chỉ nhắc giữa một việc (mục cuối là kết quả công cụ): yêu cầu tóm tắt hội
thoại, đặt tên phiên và tin đầu của người dùng không bị chen vào.

Ứng dụng không lưu lời nhắc, nên máy chủ nhớ nó theo ``call_id`` đứng trước và chèn lại đúng chỗ đó ở các bước sau. Nếu
không, mỗi bước lịch sử lại khác đi ở giữa: cache lời nhắc của dịch vụ AI hỏng đúng lúc sắp hết mức, và Claude phải bỏ
các khối suy nghĩ phía sau. Mỗi phiên được nhắc một lần cho mỗi mức. Bộ nhớ nằm trong tiến trình; khởi động lại máy chủ
thì chỉ mất cache một lần và Peto có thể được nhắc lại.
"""

from __future__ import annotations

import time
from collections import OrderedDict

from features.usage.limits import Near, when
from prompts.usage import usage_notice

MAX_PLACED = 1000

# (tài khoản, call_id của kết quả công cụ đứng trước) -> (mức đã nhắc, chữ)
_placed: OrderedDict[tuple[str, str], tuple[str, str]] = OrderedDict()


def place(owner: str, items: list[dict], near: Near | None) -> list[dict]:
    """Item kèm các lời nhắc đã đặt trước đây, thêm lời nhắc mới nếu mức sắp hết; không sửa danh sách gốc."""
    result: list[dict] = []
    told: set[str] = set()
    for item in items:
        result.append(item)
        if item.get("type") == "function_call_output" and (found := _placed.get(_key(owner, item))):
            _placed.move_to_end(_key(owner, item))
            told.add(found[0])
            result.append(_message(found[1]))
    if near is None or items[-1].get("type") != "function_call_output":
        return result
    limit = f"{near.scope}:{int(near.resets_at or 0)}"
    if limit in told:
        return result
    key = _key(owner, items[-1])
    if key in _placed:
        # Chỗ này đã có lời nhắc của mức khác; nhắc thêm ở bước sau để không sửa chữ đã gửi.
        return result
    text = usage_notice(near.scope, near.percent, steps=near.steps,
                        resets=when(near.resets_at, time.time()) if near.resets_at else None)
    _placed[key] = (limit, text)
    while len(_placed) > MAX_PLACED:
        _placed.popitem(last=False)
    return [*result, _message(text)]


def _key(owner: str, item: dict) -> tuple[str, str]:
    return owner, str(item.get("call_id"))


def _message(text: str) -> dict:
    return {"role": "user", "content": [{"type": "input_text", "text": text}]}
