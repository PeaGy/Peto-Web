"""Đếm lượt Nghiên cứu sâu của một tài khoản cho giới hạn ``PETO_RESEARCH_DAILY`` (5/12/2026).

Không có bảng riêng: một câu trả lời nghiên cứu lưu trạng thái trong ``messages.work`` (khóa ``"research"``), kể cả
lượt bị hủy hay dừng giữa chừng, vì lượt nào cũng đã gọi AI.
"""
from __future__ import annotations

from storage.connection import connect


async def count_since(owner: str, since: float) -> int:
    async with connect() as db:
        row = await (await db.execute(
            "SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id "
            "WHERE c.owner = ? AND m.role = 'assistant' AND m.created_at >= ? AND m.work LIKE '%\"research\":%'",
            (owner, since),
        )).fetchone()
    return int(row[0]) if row else 0
