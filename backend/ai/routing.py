"""Chọn mức suy luận theo nội dung câu hỏi.

Rút gọn từ ``GrokChat._reasoning_effort_for_request`` trong bot Discord: nhẹ
cho chat thường, cao hơn cho toán và bài cần suy luận nhiều bước. Đã bỏ các
mốc chỉ có nghĩa với Discord (Limbus wiki, tra web, đọc link).

G2.2 (18/11/2026): khớp theo trọn từ chứ không theo chuỗi con ("thanh toán" không còn là toán, "rapid" không còn chứa
"api"), và thêm tín hiệu không phụ thuộc từ khóa cho tab Trò chuyện: có tệp đính kèm hay tệp dự án, chế độ tài liệu,
tin dài, có khối code, yêu cầu viết dài, so sánh hay đánh giá. Lời chào ngắn luôn ở mức thấp.

26/12/2026: người gõ có dấu thì từ khóa phải đúng dấu. Trước đó mọi thứ bị bỏ dấu rồi mới so, nên "chúng mình đi ăn gì"
thành "chứng minh" và bị nghĩ ở mức cao, "danh giá" thành "đánh giá". Chữ gõ không dấu vẫn khớp như cũ.
"""

from __future__ import annotations

import re
import unicodedata

_HIGH_MARKERS = (
    "logic nhiều bước", "suy luận nhiều bước", "bài toán khó",
    "câu đố logic", "giải từng bước", "lời giải chi tiết",
    "competition math", "multi-step logic", "prove that",
)

# "toán" đứng một mình dễ nhầm ("thanh toán", "kế toán", "quyết toán"), nên chỉ tính khi đi kèm từ chỉ môn học.
_MATH_MARKERS = (
    "đạo hàm", "tích phân", "xác suất", "phương trình", "hàm số",
    "cực trị", "số phức", "hình học", "bài toán", "giải toán", "toán học", "môn toán", "đề toán",
    "lượng giác", "đại số", "giải tích", "ma trận",
    "derivative", "integral", "probability",
    "equation", "theorem", "trigonometry", "algebra", "calculus", "matrix",
)

_TECHNICAL_MARKERS = (
    "traceback", "exception", "debug", "lỗi code", "source code",
    "python", "javascript", "typescript", "react", "api", "sqlite",
    "database", "kiến trúc", "tối ưu", "phân tích kỹ thuật",
    "algorithm", "architecture", "performance",
)

# Viết dài, so sánh, đánh giá: cần sắp ý trước khi viết.
_REASONING_MARKERS = (
    "bài luận", "tiểu luận", "nghị luận", "luận văn", "phân tích", "so sánh", "ưu nhược", "ưu điểm và nhược điểm",
    "đánh giá", "nhận xét", "review", "thẩm định", "lập kế hoạch", "kế hoạch chi tiết", "chiến lược",
    "essay", "analyze", "analyse", "analysis", "compare", "comparison", "pros and cons", "trade-off", "tradeoff",
    "evaluate", "evaluation",
)

_GREETINGS = (
    "chào", "xin chào", "chào bạn", "chào peto", "hello", "hi", "hey", "alo", "cảm ơn", "cám ơn", "thanks",
    "thank you", "ok", "oke", "okay", "good morning", "chúc ngủ ngon",
)

# "chứng minh" (cả lỗi gõ "chứng mình") là bài phải lập luận, trừ khi nói về giấy tờ. Gõ không dấu thì "chung minh" thường là
# "chúng mình", nên phải có từ làm rõ theo sau.
_PROOF_RE = re.compile(r"(?<!giấy )(?<!số )\bchứng\s+m[iì]nh\b(?!\s+(?:thư|nhân)\b)")
_PROOF_BARE_RE = re.compile(r"\bchung minh (?:rang|dinh ly|dinh li|(?:bat )?dang thuc|cong thuc|menh de|tinh chat|(?:hai |2 )?tam giac)\b")

# "tan" và "cos" đứng một mình là "tan làm", "đi cos": chỉ tính khi có góc hoặc biến theo sau, hay viết "hàm sin".
_VARIABLE = r"[xyztuabcnkα-ω]"
_TRIG_RE = re.compile(
    r"\b(?:sin|cos|tan|cot|sec|csc)(?:"
    r"[xα-ω]\b"                                             # sinx
    r"|\s*(?:\^\s*-?\d+|[²³])?\s*(?:"
    r"\(\s*[-\dα-ωa-z]"                                     # cos(2x), sin²(x)
    rf"|(?:\d+(?:[.,]\d+)?\s*)?{_VARIABLE}\b"              # sin x, sin 2x
    r"|\d+(?:[.,]\d+)?\s*(?:°|độ\b|π|pi\b|(?=[-+*/=)?!.,]|$|(?:là|bằng)\b))"  # tan 45, sin 30 độ
    r"))|\bhàm\s+(?:sin|cos|tan|cot)\b")

# Một vế của phép tính: số (kèm biến), biến một chữ cái, hay f(x). Nhờ vậy "18+ hay", "AC/DC", "cơm + trà" không phải phép tính.
_OPERAND = r"(?:\b[a-z]\([a-z]\)|\b(?:\d+(?:[.,]\d+)?[a-z]?|[a-z])[²³]?(?!\w))"
_EXPR_RE = re.compile(rf"{_OPERAND}\s*[+*^]\s*[-(]?\s*{_OPERAND}|{_OPERAND}\s*=(?!\s*\))|=\s*-?{_OPERAND}|[≤≥]")
# Dấu "/" một mình thường là ngày tháng, 24/7 hay km/h: chỉ là phép chia khi có lời nhờ tính.
_DIVISION_RE = re.compile(
    r"\b(?:tính|tinh|rút gọn|rut gon|quy đồng|quy dong|calculate|compute)\s+(?:[^\W\d]+\s+){0,3}\d+\s*/\s*\d+"
    r"|\d\s*/\s*\d+\s+(?:bằng|bang|là|la)\s+(?:mấy|may|bao nhiêu|bao nhieu)\b")
# Tên miền chỉ dò từ đầu một chữ và có độ dài tối đa: dò từ mọi vị trí thì chuỗi "a.b-a.b-…" dài làm máy chủ treo.
_LINK_RE = re.compile(r"\b(?:https?://|www\.)\S+|(?<![\w.-])[\w-]{1,63}(?:\.[\w-]{1,63}){1,5}/\S*")
# "1500 chữ", "2000 từ", "800 words": yêu cầu viết dài khi từ 500 trở lên. Dò trên chữ đã bỏ dấu (chữ → chu, từ → tu).
_LENGTH_RE = re.compile(r"(\d[\d.,]*)\s*(?:chu|tu|words?)\b")
_CODE_RE = re.compile(r"```|^(?: {4}|\t)\S", re.MULTILINE)
LONG_MESSAGE_CHARS = 600


def _fold(text: str) -> str:
    """Viết thường và bỏ dấu, để "luong giac" khớp "lượng giác"."""
    lowered = unicodedata.normalize("NFD", str(text or "").casefold().replace("đ", "d"))
    return "".join(ch for ch in lowered if unicodedata.category(ch) != "Mn")


def _lower(text: str) -> str:
    return unicodedata.normalize("NFC", str(text or "").casefold())


def _pattern(markers: tuple[str, ...]) -> re.Pattern:
    """Cả cụm khớp đúng dấu, hoặc cả cụm gõ không dấu ("danh giá" không phải "đánh giá"). Dò trên chữ của ``_lower``."""
    words = sorted({_lower(marker) for marker in markers} | {_fold(marker) for marker in markers}, key=len, reverse=True)
    return re.compile(r"(?<!\w)(?:" + "|".join(re.escape(word) for word in words) + r")(?!\w)")


_HIGH = _pattern(_HIGH_MARKERS)
_MATH = _pattern(_MATH_MARKERS)
_TECHNICAL = _pattern(_TECHNICAL_MARKERS)
_REASONING = _pattern(_REASONING_MARKERS)
_GREETING = re.compile(r"^(?:" + "|".join(re.escape(_fold(word)) for word in sorted(_GREETINGS, key=len, reverse=True))
                       + r")(?:\s+(?:ban|peto|nha|nhe|a|oi|cau|may))*[\s!.?~]*$")


def _asks_for_proof(lowered: str) -> bool:
    return bool(_PROOF_RE.search(lowered) or _PROOF_BARE_RE.search(lowered))


def looks_like_math(text: str) -> bool:
    lowered = _LINK_RE.sub(" ", _lower(text))
    return _asks_for_proof(lowered) or any(
        pattern.search(lowered) for pattern in (_MATH, _TRIG_RE, _EXPR_RE, _DIVISION_RE))


def _asks_for_length(folded: str) -> bool:
    for match in _LENGTH_RE.finditer(folded):
        digits = re.sub(r"[.,]", "", match.group(1))
        if digits.isdigit() and int(digits) >= 500:
            return True
    return False


def choose_effort(user_text: str, *, attachments: int = 0, document: bool = False) -> str:
    """Trả về "low" | "medium" | "high".

    ``attachments`` (số tệp gửi kèm hoặc tệp dự án được chọn) và ``document`` (chế độ soạn tài liệu) chỉ tab Trò chuyện
    truyền vào; Companion trả lời ngắn nên chỉ dựa vào chữ."""
    raw = str(user_text or "")
    folded, lowered = _fold(raw).strip(), _lower(raw)
    if _GREETING.match(folded) and not attachments and not document:
        return "low"
    if _HIGH.search(lowered) or _asks_for_proof(lowered):
        return "high"
    if looks_like_math(raw) or _TECHNICAL.search(lowered):
        return "medium"
    if _REASONING.search(lowered) or _asks_for_length(folded):
        return "medium"
    if attachments or document or len(raw) >= LONG_MESSAGE_CHARS or _CODE_RE.search(raw):
        return "medium"
    return "low"
