"""Hạn mức dùng theo tài khoản: bước 2 của pool hằng tuần như Grok (10/12/2026).

Bước 1 (23/11/2026) chỉ đo: ``usage_ledger`` ghi từng lần gọi model và ảnh. Từ bước 2, trước mỗi lượt (Chat, Nghiên
cứu sâu, Companion, Peto Agent, cổng của ph, cổng AIRI, Tạo ảnh) máy chủ kiểm, theo thứ tự:

- **Phiên**: mỗi USAGE_SESSION_HOURS giờ chỉ được USAGE_SESSION_PERCENT % mức tuần (như "Current session" của Claude).
  Phiên bắt đầu ở lần dùng đầu tiên sau khi phiên trước hết, suy ra từ chính sổ mức dùng nên không cần bảng riêng.
- **Tuần**: cửa sổ 7 ngày của ``usage_windows``; mức theo hạng (Free, Plus do chủ web gán).
- **Hạn mức Grok thật** (features/usage/grok_pool.py): tới PETO_GROK_POOL_GUARD_PERCENT thì mọi tài khoản không phải
  chủ web tạm dừng tới lúc pool đặt lại. Mức chung 40 USD trượt theo 7 ngày đã bỏ (11/12/2026, chủ web chọn): nó không
  khớp tuần của pool Grok nên còn đếm phần pool đã đặt lại.

Chi phí lấy như trang Quản trị: Grok dùng số tiền xAI tự báo, model khác dùng tệp đơn giá, ảnh dùng PETO_USAGE_IMAGE_USD;
model chưa có giá dùng giá dự phòng (fallback_rates.py). Lượt đang chạy không bị cắt ngang: chỉ lượt sau bị chặn, như Claude. Tài khoản chủ web
không bị giới hạn. Lượt đặt lại do chủ web tặng mở cửa sổ tuần mới ngay lúc người dùng bấm dùng, nhưng không gỡ chặn theo hạn mức Grok.

Riêng Peto Agent được nhắc trước khi hết mức (``gate``, ``Near``), để kịp thu xếp việc đang làm.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import time
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from core import config, usage_events
from core.usage_events import LEDGER_COLUMNS, WINDOW_SECONDS
from features.usage import fallback_rates, grok_pool
from features.admin import rates as rate_file
from features.admin.stats import call_cost
from shared.time_tools import WEEKDAYS
from storage.connection import connect

# Tên hạng giữ nguyên tiếng Anh như mọi app (chủ web dặn 10/12/2026); tài khoản chủ web hiện là Owner (chủ web chọn 10/12/2026: không phải gói trả tiền).
TIERS = {'basic': 'Free', 'plus': 'Plus'}
OWNER_PLAN = 'Owner'
ROW_COLUMNS = ('at', 'surface', 'service', 'slug', 'input_tokens', 'cached_tokens', 'output_tokens',
               'cache_write_tokens', 'search_calls', 'cost_ticks', 'images', 'estimated')
# Sắp hết mức: phần còn lại không đủ cho chừng này bước, tính theo giá trung bình của RECENT_STEPS bước Agent gần nhất.
# Phần trăm chỉ dùng khi chưa biết giá bước nào: bước của phiên dài có thể tốn bằng cả 10% cuối, còn 10% của mức tuần có
# thể vẫn đủ cho cả một việc.
NEAR_STEPS = 8
RECENT_STEPS = 5
NEAR_PERCENT = 90.0
# Hạn mức Grok thật chỉ có phần trăm: nhắc khi còn cách mốc dừng chừng này điểm.
NEAR_POOL_POINTS = 1.0


def tier_pool(tier: str) -> float:
    return config.USAGE_PLUS_WEEKLY_USD if tier == 'plus' else config.USAGE_WEEKLY_USD


def session_seconds() -> float:
    return config.USAGE_SESSION_HOURS * 3600


def row_cost(row: dict, rates: dict) -> float | None:
    if row.get('images'):
        price = config.USAGE_IMAGE_USD
        return row['images'] * price if price > 0 else None
    cost = call_cost(row, rates)
    slug = row.get('slug')
    if cost is None and slug and slug not in rates and row.get('service') != 'byok':
        # Thiếu giá thì dùng giá dự phòng, không tính là 0 (features/usage/fallback_rates.py). Lần gọi bằng khóa riêng của
        # người dùng (byok) thì họ tự trả, không tính vào mức dùng.
        cost = call_cost(row, {slug: fallback_rates.rate(slug)})
    if cost is not None and row.get('estimated') and row.get('search_calls') and row.get('cost_ticks') is None:
        cost += row['search_calls'] * fallback_rates.SEARCH.get(row.get('service'), 0)
    return cost


def _pending(owner: str | None = None) -> list[dict]:
    """Dòng mức dùng còn trong bộ nhớ, chưa ghi xuống database (ghi theo lô 5 giây một lần)."""
    rows = []
    for item in list(usage_events._ledger):
        row = dict(zip(LEDGER_COLUMNS, item))
        if owner is None or row['owner'] == owner:
            rows.append(row)
    return rows


async def _rows(db, sql: str, args: tuple) -> list[dict]:
    cursor = await db.execute(sql, args)
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in await cursor.fetchall()]


async def tier_of(owner: str) -> str:
    async with connect() as db:
        row = await (await db.execute('SELECT tier FROM usage_tiers WHERE owner=?', (owner,))).fetchone()
    return row[0] if row and row[0] in TIERS else 'basic'


async def plan_label(owner: str) -> str:
    """Tên gói hiện cạnh tên tài khoản: Owner cho chủ web, còn lại theo hạng (Free, Plus)."""
    if owner in config.OWNER_ACCOUNTS:
        return OWNER_PLAN
    return TIERS[await tier_of(owner)]


def sessions(rows: list[dict], now: float) -> tuple[float | None, list[dict]]:
    """Phiên đang mở và các dòng của nó: phiên mới bắt đầu ở dòng đầu tiên sau khi phiên trước đã hết giờ."""
    length = session_seconds()
    start, current = None, []
    for row in sorted(rows, key=lambda item: item['at']):
        if start is None or row['at'] >= start + length:
            start, current = row['at'], []
        current.append(row)
    if start is None or start + length <= now:
        return None, []
    return start, current


@dataclass
class Account:
    """Mức dùng hiện tại của một tài khoản; số tiền chỉ dùng trong máy chủ, trang chỉ thấy phần trăm."""
    owner: str
    unlimited: bool
    tier: str
    week_started_at: float | None
    week_rows: list[dict]
    session_started_at: float | None
    session_rows: list[dict]
    rates: dict

    def spent(self, rows: list[dict]) -> float:
        total = 0.0
        for row in rows:
            cost = row_cost(row, self.rates)
            if cost is not None:
                total += cost
        return total

    @property
    def week_pool(self) -> float:
        return tier_pool(self.tier)

    @property
    def session_pool(self) -> float:
        return self.week_pool * config.USAGE_SESSION_PERCENT / 100

    @property
    def week_resets_at(self) -> float | None:
        return self.week_started_at + WINDOW_SECONDS if self.week_started_at is not None else None

    @property
    def session_resets_at(self) -> float | None:
        return self.session_started_at + session_seconds() if self.session_started_at is not None else None


async def account(owner: str, now: float | None = None) -> Account:
    now = time.time() if now is None else now
    rates, _ = rate_file.load()
    async with connect() as db:
        window = await (await db.execute('SELECT started_at FROM usage_windows WHERE owner=?', (owner,))).fetchone()
        tier_row = await (await db.execute('SELECT tier FROM usage_tiers WHERE owner=?', (owner,))).fetchone()
        started_at = window[0] if window and window[0] + WINDOW_SECONDS > now else None
        rows = []
        if started_at is not None:
            rows = await _rows(db, f'SELECT {", ".join(ROW_COLUMNS)} FROM usage_ledger WHERE owner=? AND at >= ?',
                               (owner, started_at))
    pending = [row for row in _pending(owner) if started_at is None or row['at'] >= started_at]
    if started_at is None and pending:
        # Cửa sổ chưa ghi xuống database (lô chưa ghi): coi như mở từ dòng đầu tiên đang chờ.
        started_at = min(row['at'] for row in pending)
    rows += pending
    session_start, session_rows = sessions(rows, now)
    tier = tier_row[0] if tier_row and tier_row[0] in TIERS else 'basic'
    return Account(owner=owner, unlimited=owner in config.OWNER_ACCOUNTS, tier=tier, week_started_at=started_at,
                   week_rows=rows, session_started_at=session_start, session_rows=session_rows, rates=rates)


def carried(state: Account) -> list[tuple[float, str | None, float]]:
    """Mức đã dùng của tuần này gộp theo mục, tách phần của phiên đang mở: (thời điểm, mục, USD). Dùng khi xóa tài khoản
    (storage/usage_carry.py)."""
    if state.week_started_at is None:
        return []
    session = {id(row) for row in state.session_rows}
    parts: dict[tuple[float, str | None], float] = {}
    for row in state.week_rows:
        at = state.session_started_at if id(row) in session else state.week_started_at
        parts[at, row['surface']] = parts.get((at, row['surface']), 0.0) + (row_cost(row, state.rates) or 0.0)
    return [(at, surface, usd) for (at, surface), usd in parts.items() if usd > 0]


def when(at: float, now: float) -> str:
    """Giờ đặt lại theo giờ Việt Nam: "20:00" nếu trong hôm nay, "20:00, Thứ Ba 25/11" nếu ngày khác."""
    zone = ZoneInfo(config.DEFAULT_TIMEZONE)
    moment, today = datetime.fromtimestamp(at, zone), datetime.fromtimestamp(now, zone)
    clock = moment.strftime('%H:%M')
    if moment.date() == today.date():
        return clock
    return f'{clock}, {WEEKDAYS[moment.weekday()]} {moment.day}/{moment.month}'


@dataclass
class Block:
    scope: str  # 'session' | 'week' | 'global'
    resets_at: float
    message: str


@dataclass
class Near:
    """Mức sắp hết: ``steps`` là số bước Agent còn làm được theo giá các bước gần nhất, None khi không ước được."""
    scope: str  # như Block.scope
    resets_at: float | None
    percent: float
    steps: int | None = None


async def unused_resets(owner: str, now: float) -> int:
    async with connect() as db:
        row = await (await db.execute(
            'SELECT COUNT(*) FROM usage_resets WHERE owner=? AND used_at IS NULL AND expires_at > ?',
            (owner, now))).fetchone()
    return int(row[0])


async def check(owner: str, now: float | None = None) -> Block | None:
    """Mức nào đang chặn tài khoản này, hoặc None nếu còn dùng được."""
    now = time.time() if now is None else now
    if not config.USAGE_ENFORCE or owner in config.OWNER_ACCOUNTS:
        return None
    return await _blocked(await account(owner, now), now)


async def _blocked(state: Account, now: float) -> Block | None:
    owner = state.owner
    if state.week_started_at is not None and state.week_pool > 0 and state.spent(state.week_rows) >= state.week_pool:
        message = f'Bạn đã dùng hết mức dùng tuần này. Mức dùng đặt lại lúc {when(state.week_resets_at, now)}.'
        if await unused_resets(owner, now):
            message += ' Bạn còn lượt đặt lại trong Cài đặt → Mức dùng.'
        return Block('week', state.week_resets_at, message)
    if (state.session_started_at is not None and state.session_pool > 0
            and state.spent(state.session_rows) >= state.session_pool):
        hours = f'{config.USAGE_SESSION_HOURS:g}'
        return Block('session', state.session_resets_at,
                     f'Bạn đã dùng hết mức của phiên {hours} giờ này. Phiên mới bắt đầu lúc '
                     f'{when(state.session_resets_at, now)}.')
    # Hạn mức Grok thật (dùng chung với bot Discord) sắp hết. Loại "global" (mã usage_global ở hai cổng) vì chặn mọi
    # tài khoản không phải chủ web, không riêng ai; ứng dụng và ph đã hiện loại này.
    guard = config.GROK_POOL_GUARD_PERCENT
    if guard > 0:
        pool = await grok_pool.state(now, wait=False)
        if pool and pool.percent is not None and pool.percent >= guard:
            resets_at = pool.resets_at or now + 3600
            return Block('global', resets_at,
                         'Peto tạm dừng vì hạn mức Grok của cả web sắp hết. Bạn thử lại sau '
                         f'{when(resets_at, now)} nhé.')
    return None


async def gate(owner: str, *, xai: bool, now: float | None = None) -> tuple[Block | None, Near | None]:
    """``check`` cho Peto Agent, kèm mức sắp hết nếu có. ``xai``: lần gọi này dùng Grok, nên hạn mức Grok cạn hẳn là
    dừng, kể cả với tài khoản chủ web."""
    now = time.time() if now is None else now
    if not config.USAGE_ENFORCE or owner in config.OWNER_ACCOUNTS:
        return None, await _near_pool(100.0, now) if xai else None
    state = await account(owner, now)
    block = await _blocked(state, now)
    if block:
        return block, None
    near = _near_account(state)
    if near is None:
        guard = config.GROK_POOL_GUARD_PERCENT
        if guard > 0:
            near = await _near_pool(guard, now)
        elif xai:
            near = await _near_pool(100.0, now)
    return None, near


def _near_account(state: Account) -> Near | None:
    """Mức phiên hoặc tuần sắp hết; cả hai cùng sắp hết thì lấy mức còn ít tiền hơn."""
    costs = [cost for row in sorted(state.week_rows, key=lambda item: item['at'])
             if row['surface'] == 'agent' and row['slug'] and (cost := row_cost(row, state.rates))][-RECENT_STEPS:]
    step = sum(costs) / len(costs) if costs else None
    found: list[tuple[float, Near]] = []
    for scope, pool, rows, resets_at in (
            ('session', state.session_pool, state.session_rows, state.session_resets_at),
            ('week', state.week_pool, state.week_rows, state.week_resets_at)):
        if pool <= 0 or resets_at is None:
            continue
        spent = state.spent(rows)
        left = pool - spent
        steps = int(left / step) if step else None
        percent = spent / pool * 100
        if steps < NEAR_STEPS if steps is not None else percent >= NEAR_PERCENT:
            found.append((left, Near(scope, resets_at, percent, steps)))
    return min(found, key=lambda item: item[0])[1] if found else None


async def _near_pool(stop: float, now: float) -> Near | None:
    pool = await grok_pool.state(now, wait=False)
    if pool is None or pool.percent is None or pool.percent < stop - NEAR_POOL_POINTS:
        return None
    return Near('global', pool.resets_at, pool.percent)


def retry_after(block: Block, now: float | None = None) -> int:
    now = time.time() if now is None else now
    return max(1, int(block.resets_at - now))


async def guard(owner: str) -> None:
    """Chặn lượt mới khi tài khoản hết mức: HTTP 429 kèm Retry-After và loại mức trong header."""
    block = await check(owner)
    if block:
        raise HTTPException(429, block.message, headers={'Retry-After': str(retry_after(block)),
                                                          'X-Peto-Usage-Limit': block.scope})
