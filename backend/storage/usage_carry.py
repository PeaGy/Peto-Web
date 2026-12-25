"""Mức đã dùng của tài khoản vừa xóa, giữ tới hết tuần dùng đó (25/12/2026).

Xóa tài khoản xóa cả sổ mức dùng, nên trước đây xóa rồi đăng nhập lại là có mức mới. Giờ lúc xóa giữ lại tổng đã dùng của
tuần và của phiên theo từng mục, gắn với SHA-256 của danh tính đăng nhập (khóa owner, danh tính Google/GitHub đã gộp,
email), không giữ chính danh tính đó. Đăng nhập lại trong tuần thì phần này vào sổ của tài khoản mới; hết tuần thì xóa.
Số ký tự Giọng Peto của tháng (bảng voice_usage) giữ cùng cách, tới hết tháng.
"""
from __future__ import annotations

import json
import logging
import secrets
import sqlite3
import time

from storage import connection
from storage.deleted_accounts import owner_hash

logger = logging.getLogger("peto_web")

# Như core.usage_events.WINDOW_SECONDS; chép lại vì module đó nhập gói storage.
WINDOW_SECONDS = 7 * 86_400
USD_TICKS = 10_000_000_000


async def init_tables(db) -> None:
    await db.execute("""CREATE TABLE IF NOT EXISTS usage_carry (
        key_hash TEXT PRIMARY KEY, carry_id TEXT NOT NULL, started_at REAL NOT NULL, parts TEXT NOT NULL)""")
    await db.execute("""CREATE TABLE IF NOT EXISTS voice_carry (
        key_hash TEXT PRIMARY KEY, month TEXT NOT NULL, chars INTEGER NOT NULL, expires_at REAL NOT NULL)""")


def email_key(email_hash: str) -> str:
    return f"email-hash:{email_hash}"


async def _key_hashes(db, owner: str) -> list[str]:
    """Mã băm của mọi cách đăng nhập vào tài khoản."""
    keys = [owner]
    keys += [row[0] for row in await (await db.execute(
        "SELECT identity FROM account_identities WHERE owner=?", (owner,))).fetchall()]
    keys += [email_key(row[0]) for row in await (await db.execute(
        "SELECT email_hash FROM email_accounts WHERE owner=?", (owner,))).fetchall()]
    return [owner_hash(key) for key in dict.fromkeys(keys)]


async def keep(db, owner: str, *, started_at: float, parts: list[tuple[float, str | None, float]]) -> None:
    """Giữ mức đã dùng, trong giao dịch xóa đang mở của ``db``. ``parts``: (thời điểm, mục, USD)."""
    await forget_old(db, time.time())
    carry_id = secrets.token_hex(8)
    body = json.dumps([[at, surface, round(usd * USD_TICKS)] for at, surface, usd in parts])
    await db.executemany(
        "INSERT OR REPLACE INTO usage_carry (key_hash, carry_id, started_at, parts) VALUES (?, ?, ?, ?)",
        [(key, carry_id, started_at, body) for key in await _key_hashes(db, owner)])


async def keep_voice(db, owner: str, *, month: str, expires_at: float) -> None:
    """Giữ số ký tự Giọng Peto đã dùng trong tháng, trong giao dịch xóa đang mở của ``db``."""
    await forget_old(db, time.time())
    row = await (await db.execute("SELECT chars FROM voice_usage WHERE owner=? AND month=?", (owner, month))).fetchone()
    if row and row[0] > 0:
        await db.executemany("INSERT OR REPLACE INTO voice_carry (key_hash, month, chars, expires_at) VALUES (?, ?, ?, ?)",
                             [(key, month, row[0], expires_at) for key in await _key_hashes(db, owner)])


async def restore(owner: str, *keys: str) -> None:
    """Đưa mức đã giữ của các danh tính vừa đăng nhập vào sổ của ``owner``. Mỗi lần xóa chỉ được tính một lần. Lỗi
    database không được chặn việc đăng nhập."""
    try:
        await _restore(owner, *keys)
    except sqlite3.Error as err:
        logger.warning("Chưa đưa lại được mức đã dùng của tài khoản cũ: %s", type(err).__name__)


async def _restore(owner: str, *keys: str) -> None:
    async with connection.connect() as db:
        marks = [owner_hash(key) for key in dict.fromkeys((owner, *keys))]
        await _restore_voice(db, owner, marks)
        query = (f"SELECT DISTINCT carry_id, started_at, parts FROM usage_carry "
                 f"WHERE key_hash IN ({', '.join('?' * len(marks))}) AND started_at > ?")
        args = (*marks, time.time() - WINDOW_SECONDS)
        if not await (await db.execute(query, args)).fetchall():
            return
        await db.execute("BEGIN IMMEDIATE")
        try:
            for carry_id, started_at, parts in await (await db.execute(query, args)).fetchall():
                label = f"carry:{carry_id}"
                if await (await db.execute("SELECT 1 FROM usage_ledger WHERE owner=? AND model=? LIMIT 1",
                                           (owner, label))).fetchone():
                    continue
                await db.executemany(
                    "INSERT INTO usage_ledger (owner, at, surface, service, model, cost_ticks) VALUES (?, ?, ?, 'xai', ?, ?)",
                    [(owner, at, surface, label, ticks) for at, surface, ticks in json.loads(parts)])
                await db.execute(
                    """INSERT INTO usage_windows (owner, started_at) VALUES (?, ?)
                       ON CONFLICT(owner) DO UPDATE SET started_at = CASE WHEN usage_windows.started_at > ?
                           THEN MIN(usage_windows.started_at, excluded.started_at) ELSE excluded.started_at END""", (owner, started_at, time.time() - WINDOW_SECONDS))
            await db.commit()
        except BaseException:
            await db.rollback()
            raise


async def _restore_voice(db, owner: str, marks: list[str]) -> None:
    """Số ký tự là tổng của cả tháng, nên lấy số lớn hơn thay vì cộng: đăng nhập bao nhiêu lần cũng không tính đôi."""
    rows = await (await db.execute(f"SELECT month, MAX(chars) FROM voice_carry "
                                   f"WHERE key_hash IN ({', '.join('?' * len(marks))}) AND expires_at > ? GROUP BY month",
                                   (*marks, time.time()))).fetchall()
    if rows:
        await db.executemany("""INSERT INTO voice_usage (owner, month, chars) VALUES (?, ?, ?)
            ON CONFLICT(owner, month) DO UPDATE SET chars = MAX(chars, excluded.chars)""",
                             [(owner, month, chars) for month, chars in rows])
        await db.commit()


async def forget_old(db, now: float) -> None:
    """Xóa phần đã hết hạn: mức dùng hết tuần, giọng đọc hết tháng."""
    await db.execute("DELETE FROM usage_carry WHERE started_at <= ?", (now - WINDOW_SECONDS,))
    await db.execute("DELETE FROM voice_carry WHERE expires_at <= ?", (now,))

