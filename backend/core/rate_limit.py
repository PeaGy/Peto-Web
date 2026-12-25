"""Giới hạn tải cho Peto Web.

Rút gọn từ ``guild_ai_settings.py`` của bot Discord: cooldown theo người,
số yêu cầu chạy đồng thời tối đa, và hàng chờ có giới hạn kèm timeout. Mục
đích như bản gốc — một yêu cầu chậm không được giữ cả nhóm bạn phải đợi.
"""

from __future__ import annotations

import asyncio
import time
import math
from collections import Counter
from collections.abc import Callable
from contextlib import asynccontextmanager

from core.config import COOLDOWN_SECONDS, MAX_CONCURRENT, MAX_QUEUE, QUEUE_TIMEOUT_SECONDS

# Phải chờ lâu hơn chừng này giây mới báo "bạn đứng thứ N": chờ chớp nhoáng thì khỏi nháy chữ. Cũng là nhịp báo lại.
NOTICE_SECONDS = 1.0


class AdmissionDenied(Exception):
    """Yêu cầu bị từ chối trước khi gọi AI."""

    def __init__(self, reason: str, retry_after: float = 0.0):
        super().__init__(reason)
        self.reason = reason
        self.retry_after = max(0.0, retry_after)

    @property
    def message(self) -> str:
        if self.reason == "cooldown":
            return f"Bạn gửi nhanh quá, đợi {max(1, math.ceil(self.retry_after))} giây rồi nhắn tiếp nha."
        if self.reason == "queue_full":
            return "Peto đang bận trả lời mấy người khác, thử lại sau chút nha."
        return "Đợi lâu quá nên Peto bỏ lượt này. Bạn gửi lại giúp nha."


class Admission:
    def __init__(
        self,
        *,
        max_concurrent: int = MAX_CONCURRENT,
        max_queue: int = MAX_QUEUE,
        queue_timeout: float = QUEUE_TIMEOUT_SECONDS,
        cooldown: float = COOLDOWN_SECONDS,
    ):
        self._sem = asyncio.Semaphore(max_concurrent)
        self._max_queue = max_queue
        self._queue_timeout = queue_timeout
        self._cooldown = cooldown
        # Người đang chờ, đúng thứ tự tới lượt (asyncio.Semaphore cũng xếp trước vào trước).
        self._line: list[object] = []
        self._last_accepted: dict[str, float] = {}

    @asynccontextmanager
    async def slot(self, user_key: str, *, cooldown: bool = True, on_wait: Callable[[int], None] | None = None,
                   queue_timeout: float | None = None):
        """``cooldown=False`` (cổng AIRI: bộ não AIRI tự gửi nhiều lần gọi liền nhau): không kiểm thời gian chờ và
        cũng không ghi lượt này làm mốc, nên tin Chat kế tiếp của cùng người không phải chờ vì nó; vẫn chịu giới hạn
        đồng thời và hàng chờ.

        ``on_wait(vị trí)`` được gọi khi phải chờ quá ``NOTICE_SECONDS`` và mỗi lần vị trí đổi (1 là người kế tiếp);
        không bao giờ được gọi sau khi đã tới lượt hay bỏ lượt.

        ``queue_timeout`` thay thời gian chờ tối đa của riêng lượt này (lượt Tạo ảnh chạy nền chờ lâu hơn, 5/12/2026)."""
        now = time.monotonic()
        if cooldown and self._cooldown > 0:
            elapsed = now - self._last_accepted.get(user_key, -1e9)
            if elapsed < self._cooldown:
                raise AdmissionDenied("cooldown", self._cooldown - elapsed)

        if self._sem.locked() and len(self._line) >= self._max_queue:
            raise AdmissionDenied("queue_full")

        ticket = object()
        self._line.append(ticket)
        notice = asyncio.create_task(self._announce(ticket, on_wait)) if on_wait else None
        try:
            await asyncio.wait_for(self._sem.acquire(),
                                   timeout=self._queue_timeout if queue_timeout is None else queue_timeout)
        except TimeoutError:
            raise AdmissionDenied("queue_timeout") from None
        finally:
            self._line.remove(ticket)
            if notice:
                notice.cancel()

        # Chỉ tính cooldown cho yêu cầu thực sự được nhận, không tính lần bị chặn.
        if cooldown:
            self._last_accepted[user_key] = time.monotonic()
        try:
            yield
        finally:
            self._sem.release()

    async def _announce(self, ticket: object, on_wait: Callable[[int], None]) -> None:
        shown = 0
        while True:
            await asyncio.sleep(NOTICE_SECONDS)
            if ticket not in self._line:
                return
            place = self._line.index(ticket) + 1
            if place != shown:
                shown = place
                on_wait(place)


class FairAdmission:
    """Suất chạy chia theo tài khoản, cho Peto Agent (25/12/2026).

    Trước đó mọi tài khoản dùng chung một hàng, nên một tài khoản gửi 10 lần gọi cùng lúc là người khác bị từ chối. Ở
    đây mỗi tài khoản chạy tối đa ``per_owner`` lần gọi và có hàng chờ riêng ``owner_queue`` chỗ. Khi có suất trống,
    tài khoản đang chạy ít nhất được trước; bằng nhau thì ai chờ trước được trước.

    ``max_queue`` là trần chung của mọi hàng chờ, để giữ bộ nhớ (mỗi lần gọi có thể mang nhiều MB ảnh). Đầy trần chung
    thì tài khoản chưa có ai chờ vẫn được vào, nên một tài khoản không chiếm hết hàng của người khác."""

    def __init__(self, *, max_concurrent: int, per_owner: int, max_queue: int, owner_queue: int,
                 queue_timeout: float = QUEUE_TIMEOUT_SECONDS, retry_after: float = 0.0):
        self._max_concurrent = max_concurrent
        self._per_owner = per_owner
        self._max_queue = max_queue
        self._owner_queue = owner_queue
        self._queue_timeout = queue_timeout
        self._retry_after = retry_after
        self._running: Counter[str] = Counter()
        self._line: list[tuple[str, asyncio.Future]] = []

    @asynccontextmanager
    async def slot(self, user_key: str):
        """Giữ một suất chạy. Giá trị trả về là True khi phải chờ, để nơi gọi kiểm lại những gì đã kiểm trước khi chờ."""
        waited = not self._free(user_key)
        if waited:
            mine = sum(key == user_key for key, _ in self._line)
            if mine >= self._owner_queue or (mine and len(self._line) >= self._max_queue):
                raise AdmissionDenied("queue_full", self._retry_after)
            await self._wait(user_key)
        else:
            self._running[user_key] += 1
        try:
            yield waited
        finally:
            self._release(user_key)

    def _free(self, key: str) -> bool:
        return self._running.total() < self._max_concurrent and self._running[key] < self._per_owner

    async def _wait(self, key: str) -> None:
        turn = asyncio.get_running_loop().create_future()
        ticket = (key, turn)
        self._line.append(ticket)
        try:
            async with asyncio.timeout(self._queue_timeout):
                await turn
        except BaseException as err:
            # Suất có thể được trao đúng lúc hết giờ chờ hay bị hủy: khi đó phải trả lại.
            if turn.done() and not turn.cancelled():
                self._release(key)
            else:
                self._line.remove(ticket)
            if isinstance(err, TimeoutError):
                raise AdmissionDenied("queue_timeout") from None
            raise

    def _release(self, key: str) -> None:
        self._running[key] -= 1
        if self._running[key] <= 0:
            del self._running[key]
        # Bỏ qua lượt vừa bị hủy mà chưa kịp rời hàng: trao suất cho nó là mất suất.
        while ready := [ticket for ticket in self._line if not ticket[1].done() and self._free(ticket[0])]:
            ticket = min(ready, key=lambda item: self._running[item[0]])
            self._line.remove(ticket)
            self._running[ticket[0]] += 1
            ticket[1].set_result(None)


admission = Admission()
