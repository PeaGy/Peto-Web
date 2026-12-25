"""Giá dự phòng cho mức dùng của tài khoản (25/12/2026).

Trước đó model chưa có trong tệp đơn giá (PETO_COST_RATES_FILE) được tính là 0: tệp thiếu một dòng hay hỏng là ai cũng
dùng model đó không giới hạn. Giờ thiếu giá thì dùng bảng này. Chỉ dùng để tính mức dùng; trang Quản trị vẫn ghi "Chưa có
đơn giá", và tệp của chủ web luôn được ưu tiên.

USD trên một triệu token. OpenAI và Anthropic theo bảng giá công bố, kiểm ngày 11/10/2026 (deploy/OPERATIONS.md). Grok suy
từ tiền xAI tự báo trên máy chủ, làm tròn lên; chỉ dùng cho lần gọi bị dở, vì lần gọi xong đã có số xAI báo.
"""
from __future__ import annotations

import logging

logger = logging.getLogger("peto_web")

RATES = {
    "grok-4.7": {"input": 1.50, "cached_input": 0.20, "output": 6.00},
    "gpt-6-luna": {"input": 0.10, "cached_input": 0.01, "output": 0.50,
                   "long_context": {"threshold": 272_000, "input": 0.20, "cached_input": 0.02, "output": 0.75}},
    "gpt-6-sol": {"input": 2.00, "cached_input": 0.20, "output": 10.00,
                  "long_context": {"threshold": 272_000, "input": 4.00, "cached_input": 0.40, "output": 15.00}},
    "gpt-5.6-terra": {"input": 2.00, "cached_input": 0.20, "output": 12.00,
                      "long_context": {"threshold": 272_000, "input": 4.00, "cached_input": 0.40, "output": 18.00}},
    "claude-haiku-5-5": {"input": 0.10, "cached_input": 0.01, "output": 0.50,
                         "long_context": {"threshold": 100_000, "input": 0.50, "cached_input": 0.05, "output": 2.50}},
    "claude-sonnet-5-5": {"input": 2.00, "cached_input": 0.10, "output": 10.00},
}
# USD một lượt tra web do nhà cung cấp chạy, theo bảng giá công bố, kiểm ngày 25/12/2026. Chỉ dùng cho lần gọi bị dở: lần gọi
# Grok xong đã có số tiền xAI báo, gồm cả tra web.
SEARCH = {"xai": 0.005, "openai": 0.01, "anthropic": 0.01}
# Model lạ tính theo giá cao nhất trong bảng: thà dừng sớm còn hơn không tính.
UNKNOWN = RATES["gpt-5.6-terra"]
_warned: set[str] = set()


def rate(slug: str) -> dict:
    if slug not in _warned:
        _warned.add(slug)
        logger.warning("Model %s chưa có trong tệp đơn giá, mức dùng tính theo giá dự phòng", slug)
    return RATES.get(slug, UNKNOWN)
