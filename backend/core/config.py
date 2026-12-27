"""Cấu hình Peto Web. Đọc từ biến môi trường, có mặc định chạy được ngay."""

from __future__ import annotations

import os
import re
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parents[1]

# .env nằm ở gốc project và KHÔNG được commit. Đây là file riêng của Peto Web,
# không phải .env của bot Discord — không sao chép qua.
load_dotenv(BASE_DIR.parent / ".env")


def _env_int(name: str, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(high, int(os.getenv(name, str(default)))))
    except (TypeError, ValueError):
        return default


def _env_float(name: str, default: float, low: float, high: float) -> float:
    try:
        return max(low, min(high, float(os.getenv(name, str(default)))))
    except (TypeError, ValueError):
        return default


# --- Lưu trữ -------------------------------------------------------------
# Database riêng của web. KHÔNG bao giờ trỏ vào bot_memory.db của bot Discord.
DB_PATH = Path(os.getenv("PETO_WEB_DB", str(BASE_DIR / "data" / "peto_web.db")))

# --- Nhà cung cấp AI -----------------------------------------------------
# "mock" = trả lời giả, không gọi mạng, không cần credential.
# "xai"  = Grok qua OAuth, dùng token riêng của Peto Web.
AI_PROVIDER = os.getenv("PETO_AI_PROVIDER", "mock").strip().lower()

XAI_MODEL = os.getenv("XAI_MODEL", "grok-4.7").strip()
XAI_API_BASE = os.getenv("XAI_BASE_URL", "https://api.x.ai/v1").strip()
# Ngân sách phản hồi dành cho web, không gắn với độ dài tin nhắn Discord.
XAI_MAX_OUTPUT_TOKENS = _env_int("XAI_MAX_OUTPUT_TOKENS", 8192, 128, 32000)
# Peto Agent (CLI và ứng dụng máy tính) viết cả tệp dài trong một lần gọi công cụ, nên trần riêng rộng như các model lớn
# (từ 15/11/2026). xAI không công bố trần đầu ra cho grok-4.7, chỉ ngữ cảnh 500.000 token; 128.000 bằng GPT và Claude.
XAI_AGENT_MAX_OUTPUT_TOKENS = _env_int("PETO_XAI_AGENT_MAX_OUTPUT_TOKENS", 128000, 1024, 500000)
DEFAULT_TIMEZONE = os.getenv("PETO_DEFAULT_TIMEZONE", "Asia/Ho_Chi_Minh").strip()
WEB_SEARCH_ENABLED = os.getenv("PETO_WEB_SEARCH_ENABLED", "true").strip().lower() in {"1", "true", "yes"}
# Peto (Grok) tìm ảnh trên web và hiện trong câu trả lời ở tab Trò chuyện (27/12/2026). Ảnh tải về qua máy chủ, giữ trong
# một thư mục đệm; đầy thì bỏ tệp cũ nhất.
WEB_IMAGES_ENABLED = os.getenv("PETO_WEB_IMAGES_ENABLED", "true").strip().lower() in {"1", "true", "yes"}
WEB_IMAGE_DIR = Path(os.getenv("PETO_WEB_IMAGE_DIR", str(BASE_DIR / "data" / "web_images")))
# Địa chỉ liên hệ (trang web hay email) gửi kèm khi tải ảnh. Wikimedia từ chối bên tải ảnh không ghi; trống thì ảnh của họ không hiện.
WEB_IMAGE_CONTACT = os.getenv("PETO_WEB_IMAGE_CONTACT", "").strip()
WEB_IMAGE_CACHE_BYTES = _env_int("PETO_WEB_IMAGE_CACHE_MB", 300, 20, 5000) * 1024 * 1024
# Peto (xAI) chạy mã Python trong sandbox của xAI để tính toán ở tab Trò chuyện (thí điểm 21/10/2026, chỉ có chữ in ra,
# không có tệp). Tính phí theo lượt chạy ở xAI. false: tắt cho mọi người mà không cần sửa code.
XAI_CODE_EXECUTION = os.getenv("PETO_XAI_CODE_EXECUTION", "true").strip().lower() in {"1", "true", "yes"}
# Trí nhớ Companion (companion_memory.py): sau mỗi lượt Companion, một lượt gọi model nhỏ chạy nền rút ra điều đáng
# nhớ. Tắt ở đây thì cả web không ghi, không dùng ghi nhớ, dù người dùng bật trong Cài đặt.
COMPANION_MEMORY_ENABLED = os.getenv("PETO_COMPANION_MEMORY", "true").strip().lower() in {"1", "true", "yes"}

# Token của RIÊNG Peto Web. Không trỏ vào .xai_tokens.json của bot Discord.
XAI_TOKEN_PATH = Path(
    os.getenv("PETO_XAI_TOKEN_PATH", str(BASE_DIR / "data" / "xai_tokens.json"))
)

# --- OpenAI (dòng GPT-6, xem ai_models.py) -------------------------------------
# Khóa API cho 6 Luna, 6.1 Terra và 6.2 Sol, tính tiền vào billing OpenAI của chủ web. Khóa chỉ
# dùng ở máy chủ, không bao giờ gửi xuống trình duyệt hay CLI.
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
# Model suy luận tính cả token suy nghĩ vào giới hạn này, nên để rộng hơn của Grok.
OPENAI_MAX_OUTPUT_TOKENS = _env_int("PETO_OPENAI_MAX_OUTPUT_TOKENS", 16000, 1024, 128000)
OPENAI_AGENT_MAX_OUTPUT_TOKENS = _env_int("PETO_OPENAI_AGENT_MAX_OUTPUT_TOKENS", 128000, 1024, 128000)

# Claude dùng khóa của máy chủ, chung cho web và Agent; không gửi khóa xuống thiết bị người dùng.
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "").strip()
# Adaptive thinking dùng chung ngân sách với câu trả lời; Agent cần chỗ cho các lượt suy nghĩ dài.
ANTHROPIC_MAX_OUTPUT_TOKENS = _env_int("PETO_ANTHROPIC_MAX_OUTPUT_TOKENS", 32768, 1024, 128000)
ANTHROPIC_AGENT_MAX_OUTPUT_TOKENS = _env_int("PETO_ANTHROPIC_AGENT_MAX_OUTPUT_TOKENS", 128000, 1024, 128000)

# Player: chỉ máy chủ dùng Data API để tìm video/đọc playlist. Link video và yêu thích không cần khóa này.
YOUTUBE_API_KEY = os.getenv("PETO_YOUTUBE_API_KEY", "").strip()


def parse_owner_accounts(raw: str) -> frozenset[str]:
    """``discord:1,google:2,3`` thành các khóa owner; chỉ ghi số thì hiểu là Discord ID."""
    items = (part.strip() for part in raw.split(","))
    return frozenset(item if ":" in item else f"discord:{item}" for item in items if item)


# Tài khoản của chủ web, được dùng 6.1 Terra, 6.2 Sol và Sonnet 5.5 trong Peto Agent. Ngăn cách bằng dấu phẩy, dạng
# discord:<Discord ID>, google:<mã Google>, github:<mã số GitHub> hoặc email:<mã tài khoản email>.
OWNER_ACCOUNTS = parse_owner_accounts(os.getenv("PETO_OWNER_ACCOUNTS", ""))

# Tệp JSON đơn giá cho chi phí ước tính ở trang Quản trị (/admin, chỉ OWNER_ACCOUNTS xem được): mỗi slug model một
# mục {"input", "cached_input", "output"}, USD trên một triệu token, cùng định dạng với `ops.report --rates`. Bỏ trống
# hoặc thiếu model nào thì model đó hiện "Chưa có đơn giá" (không tính là 0). Đọc lại khi tệp đổi, không cần khởi động lại.
COST_RATES_FILE = os.getenv("PETO_COST_RATES_FILE", "").strip()
# Pool mức dùng hằng tuần của mỗi tài khoản (features/usage): USD ước tính trong 7 ngày ứng với 100% của hạng Cơ bản.
# Đo từ 23/11/2026; từ 10/12/2026 chặn khi hết (chủ web chọn 5 USD, hạn mức Grok của cả web khoảng 50 USD/tuần).
USAGE_WEEKLY_USD = _env_float("PETO_USAGE_WEEKLY_USD", 5.0, 0.0, 10_000.0)
# Hạng Plus do chủ web gán trong /admin (không có thanh toán).
USAGE_PLUS_WEEKLY_USD = _env_float("PETO_USAGE_PLUS_WEEKLY_USD", 15.0, 0.0, 10_000.0)
# Phiên như "Current session" của Claude: mỗi USAGE_SESSION_HOURS giờ chỉ được dùng USAGE_SESSION_PERCENT % mức tuần,
# để không tiêu hết cả tuần trong một buổi (5/12/2026 một tài khoản tiêu 31 USD trong một ngày).
USAGE_SESSION_HOURS = _env_float("PETO_USAGE_SESSION_HOURS", 5.0, 0.5, 168.0)
USAGE_SESSION_PERCENT = _env_float("PETO_USAGE_SESSION_PERCENT", 30.0, 1.0, 100.0)
# Hạn mức tuần thật của gói Grok (features/usage/grok_pool.py): endpoint mà lệnh /usage của Grok CLI gọi, đọc bằng chính
# token OAuth của Peto. Khi hạn mức Grok (dùng chung với bot Discord) vượt PETO_GROK_POOL_GUARD_PERCENT %, mọi tài khoản
# không phải chủ web tạm dừng tới lúc đặt lại; 0 là chỉ hiện trên /admin, không chặn. Để trống URL là tắt hẳn.
GROK_POOL_URL = os.getenv("PETO_GROK_POOL_URL", "https://cli-chat-proxy.grok.com/v1/billing?format=credits").strip()
GROK_POOL_GUARD_PERCENT = _env_float("PETO_GROK_POOL_GUARD_PERCENT", 90.0, 0.0, 100.0)
# Không đọc được hạn mức Grok liên tục PETO_GROK_POOL_ALERT_MINUTES phút thì gửi một thư qua Resend tới
# PETO_ALERT_EMAIL (đọc lại được thì gửi thêm một thư). Trống = không gửi, chỉ ghi log và ô trên /admin.
ALERT_EMAIL = os.getenv("PETO_ALERT_EMAIL", "").strip()
GROK_POOL_ALERT_MINUTES = _env_float("PETO_GROK_POOL_ALERT_MINUTES", 30.0, 5.0, 1440.0)
# Tắt (0) để quay về chỉ đo, không chặn ai.
USAGE_ENFORCE = os.getenv("PETO_USAGE_ENFORCE", "true").strip().lower() in {"1", "true", "yes"}
# Giá ước tính một ảnh của Tạo ảnh; 0 là chưa khai, ảnh được đếm nhưng chưa tính vào phần trăm.
USAGE_IMAGE_USD = _env_float("PETO_USAGE_IMAGE_USD", 0.06, 0.0, 100.0)

# --- Đăng nhập Discord ---------------------------------------------------
DISCORD_CLIENT_ID = os.getenv("DISCORD_CLIENT_ID", "").strip()
DISCORD_CLIENT_SECRET = os.getenv("DISCORD_CLIENT_SECRET", "").strip()
DISCORD_REDIRECT_URI = os.getenv(
    "DISCORD_REDIRECT_URI", "http://localhost:5173/api/auth/discord/callback"
).strip()

# --- Đăng nhập Google ----------------------------------------------------
# Phải tự tạo OAuth client trong Google Cloud Console rồi khai vào .env. Thiếu
# một trong hai giá trị là nút Google tự ẩn, không làm hỏng cách đăng nhập khác.
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
GOOGLE_REDIRECT_URI = os.getenv(
    "GOOGLE_REDIRECT_URI", "http://localhost:5173/api/auth/google/callback"
).strip()

# --- Đăng nhập GitHub ----------------------------------------------------
# Một GitHub OAuth App riêng cho đăng nhập (GitHub → Settings → Developer settings → OAuth Apps), tách khỏi GitHub
# App của mục Kết nối (PETO_GITHUB_*): đăng nhập chỉ đọc hồ sơ công khai, không đụng quyền đọc repo. Thiếu một trong
# hai giá trị thì nút GitHub tự ẩn.
GITHUB_LOGIN_CLIENT_ID = os.getenv("GITHUB_LOGIN_CLIENT_ID", "").strip()
GITHUB_LOGIN_CLIENT_SECRET = os.getenv("GITHUB_LOGIN_CLIENT_SECRET", "").strip()
GITHUB_LOGIN_REDIRECT_URI = os.getenv(
    "GITHUB_LOGIN_REDIRECT_URI", "http://localhost:5173/api/auth/github/callback"
).strip()

# --- Đăng nhập bằng email ------------------------------------------------
# Thư đăng nhập gửi qua Resend (https://resend.com, tên miền gửi phải đã Verified ở Resend). Thiếu RESEND_API_KEY thì ô
# email tự ẩn. Khóa không bao giờ xuống trình duyệt. Thư trả lời (nếu có) đi tới PETO_EMAIL_REPLY_TO, ví dụ một địa
# chỉ Cloudflare Email Routing chuyển tiếp về hộp thư của chủ web.
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "").strip()
EMAIL_FROM = os.getenv("PETO_EMAIL_FROM", "").strip() or "Peto <no-reply@peagy.com>"
EMAIL_REPLY_TO = os.getenv("PETO_EMAIL_REPLY_TO", "").strip()

# Nơi đưa người dùng về sau khi đăng nhập xong.
#
# Để TRỐNG là tốt nhất: khi đó backend chuyển hướng bằng đường dẫn tương đối
# ("/"), nên người dùng luôn quay lại đúng domain họ vừa đến — chạy local hay
# chạy trên VPS đều đúng, không phải cấu hình gì.
#
# Chỉ đặt giá trị khi frontend nằm ở domain KHÁC với backend.
FRONTEND_URL = os.getenv("PETO_FRONTEND_URL", "").strip()

# Khóa ký cookie phiên. Bắt buộc đặt thật khi deploy — đổi khóa = đăng xuất tất cả.
SESSION_SECRET = os.getenv("PETO_SESSION_SECRET", "").strip()
SESSION_COOKIE = "peto_session"
SESSION_MAX_AGE = _env_int("PETO_SESSION_MAX_AGE", 60 * 60 * 24 * 30, 300, 60 * 60 * 24 * 365)
SESSION_COOKIE_SECURE = os.getenv("PETO_COOKIE_SECURE", "").strip().lower() in {
    "1", "true", "yes",
}
# Tên miền chính, ví dụ https://peto.peagy.com: trang mở bằng tên miền khác được chuyển sang đây (core/canonical_host.py).
# Để trống thì không chuyển gì.
CANONICAL_ORIGIN = os.getenv("PETO_CANONICAL_ORIGIN", "").strip()
# CSP của trang chính chặn thật (từ 20/11/2026, sau 5 ngày log chỉ báo cáo sạch). Đặt false rồi khởi động lại để
# quay về chỉ báo cáo nếu một nguồn hợp lệ bị chặn, không cần sửa code. Companion bản AIRI luôn chỉ báo cáo.
CSP_ENFORCE = os.getenv("PETO_CSP_ENFORCE", "true").strip().lower() not in {"0", "false", "no"}

# Ba cách đăng nhập. KHÔNG còn allowlist — đăng ký mở, ai vào cũng được. Đăng nhập khách bỏ ngày 6/10/2026 (ai cũng
# tạo vô hạn tài khoản khách và tiêu hạn mức AI của web): khóa "guest:…" cũ không còn hợp lệ, cookie khách bị đăng xuất,
# và dữ liệu của chúng được dọn bằng ops.purge_guests.
PROVIDERS = ("discord", "google", "github", "email")


def owner_key(provider: str, external_id: str) -> str:
    """Khóa chủ sở hữu trong database, dạng ``<provider>:<id>``.

    Tiền tố giữ cho hai người trùng ID ở hai nền tảng khác nhau không đụng dữ
    liệu của nhau, và là căn cứ duy nhất để biết ai có Discord ID thật.
    """
    if provider not in PROVIDERS:
        raise ValueError(f"Nền tảng đăng nhập lạ: {provider!r}")
    return f"{provider}:{external_id}"


def provider_from_owner(owner: str) -> str:
    """Nền tảng đã tạo ra khóa owner này. Trả về "" nếu khóa không hợp lệ."""
    provider, _, external_id = owner.partition(":")
    return provider if external_id and provider in PROVIDERS else ""


def discord_id_from_owner(owner: str) -> str:
    """Lấy lại Discord ID từ khóa owner. Trả về "" nếu không phải owner Discord.

    Cổng trí nhớ của bot dựa vào đây, nên người dùng Google và GitHub không bao
    giờ chạm được tới trí nhớ của ai.
    """
    prefix = "discord:"
    if owner.startswith(prefix):
        candidate = owner[len(prefix):]
        if candidate.isdigit():
            return candidate
    return ""


# --- Trí nhớ từ bot Discord (một chiều, chỉ đọc) -------------------------
# Trống = tắt. Web vẫn chat bình thường, chỉ là không có trí nhớ cũ.
MEMORY_GATEWAY_URL = os.getenv("PETO_MEMORY_GATEWAY_URL", "").strip()
MEMORY_GATEWAY_TOKEN = os.getenv("PETO_MEMORY_GATEWAY_TOKEN", "").strip()
MEMORY_GATEWAY_TIMEOUT = _env_float("PETO_MEMORY_GATEWAY_TIMEOUT", 3.0, 0.5, 30.0)
# Giữ tương thích cấu hình cũ; web hiện luôn xác minh lại gateway mỗi lượt.
MEMORY_CACHE_TTL = 0.0

# --- Giới hạn tải (rút gọn từ guild_ai_settings.py của bot Discord) -------
MAX_CONCURRENT = _env_int("PETO_MAX_CONCURRENT", 3, 1, 20)
MAX_QUEUE = _env_int("PETO_MAX_QUEUE", 6, 0, 50)
QUEUE_TIMEOUT_SECONDS = _env_float("PETO_QUEUE_TIMEOUT_SECONDS", 60.0, 5.0, 300.0)
COOLDOWN_SECONDS = _env_float("PETO_COOLDOWN_SECONDS", 3.0, 0.0, 300.0)

# --- Thời gian cho phép để suy nghĩ và stream câu trả lời dài trên web ---
# Lượt chat chỉ dừng khi bị kẹt: quá RESPONSE_TIMEOUTS (theo mức suy nghĩ) mà không nhận được gì mới từ dịch vụ AI
# (chữ, tóm tắt suy nghĩ, công cụ, hay nhịp "vẫn đang làm" lúc Grok soạn lệnh dài). Đang làm thì cho tới
# TURN_TIMEOUT_SECONDS, tính từ lúc bắt đầu gọi AI (sau khi đọc xong tệp gửi lên): mọi lần gọi AI, mọi lần tra, sửa
# hay tạo tệp.
TURN_TIMEOUT_SECONDS = _env_float("PETO_TURN_TIMEOUT_SECONDS", 900.0, 60.0, 3600.0)
RESPONSE_TIMEOUTS = {
    "none": _env_float("PETO_TIMEOUT_NONE_SECONDS", 180.0, 5.0, 600.0),
    "xhigh": _env_float("PETO_TIMEOUT_XHIGH_SECONDS", 600.0, 5.0, 1200.0),
    "max": _env_float("PETO_TIMEOUT_MAX_SECONDS", 600.0, 5.0, 1200.0),
    "low": _env_float("PETO_TIMEOUT_LOW_SECONDS", 180.0, 5.0, 600.0),
    "medium": _env_float("PETO_TIMEOUT_MEDIUM_SECONDS", 300.0, 5.0, 600.0),
    "high": _env_float("PETO_TIMEOUT_HIGH_SECONDS", 480.0, 5.0, 600.0),
}

# --- Ngữ cảnh ------------------------------------------------------------
MAX_HISTORY_MESSAGES = _env_int("PETO_MAX_HISTORY", 20, 2, 100)
# Tab Trò chuyện (G1.2, 13/11/2026): trần số tin gửi kèm; ngân sách token (context_budget.policy) mới là giới hạn chính.
# Companion vẫn dùng PETO_MAX_HISTORY.
CHAT_MAX_HISTORY = _env_int('PETO_CHAT_MAX_HISTORY', 200, 20, 1000)
CHAT_CONTEXT_TOKENS = _env_int('PETO_CHAT_CONTEXT_TOKENS', 64_000, 8192, 400_000)
CHAT_SUMMARY_ENABLED = os.getenv('PETO_CHAT_SUMMARY_ENABLED', '1').strip().lower() not in {'0', 'false', 'off'}
# 60 giây (25/12/2026): Grok viết khoảng 85 token/giây và một bản tóm tắt được tới 3.072 token; mức 20 giây cũ cắt mất 53 trên 74 lượt.
CHAT_SUMMARY_TIMEOUT = _env_float('PETO_CHAT_SUMMARY_TIMEOUT_SECONDS', 60, 1, 60)
MAX_INPUT_CHARS = _env_int("PETO_MAX_INPUT_CHARS", 32000, 100, 200000)

# --- Tệp đính kèm --------------------------------------------------------
UPLOAD_DIR = Path(os.getenv("PETO_UPLOAD_DIR", str(BASE_DIR / "data" / "uploads")))
# Tệp chữ/code được gửi nhiều hơn; ảnh, PDF, Word vẫn bị giới hạn riêng.
MAX_ATTACHMENTS = _env_int("PETO_MAX_ATTACHMENTS", 16, 1, 32)
MAX_MEDIA_ATTACHMENTS = _env_int("PETO_MAX_MEDIA_ATTACHMENTS", 4, 1, 8)
MAX_ATTACHMENT_BYTES = _env_int(
    "PETO_MAX_ATTACHMENT_BYTES", 8 * 1024 * 1024, 64 * 1024, 20 * 1024 * 1024
)
MAX_TOTAL_ATTACHMENT_BYTES = _env_int(
    "PETO_MAX_TOTAL_ATTACHMENT_BYTES", 16 * 1024 * 1024, 64 * 1024, 40 * 1024 * 1024
)
# Số ảnh gần nhất được gửi lại cho mô hình khi có lịch sử.
MAX_HISTORY_IMAGES = _env_int("PETO_MAX_HISTORY_IMAGES", 4, 1, 8)
MAX_TEXT_EXCERPT_CHARS = _env_int("PETO_MAX_TEXT_EXCERPT_CHARS", 80_000, 1000, 200_000)
MAX_DOCUMENT_PAGES = _env_int("PETO_MAX_DOCUMENT_PAGES", 100, 1, 300)
DOCUMENT_TIMEOUT = _env_float("PETO_DOCUMENT_TIMEOUT", 15, 1, 60)
# OCR chạy trên máy chủ; chỉ nhận dạng những trang PDF không có lớp chữ.
DOCUMENT_OCR_ENABLED = os.getenv("PETO_DOCUMENT_OCR", "1").strip().lower() not in {"0", "false", "off"}
DOCUMENT_OCR_COMMAND = os.getenv("PETO_DOCUMENT_OCR_COMMAND", "tesseract").strip() or "tesseract"
DOCUMENT_OCR_LANGUAGES = os.getenv("PETO_DOCUMENT_OCR_LANGUAGES", "vie+eng").strip() or "vie+eng"
MAX_DOCUMENT_OCR_PAGES = _env_int("PETO_MAX_DOCUMENT_OCR_PAGES", 8, 1, 20)
DOCUMENT_OCR_TIMEOUT = _env_float("PETO_DOCUMENT_OCR_TIMEOUT", 30, 1, 60)
DOCUMENT_OCR_PAGE_TIMEOUT = _env_float("PETO_DOCUMENT_OCR_PAGE_TIMEOUT", 8, 1, 20)
MAX_DOCUMENT_CONTEXT_CHARS = _env_int("PETO_MAX_DOCUMENT_CONTEXT_CHARS", 160_000, 1000, 400_000)

# --- Imagine (tạo ảnh, tách khỏi chat) -----------------------------------
IMAGINE_MODEL = os.getenv("PETO_IMAGINE_MODEL", "grok-imagine-image-2.0").strip()
IMAGINE_TIMEOUT_SECONDS = _env_float("PETO_IMAGINE_TIMEOUT_SECONDS", 90.0, 10.0, 300.0)
MAX_IMAGINE_PROMPT_CHARS = _env_int("PETO_MAX_IMAGINE_PROMPT_CHARS", 2000, 20, 8000)
MAX_IMAGINE_N = _env_int("PETO_MAX_IMAGINE_N", 4, 1, 10)
MAX_IMAGINE_SOURCE_BYTES = _env_int("PETO_MAX_IMAGINE_SOURCE_BYTES", 8 * 1024 * 1024, 1024, 20 * 1024 * 1024)
# Lượt chờ của mỗi tài khoản sau lượt đang chạy (28/11/2026): chạy lần lượt, bỏ được khi chưa tới lượt.
IMAGINE_OWNER_QUEUE = _env_int("PETO_IMAGINE_OWNER_QUEUE", 3, 0, 10)
# Tạo ảnh có hàng riêng (2/12/2026): trước đó dùng chung chỗ với Chat, nên vài lượt ảnh là người nhắn Chat phải đợi.
# Không đặt thì lấy bằng giới hạn của Chat, đúng như trước khi tách.
IMAGINE_MAX_CONCURRENT = _env_int("PETO_IMAGINE_MAX_CONCURRENT", MAX_CONCURRENT, 1, 20)
IMAGINE_MAX_QUEUE = _env_int("PETO_IMAGINE_MAX_QUEUE", MAX_QUEUE, 0, 50)
# Lượt ảnh chạy nền chờ chỗ trên máy chủ tối đa chừng này giây (5/12/2026). Trước đây là 60 giây như Chat, trong khi
# một lượt ảnh có thể chạy tới PETO_IMAGINE_TIMEOUT_SECONDS (90): lúc đông, lượt đứng sau vài lượt khác bị báo "Đợi lâu
# quá" dù vẫn sẽ tới lượt. Lượt ảnh không chờ trực tiếp trên kết nối (trang hỏi lại trạng thái), nên chờ lâu được.
IMAGINE_QUEUE_TIMEOUT_SECONDS = _env_float("PETO_IMAGINE_QUEUE_TIMEOUT_SECONDS", 300.0, 30.0, 1800.0)

# Nghiên cứu sâu (5/12/2026, features/research): một lượt lập kế hoạch, chờ duyệt rồi tra web vài phút, nên có hàng chờ
# riêng như Tạo ảnh để không giữ chỗ của Chat.
RESEARCH_MAX_CONCURRENT = _env_int("PETO_RESEARCH_MAX_CONCURRENT", 2, 1, 10)
RESEARCH_MAX_QUEUE = _env_int("PETO_RESEARCH_MAX_QUEUE", 4, 0, 20)
# Số lượt nghiên cứu mỗi tài khoản mỗi ngày; 0 là không giới hạn. Chủ web chọn thử không giới hạn trước, nếu sổ mức
# dùng cho thấy tốn thì đặt 5. Tài khoản trong PETO_OWNER_ACCOUNTS không bị giới hạn.
RESEARCH_DAILY = _env_int("PETO_RESEARCH_DAILY", 0, 0, 100)
# Kế hoạch tự bắt đầu sau chừng này giây nếu không ai bấm gì (như ChatGPT).
RESEARCH_AUTO_START_SECONDS = _env_float("PETO_RESEARCH_AUTO_START_SECONDS", 60.0, 5.0, 600.0)
# Thời gian tra web tối đa của một lượt; phần còn lại của PETO_TURN_TIMEOUT_SECONDS dành cho viết báo cáo.
RESEARCH_BUDGET_SECONDS = _env_float("PETO_RESEARCH_BUDGET_SECONDS", 420.0, 30.0, 780.0)

# --- Giọng nói Companion ---------------------------------------------------
# Nguồn chính thức ("Giọng Peto") chạy bằng khóa của chủ web, nên mỗi tài khoản Discord, Google, GitHub có một lượt ký tự
# miễn phí mỗi tháng (giờ PETO_DEFAULT_TIMEZONE; chủ web chọn ngày 2026-09-24). Trần chi phí chung
# của mọi nguồn vẫn là PETO_TTS_MONTHLY_USD trong speech_cloud.py.
VOICE_FREE_CHARS_MONTHLY = _env_int("PETO_TTS_FREE_CHARS_MONTHLY", 5000, 0, 1_000_000)

# --- Peto Agent (CLI trên máy người dùng) --------------------------------
# CLI giữ vòng lặp và tự chạy công cụ; máy chủ chỉ xác thực, đếm bước và gọi mô hình.
AGENT_MODEL = os.getenv("PETO_AGENT_MODEL", "").strip() or XAI_MODEL
AGENT_REASONING = os.getenv("PETO_AGENT_REASONING", "medium").strip().lower()
if AGENT_REASONING not in {"low", "medium", "high"}:
    AGENT_REASONING = "medium"
# PETO_AGENT_DAILY_STEPS (hạn mức bước theo ngày) bị bỏ ngày 11/12/2026: Peto Agent tính vào mức dùng như Chat.
# Số lần gọi model của Agent chạy cùng lúc, chung cho mọi tài khoản. 6 từ 15/11/2026 (trước là 2): một lần gọi giờ có
# thể kéo dài nhiều phút (viết tệp dài), mà lần gọi chủ yếu là chờ dịch vụ AI nên ít tốn tài nguyên máy chủ.
AGENT_MAX_CONCURRENT = _env_int("PETO_AGENT_MAX_CONCURRENT", 6, 1, 10)
# Trần chung của các hàng chờ. Mỗi tài khoản có hàng riêng (core/rate_limit.FairAdmission): ứng dụng chạy tới 8 agent con
# cùng agent chính, nên hàng riêng phải chứa đủ chừng đó và vài phiên khác.
AGENT_MAX_QUEUE = _env_int("PETO_AGENT_MAX_QUEUE", 48, 0, 200)
AGENT_OWNER_CONCURRENT = _env_int("PETO_AGENT_OWNER_CONCURRENT", 4, 1, 10)
AGENT_OWNER_QUEUE = _env_int("PETO_AGENT_OWNER_QUEUE", 16, 0, 50)
# Lần gọi còn chờ suất thì cổng chưa gửi header, mà Cloudflare cắt kết nối chưa có header sau khoảng 100 giây.
AGENT_QUEUE_TIMEOUT_SECONDS = _env_float("PETO_AGENT_QUEUE_TIMEOUT_SECONDS", 45.0, 5.0, 75.0)
# Tổng thân yêu cầu (sau giải nén) đang đọc, đang chờ và đang chạy, của một tài khoản và của cả máy chủ (core/body_budget.py).
# Phần của một tài khoản phải đủ cho mọi suất của nó cùng đọc yêu cầu 32 MB, không thì còn suất trống mà vẫn bị từ chối.
AGENT_OWNER_BODY_BYTES = _env_int("PETO_AGENT_OWNER_BODY_MB", 128, 32, 1024) * 1024 * 1024
AGENT_TOTAL_BODY_BYTES = _env_int("PETO_AGENT_TOTAL_BODY_MB", 512, 32, 4096) * 1024 * 1024
# Đang gửi thân mà im ngần này giây thì bỏ yêu cầu và trả chỗ. Chỉ tính lúc im, không tính tổng thời gian: mạng chậm vẫn
# gửi được yêu cầu lớn miễn là còn chạy.
AGENT_BODY_IDLE_SECONDS = _env_int("PETO_AGENT_BODY_IDLE_SECONDS", 30, 5, 90)
# Tra web (/api/agent/v1/search) có suất riêng, không chiếm suất của model: ứng dụng gọi tới 10 lượt tìm cùng lúc.
AGENT_SEARCH_CONCURRENT = _env_int("PETO_AGENT_SEARCH_CONCURRENT", 4, 1, 10)
# Cả hội thoại gửi lại mỗi bước, kể cả tới 4 ảnh CLI giữ lại (mỗi ảnh dưới 2 MB, thêm một phần ba khi mã hóa base64).
AGENT_MAX_REQUEST_BYTES = _env_int("PETO_AGENT_MAX_REQUEST_BYTES", 16 * 1024 * 1024, 64 * 1024, 32 * 1024 * 1024)
AGENT_TOKEN_IDLE_DAYS = _env_int("PETO_AGENT_TOKEN_IDLE_DAYS", 30, 1, 365)
# Một lần gọi model của Agent: dừng khi dịch vụ AI im lặng quá ngần này giây (từ 15/11/2026 là thời gian im lặng, trước đó
# là tổng thời gian và cắt cả lần đang viết tệp dài), và không bao giờ kéo dài quá AGENT_STEP_MAX_SECONDS.
AGENT_STEP_TIMEOUT_SECONDS = _env_float("PETO_AGENT_STEP_TIMEOUT_SECONDS", 300.0, 10.0, 600.0)
AGENT_STEP_MAX_SECONDS = _env_float("PETO_AGENT_STEP_MAX_SECONDS", 3600.0, 60.0, 14400.0)
# xAI không gửi dần lời gọi công cụ (docs.x.ai, function calling: "returned in whole in a single chunk"): Grok viết một
# tệp dài thì dịch vụ im hẳn tới lúc xong. Nên với Grok, khoảng im lặng mặc định bằng trần tổng.
AGENT_XAI_SILENCE_SECONDS = _env_float("PETO_AGENT_XAI_SILENCE_SECONDS", 3600.0, 10.0, 14400.0)
# Tìm web cho agent chạy ở phía dịch vụ AI và tính phí theo lượt tìm, nên tắt được riêng, không cần tắt tìm web của chat.
AGENT_WEB_SEARCH = WEB_SEARCH_ENABLED and os.getenv("PETO_AGENT_WEB_SEARCH", "true").strip().lower() in {"1", "true", "yes"}
# Bước chậm hơn ngần này thì ghi một dòng cảnh báo kèm thời gian, để biết chậm ở chỗ chờ dịch vụ AI hay lúc viết.
AGENT_SLOW_STEP_SECONDS = _env_float("PETO_AGENT_SLOW_STEP_SECONDS", 20.0, 1.0, 600.0)
# Tắt nguồn model trực tiếp của Peto Agent CLI cho mọi người (lộ trình nhiều nguồn M6): khóa API riêng (openai-key), gói
# ChatGPT (chatgpt-plan). CLI 0.33.3 trở lên đọc danh sách này từ /me khi mở phiên; kết nối và hội thoại đã lưu vẫn còn.
AGENT_DIRECT_SOURCES = ("openai-key", "chatgpt-plan")
AGENT_DISABLED_SOURCES = tuple(
    value for value in (part.strip() for part in os.getenv("PETO_AGENT_DISABLED_SOURCES", "").split(","))
    if value in AGENT_DIRECT_SOURCES)
# Trang tải Peto Agent (/download/, từ 5/11/2026): bộ cài ứng dụng máy tính nằm ở GitHub Releases của repo công khai
# "chủ/tên", mặc định chính repo mã nguồn của ứng dụng (chủ dự án chuyển nó sang công khai ngày 6/11/2026). Để trống thì
# trang chỉ còn hướng dẫn CLI; tên không hợp lệ cũng coi như trống.
_DESKTOP_RELEASES_REPO = os.getenv("PETO_DESKTOP_RELEASES_REPO", "PeaGy/peto-harness").strip()
DESKTOP_RELEASES_REPO = (_DESKTOP_RELEASES_REPO if re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}",
                                                                   _DESKTOP_RELEASES_REPO) else "")
# Nguồn cập nhật tự động của ứng dụng Peto Agent (từ 7/11/2026, features/agent/desktop_update.py): đọc stable.yml của bản
# phát hành mới nhất trong repo trên. false thì máy chủ trả 404, ứng dụng không được báo bản mới nào.
DESKTOP_UPDATES = os.getenv("PETO_DESKTOP_UPDATES", "true").strip().lower() in {"1", "true", "yes"}

# --- Phục vụ frontend đã build (production) ------------------------------
# Khi thư mục này tồn tại, backend phục vụ luôn giao diện; VPS chỉ cần một
# tiến trình và một cổng. Lúc dev thì không có `dist`, Vite lo phần giao diện.
STATIC_DIR = Path(
    os.getenv("PETO_STATIC_DIR", str(BASE_DIR.parent / "frontend" / "dist"))
)
# Bản build AIRI stage-web (thử nghiệm, 15/11/2026): đặt thì phục vụ dưới /airi/ (core/airi_static.py); để trống thì
# không có gì thay đổi.
AIRI_DIR = Path(os.environ["PETO_AIRI_DIR"]) if os.getenv("PETO_AIRI_DIR", "").strip() else None

# --- CORS ----------------------------------------------------------------
# Chỉ cho phép dev server của Vite. Không dùng "*" — mở rộng khi deploy thật.
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "PETO_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
