"""Trần bộ nhớ cho thân yêu cầu đang đọc, đang chờ suất và đang chạy (25/12/2026).

Một yêu cầu của Peto Agent hay Companion mang cả hội thoại và ảnh, tới 32 MB, và nằm trong bộ nhớ tới khi trả lời xong. Không có
trần chung thì vài chục yêu cầu lớn cùng lúc là hết RAM của máy chủ, vốn không có swap và còn chạy bot Discord. Thân nén
gzip chỉ 20 KB cũng nở được thành 20 MB, nên chặn theo dung lượng gửi lên là không đủ.

Mỗi yêu cầu giữ một chỗ TRƯỚC khi đọc thân, cộng dần số byte đã giải nén, và trả chỗ khi kết thúc, kiểu nào cũng vậy.
Chỉ cộng byte đã nhận thật: cộng theo độ dài ứng dụng khai thì vài yêu cầu khai 32 MB mà gửi 1 byte đủ làm đầy trần chung.
Đây là số byte của thân, không phải bộ nhớ thật: phân tích JSON và gửi sang nhà cung cấp cần thêm bản sao.
"""
from __future__ import annotations

import asyncio
from collections import Counter

from core.rate_limit import AdmissionDenied


class BodyBudget:
    def __init__(self, *, per_owner: int, total: int, small: int, owner_requests: int, retry_after: float):
        self._per_owner = per_owner
        self._total = total
        self._small = small
        self._owner_requests = owner_requests
        self._retry_after = retry_after
        self._bytes: Counter[str] = Counter()
        self._requests: Counter[str] = Counter()

    def hold(self, owner: str) -> Hold:
        """Giữ một chỗ cho yêu cầu sắp đọc; dùng với ``with``. AdmissionDenied khi tài khoản đã giữ đủ chỗ."""
        if self._requests[owner] >= self._owner_requests:
            raise AdmissionDenied("memory_full", self._retry_after)
        self._requests[owner] += 1
        return Hold(self, owner)

    def _check(self, owner: str, size: int) -> None:
        after = self._bytes[owner] + size
        # Trần chung đầy vẫn nhận tài khoản giữ ít: không thì vài tài khoản chiếm hết chỗ là chặn được mọi người. Xét số
        # byte SAU khi cộng, vì một đoạn gzip nhỏ nở được tới 32 MB trong một lần.
        if after > self._per_owner or (after > self._small and self._bytes.total() + size > self._total):
            raise AdmissionDenied("memory_full", self._retry_after)

    def _add(self, owner: str, size: int) -> None:
        self._check(owner, size)
        self._bytes[owner] += size

    def _give_back(self, owner: str, size: int) -> None:
        for counter, amount in ((self._bytes, size), (self._requests, 1)):
            counter[owner] -= amount
            if counter[owner] <= 0:
                del counter[owner]


class Hold:
    """Chỗ của một yêu cầu. ``release`` gọi nhiều lần cũng chỉ trả một lần."""

    def __init__(self, budget: BodyBudget, owner: str):
        self._budget = budget
        self._owner = owner
        self._size = 0
        self._open = True
        self._kept = False

    def expect(self, size: int) -> None:
        """Thân được khai dài ``size`` byte. AdmissionDenied khi chắc chắn không còn chỗ; không giữ trước gì cả."""
        self._budget._check(self._owner, size - self._size)

    def reach(self, size: int) -> None:
        """Đã nhận tới ``size`` byte của thân. AdmissionDenied khi vượt trần của tài khoản hay của máy chủ."""
        if self._open and size > self._size:
            self._budget._add(self._owner, size - self._size)
            self._size = size

    def release(self) -> None:
        if self._open:
            self._open = False
            self._budget._give_back(self._owner, self._size)

    def keep_until(self, task: asyncio.Future) -> None:
        """Giữ chỗ tới khi ``task`` kết thúc, kể cả sau khi ra khỏi ``with``."""
        self._kept = True
        task.add_done_callback(lambda _: self.release())

    def __enter__(self) -> Hold:
        return self

    def __exit__(self, *_) -> None:
        if not self._kept:
            self.release()
