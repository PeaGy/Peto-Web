"""Tắt máy chủ êm: báo cho các luồng dài biết để tự kết thúc, và không để uvicorn chờ kết nối vô hạn.

Nhận lệnh dừng, uvicorn đợi mọi yêu cầu đang mở kết thúc rồi mới chạy phần dọn dẹp của ``core/lifespan.py``. Mỗi tab Peto
đang mở giữ một luồng ``GET /api/chat/live`` không bao giờ tự hết, nên trước ngày 25/12/2026 chỉ cần một tab mở là máy chủ
chờ đủ 20 giây rồi bị systemd giết: lượt chat đang chạy không kịp lưu, số đo chưa ghi bị mất. Giờ:

1. Vừa có lệnh dừng thì ``on_stop`` chạy: các luồng ``live`` tự đóng, tab tự kết nối lại khi máy chủ lên.
2. Lượt đang trả lời dở có ``FINISH_SECONDS`` giây để xong. Quá thì ``on_deadline`` dừng các lượt chat: mỗi lượt lưu phần đã
   viết rồi tự đóng luồng của nó.
3. Yêu cầu nào còn mở sau ``GRACE_SECONDS`` giây (bước của Peto Agent, Companion) thì uvicorn hủy. Chúng có thêm
   ``CLEANUP_SECONDS`` giây để ghi mức dùng, rồi lifespan mới đóng sổ.

Tổng cộng phải ngắn hơn hẳn ``TimeoutStopSec`` trong ``deploy/peto-web.service``. Đặt ở đây chứ không ở dòng lệnh uvicorn, để
bản mới có hiệu lực ngay khi khởi động lại mà không phải chép lại tệp service trên máy chủ.
"""

from __future__ import annotations

import asyncio
import logging
import signal
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

import uvicorn

logger = logging.getLogger("peto_web")

FINISH_SECONDS = 4
GRACE_SECONDS = 5
CLEANUP_SECONDS = 3
POLL_SECONDS = 0.2


def running_server() -> uvicorn.Server | None:
    """Máy chủ uvicorn đang chạy tiến trình này. uvicorn không đưa nó cho ứng dụng, nhưng đã đặt ``Server.handle_exit`` làm
    hàm nhận tín hiệu dừng trước khi gọi lifespan. Test gọi thẳng ứng dụng thì không có."""
    server = getattr(signal.getsignal(signal.SIGINT), "__self__", None)
    return server if isinstance(server, uvicorn.Server) else None


@asynccontextmanager
async def graceful(on_stop: Callable[[], None], on_deadline: Callable[[], Awaitable[None]]) -> AsyncIterator[None]:
    """Bọc phần đang chạy của lifespan. ``on_stop`` chạy ngay khi máy chủ nhận lệnh dừng, ``on_deadline`` sau
    ``FINISH_SECONDS`` giây nếu lúc đó còn yêu cầu đang mở."""
    server = running_server()
    if server is None:
        yield
        return
    if server.config.timeout_graceful_shutdown is None:
        server.config.timeout_graceful_shutdown = GRACE_SECONDS

    async def watch() -> None:
        while not server.should_exit:
            await asyncio.sleep(POLL_SECONDS)
        on_stop()
        await asyncio.sleep(FINISH_SECONDS)
        await on_deadline()

    watcher = asyncio.create_task(watch())
    try:
        yield
    finally:
        watcher.cancel()
        # uvicorn hủy các yêu cầu quá hạn rồi gọi tới đây ngay, không đợi chúng đóng xong.
        if cut := set(server.server_state.tasks):
            _, stuck = await asyncio.wait(cut, timeout=CLEANUP_SECONDS)
            logger.info("Tắt máy chủ: %d yêu cầu bị cắt giữa chừng, %d chưa đóng xong", len(cut), len(stuck))
