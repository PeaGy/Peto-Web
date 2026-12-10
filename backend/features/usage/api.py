"""Mức dùng của tài khoản (Cài đặt → Mức dùng) và phần quản lý hạng, lượt đặt lại của chủ web.

Đo từ 23/11/2026, chặn từ 10/12/2026 (features/usage/limits.py). Trang chỉ thấy phần trăm, không thấy số tiền. Chủ web
gán hạng (Free, Plus) và tặng lượt đặt lại ở /admin; người dùng tự bấm dùng lượt đặt lại khi cần, như Claude.
"""
from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from core import config
from core.usage_events import WINDOW_SECONDS
from features.accounts.auth import current_owner
from features.admin.api import owner_only
from storage.connection import connect

from . import grok_pool, limits

router = APIRouter()

# Nhóm hiển thị theo mục của lần gọi. Lần gọi phụ của lượt chat (đặt tiêu đề, tóm tắt) mang mục "chat"; Nghiên cứu sâu
# tính vào Trò chuyện.
GROUPS = (
    ('chat', 'Trò chuyện', {'chat', 'research'}),
    ('agent', 'Peto Agent', {'agent'}),
    ('companion', 'Companion', {'companion', 'airi'}),
    ('imagine', 'Tạo ảnh', {'imagine'}),
)
MAX_RESET_DAYS = 30


def group_of(surface: str | None) -> str:
    for key, _, surfaces in GROUPS:
        if surface in surfaces:
            return key
    return 'chat'


def row_cost(row: dict, rates: dict) -> float | None:
    return limits.row_cost(row, rates)


def percent(value: float, pool: float) -> float:
    return round(value / pool * 100, 1) if pool > 0 else 0.0


def summarize(state: limits.Account, *, now: float, resets: list[dict] | None = None,
              block: limits.Block | None = None) -> dict:
    pool = state.week_pool
    spent = {key: 0.0 for key, _, _ in GROUPS}
    unpriced = 0
    for row in state.week_rows:
        cost = limits.row_cost(row, state.rates)
        if cost is None:
            unpriced += 1
            continue
        spent[group_of(row.get('surface'))] += cost
    session_percent = percent(state.spent(state.session_rows), state.session_pool)
    return {
        'measuring': not config.USAGE_ENFORCE,
        'unlimited': state.unlimited,
        'tier': state.tier,
        'tier_label': limits.OWNER_PLAN if state.unlimited else limits.TIERS[state.tier],
        'started_at': state.week_started_at,
        'resets_at': state.week_resets_at,
        'used_percent': percent(sum(spent.values()), pool),
        'groups': [{'key': key, 'label': label, 'percent': percent(spent[key], pool)} for key, label, _ in GROUPS],
        'session': {
            'hours': config.USAGE_SESSION_HOURS,
            'share_percent': config.USAGE_SESSION_PERCENT,
            'started_at': state.session_started_at,
            'resets_at': state.session_resets_at,
            'used_percent': session_percent,
        },
        'blocked': {'scope': block.scope, 'resets_at': block.resets_at, 'message': block.message} if block else None,
        'resets': resets or [],
        'unpriced_calls': unpriced,
    }


async def open_resets(owner: str, now: float) -> list[dict]:
    async with connect() as db:
        rows = await (await db.execute(
            '''SELECT id, granted_at, expires_at FROM usage_resets
                WHERE owner=? AND used_at IS NULL AND expires_at > ? ORDER BY expires_at''', (owner, now))).fetchall()
    return [{'id': row[0], 'granted_at': row[1], 'expires_at': row[2]} for row in rows]


async def weekly_usage(owner: str, now: float | None = None) -> dict:
    now = time.time() if now is None else now
    state = await limits.account(owner, now)
    block = await limits.check(owner, now)
    return summarize(state, now=now, resets=await open_resets(owner, now), block=block)


@router.get('/api/usage')
async def get_usage(response: Response, owner: str = Depends(current_owner)) -> dict:
    response.headers['Cache-Control'] = 'private, no-store'
    return await weekly_usage(owner)


@router.post('/api/usage/resets/{reset_id}/use')
async def use_reset(reset_id: int, owner: str = Depends(current_owner)) -> dict:
    """Dùng một lượt đặt lại: cửa sổ tuần (và phiên) mới bắt đầu từ bây giờ. Không gỡ mức chung của cả web."""
    now = time.time()
    async with connect() as db:
        cursor = await db.execute(
            'UPDATE usage_resets SET used_at=? WHERE id=? AND owner=? AND used_at IS NULL AND expires_at > ?',
            (now, reset_id, owner, now))
        if cursor.rowcount == 0:
            await db.commit()
            raise HTTPException(404, 'Lượt đặt lại này không còn dùng được.')
        await db.execute(
            '''INSERT INTO usage_windows (owner, started_at) VALUES (?, ?)
               ON CONFLICT(owner) DO UPDATE SET started_at = excluded.started_at''', (owner, now))
        await db.commit()
    return await weekly_usage(owner, now)


# --- Chủ web: hạng và lượt đặt lại (/admin) ---------------------------------------------------------------------

class TierChange(BaseModel):
    owner: str = Field(min_length=3, max_length=220)
    tier: str


class ResetGrant(BaseModel):
    owner: str = Field(min_length=3, max_length=220)
    days: int = Field(default=7, ge=1, le=MAX_RESET_DAYS)


async def _known_account(db, owner: str) -> None:
    if not await (await db.execute('SELECT 1 FROM users WHERE owner=?', (owner,))).fetchone():
        raise HTTPException(404, 'Không có tài khoản này.')


@router.get('/api/admin/usage/accounts')
async def admin_accounts(response: Response, _owner: str = Depends(owner_only)) -> dict:
    """Tài khoản có dùng trong 7 ngày, có hạng Plus hoặc còn lượt đặt lại, xếp theo mức dùng tuần."""
    response.headers['Cache-Control'] = 'private, no-store'
    now = time.time()
    async with connect() as db:
        rows = await (await db.execute(
            '''SELECT u.owner, u.provider, u.username, u.display_name FROM users u
                WHERE u.owner IN (SELECT owner FROM usage_ledger WHERE at >= ?)
                   OR u.owner IN (SELECT owner FROM usage_tiers)
                   OR u.owner IN (SELECT owner FROM usage_resets WHERE used_at IS NULL AND expires_at > ?)''',
            (now - WINDOW_SECONDS, now))).fetchall()
    accounts = []
    for owner, provider, username, display_name in rows:
        state = await limits.account(owner, now)
        week = state.spent(state.week_rows)
        accounts.append({
            'owner': owner, 'provider': provider, 'name': display_name or username or owner,
            'tier': state.tier, 'unlimited': state.unlimited,
            'used_percent': percent(week, state.week_pool),
            'session_percent': percent(state.spent(state.session_rows), state.session_pool),
            'resets_at': state.week_resets_at,
            'open_resets': len(await open_resets(owner, now)),
            '_spent': week,
        })
    accounts.sort(key=lambda item: -item['_spent'])
    for item in accounts:
        del item['_spent']
    total, frees_at = await limits.global_state(now)
    pool = await grok_pool.state(now)
    return {
        'grok_pool': pool.public() if pool else None,
        'accounts': accounts,
        'global': {'used_percent': percent(total, config.USAGE_GLOBAL_WEEKLY_USD),
                   'limited': config.USAGE_GLOBAL_WEEKLY_USD > 0, 'frees_at': frees_at},
        'enforced': config.USAGE_ENFORCE,
        'tiers': [{'key': key, 'label': label, 'weekly_usd': limits.tier_pool(key)} for key, label in limits.TIERS.items()],
    }


@router.put('/api/admin/usage/tier')
async def admin_set_tier(change: TierChange, _owner: str = Depends(owner_only)) -> dict:
    if change.tier not in limits.TIERS:
        raise HTTPException(400, 'Hạng không hợp lệ.')
    async with connect() as db:
        await _known_account(db, change.owner)
        if change.tier == 'basic':
            await db.execute('DELETE FROM usage_tiers WHERE owner=?', (change.owner,))
        else:
            await db.execute(
                '''INSERT INTO usage_tiers (owner, tier, set_at) VALUES (?, ?, ?)
                   ON CONFLICT(owner) DO UPDATE SET tier=excluded.tier, set_at=excluded.set_at''',
                (change.owner, change.tier, time.time()))
        await db.commit()
    return {'owner': change.owner, 'tier': change.tier}


@router.post('/api/admin/usage/resets')
async def admin_grant_reset(grant: ResetGrant, _owner: str = Depends(owner_only)) -> dict:
    now = time.time()
    async with connect() as db:
        await _known_account(db, grant.owner)
        cursor = await db.execute('INSERT INTO usage_resets (owner, granted_at, expires_at) VALUES (?, ?, ?)',
                                  (grant.owner, now, now + grant.days * 86_400))
        await db.commit()
    return {'id': cursor.lastrowid, 'owner': grant.owner, 'expires_at': now + grant.days * 86_400}
