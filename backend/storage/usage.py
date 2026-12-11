"""Token Peto Agent theo ngày và quota giọng nói, bằng câu SQL nguyên tử.

Peto Agent không còn hạn mức bước theo ngày từ 11/12/2026 (chủ web chuyển sang mức dùng, features/usage); cột ``steps``
của bảng agent_usage giữ lại cho số liệu cũ, không còn ai ghi."""

from __future__ import annotations
import aiosqlite
from storage import connection as db_connection


async def take_voice_chars(owner: str, month: str, chars: int, limit: int) -> int | None:
    """Trừ ``chars`` ký tự Giọng Peto của tháng. Trả về số ký tự đã dùng sau khi trừ, hoặc None nếu không còn đủ lượt.

    Một câu lệnh vừa kiểm vừa cộng, nên hai câu đọc cùng lúc không vượt được lượt.
    """
    if chars > limit:
        return None
    async with db_connection.connect() as db:
        cursor = await db.execute(
            """
            INSERT INTO voice_usage (owner, month, chars) VALUES (?, ?, ?)
            ON CONFLICT(owner, month) DO UPDATE SET chars = chars + excluded.chars WHERE chars + excluded.chars <= ?
            """,
            (owner, month, chars, limit),
        )
        if cursor.rowcount == 0:
            await db.commit()
            return None
        cursor = await db.execute("SELECT chars FROM voice_usage WHERE owner = ? AND month = ?", (owner, month))
        (used,) = await cursor.fetchone()
        await db.commit()
        return int(used)


async def refund_voice_chars(owner: str, month: str, chars: int) -> None:
    """Trả lại ký tự khi câu không đọc được, để người dùng không mất lượt oan."""
    async with db_connection.connect() as db:
        await db.execute(
            "UPDATE voice_usage SET chars = MAX(chars - ?, 0) WHERE owner = ? AND month = ?",
            (chars, owner, month),
        )
        await db.commit()


async def voice_chars_used(owner: str, month: str) -> int:
    async with db_connection.connect() as db:
        cursor = await db.execute("SELECT chars FROM voice_usage WHERE owner = ? AND month = ?", (owner, month))
        row = await cursor.fetchone()
        return int(row[0]) if row else 0


async def add_agent_tokens(owner: str, day: str, input_tokens: int, output_tokens: int) -> None:
    """Cộng token của một lần gọi vào ngày; tạo dòng của ngày nếu chưa có (trước đây việc trừ bước tạo sẵn dòng)."""
    async with db_connection.connect() as db:
        await db.execute(
            """
            INSERT INTO agent_usage (owner, day, input_tokens, output_tokens) VALUES (?, ?, ?, ?)
            ON CONFLICT(owner, day) DO UPDATE SET input_tokens = input_tokens + excluded.input_tokens,
                                                  output_tokens = output_tokens + excluded.output_tokens
            """,
            (owner, day, max(0, input_tokens), max(0, output_tokens)),
        )
        await db.commit()


async def get_agent_usage(owner: str, day: str) -> dict:
    """Token Peto Agent đã dùng trong ngày (và số bước cũ, nếu ngày đó còn tính bước)."""
    async with db_connection.connect() as db:
        cursor = await db.execute(
            "SELECT steps, input_tokens, output_tokens FROM agent_usage WHERE owner = ? AND day = ?", (owner, day)
        )
        row = await cursor.fetchone()
    steps, input_tokens, output_tokens = row if row else (0, 0, 0)
    return {"steps": int(steps), "input_tokens": int(input_tokens), "output_tokens": int(output_tokens)}
