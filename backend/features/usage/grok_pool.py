"""Hạn mức tuần thật của gói Grok mà Peto dùng (10/12/2026).

Peto đăng nhập xAI bằng client OAuth của Grok CLI, và cùng token đó đọc được đúng con số trên trang Usage của grok.com:
``GET {PETO_GROK_POOL_URL}`` (mặc định ``https://cli-chat-proxy.grok.com/v1/billing?format=credits``, chính đường dẫn
lệnh ``/usage`` của Grok CLI gọi) trả ``config.creditUsagePercent``, ``config.currentPeriod`` (tuần, ``start``/``end``) và
``config.productUsage``. Endpoint này không có trong tài liệu của xAI nên có thể đổi bất cứ lúc nào: lỗi chỉ làm ô trên
/admin ghi "chưa đọc được" và bỏ qua lớp chặn theo hạn mức Grok; khi đó chỉ còn mức tuần và phiên của từng tài khoản
(mức chung 40 USD đã bỏ ngày 11/12/2026, chủ web chọn dựa vào pool thật).

Hạn mức này dùng chung với bot Discord và với chủ web, nên khi nó vượt PETO_GROK_POOL_GUARD_PERCENT thì mọi tài khoản
không phải chủ web tạm dừng tới lúc đặt lại. Đọc lại tối đa mỗi REFRESH_SECONDS giây; lỗi giữ FAILURE_SECONDS giây.

Báo lỗi (11/12/2026, chủ web chọn thư thay vì nhờ Yui dò log): không đọc được liên tục PETO_GROK_POOL_ALERT_MINUTES
phút thì gửi một thư tới PETO_ALERT_EMAIL qua Resend, đọc lại được thì gửi thêm một thư. Mỗi đợt lỗi chỉ một thư.
Pool chỉ được đọc khi có người dùng hoặc mở /admin, nên lúc web vắng thư có thể tới muộn hơn.
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime
import html
import logging
import time
from zoneinfo import ZoneInfo

import httpx

from core import config

logger = logging.getLogger("peto_web")

REFRESH_SECONDS = 120
FAILURE_SECONDS = 60
TIMEOUT_SECONDS = 8
# Tên sản phẩm trong productUsage đổi sang nhãn đọc được; tên lạ giữ nguyên.
PRODUCTS = {'GrokBot': 'Grok Bot', 'Chat': 'Trò chuyện', 'Build': 'Grok Build', 'Api': 'API', 'API': 'API',
            'Imagine': 'Tạo ảnh', 'Voice': 'Giọng nói'}


@dataclass
class Pool:
    percent: float | None = None
    started_at: float | None = None
    resets_at: float | None = None
    products: list[dict] = field(default_factory=list)
    fetched_at: float = 0.0
    error: str | None = None

    def public(self) -> dict:
        return {'percent': self.percent, 'started_at': self.started_at, 'resets_at': self.resets_at,
                'products': self.products, 'fetched_at': self.fetched_at or None, 'error': self.error,
                'guard_percent': config.GROK_POOL_GUARD_PERCENT}


_cache: Pool | None = None
_lock = asyncio.Lock()


def enabled() -> bool:
    return config.AI_PROVIDER == 'xai' and bool(config.GROK_POOL_URL)


def _time(value: object) -> float | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()
    except ValueError:
        return None


def parse(payload: object) -> Pool:
    """Đọc phần trăm, kỳ tuần và từng sản phẩm; thiếu phần trăm thì coi như không đọc được."""
    data = payload.get('config') if isinstance(payload, dict) else None
    if not isinstance(data, dict) or not isinstance(data.get('creditUsagePercent'), (int, float)):
        return Pool(error='Dữ liệu hạn mức Grok không đúng dạng.')
    period = data.get('currentPeriod') if isinstance(data.get('currentPeriod'), dict) else {}
    products = []
    for item in data.get('productUsage') or []:
        if isinstance(item, dict) and isinstance(item.get('usagePercent'), (int, float)):
            name = str(item.get('product') or '')
            products.append({'name': PRODUCTS.get(name, name or 'Khác'), 'percent': float(item['usagePercent'])})
    return Pool(percent=float(data['creditUsagePercent']),
                started_at=_time(period.get('start') or data.get('billingPeriodStart')),
                resets_at=_time(period.get('end') or data.get('billingPeriodEnd')), products=products)


async def _fetch() -> Pool:
    from ai.xai_auth import XaiAuth, XaiAuthError
    try:
        token = await XaiAuth().get_access_token()
    except XaiAuthError:
        return Pool(error='Peto chưa đăng nhập xAI.')
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            response = await client.get(config.GROK_POOL_URL, headers={
                'Authorization': f'Bearer {token}', 'Accept': 'application/json', 'User-Agent': 'peto-web'})
    except httpx.HTTPError as err:
        logger.warning("Chưa đọc được hạn mức Grok: %s", type(err).__name__)
        return Pool(error='Chưa kết nối được tới xAI.')
    if response.status_code != 200:
        logger.warning("Chưa đọc được hạn mức Grok: HTTP %s", response.status_code)
        return Pool(error=f'xAI trả HTTP {response.status_code}.')
    try:
        pool = parse(response.json())
    except ValueError:
        pool = Pool(error='Dữ liệu hạn mức Grok không phải JSON.')
    if pool.error:
        logger.warning("Chưa đọc được hạn mức Grok: %s", pool.error)
    return pool


_refreshing: asyncio.Task | None = None
# Đợt lỗi đang diễn ra: bắt đầu lúc nào, đã gửi thư chưa. Thư gửi nền; giữ tham chiếu để task không bị thu dọn.
_failing_since: float | None = None
_alerted = False
_mail_tasks: set[asyncio.Task] = set()


def _clock(at: float) -> str:
    return datetime.fromtimestamp(at, ZoneInfo(config.DEFAULT_TIMEZONE)).strftime('%H:%M ngày %d/%m')


async def _mail(subject: str, text: str, key: str) -> None:
    from features.accounts.email_login import EmailError, deliver
    body = ''.join(f'<p>{html.escape(line)}</p>' for line in text.split('\n') if line)
    try:
        await deliver(config.ALERT_EMAIL, subject, text, body, key)
    except EmailError:
        logger.warning("Chưa gửi được thư báo hạn mức Grok.")


def _send(subject: str, text: str, key: str) -> None:
    if not config.ALERT_EMAIL or not config.RESEND_API_KEY:
        logger.warning("Không có PETO_ALERT_EMAIL hoặc RESEND_API_KEY nên không gửi thư báo hạn mức Grok.")
        return
    task = asyncio.create_task(_mail(subject, text, key))
    _mail_tasks.add(task)
    task.add_done_callback(_mail_tasks.discard)


def _watch(pool: Pool, now: float) -> None:
    """Theo dõi đợt lỗi: đủ lâu thì báo một lần; đọc lại được sau khi đã báo thì báo đã ổn."""
    global _failing_since, _alerted
    if pool.error is None:
        if _alerted:
            _send('Peto đọc lại được hạn mức Grok',
                  f'Peto đã đọc lại được hạn mức Grok lúc {_clock(now)}: đang dùng {pool.percent:g}%.\n'
                  'Lớp chặn theo hạn mức Grok chạy lại như thường.', f'grok-pool-ok-{int(_failing_since or now)}')
        _failing_since, _alerted = None, False
        return
    if _failing_since is None:
        _failing_since = now
    if not _alerted and now - _failing_since >= config.GROK_POOL_ALERT_MINUTES * 60:
        _alerted = True
        _send('Peto không đọc được hạn mức Grok',
              f'Từ {_clock(_failing_since)} Peto không đọc được hạn mức Grok. Lỗi gần nhất: {pool.error}\n'
              'Trong lúc này lớp chặn theo hạn mức Grok không chạy: các tài khoản chỉ còn bị giới hạn theo tuần và phiên '
              'của riêng mình.\n'
              'Thường là token xAI của Peto hết hạn hoặc xAI đổi đường dẫn. Xem /admin → Mức dùng theo tài khoản và log '
              'của peto-web. Peto sẽ gửi thêm một thư khi đọc lại được.', f'grok-pool-down-{int(_failing_since)}')


def _stale(now: float) -> bool:
    return _cache is None or now - _cache.fetched_at >= (FAILURE_SECONDS if _cache.error else REFRESH_SECONDS)


async def _refresh(now: float) -> Pool:
    global _cache
    async with _lock:
        # Một lần đọc khác vừa xong trong lúc chờ khóa: dùng luôn kết quả đó.
        if not _stale(now):
            return _cache
        pool = await _fetch()
        pool.fetched_at = time.time()
        _cache = pool
        _watch(pool, now)
        return pool


async def state(now: float | None = None, *, wait: bool = True) -> Pool | None:
    """Hạn mức Grok gần nhất, hoặc None khi Peto không chạy bằng xAI.

    ``wait=False`` (kiểm trước mỗi lượt): số cũ dùng ngay, việc đọc lại chạy nền, để lượt chat không phải chờ xAI. Chưa
    có số nào thì vẫn chờ lần đọc đầu tiên.
    """
    global _refreshing
    if not enabled():
        return None
    now = time.time() if now is None else now
    if not _stale(now):
        return _cache
    if wait or _cache is None:
        return await _refresh(now)
    if _refreshing is None or _refreshing.done():
        _refreshing = asyncio.create_task(_refresh(now))
    return _cache


def clear() -> None:
    global _cache, _refreshing, _failing_since, _alerted
    _cache, _refreshing, _failing_since, _alerted = None, None, None, False
