"""Một bước gọi mô hình cho Peto Agent.

CLI trên máy người dùng giữ toàn bộ hội thoại và chạy công cụ. Mỗi lần gọi máy chủ chỉ là một bước: gửi input hiện
có, nhận suy nghĩ tóm tắt, chữ đang viết và danh sách item cuối (tin nhắn, lệnh gọi công cụ, suy luận đã mã hóa) để
CLI nối vào lần sau. Máy chủ không lưu hội thoại (``store=False``).
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from time import perf_counter

import anyio

from core.config import AGENT_MODEL, AGENT_REASONING, AGENT_STEP_TIMEOUT_SECONDS, AGENT_XAI_SILENCE_SECONDS, AI_PROVIDER, OPENAI_API_KEY, OPENAI_AGENT_MAX_OUTPUT_TOKENS, XAI_API_BASE, XAI_AGENT_MAX_OUTPUT_TOKENS

from .base import ProviderError

logger = logging.getLogger("peto_web.agent")


# Dịch vụ AI vẫn gửi dữ liệu mà chưa có gì để hiện (đang soạn lời gọi công cụ dài, suy nghĩ ẩn): cứ ngần này giây phát
# một sự kiện "pulse" để nơi gọi biết lần gọi còn sống mà tính thời gian im lặng cho đúng.
PULSE_SECONDS = 10.0


@dataclass(frozen=True)
class AgentEvent:
    """Một sự kiện của bước agent.

    ``kind``: "thinking" | "delta" | "search" | "done", và từ 15/11/2026 thêm "tool_start" (bắt đầu một lời gọi công cụ,
    ``item`` có ``call_id``, ``name`` và ``id`` nếu dịch vụ có), "tool_delta" (một đoạn đối số JSON đang viết, ``text``;
    ``item`` có ``call_id``) và "pulse" (còn sống, không có nội dung). Đối số đúng là ở item cuối của "done"; các đoạn chỉ
    để hiện tiến độ, có thể khác cách viết JSON của bản cuối.
    """

    kind: str
    text: str = ""
    output: tuple[dict, ...] = ()
    usage: dict = field(default_factory=dict)
    item: dict = field(default_factory=dict)


async def agent_step(
    *, instructions: str, input_items: list[dict], tools: list[dict], effort: str = AGENT_REASONING,
    model: str = "peto", web_search: bool = False, final: bool = False, max_output_tokens: int | None = None,
    tool_choice: str | None = None, cache_key: str | None = None,
) -> AsyncIterator[AgentEvent]:
    """``model`` đã được ``ai_models.resolve`` kiểm quyền: chọn xAI, OpenAI hoặc Claude theo danh mục.

    ``cache_key`` (16/11/2026, cổng Companion AIRI): gửi thành ``prompt_cache_key`` cho xAI (tài liệu xAI: thành
    ``x-grok-conv-id``, định tuyến các lượt về máy chủ đang giữ cache), như Chat. Chỉ dùng cho model Peto; Peto Agent
    không gửi, nên yêu cầu của Agent giữ nguyên.

    ``final``: lượt "wrapup" (CLI 0.25.0) không được gọi công cụ. OpenAI và Claude vẫn nhận danh sách công cụ, vì lịch
    sử còn lời gọi công cụ, kèm ``tool_choice`` none; xAI từ chối none khi không có công cụ (xem ai/xai.py), nên với
    xAI thì bỏ hẳn công cụ như lượt tóm tắt ngữ cảnh.

    ``tool_choice``: "auto", "none" hoặc "required" do cổng /api/agent/v1 chuyển từ ứng dụng desktop; chỉ gửi đi khi
    bước có công cụ. Claude chỉ nhận "none" (suy nghĩ tự điều chỉnh không đi cùng lệnh ép gọi công cụ).
    """
    if final:
        web_search = False
        if model == "peto":
            tools = []
        else:
            tool_choice = "none"
    if AI_PROVIDER == "mock":
        events = _mock_step(input_items, web_search, final=final, tools=tools)
    elif AI_PROVIDER == "xai":
        from .models import MODELS

        if MODELS[model].service == "anthropic":
            events = _claude_step(instructions, input_items, tools, effort, model, web_search, tool_choice, max_output_tokens)
        else:
            events = (_xai_step(instructions, input_items, tools, effort, web_search, max_output_tokens, tool_choice,
                                cache_key) if model == "peto"
                      else _openai_step(instructions, input_items, tools, effort, model, web_search, tool_choice, max_output_tokens))
    else:
        raise ProviderError("Nhà cung cấp AI hiện tại chưa hỗ trợ Peto Agent.")
    async for event in events:
        yield event


# --- xAI -----------------------------------------------------------------

_client = None
_auth = None
_openai_client = None
_claude_client = None
# Model OpenAI đã từ chối gửi tóm tắt suy nghĩ: thôi xin tới khi máy chủ khởi động lại, như ai/gpt.py.
_no_summary: set[str] = set()


def _dump(item) -> dict:
    return item if isinstance(item, dict) else item.model_dump(mode="json", exclude_none=True)


def _cached_tokens(usage, key: str = "cached_tokens") -> int | None:
    """Token cache theo dạng Responses (đọc: cached_tokens; ghi, chỉ Claude: cache_write_tokens). Không có thì None."""
    details = getattr(usage, "input_tokens_details", None)
    value = details.get(key) if isinstance(details, dict) else getattr(details, key, None)
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


# Lý do lỗi xAI trả về chỉ ghi vào log máy chủ, để chủ web biết vì sao một bước hỏng (hội thoại quá dài, item bị từ
# chối, khai báo công cụ sai...). Người dùng vẫn chỉ thấy câu báo tiếng Việt.
MAX_LOGGED_REASON = 500


def _clip(value) -> str:
    return " ".join(str(value or "").split())[:MAX_LOGGED_REASON] or "không rõ lý do"


def _describe(error) -> str:
    return _clip(f"{getattr(error, 'code', '') or ''} {getattr(error, 'message', '') or ''}")


def _context_overflow(error) -> bool:
    body = getattr(error, "body", None)
    if isinstance(body, dict):
        body = body.get("error", body)
    code = body.get("code") if isinstance(body, dict) else getattr(error, "code", None)
    text = str(body.get("message", "") if isinstance(body, dict) else getattr(error, "message", "")).lower()
    return (isinstance(code, str) and code in {"context_length_exceeded", "context_window_exceeded", "prompt_too_long"}) or any(
        phrase in text for phrase in ("maximum context length", "context window exceeded", "prompt is too long",
                                     "input token count exceeds", "exceeds the context window"))


def _http_client(read_seconds: float = AGENT_STEP_TIMEOUT_SECONDS):
    """Client HTTP riêng cho agent, có móc ghi lại mã lỗi.

    SDK openai tự chờ rồi gửi lại sau 429 hay lỗi 5xx mà không báo gì, nên một bước chậm bất thường trông y hệt một
    bước mà dịch vụ AI nghĩ lâu. Dòng log này là chỗ phân biệt hai trường hợp đó.
    """
    import httpx

    async def log_status(response) -> None:
        if response.status_code >= 400:
            logger.warning("Dịch vụ AI trả HTTP %s ở bước agent; SDK có thể tự chờ rồi gửi lại.", response.status_code)

    return httpx.AsyncClient(timeout=httpx.Timeout(read_seconds, connect=10.0),
                             event_hooks={"response": [log_status]})


async def xai_client():
    """Client xAI dùng chung của Agent (bước agent và tra web), mang token OAuth còn hạn."""
    # Import trễ như ai/__init__.py: chạy mock không cần SDK openai.
    from openai import AsyncOpenAI

    from ai.xai_auth import XaiAuth, XaiAuthError

    global _client, _auth
    if _client is None:
        _auth = XaiAuth()
        # xAI im hẳn trong lúc Grok viết một lời gọi công cụ dài, nên chờ đọc lâu như khoảng im lặng của Grok; giới hạn
        # thật nằm ở features/agent/step_limits.py.
        _client = AsyncOpenAI(api_key="pending", base_url=XAI_API_BASE,
                              http_client=_http_client(max(AGENT_STEP_TIMEOUT_SECONDS, AGENT_XAI_SILENCE_SECONDS)))
    try:
        _client.api_key = await _auth.get_access_token()
    except XaiAuthError as err:
        raise ProviderError("Peto chưa được kết nối với dịch vụ AI. Người quản trị cần chạy lại lệnh đăng nhập.") from err
    return _client


async def _xai_step(instructions: str, items: list[dict], tools: list[dict], effort: str,
                    web_search: bool = False, max_output_tokens: int | None = None,
                    tool_choice: str | None = None, cache_key: str | None = None) -> AsyncIterator[AgentEvent]:
    client = await xai_client()
    async for event in _responses_step(
        client, "xAI", AGENT_MODEL, min(max_output_tokens or XAI_AGENT_MAX_OUTPUT_TOKENS, XAI_AGENT_MAX_OUTPUT_TOKENS), instructions, items, tools, effort,
        auth_message="Kết nối AI của Peto đã hết hạn. Người quản trị cần đăng nhập lại.",
        rate_message="Dịch vụ AI đang nhận nhiều yêu cầu quá. Đợi chút rồi thử lại nhé.",
        web_search=web_search, tool_choice=tool_choice, cache_key=cache_key,
    ):
        yield event


async def _openai_step(instructions: str, items: list[dict], tools: list[dict], effort: str,
                       model: str, web_search: bool = False,
                       tool_choice: str | None = None, max_output_tokens: int | None = None) -> AsyncIterator[AgentEvent]:
    from openai import AsyncOpenAI

    from ai.models import MODELS

    global _openai_client
    if not OPENAI_API_KEY:
        raise ProviderError("Máy chủ Peto chưa có khóa OpenAI. Gõ /model peto để làm tiếp nhé.")
    if _openai_client is None:
        _openai_client = AsyncOpenAI(api_key=OPENAI_API_KEY, http_client=_http_client())
    info = MODELS[model]
    async for event in _responses_step(
        _openai_client, "OpenAI", info.slug, min(max_output_tokens or OPENAI_AGENT_MAX_OUTPUT_TOKENS, OPENAI_AGENT_MAX_OUTPUT_TOKENS), instructions, items, tools, effort,
        auth_message="Khóa OpenAI của máy chủ Peto không dùng được. Gõ /model peto để làm tiếp nhé.",
        rate_message=f"{info.label} đang bị OpenAI giới hạn lượt hoặc đã hết hạn mức. Gõ /model peto để làm tiếp, "
                     "hoặc thử lại sau nhé.",
        web_search=web_search, tool_choice=tool_choice,
        summary="auto" if effort != "none" and info.slug not in _no_summary else None,
    ):
        yield event


async def _claude_step(instructions: str, items: list[dict], tools: list[dict], effort: str,
                       model: str, web_search: bool = False,
                       tool_choice: str | None = None, max_output_tokens: int | None = None) -> AsyncIterator[AgentEvent]:
    from core import config
    from ai import _load_claude
    from .models import MODELS

    global _claude_client
    if not config.ANTHROPIC_API_KEY:
        raise ProviderError("Máy chủ Peto chưa có khóa Claude. Gõ /model peto để tiếp tục nhé.")
    if _claude_client is None:
        _claude_client = _load_claude().ClaudeClient(cache_history="always", bind_thinking=True)
    async for event in _responses_step(
        _claude_client, "Anthropic", MODELS[model].slug, min(max_output_tokens or config.ANTHROPIC_AGENT_MAX_OUTPUT_TOKENS, config.ANTHROPIC_AGENT_MAX_OUTPUT_TOKENS),
        instructions, items, tools, effort, auth_message="Khóa Claude không dùng được.",
        rate_message="Claude đang giới hạn lượt.", web_search=web_search, tool_choice=tool_choice,
        summary="titles",
    ):
        yield event


def _usage(response) -> dict:
    usage = getattr(response, "usage", None)
    return {
        "input_tokens": int(getattr(usage, "input_tokens", 0) or 0),
        "output_tokens": int(getattr(usage, "output_tokens", 0) or 0),
        # Cho trang Quản trị tính giá; CLI chỉ đọc hai khóa trên nên khóa thêm không ảnh hưởng.
        **({"cached_tokens": cached} if (cached := _cached_tokens(usage)) is not None else {}),
        **({"cache_write_tokens": written} if (written := _cached_tokens(usage, "cache_write_tokens")) is not None else {}),
        # Tiền xAI tự báo, chỉ cho trang Quản trị: features/agent/api.py bỏ khóa này trước khi gửi CLI.
        **({"cost_ticks": ticks} if isinstance(ticks := getattr(usage, "cost_in_usd_ticks", None), int)
           and not isinstance(ticks, bool) else {}),
    }


def _known_usage(response) -> dict | None:
    """Token của lần gọi hỏng, None khi nhà cung cấp không báo số nào."""
    usage = _usage(response)
    return usage if usage["input_tokens"] else None


async def _responses_step(client, service: str, model: str, max_output_tokens: int, instructions: str,
                          items: list[dict], tools: list[dict], effort: str, *, auth_message: str,
                          rate_message: str, web_search: bool = False,
                          tool_choice: str | None = None, cache_key: str | None = None,
                          summary: str | None = None) -> AsyncIterator[AgentEvent]:
    """Một lần gọi Responses API. xAI và OpenAI chỉ khác client, tên model và lời báo lỗi.

    ``summary``: cách xin chữ suy nghĩ. Grok tự gửi nên không xin; OpenAI cần "auto"; Claude cần "titles" (ClaudeClient
    tự gọi lại khi bị từ chối). Tóm tắt trống vẫn là bước bình thường: Luna hay trả trống dù có suy nghĩ.

    Lỗi tạm thời (giới hạn lượt, mất kết nối, lỗi 5xx, luồng đứt) mang ``retryable``: CLI 0.25.0 tự thử lại khi máy
    chủ báo bước đã được hoàn lại.
    """
    from openai import APIConnectionError, APIStatusError, AuthenticationError, RateLimitError

    stream = None
    produced = False
    thought = ""  # đoạn suy nghĩ gần nhất đã gửi, để ngăn các phần tóm tắt
    calls: dict[str, str] = {}  # id item (hoặc call_id) -> call_id của lời gọi công cụ đang viết
    try:
        stream = await client.responses.create(
            model=model,
            instructions=instructions,
            input=items,
            # Tìm web là công cụ sẵn có của dịch vụ AI, chạy bên đó; công cụ tệp và lệnh vẫn chạy trên máy người dùng.
            tools=[*tools, *([{"type": "web_search"}] if web_search else [])],
            max_output_tokens=max_output_tokens,
            reasoning={"effort": effort, **({"summary": summary} if summary else {})},
            include=["reasoning.encrypted_content"],
            store=False,
            stream=True,
            **({"tool_choice": tool_choice} if tool_choice and tools else {}),
            **({"prompt_cache_key": cache_key} if cache_key else {}),
        )
        signal_at = perf_counter()
        async for event in stream:
            event_type = getattr(event, "type", "")
            if perf_counter() - signal_at >= PULSE_SECONDS:
                signal_at = perf_counter()
                yield AgentEvent("pulse")
            if event_type == "response.function_call_arguments.delta":
                call_id = calls.get(getattr(event, "item_id", None) or "")
                if call_id and (delta := getattr(event, "delta", "")):
                    signal_at = perf_counter()
                    yield AgentEvent("tool_delta", delta, item={"call_id": call_id})
            elif event_type == "response.reasoning_summary_part.added":
                # Các phần tóm tắt không có dấu ngăn: thêm đoạn mới để ý sau không dính ý trước (như ai/xai.py).
                if thought and not thought.endswith("\n"):
                    thought = "\n\n"
                    yield AgentEvent("thinking", thought)
            elif event_type == "response.reasoning_summary_text.delta":
                if delta := getattr(event, "delta", ""):
                    produced = True
                    signal_at = perf_counter()
                    thought = delta
                    yield AgentEvent("thinking", delta)
            elif event_type == "response.output_text.delta":
                if delta := getattr(event, "delta", ""):
                    produced = True
                    signal_at = perf_counter()
                    yield AgentEvent("delta", delta)
            elif event_type in {"response.web_search_call.in_progress", "response.web_search_call.searching"}:
                produced = True
                yield AgentEvent("search", "searching")
            elif event_type == "response.web_search_call.completed":
                produced = True
                yield AgentEvent("search", "completed")
            elif event_type == "response.output_item.added":
                added = getattr(event, "item", None)
                if getattr(added, "type", "") == "web_search_call":
                    produced = True
                    yield AgentEvent("search", "searching")
                elif getattr(added, "type", "") == "function_call" and (call_id := getattr(added, "call_id", None)):
                    item_id = getattr(added, "id", None)
                    calls[item_id or call_id] = call_id
                    produced = True
                    signal_at = perf_counter()
                    yield AgentEvent("tool_start", item={"call_id": call_id, "name": getattr(added, "name", "") or "",
                                                         **({"id": item_id} if item_id else {})})
            elif event_type == "response.completed":
                response = event.response
                status = getattr(response, "status", "completed")
                if status != "completed":
                    logger.warning("%s kết thúc bước agent với trạng thái %s", service, _clip(status))
                    raise ProviderError("Mô hình chưa làm xong bước này. Thử lại nhé.", retryable=True,
                                        usage=_known_usage(response))
                yield AgentEvent("done", output=tuple(_dump(item) for item in (response.output or [])),
                                 usage=_usage(response))
                return
            elif event_type == "response.incomplete":
                details = getattr(getattr(event, "response", None), "incomplete_details", None)
                logger.warning("%s dừng bước agent giữa chừng: %s", service, _clip(getattr(details, "reason", "")))
                raise ProviderError("Bước này chạm giới hạn độ dài của mô hình. Thử chia nhỏ yêu cầu nhé.",
                                    usage=_known_usage(getattr(event, "response", None)))
            elif event_type in {"response.failed", "error"}:
                error = getattr(getattr(event, "response", None), "error", None) if event_type == "response.failed" else event
                logger.warning("%s báo lỗi trong bước agent: %s", service, _describe(error))
                if _context_overflow(error):
                    raise ProviderError("Ngữ cảnh vượt giới hạn model; cần tóm tắt trước khi tiếp tục.", code="context_overflow")
                raise ProviderError("Mô hình gặp lỗi ở bước này. Thử lại nhé.", retryable=True,
                                    usage=_known_usage(getattr(event, "response", None)))
        raise ProviderError("Kết nối tới AI bị ngắt trước khi xong bước này. Thử lại nhé.", retryable=True)
    except AuthenticationError as err:
        # Không ghi lời báo: lỗi xác thực có thể kèm một phần khóa.
        logger.warning("%s từ chối xác thực ở bước agent (HTTP %s)", service, err.status_code)
        raise ProviderError(auth_message) from err
    except RateLimitError as err:
        logger.warning("%s giới hạn lượt ở bước agent: %s", service, _clip(err.message))
        raise ProviderError(rate_message, retryable=True) from err
    except APIConnectionError as err:
        logger.warning("Không kết nối được %s ở bước agent: %s", service, _clip(err.message))
        raise ProviderError("Máy chủ Peto chưa kết nối được dịch vụ AI. Thử lại sau chút nhé.",
                            retryable=True) from err
    except APIStatusError as err:
        logger.warning("%s trả lỗi HTTP %s ở bước agent: %s", service, err.status_code, _clip(err.message))
        if err.status_code in {400, 413} and _context_overflow(err):
            raise ProviderError("Ngữ cảnh vượt giới hạn model; cần tóm tắt trước khi tiếp tục.", code="context_overflow") from err
        # OpenAI có thể đòi xác minh tổ chức mới cho tóm tắt suy nghĩ (HTTP 400, chưa tính phí): gọi lại không xin.
        if summary and service == "OpenAI" and not produced and err.status_code in {400, 403} and "summar" in str(err.message).lower():
            logger.warning("OpenAI từ chối tóm tắt suy nghĩ của %s ở bước agent; gọi lại không xin.", model)
            _no_summary.add(model)
            async for event in _responses_step(client, service, model, max_output_tokens, instructions, items, tools,
                                               effort, auth_message=auth_message, rate_message=rate_message,
                                               web_search=web_search, tool_choice=tool_choice, cache_key=cache_key):
                yield event
            return
        # Dịch vụ không nhận công cụ tìm web thì làm tiếp không tìm web, thay vì hỏng cả bước.
        if web_search and not produced and err.status_code in {400, 403}:
            logger.warning("%s không nhận công cụ tìm web ở bước agent; gọi lại không kèm tìm web.", service)
            async for event in _responses_step(client, service, model, max_output_tokens, instructions, items, tools,
                                               effort, auth_message=auth_message, rate_message=rate_message,
                                               web_search=False, tool_choice=tool_choice, summary=summary):
                yield event
            return
        if err.status_code == 400:
            raise ProviderError("Dịch vụ AI không nhận nội dung bước này. Gõ /new (bản cũ: /moi) để bắt đầu hội thoại mới nhé.") from err
        raise ProviderError("Peto gặp lỗi kết nối với dịch vụ AI. Thử lại sau nhé.",
                            retryable=err.status_code >= 500) from err
    finally:
        if stream is not None:
            with anyio.CancelScope(shield=True):
                await stream.close()


# --- Giả lập -------------------------------------------------------------
# Không gọi mạng. Yêu cầu có "__demo__" chạy một vòng đọc README.md → sửa dòng đầu → chạy lệnh → tóm tắt, dựa trên
# kết quả công cụ CLI gửi lên; "__error__" giả lập lỗi nhà cung cấp trước chữ đầu tiên; "__loigiua__" (16/11/2026, cho
# cổng AIRI) trả một đoạn chữ rồi mới lỗi, để thử lỗi giữa chừng; "__congcu__" (15/11/2026, cho cổng AIRI) gọi công cụ
# đầu tiên mà nơi gọi khai báo, rồi trả lời bằng kết quả công cụ được gửi lại.

_MOCK_DELAY = 0.01
_MOCK_LONG_WRITE_DELAY = 0.25  # __viettep__: 60 đoạn, khoảng 15 giây
_MOCK_SILENT_WRITE_SECONDS = 20.0  # __viettepim__: im hẳn như xAI khi viết lời gọi công cụ


def _message(text: str) -> dict:
    return {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}


def _call(stage: int, name: str, arguments: dict) -> dict:
    return {
        "type": "function_call",
        "call_id": f"call_demo_{stage}",
        "name": name,
        "arguments": json.dumps(arguments, ensure_ascii=False),
    }


def _text_of(item: dict) -> str:
    content = item.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def _images_of(item: dict) -> list[str]:
    """Mô tả ngắn các ảnh trong một tin, ví dụ "PNG 240 KB", để phản hồi giả xác nhận đã nhận ảnh."""
    content = item.get("content")
    found = []
    for part in content if isinstance(content, list) else []:
        if isinstance(part, dict) and part.get("type") == "input_image":
            header, _, encoded = str(part.get("image_url", "")).partition(",")
            kind = header.removeprefix("data:image/").removesuffix(";base64").upper()
            found.append(f"{kind} {max(1, round(len(encoded) * 3 / 4 / 1024))} KB")
    return found


def _result(item: dict) -> dict:
    try:
        value = json.loads(item.get("output") or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


async def _speak(text: str, calls: list[dict], items: list[dict]) -> AsyncIterator[AgentEvent]:
    words = text.split(" ")
    for index, word in enumerate(words):
        await asyncio.sleep(_MOCK_DELAY)
        yield AgentEvent("delta", word if index == len(words) - 1 else word + " ")
    # Ước lượng thô khoảng 4 ký tự một token, để dòng token của CLI có số khi chạy bằng phản hồi giả.
    usage = {"input_tokens": len(json.dumps(items, ensure_ascii=False)) // 4, "output_tokens": len(text) // 4 + 1}
    yield AgentEvent("done", output=(_message(text), *calls), usage=usage)


def _sample_arguments(tool: dict) -> dict:
    """Đối số giả cho công cụ: mỗi trường bắt buộc một giá trị đúng kiểu đơn giản."""
    schema = tool.get("parameters") if isinstance(tool.get("parameters"), dict) else {}
    properties = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    samples = {"string": "thử", "integer": 1, "number": 1, "boolean": True, "array": [], "object": {}}
    result = {}
    for name in schema.get("required") or []:
        kind = (properties.get(name) or {}).get("type") if isinstance(properties.get(name), dict) else None
        result[name] = samples.get(kind if isinstance(kind, str) else "", None)
    return result


async def _mock_tool_round(task_items: list[dict], results: list[dict], tools: list[dict]) -> AsyncIterator[AgentEvent]:
    """``__congcu__``: lượt đầu gọi công cụ đầu tiên được khai báo; có kết quả rồi thì trả lời bằng kết quả đó."""
    if results:
        output = results[-1].get("output")
        text = output if isinstance(output, str) else " ".join(
            part.get("text", "") for part in output or [] if isinstance(part, dict))
        async for event in _speak(f"Peto đã nhận kết quả công cụ (giả lập): {text[:200]}", [], task_items):
            yield event
        return
    if not tools:
        async for event in _speak("Không có công cụ nào để gọi (giả lập).", [], task_items):
            yield event
        return
    tool = tools[0]
    call = {**_call(7, str(tool.get("name") or ""), _sample_arguments(tool)), "id": "fc_demo_7"}
    yield AgentEvent("delta", "Để Peto dùng công cụ nhé (giả lập).")
    yield AgentEvent("tool_start", item={"call_id": call["call_id"], "id": call["id"], "name": call["name"]})
    yield AgentEvent("tool_delta", call["arguments"], item={"call_id": call["call_id"]})
    yield AgentEvent("done", output=(_message("Để Peto dùng công cụ nhé (giả lập)."), call),
                     usage={"input_tokens": len(json.dumps(task_items, ensure_ascii=False)) // 4, "output_tokens": 12})


async def _mock_step(items: list[dict], web_search: bool = False, *, final: bool = False,
                     tools: list[dict] | None = None) -> AsyncIterator[AgentEvent]:
    last_user = max((index for index, item in enumerate(items) if item.get("role") == "user"), default=-1)
    task = _text_of(items[last_user]) if last_user >= 0 else ""
    if "__error__" in task:
        raise ProviderError("Nhà cung cấp AI đang lỗi (giả lập). Thử lại sau nhé.")
    if "__tamloi__" in task:
        raise ProviderError("Nhà cung cấp AI lỗi tạm thời (giả lập). Thử lại nhé.", retryable=True)
    if "__loigiua__" in task:
        yield AgentEvent("delta", "Peto đang trả lời dở thì ")
        await asyncio.sleep(_MOCK_DELAY)
        raise ProviderError("Nhà cung cấp AI ngắt giữa chừng (giả lập). Thử lại sau nhé.")
    if final:
        # Lượt "wrapup": không có công cụ, chỉ tóm tắt việc đã làm.
        async for event in _speak("Peto đã chạm giới hạn bước của yêu cầu này (giả lập). Việc còn dở: phần còn lại "
                                  "của yêu cầu. Gõ \"làm tiếp\" để Peto làm tiếp.", [], items):
            yield event
        return
    results = [item for item in items[last_user + 1:] if item.get("type") == "function_call_output"]
    last = _result(results[-1]) if results else {}
    yield AgentEvent("thinking", "Đang xem bước tiếp theo…")
    if "__congcu__" in task:
        async for event in _mock_tool_round(items, results, tools or []):
            yield event
        return
    if "__search__" in task and not results:
        # Tìm web chạy ở phía dịch vụ AI, nên bản giả chỉ phát đúng hai sự kiện đó rồi trả lời.
        yield AgentEvent("search", "searching")
        yield AgentEvent("search", "completed")
        reply = ("Peto vừa tra web (giả lập)." if web_search
                 else "Chủ web đang tắt tìm web nên Peto không tra được (giả lập).")
        async for event in _speak(reply, [], items):
            yield event
        return

    def speak(text: str, calls: list[dict]) -> AsyncIterator[AgentEvent]:
        return _speak(text, calls, items)

    if "__viettep__" in task or "__viettepim__" in task:
        # Viết một tệp dài qua lời gọi công cụ, từng đoạn đối số như dịch vụ thật (thử cổng agent: lần viết đều kéo dài
        # hơn khoảng im lặng cho phép vẫn không bị cắt, ứng dụng thấy tệp đang được viết).
        if results:
            async for event in speak("Đã viết xong bao-cao.md (giả lập).", []):
                yield event
            return
        content = "".join(f"## Mục {index}\n\nNội dung giả lập của mục {index}, đủ dài để thấy tiến độ.\n\n"
                          for index in range(1, 61))
        call = {**_call(9, "write", {"path": "bao-cao.md", "content": content}), "id": "fc_demo_9"}
        if "__viettepim__" in task:
            # Như xAI: câu dẫn, rồi im hẳn trong lúc viết, rồi trả nguyên lời gọi công cụ một lần.
            yield AgentEvent("delta", "Mình viết lại báo cáo (giả lập).")
            await asyncio.sleep(_MOCK_SILENT_WRITE_SECONDS)
            yield AgentEvent("done", output=(_message("Mình viết lại báo cáo (giả lập)."), call),
                             usage={"input_tokens": 40, "output_tokens": len(call["arguments"]) // 4})
            return
        yield AgentEvent("tool_start", item={"call_id": call["call_id"], "id": call["id"], "name": call["name"]})
        arguments = call["arguments"]
        size = -(-len(arguments) // 60)
        for start in range(0, len(arguments), size):
            await asyncio.sleep(_MOCK_LONG_WRITE_DELAY)
            yield AgentEvent("tool_delta", arguments[start:start + size], item={"call_id": call["call_id"]})
        yield AgentEvent("done", output=(call,), usage={"input_tokens": 40, "output_tokens": len(arguments) // 4})
        return

    if "__demo__" not in task:
        reply = ("Peto đang chạy bằng phản hồi giả nên chưa làm việc thật được. Gõ một yêu cầu có __demo__ để xem "
                 "thử một vòng đọc, sửa và chạy lệnh.")
        if images := _images_of(items[last_user]):
            reply = f"Peto đã nhận {len(images)} ảnh ({', '.join(images)}) nhưng phản hồi giả không xem được ảnh."
        steps = speak(reply, [])
    elif not results:
        steps = speak("Để Peto xem README.md trước nha.",
                       [_call(0, "read_file", {"path": "README.md", "start_line": None, "end_line": None})])
    elif len(results) == 1:
        first = next((line for line in str(last.get("content", "")).splitlines() if line.strip()), "")
        if last.get("error") or not first:
            steps = speak(f"Peto chưa đọc được README.md: {last.get('error') or 'tệp trống'}.", [])
        else:
            steps = speak("Thêm một dấu vết nhỏ vào dòng đầu nhé.", [_call(1, "edit_file", {
                "path": "README.md", "old_text": first, "new_text": f"{first} (Peto đã ghé qua)"})])
    elif len(results) == 2:
        if last.get("error") or not last.get("ok"):
            steps = speak(f"Chưa sửa được README.md nên Peto dừng ở đây: {last.get('error') or 'không rõ lý do'}.", [])
        else:
            steps = speak("Giờ chạy thử một lệnh kiểm tra.", [_call(2, "run_command", {
                "command": "python -c \"print('ok')\"", "timeout_seconds": None})])
    elif last.get("exit_code") == 0:
        steps = speak("Xong rồi nè: đã thêm một câu vào dòng đầu README.md, lệnh kiểm tra chạy ổn.", [])
    else:
        reason = last.get("error") or f"mã thoát {last.get('exit_code')}"
        steps = speak(f"Đã sửa README.md nhưng lệnh kiểm tra chưa qua: {reason}.", [])
    async for event in steps:
        yield event
