"""Lệnh của người dùng cho lượt Nghiên cứu sâu đang chạy (5/12/2026): Bắt đầu, Sửa kế hoạch, Hủy, Dừng.

Lượt nghiên cứu là một lượt chat bình thường đứng chờ ở bước duyệt kế hoạch; ``POST /api/chat/research`` đưa lệnh vào
đây, như nút Dừng đưa lệnh tới lượt đang chạy. Mọi thứ ở trong bộ nhớ của tiến trình (Peto Web chạy một tiến trình).
"""
from __future__ import annotations

import asyncio
from contextlib import contextmanager
from dataclasses import dataclass, field

# Lệnh hợp lệ theo từng giai đoạn của lượt.
ALLOWED = {
    'awaiting': {'start', 'revise', 'cancel'},
    # Đã sửa kế hoạch đủ số lần tối đa: chỉ còn Bắt đầu hay Hủy.
    'awaiting_final': {'start', 'cancel'},
    'searching': {'stop'},
}
MAX_FEEDBACK = 500


@dataclass
class Control:
    phase: str = 'planning'
    queue: asyncio.Queue = field(default_factory=asyncio.Queue)

    async def wait(self, timeout: float) -> tuple[str, str]:
        """Lệnh kế tiếp, hoặc ("timeout", "") khi hết giờ."""
        try:
            return await asyncio.wait_for(self.queue.get(), max(timeout, 0))
        except TimeoutError:
            return 'timeout', ''

    def take(self) -> tuple[str, str] | None:
        try:
            return self.queue.get_nowait()
        except asyncio.QueueEmpty:
            return None


_controls: dict[tuple[str, str], Control] = {}


@contextmanager
def register(owner: str, request_id: str):
    control = Control()
    _controls[(owner, request_id)] = control
    try:
        yield control
    finally:
        if _controls.get((owner, request_id)) is control:
            del _controls[(owner, request_id)]


def deliver(owner: str, request_id: str, action: str, feedback: str = '') -> str:
    """"ok", "missing" (không có lượt nghiên cứu nào của tài khoản này) hay "conflict" (lệnh không hợp giai đoạn)."""
    control = _controls.get((owner, request_id))
    if control is None:
        return 'missing'
    if action not in ALLOWED.get(control.phase, set()):
        return 'conflict'
    if action == 'revise':
        feedback = ' '.join(feedback.split())[:MAX_FEEDBACK]
        if not feedback:
            return 'conflict'
    # Một lệnh cho mỗi lần chờ: đổi giai đoạn ngay để lệnh thứ hai (bấm đúp) nhận "conflict".
    control.phase = 'deciding' if control.phase.startswith('awaiting') else 'stopping'
    control.queue.put_nowait((action, feedback))
    return 'ok'
