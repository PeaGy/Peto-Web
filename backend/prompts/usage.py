"""Lời nhắc của máy chủ cho Peto Agent khi mức dùng sắp hết. Để riêng khỏi ``agent.py``, vì ``peto-cu`` mang theo một bản
sao của tệp đó."""

from __future__ import annotations

USAGE_LIMIT_NAMES = {
    "session": "current usage session limit", "week": "weekly usage limit", "global": "shared Grok usage limit",
}


def usage_notice(scope: str, percent: float, *, steps: int | None = None, resets: str | None = None) -> str:
    """Lời nhắc cho Peto Agent khi mức dùng sắp hết (features/agent/usage_notice.py)."""
    left = "" if steps is None else (
        " and what is left may not cover one more step like the recent ones" if steps < 1 else
        f" and what is left covers about {steps} more step{'s' if steps > 1 else ''} like the recent ones")
    reset = f" It resets at {resets}, Vietnam time." if resets else ""
    return (
        f"Usage notice, added by the Peto server and not written by the user: about {percent:.0f}% of the "
        f"{USAGE_LIMIT_NAMES[scope]} is used{left}.{reset} Once it is used up, the next step is refused and the work "
        "stops wherever it is, so plan the remaining steps:\n"
        "- If the task needs only a step or two more, finish it normally.\n"
        "- Otherwise finish the piece in progress, leave the files in a working state and start no new large piece.\n"
        "- Then end your turn with a short message in the user's language: what is done and checked, what remains, and "
        "that they can ask you to continue in this same session after the reset.\n"
        "Mention the limit only in that final message."
    )
