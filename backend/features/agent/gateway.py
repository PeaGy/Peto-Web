"""Cổng kiểu OpenAI Responses cho ứng dụng desktop Peto Agent (bản fork DeepSeek Harness, repo peto-harness).

Ứng dụng tự viết chỉ dẫn hệ thống và tự khai báo công cụ, như với mọi cổng tương thích OpenAI. Máy chủ chỉ:
- xác thực bằng token thiết bị ``peto_…`` mà ``peto login`` cấp (cùng ``device_auth`` với CLI);
- trừ bước trong hạn mức ngày như ``/api/agent/step`` (mức suy nghĩ × hệ số model), trả lại khi model chưa kịp phản
  hồi gì;
- gọi Grok, GPT hoặc Claude bằng khóa của máy chủ qua ``ai.agent.agent_step``, rồi phát lại đúng dạng sự kiện stream
  của OpenAI Responses để bộ nối ``openai-responses`` của pi-ai (``dsh-llm-pi-ai``) đọc như một cổng tương thích.

Không lưu hội thoại, không chèn prompt Peto, không bật tìm web phía máy chủ (ứng dụng có công cụ web riêng).

Thứ tự item: chữ và suy nghĩ được phát ngay khi tới, nên một item suy luận chỉ có ở kết quả cuối (GPT không gửi tóm
tắt suy nghĩ) có thể đứng sau item chữ trong lịch sử ứng dụng gửi lại. Mọi dịch vụ đều đặt suy luận trước các item
khác của cùng một lượt trả lời, nên ``_reasoning_first`` đưa suy luận lên đầu mỗi lượt trước khi gọi model.
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from collections.abc import AsyncIterator
from contextlib import suppress
from dataclasses import dataclass, replace

import anyio
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

import storage as db
from ai import models as ai_models
from ai.agent import AgentEvent, agent_step
from ai.web_lookup import web_lookup
from ai.base import ProviderError
from core import usage_events
from core.config import AGENT_DAILY_STEPS, AGENT_MODEL, AGENT_REASONING, AGENT_WEB_SEARCH
from core.rate_limit import AdmissionDenied
from features.usage import limits as usage_limits
from features.agent import budget, gateway_images
from features.agent.step_limits import StepLimits
from features.agent.api import (
    STEP_COST, _check_image, _count_images, _read_body, _today, admission, device_auth,
)

logger = logging.getLogger("peto_web.agent")
router = APIRouter(prefix="/api/agent/v1", tags=["agent-gateway"])

INSTRUCTION_ROLES = {"system", "developer"}
ITEM_TYPES = {"message", "function_call", "function_call_output", "reasoning"}
TOOL_CHOICES = {"auto", "none", "required"}
MAX_TOOLS = 128
# Trần 300 mục của /step hợp với Peto Agent CLI, vốn tự tóm tắt ở 240 mục. Peto Agent bản desktop chỉ tự tóm tắt khi gần
# đầy khung ngữ cảnh tính theo token (80%), và yêu cầu tóm tắt của nó gửi lại gần hết hội thoại, nên trần thấp làm phiên
# dài kẹt hẳn. Ở cổng, trần này chỉ chặn yêu cầu bất thường; dung lượng đã có trần byte, độ dài thật do token quyết định.
MAX_ITEMS = 10_000
# Peto Agent bản desktop tự thay ảnh cũ nhất bằng chữ khi một yêu cầu quá 50 ảnh hay quá 20 MB ảnh (mặc định của nó),
# nên cổng nhận đúng chừng đó, cộng chỗ cho chữ. Các dịch vụ nhận nhiều hơn: xAI không giới hạn số ảnh, OpenAI 500,
# Claude 100 trở lên. Trần 8 ảnh và 16 MB của /step vẫn dành cho CLI, vốn chỉ giữ 4 ảnh gần nhất.
MAX_IMAGES = 50
MAX_REQUEST_BYTES = 32 * 1024 * 1024
TOO_LARGE = "Yêu cầu quá 32 MB. Hãy mở phiên mới hoặc gửi ít ảnh hơn."
EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
# Chờ sự kiện đầu tiên tối đa chừng này trước khi gửi header: lỗi xảy ra ngay (hết bước, khóa hỏng, giới hạn lượt)
# trả về đúng mã HTTP để SDK tự thử lại hoặc dừng. Quá lâu thì mở stream luôn, vì Cloudflare cắt kết nối chưa có
# header sau khoảng 100 giây.
FIRST_EVENT_SECONDS = 15.0
# Dòng chú thích SSE giữ kết nối qua Cloudflare khi model nghĩ lâu; SDK OpenAI bỏ qua dòng bắt đầu bằng ":".
PING_SECONDS = 15.0
# pi-ai trong ứng dụng tự cắt luồng sau 300 giây không có nội dung; gửi một đoạn chữ rỗng trước mốc đó.
KEEPALIVE_SECONDS = 60.0
SYSTEM_UPDATE = "System update:\n"
# Ô suy nghĩ cổng tự mở khi model gửi tóm tắt suy nghĩ; nếu kết quả cuối không có item suy luận, ô được đóng bằng
# item rỗng mang mã này. pi-ai gửi lại nguyên item đó ở lần sau, nên cổng bỏ nó (và tin assistant rỗng) khi nhận vào.
PLACEHOLDER_REASONING = "rs_peto_"


class GatewayError(Exception):
    """Lỗi trả về theo dạng ``{"error": {...}}`` của OpenAI.

    ``retry``: gửi header ``x-should-retry`` để pi-ai biết có nên tự gửi lại (lỗi tạm thời, bước đã được hoàn lại)
    hay không (hết hạn mức, lỗi đã tốn token).
    """

    def __init__(self, status: int, message: str, *, code: str | None = None,
                 kind: str = "invalid_request_error", retry: bool | None = None, resets_at: float | None = None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.kind = kind
        self.retry = retry
        self.resets_at = resets_at


def _error_response(err: GatewayError) -> JSONResponse:
    headers = {"Cache-Control": "no-store"}
    if err.retry is not None:
        headers["x-should-retry"] = "true" if err.retry else "false"
    body = {"message": err.message, "type": err.kind, "code": err.code, "param": None}
    if err.resets_at is not None:
        # Ngoài chuẩn OpenAI: lúc mức dùng đặt lại (giây Unix), để app hiện "Đặt lại lúc …".
        body["resets_at"] = int(err.resets_at)
        headers["Retry-After"] = str(max(1, int(err.resets_at - time.time())))
    return JSONResponse({"error": body}, status_code=err.status, headers=headers)


async def _usage_guard(owner: str) -> None:
    """Hết mức dùng (features/usage/limits.py): 429 ``insufficient_quota`` như hết bước trong ngày, không tự gửi lại.
    ``code`` cho biết mức nào (usage_session, usage_week, usage_global) để app hiện đúng lời và giờ đặt lại."""
    block = await usage_limits.check(owner)
    if block:
        raise GatewayError(429, block.message, code=f"usage_{block.scope}", kind="insufficient_quota", retry=False,
                           resets_at=block.resets_at)


def _from_http(err: HTTPException, kind: str = "invalid_request_error") -> GatewayError:
    return GatewayError(err.status_code, str(err.detail), kind=kind)


async def _device(request: Request) -> dict:
    try:
        return await device_auth(request)
    except HTTPException as err:
        raise GatewayError(err.status_code, str(err.detail), code="invalid_api_key",
                           kind="authentication_error") from None


@dataclass(frozen=True)
class Parsed:
    model: str
    items: list[dict]
    instructions: str
    tools: list[dict]
    tool_choice: str | None
    effort: str | None
    max_output_tokens: int | None


def _plain_text(content) -> str:
    """Chữ của một tin system/developer: chuỗi, hoặc danh sách phần chữ (``input_text``/``text``)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list) and all(
            isinstance(part, dict) and part.get("type") in {"input_text", "text"} and isinstance(part.get("text"), str)
            for part in content):
        return "\n".join(part["text"] for part in content)
    raise GatewayError(400, "Tin system hoặc developer chỉ được có chữ.")


def _placeholder(item: dict) -> bool:
    """Item rỗng do chính cổng phát ra (xem ``PLACEHOLDER_REASONING``): không có gì để gửi lại cho model."""
    if item.get("type") == "reasoning":
        return str(item.get("id", "")).startswith(PLACEHOLDER_REASONING) and not item.get("encrypted_content")
    if item.get("type", "message") == "message" and item.get("role") == "assistant":
        content = item.get("content")
        if isinstance(content, str):
            return not content
        return isinstance(content, list) and not any(
            isinstance(part, dict) and (part.get("text") or part.get("refusal")) for part in content)
    return False


def _reasoning_first(items: list[dict]) -> list[dict]:
    """Đưa item suy luận lên đầu mỗi lượt trả lời, giữ nguyên thứ tự còn lại.

    Một lượt là chuỗi item liền nhau của model (suy luận, tin của assistant, lời gọi công cụ), ngăn cách bởi tin người
    dùng hoặc kết quả công cụ.
    """
    result: list[dict] = []
    turn: list[dict] = []

    def flush() -> None:
        result.extend(item for item in turn if item.get("type") == "reasoning")
        result.extend(item for item in turn if item.get("type") != "reasoning")
        turn.clear()

    for item in items:
        kind = item.get("type", "message")
        if kind == "reasoning" or kind == "function_call" or (kind == "message" and item.get("role") == "assistant"):
            turn.append(item)
        else:
            flush()
            result.append(item)
    flush()
    return result


def _parse(raw: bytes) -> Parsed:
    try:
        payload = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise GatewayError(400, "Dữ liệu gửi lên không phải JSON hợp lệ.") from None
    if not isinstance(payload, dict):
        raise GatewayError(400, "Dữ liệu gửi lên không phải JSON hợp lệ.")
    if payload.get("stream") is not True:
        raise GatewayError(400, "Cổng này chỉ trả kết quả dạng stream. Gửi kèm stream: true.", code="stream_required")
    model = payload.get("model")
    if not isinstance(model, str) or not model:
        raise GatewayError(400, "Thiếu tên model.", code="model_not_found")

    raw_input = payload.get("input")
    if isinstance(raw_input, str):
        raw_input = [{"role": "user", "content": raw_input}]
    if not isinstance(raw_input, list) or not raw_input:
        raise GatewayError(400, "Yêu cầu chưa có nội dung.")
    instructions = payload.get("instructions")
    if instructions is not None and not isinstance(instructions, str):
        raise GatewayError(400, "instructions phải là chuỗi.")
    parts = [instructions] if instructions else []
    items: list[dict] = []
    images = 0
    leading = True
    for item in raw_input:
        if not isinstance(item, dict):
            raise GatewayError(400, "Yêu cầu có mục không hợp lệ.")
        kind = item.get("type", "message")
        role = item.get("role")
        if kind == "message" and role in INSTRUCTION_ROLES:
            text = _plain_text(item.get("content"))
            if leading:
                parts.append(text)
            elif text.strip():
                # Chỉ dẫn hệ thống giữa hội thoại (pi-ai gửi khi cấu hình đổi): Claude không có vai này, nên đưa thành
                # tin người dùng có ghi rõ nguồn cho mọi model.
                items.append({"role": "user", "content": [{"type": "input_text", "text": SYSTEM_UPDATE + text}]})
            continue
        leading = False
        if kind not in ITEM_TYPES:
            raise GatewayError(400, f"Cổng chưa nhận mục loại {kind}.")
        if _placeholder(item):
            continue
        if kind == "message":
            if role not in {"user", "assistant"}:
                raise GatewayError(400, "Tin chỉ được có vai user, assistant, system hoặc developer.")
            if role == "user":
                try:
                    images += _count_images(item.get("content"))
                except HTTPException as err:
                    raise _from_http(err) from None
        elif kind == "function_call_output":
            images += _tool_images(item.get("output"))
        items.append({key: value for key, value in item.items() if value is not None})
    if not items:
        raise GatewayError(400, "Yêu cầu chưa có tin nào ngoài chỉ dẫn hệ thống.")
    if len(items) > MAX_ITEMS:
        limit = f"{MAX_ITEMS:,}".replace(",", ".")
        raise GatewayError(400, f"Phiên đã quá {limit} mục. Hãy mở phiên mới.", code="context_length_exceeded")
    if images > MAX_IMAGES:
        raise GatewayError(400, f"Mỗi lần gọi gửi kèm tối đa {MAX_IMAGES} ảnh.")

    tools = payload.get("tools") or []
    if not isinstance(tools, list) or len(tools) > MAX_TOOLS:
        raise GatewayError(400, f"Danh sách công cụ không hợp lệ (tối đa {MAX_TOOLS}).")
    clean_tools = []
    for tool in tools:
        if not isinstance(tool, dict) or tool.get("type") != "function" or not isinstance(tool.get("name"), str):
            raise GatewayError(400, "Cổng chỉ nhận công cụ dạng function.")
        clean_tools.append({key: tool[key] for key in ("type", "name", "description", "parameters", "strict")
                            if tool.get(key) is not None})
    tool_choice = payload.get("tool_choice")
    if tool_choice is not None and (not isinstance(tool_choice, str) or tool_choice not in TOOL_CHOICES):
        raise GatewayError(400, "tool_choice chỉ nhận auto, none hoặc required.")

    reasoning = payload.get("reasoning")
    effort = reasoning.get("effort") if isinstance(reasoning, dict) else None
    if effort is not None and (not isinstance(effort, str) or effort not in EFFORT_ORDER):
        raise GatewayError(400, "Mức suy nghĩ không hợp lệ.")
    max_output = payload.get("max_output_tokens")
    if max_output is not None and (not isinstance(max_output, int) or isinstance(max_output, bool) or max_output < 1):
        raise GatewayError(400, "max_output_tokens phải là số nguyên dương.")
    return Parsed(model, _reasoning_first(items), "\n\n".join(part for part in parts if part), clean_tools,
                  tool_choice, effort, max_output)


def _tool_images(output) -> int:
    """Kiểm kết quả công cụ: chữ, hoặc danh sách phần chữ và ảnh (ảnh chụp màn hình, ảnh đọc từ tệp). Trả số ảnh."""
    if output is None or isinstance(output, str):
        return 0
    if not isinstance(output, list):
        raise GatewayError(400, "Kết quả công cụ không đúng định dạng.")
    images = 0
    for part in output:
        kind = part.get("type") if isinstance(part, dict) else None
        if kind == "input_text" and isinstance(part.get("text"), str):
            continue
        if kind != "input_image":
            raise GatewayError(400, "Kết quả công cụ chỉ được có chữ và ảnh.")
        try:
            _check_image(part)
        except HTTPException as err:
            raise _from_http(err) from None
        images += 1
    return images


def _effort(requested: str | None, model_key: str) -> str:
    """Mức gần nhất model hỗ trợ: pi-ai có mức "minimal" mà Peto không có, nên làm tròn thay vì từ chối."""
    supported = ai_models.supported_efforts(model_key)
    if requested is None:
        return AGENT_REASONING if AGENT_REASONING in supported else supported[0]
    if requested in supported:
        return requested
    rank = EFFORT_ORDER.index(requested)
    return min(supported, key=lambda effort: (abs(EFFORT_ORDER.index(effort) - rank), EFFORT_ORDER.index(effort)))


def _usage(usage: dict) -> dict:
    """Usage của Peto (dạng Responses, input đã gồm token cache) thành usage của một response OpenAI."""
    input_tokens = int(usage.get("input_tokens") or 0)
    output_tokens = int(usage.get("output_tokens") or 0)
    details = {"cached_tokens": int(usage.get("cached_tokens") or 0)}
    if usage.get("cache_write_tokens"):
        details["cache_write_tokens"] = int(usage["cache_write_tokens"])
    return {"input_tokens": input_tokens, "input_tokens_details": details, "output_tokens": output_tokens,
            "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": input_tokens + output_tokens}


class ResponseWriter:
    """Dựng chuỗi sự kiện stream của OpenAI Responses từ sự kiện của ``agent_step``.

    Suy nghĩ và chữ mở một ô (output_index) khi tới lần đầu; khi xong bước, mỗi item cuối khớp ô cùng loại đã mở theo
    thứ tự, item khác mở ô mới. pi-ai lấy nội dung cuối từ ``response.output_item.done``.

    Lời gọi công cụ (từ 15/11/2026) mở ô ngay khi model bắt đầu viết, với đúng ``call_id``/``id`` của item cuối (pi-ai
    đặt mã lời gọi lúc mở ô), và từng đoạn đối số đi ngay về ứng dụng để hiện tiến độ: trước đó cả lời gọi chỉ tới khi
    xong, nên một tệp dài khiến ứng dụng im lặng nhiều phút. Đối số đúng vẫn là của item cuối.
    """

    def __init__(self, model: str):
        self.id = "resp_" + secrets.token_hex(12)
        self.model = model
        self.created_at = int(time.time())
        self.sequence = 0
        self.next_index = 0
        self.open: dict[str, int] = {}
        self.item_ids: dict[int, str] = {}
        self.calls: dict[str, int] = {}  # call_id -> ô của lời gọi công cụ đang viết

    def _sse(self, payload: dict) -> str:
        payload = {**payload, "sequence_number": self.sequence}
        self.sequence += 1
        return f"event: {payload['type']}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"

    def response(self, status: str, output: list[dict] | None = None, usage: dict | None = None,
                 error: dict | None = None) -> dict:
        return {"id": self.id, "object": "response", "created_at": self.created_at, "status": status,
                "model": self.model, "output": output or [], "usage": usage, "error": error,
                "incomplete_details": None}

    def created(self) -> list[str]:
        return [self._sse({"type": "response.created", "response": self.response("in_progress")}),
                self._sse({"type": "response.in_progress", "response": self.response("in_progress")})]

    def _open(self, kind: str, item: dict) -> tuple[int, list[str]]:
        if kind in self.open:
            return self.open[kind], []
        index = self.next_index
        self.next_index += 1
        self.open[kind] = index
        self.item_ids[index] = item["id"]
        return index, [self._sse({"type": "response.output_item.added", "output_index": index, "item": item})]

    def feed(self, event: AgentEvent) -> list[str]:
        if event.kind == "thinking" and event.text:
            index, chunks = self._open("reasoning", {"type": "reasoning",
                                                     "id": PLACEHOLDER_REASONING + secrets.token_hex(12), "summary": []})
            chunks.append(self._sse({"type": "response.reasoning_summary_text.delta", "item_id": self.item_ids[index],
                                     "output_index": index, "summary_index": 0, "delta": event.text}))
            return chunks
        if event.kind == "delta" and event.text:
            index, chunks = self._open("message", {"type": "message", "id": "msg_" + secrets.token_hex(12),
                                                   "role": "assistant", "status": "in_progress", "content": []})
            chunks.append(self._sse({"type": "response.output_text.delta", "item_id": self.item_ids[index],
                                     "output_index": index, "content_index": 0, "delta": event.text}))
            return chunks
        call_id = event.item.get("call_id")
        if event.kind == "tool_start" and isinstance(call_id, str) and call_id and call_id not in self.calls:
            index = self.next_index
            self.next_index += 1
            self.calls[call_id] = index
            item_id = event.item.get("id")
            self.item_ids[index] = item_id or call_id
            skeleton = {"type": "function_call", **({"id": item_id} if item_id else {}), "call_id": call_id,
                        "name": event.item.get("name") or "", "arguments": ""}
            return [self._sse({"type": "response.output_item.added", "output_index": index, "item": skeleton})]
        if event.kind == "tool_delta" and event.text and call_id in self.calls:
            index = self.calls[call_id]
            return [self._sse({"type": "response.function_call_arguments.delta", "item_id": self.item_ids[index],
                               "output_index": index, "delta": event.text})]
        return []

    def finish(self, output: list[dict], usage: dict) -> list[str]:
        chunks: list[str] = []
        unused = dict(self.open)
        placed: list[tuple[int, dict]] = []
        live_calls = dict(self.calls)
        for item in output:
            kind = item.get("type")
            slot = "reasoning" if kind == "reasoning" else "message" if kind == "message" else None
            live = live_calls.pop(item.get("call_id"), None) if kind == "function_call" else None
            if slot is not None and slot in unused:
                index = unused.pop(slot)
            elif live is not None:
                index = live
            else:
                index = self.next_index
                self.next_index += 1
                skeleton = {**item, "arguments": ""} if kind == "function_call" else (
                    {**item, "content": []} if kind == "message" else item)
                chunks.append(self._sse({"type": "response.output_item.added", "output_index": index,
                                         "item": skeleton}))
            if kind == "function_call":
                arguments = str(item.get("arguments") or "")
                item_id = item.get("id") or item.get("call_id")
                if arguments and live is None:
                    chunks.append(self._sse({"type": "response.function_call_arguments.delta", "item_id": item_id,
                                             "output_index": index, "delta": arguments}))
                chunks.append(self._sse({"type": "response.function_call_arguments.done", "item_id": item_id,
                                         "output_index": index, "arguments": arguments}))
            chunks.append(self._sse({"type": "response.output_item.done", "output_index": index, "item": item}))
            placed.append((index, item))
        if live_calls:
            # Lời gọi đã mở mà kết quả cuối không có: không đóng bằng đối số rỗng (ứng dụng sẽ chạy công cụ với {}).
            # pi-ai tự báo lỗi lời gọi dở dang.
            logger.warning("Cổng agent: %d lời gọi công cụ đang viết không có trong kết quả cuối", len(live_calls))
        # Ô đã mở mà kết quả cuối không có item cùng loại (hiếm): đóng bằng item rỗng để pi-ai không giữ ô dở.
        for kind, index in unused.items():
            empty = ({"type": "reasoning", "id": self.item_ids[index], "summary": []} if kind == "reasoning" else
                     {"type": "message", "id": self.item_ids[index], "role": "assistant", "status": "completed",
                      "content": []})
            chunks.append(self._sse({"type": "response.output_item.done", "output_index": index, "item": empty}))
        final = [item for _, item in sorted(placed, key=lambda pair: pair[0])]
        chunks.append(self._sse({"type": "response.completed",
                                 "response": self.response("completed", final, _usage(usage))}))
        return chunks

    def keepalive(self) -> list[str]:
        """Một đoạn chữ rỗng vào ô đang mở (mở ô tin nhắn nếu chưa có): pi-ai coi là có nội dung nên không tự cắt luồng,
        người dùng không thấy gì. Ô tin nhắn rỗng, nếu model không viết chữ, được đóng bằng item rỗng và cổng bỏ khi
        ứng dụng gửi lại (``_placeholder``)."""
        if "message" not in self.open and "reasoning" in self.open:
            index = self.open["reasoning"]
            return [self._sse({"type": "response.reasoning_summary_text.delta", "item_id": self.item_ids[index],
                               "output_index": index, "summary_index": 0, "delta": ""})]
        index, chunks = self._open("message", {"type": "message", "id": "msg_" + secrets.token_hex(12),
                                               "role": "assistant", "status": "in_progress", "content": []})
        chunks.append(self._sse({"type": "response.output_text.delta", "item_id": self.item_ids[index],
                                 "output_index": index, "content_index": 0, "delta": ""}))
        return chunks

    def failed(self, err: GatewayError) -> str:
        return self._sse({"type": "response.failed", "response": self.response(
            "failed", error={"code": err.code or err.kind, "message": err.message})})


def _provider_failure(err: ProviderError) -> GatewayError:
    if err.code == "context_overflow":
        return GatewayError(400, str(err), code="context_length_exceeded", retry=False)
    if err.retryable:
        return GatewayError(503, str(err), code="server_error", kind="server_error", retry=True)
    return GatewayError(502, str(err), code="provider_error", kind="server_error", retry=False)


# Tra web cho công cụ web_search của bản desktop (nhà cung cấp tìm kiếm "Peto"), theo dạng API tìm kiếm của DeepSeek:
# nhận query, count, ori_question; trả {"results": [{url, title, snippet, summary, date}]}. Mỗi lần tìm là một lần gọi
# Grok ở mức thấp, nên tính như một bước Peto mức thấp.
SEARCH_COUNT = 10
MAX_SEARCH_COUNT = 20
MAX_QUERY_CHARS = 500
MAX_QUESTION_CHARS = 128
MAX_SEARCH_BODY = 64 * 1024
SEARCH_TIMEOUT_SECONDS = 60.0


def _parse_search(raw: bytes) -> tuple[str, int, str | None]:
    try:
        payload = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise GatewayError(400, "Yêu cầu tìm kiếm không phải JSON hợp lệ.") from None
    if not isinstance(payload, dict):
        raise GatewayError(400, "Yêu cầu tìm kiếm không hợp lệ.")
    query = payload.get("query")
    if not isinstance(query, str) or not query.strip() or len(query) > MAX_QUERY_CHARS:
        raise GatewayError(400, f"Từ khóa tìm kiếm phải có chữ và dài tối đa {MAX_QUERY_CHARS} ký tự.")
    count = payload.get("count", SEARCH_COUNT)
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= MAX_SEARCH_COUNT:
        raise GatewayError(400, f"Số kết quả phải từ 1 đến {MAX_SEARCH_COUNT}.")
    question = payload.get("ori_question")
    if question is not None and not isinstance(question, str):
        raise GatewayError(400, "ori_question phải là chuỗi.")
    question = " ".join(question.split())[:MAX_QUESTION_CHARS] if question else None
    return " ".join(query.split()), count, question or None


@router.post("/search")
async def search(request: Request):
    try:
        device = await _device(request)
        try:
            raw = await _read_body(request, MAX_SEARCH_BODY, "Yêu cầu tìm kiếm quá lớn.")
        except HTTPException as err:
            raise _from_http(err) from None
        query, count, question = _parse_search(raw)
        if not AGENT_WEB_SEARCH:
            raise GatewayError(503, "Máy chủ Peto đang tắt tra web.", code="search_disabled", kind="server_error",
                               retry=False)
        owner = device["owner"]
        await _usage_guard(owner)
        model = ai_models.MODELS["peto"]
        day = _today()
        cost = STEP_COST["low"] * model.step_cost
        if await db.take_agent_step(owner, day, AGENT_DAILY_STEPS, cost) is None:
            raise GatewayError(429, f"Hôm nay tài khoản đã dùng hết {AGENT_DAILY_STEPS} bước Peto Agent. Lượt mới bắt đầu "
                               "lúc 0 giờ.", code="insufficient_quota", kind="insufficient_quota", retry=False)
    except GatewayError as err:
        return _error_response(err)

    started = time.monotonic()
    outcome = "complete"
    try:
        async with admission.slot(f"agent:{owner}"):
            async with asyncio.timeout(SEARCH_TIMEOUT_SECONDS):
                results, usage = await web_lookup(query, count, question)
    except (AdmissionDenied, ProviderError, TimeoutError) as err:
        with anyio.CancelScope(shield=True):
            await db.refund_agent_step(owner, day, cost)
        if isinstance(err, AdmissionDenied):
            outcome = err.reason
            failure = GatewayError(429, "Peto Agent đang bận với nhiều người, thử lại sau chút nhé.",
                                   code="rate_limit_exceeded", kind="rate_limit_error", retry=True)
        elif isinstance(err, ProviderError):
            outcome = "provider_error"
            logger.warning("Cổng agent tra web lỗi từ nhà cung cấp: %s", err)
            failure = GatewayError(503 if err.retryable else 502, str(err), code="server_error", kind="server_error",
                                   retry=err.retryable)
        else:
            outcome = "timeout"
            failure = GatewayError(504, "Tra web chạy quá lâu nên Peto dừng lại.", code="timeout", kind="server_error",
                                   retry=False)
        usage_events.record("call", owner=owner, service=model.service, model=model.key, slug=AGENT_MODEL, surface="agent",
                            purpose="search", complete=False, outcome=outcome,
                            elapsed_ms=round((time.monotonic() - started) * 1000))
        return _error_response(failure)
    except asyncio.CancelledError:
        with anyio.CancelScope(shield=True):
            await db.refund_agent_step(owner, day, cost)
        raise
    with anyio.CancelScope(shield=True):
        await db.add_agent_tokens(owner, day, usage.get("input_tokens", 0), usage.get("output_tokens", 0))
    usage_events.record("call", owner=owner, service=model.service, model=model.key, slug=AGENT_MODEL, surface="agent",
                        purpose="search", complete=True, outcome=outcome,
                        elapsed_ms=round((time.monotonic() - started) * 1000),
                        input_tokens=usage.get("input_tokens"), output_tokens=usage.get("output_tokens"),
                        search_calls=1, cost_ticks=usage.get("cost_ticks"))
    return JSONResponse({"results": results}, headers={"Cache-Control": "no-store"})


@router.get("/models")
async def list_models(request: Request):
    try:
        device = await _device(request)
    except GatewayError as err:
        return _error_response(err)
    data = []
    for model in ai_models.usable(device["owner"], "agent"):
        limits = budget.limits(model.key)
        data.append({"id": model.key, "object": "model", "created": 0, "owned_by": "peto",
                     "display_name": model.label, "context_window": limits["context"],
                     "max_output_tokens": limits["output"],
                     # Ngoài chuẩn OpenAI: để app chỉ hiện các mức suy nghĩ model này thật sự nhận.
                     "reasoning_efforts": list(ai_models.supported_efforts(model.key))})
    return JSONResponse({"object": "list", "data": data}, headers={"Cache-Control": "no-store"})


@router.post("/responses")
async def create_response(request: Request):
    try:
        device = await _device(request)
        try:
            raw = await _read_body(request, MAX_REQUEST_BYTES, TOO_LARGE)
        except HTTPException as err:
            raise _from_http(err) from None
        parsed = _parse(raw)
        owner = device["owner"]
        try:
            model = ai_models.resolve(owner, parsed.model, "agent")
        except ai_models.ModelUnavailable as err:
            raise GatewayError(err.status if err.status != 400 else 404, err.message, code="model_not_found") from None
        effort = _effort(parsed.effort, model.key)
        items = await anyio.to_thread.run_sync(gateway_images.prepare, parsed.items, model.service)
        parsed = replace(parsed, items=items)
        await _usage_guard(owner)
        day = _today()
        cost = STEP_COST[effort] * model.step_cost
        if await db.take_agent_step(owner, day, AGENT_DAILY_STEPS, cost) is None:
            left = max(0, AGENT_DAILY_STEPS - await db.get_agent_steps(owner, day))
            message = (f"Mỗi lần gọi {model.label} ở mức suy nghĩ này tính {cost} bước, nhưng hôm nay chỉ còn {left} "
                       "bước." if 0 < left < cost else
                       f"Hôm nay tài khoản đã dùng hết {AGENT_DAILY_STEPS} bước Peto Agent. Lượt mới bắt đầu lúc 0 giờ.")
            raise GatewayError(429, message, code="insufficient_quota", kind="insufficient_quota", retry=False)
    except GatewayError as err:
        return _error_response(err)

    queue: asyncio.Queue = asyncio.Queue()
    task = asyncio.create_task(_pump(queue, owner=owner, day=day, cost=cost, model=model, effort=effort,
                                     parsed=parsed))
    try:
        try:
            first = await asyncio.wait_for(queue.get(), FIRST_EVENT_SECONDS)
        except TimeoutError:
            first = None
    except BaseException:
        task.cancel()
        raise
    if first is not None and first[0] == "error":
        await task
        return _error_response(first[1])
    writer = ResponseWriter(model.key)
    return StreamingResponse(_body(writer, queue, task, first), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"})


async def _body(writer: ResponseWriter, queue: asyncio.Queue, task: asyncio.Task, first) -> AsyncIterator[str]:
    loop = asyncio.get_running_loop()
    shown = loop.time()  # lần cuối ứng dụng nhận một sự kiện mà pi-ai đọc thành nội dung
    try:
        for chunk in writer.created():
            yield chunk
        pending = first
        while True:
            if pending is None:
                try:
                    pending = await asyncio.wait_for(queue.get(), PING_SECONDS)
                except TimeoutError:
                    yield ": ping\n\n"
                    if loop.time() - shown >= KEEPALIVE_SECONDS:
                        # Dòng ping không đặt lại đồng hồ im lặng 300 giây của pi-ai trong ứng dụng; một đoạn chữ rỗng
                        # thì có. Cần khi Grok đang viết lời gọi công cụ dài (xAI im hẳn tới lúc xong).
                        for chunk in writer.keepalive():
                            yield chunk
                        shown = loop.time()
                    continue
            kind, value = pending
            pending = None
            if kind == "event":
                chunks = (writer.finish(list(value.output), value.usage) if value.kind == "done"
                          else writer.feed(value))
                for chunk in chunks:
                    yield chunk
                if chunks:
                    shown = loop.time()
            elif kind == "error":
                yield writer.failed(value)
                return
            else:
                return
    finally:
        if not task.done():
            task.cancel()
        with anyio.CancelScope(shield=True), suppress(BaseException):
            await task


async def _pump(queue: asyncio.Queue, *, owner: str, day: str, cost: int, model, effort: str, parsed: Parsed) -> None:
    """Chạy một lần gọi model trong task riêng; đưa sự kiện, rồi ("end", None) hoặc ("error", GatewayError), vào hàng.

    Hoàn bước khi lỗi xảy ra trước phản hồi đầu tiên, như /api/agent/step. Bị hủy (ứng dụng ngắt kết nối) thì cũng
    hoàn nếu chưa có gì, rồi ném lại CancelledError.
    """
    produced = False
    completed = False
    outcome = "cancelled"
    failure: GatewayError | None = None
    started = time.monotonic()
    first_at: float | None = None
    slug = model.slug or AGENT_MODEL
    limits: StepLimits | None = None
    try:
        async with admission.slot(f"agent:{owner}"):
            # Đếm giờ từ lúc có suất chạy: dừng khi dịch vụ AI im lặng quá lâu, không cắt lần đang viết đều.
            limits = StepLimits(model.service)
            async with asyncio.timeout_at(limits.next()) as scope:
                async for event in agent_step(instructions=parsed.instructions, input_items=parsed.items,
                                              tools=parsed.tools, effort=effort, model=model.key, web_search=False,
                                              max_output_tokens=parsed.max_output_tokens,
                                              tool_choice=parsed.tool_choice):
                    scope.reschedule(limits.next())
                    if event.kind in {"search", "pulse"}:
                        continue
                    if not produced:
                        first_at = time.monotonic()
                    produced = True
                    if event.kind == "done":
                        usage = dict(event.usage)
                        cost_ticks = usage.pop("cost_ticks", None)
                        with anyio.CancelScope(shield=True):
                            await db.add_agent_tokens(owner, day, usage.get("input_tokens", 0),
                                                      usage.get("output_tokens", 0))
                        usage_events.record(
                            "call", owner=owner, service=model.service, model=model.key, slug=slug, surface="agent",
                            purpose="agent", complete=True, elapsed_ms=round((time.monotonic() - started) * 1000),
                            input_tokens=usage.get("input_tokens"), output_tokens=usage.get("output_tokens"),
                            cached_tokens=usage.get("cached_tokens"), cache_write_tokens=usage.get("cache_write_tokens"),
                            cost_ticks=cost_ticks,
                        )
                        completed = True
                        outcome = "complete"
                        await queue.put(("event", AgentEvent("done", output=event.output, usage=usage)))
                        break
                    await queue.put(("event", event))
        if not completed:
            outcome = "empty"
            failure = GatewayError(502, "Mô hình kết thúc mà không trả kết quả. Thử lại nhé.", code="server_error",
                                   kind="server_error", retry=not produced)
    except AdmissionDenied as denied:
        outcome = denied.reason
        failure = (GatewayError(429, "Peto Agent đang bận với nhiều người, thử lại sau chút nhé.",
                                code="rate_limit_exceeded", kind="rate_limit_error", retry=True)
                   if denied.reason == "queue_full" else
                   GatewayError(503, "Đợi lâu quá nên Peto bỏ lần gọi này. Thử lại nhé.", code="server_error",
                                kind="server_error", retry=True))
    except ProviderError as err:
        outcome = "provider_error"
        logger.warning("Cổng agent lỗi từ nhà cung cấp: %s", err)
        failure = _provider_failure(err)
    except TimeoutError:
        code, message = (limits.failure(produced) if limits is not None else
                         ("timeout", "Dịch vụ AI im lặng quá lâu nên Peto dừng lần gọi này."))
        outcome = "too_long" if code == "step_too_long" else "timeout"
        failure = GatewayError(504, message, code=code, kind="server_error", retry=code == "timeout")
    except asyncio.CancelledError:
        raise
    except Exception:
        outcome = "internal_error"
        logger.exception("Lỗi không mong đợi ở cổng agent")
        failure = GatewayError(500, "Có lỗi ở phía máy chủ. Thử lại sau nhé.", code="server_error",
                               kind="server_error", retry=False)
    finally:
        if (failure is not None or outcome == "cancelled") and not produced:
            with anyio.CancelScope(shield=True):
                await db.refund_agent_step(owner, day, cost)
        elapsed = time.monotonic() - started
        first_ms = round((first_at - started) * 1000) if first_at is not None else None
        logger.info("agent_timing model=%s effort=%s mode=gateway first_text_ms=%s total_ms=%d complete=%s outcome=%s",
                    model.key, effort, first_ms, round(elapsed * 1000), completed, outcome)
        usage_events.record("turn", service=model.service, model=model.key, slug=slug, surface="agent",
                            purpose="agent", outcome=outcome, complete=completed, elapsed_ms=round(elapsed * 1000),
                            first_text_ms=first_ms)
    if failure is not None and failure.retry and produced:
        # Đã có phản hồi nên bước không được hoàn: không để pi-ai tự gửi lại lần gọi đã tính.
        failure.retry = False
    await queue.put(("error", failure) if failure is not None else ("end", None))
