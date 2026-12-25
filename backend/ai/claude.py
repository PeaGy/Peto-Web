"""Claude qua Messages API; đổi giao thức để dùng chung vòng công cụ sẵn có của Peto.

Không gửi Responses API tới Anthropic. Lớp cầu nối chỉ đổi input và sự kiện nội bộ; SDK Anthropic giữ nguyên các
block suy nghĩ có chữ ký, lời gọi công cụ và kết quả tìm web cho lượt tiếp theo.
"""

from __future__ import annotations

import hashlib
import json
import logging
from contextlib import asynccontextmanager
from types import SimpleNamespace

import anyio
from anthropic import AsyncAnthropic, APIError, APIConnectionError, APIStatusError, AuthenticationError, RateLimitError

from core import config
from .base import ProviderError
from .models import CLAUDE_EFFORTS
from .xai import ResponsesProvider
from shared.time_tools import split_time_context
from features.chat.request_context import ServerBlock
from features.chat.request_context import current as web_request_context
from shared.web_search import normalize_sources, source_reference

logger = logging.getLogger("peto_web.claude")
MAX_SEARCH_PAUSES = 3
NATIVE_BLOCK_TYPES = {"text", "thinking", "redacted_thinking", "tool_use", "server_tool_use", "web_search_tool_result",
                      "web_fetch_tool_result"}
# Đọc trang từ link (chỉ Chat): bản cơ bản chạy được trên mọi model Claude, không tính phí riêng ngoài token. Claude chỉ
# mở được link đã có trong hội thoại; giới hạn số lần và cỡ nội dung để một trang dài không ngốn token.
WEB_FETCH_TOOL = {"type": "web_fetch_20250910", "name": "web_fetch", "max_uses": 3, "max_content_tokens": 20_000}

# Dòng ngắn nói Claude đang nghĩ gì ("thinking titles", đang thử nghiệm): mặc định Haiku 5.5 gửi khối suy nghĩ trống. Không
# đổi việc suy nghĩ, chữ ký hay tiền; cần header beta này, thiếu thì API trả 400.
TITLES_HEADERS = {"anthropic-beta": "thinking-display-titles-2026-12-01"}

# Claude từ đời 4.6 trả 400 khi tin cuối là của trợ lý. Lượt đặt tên gửi nguyên các lượt đầu, kết thúc bằng câu trả lời của
# Peto, nên cuộc trò chuyện dùng Haiku không bao giờ có tên (thấy 24/12/2026, log có từ 23/11). Thêm một tin nhờ làm theo
# system prompt; chỉ chạm vào yêu cầu vốn chắc chắn bị từ chối.
CLOSING_REQUEST = "Now follow the system instructions for the conversation above."


def _citation(value: dict) -> dict | None:
    if value.get("type") == "web_search_result_location" and value.get("url"):
        sources = normalize_sources([value])
        if not sources:
            return None
        source = sources[0]
        if web_request_context.get() is not None:
            source['citation_id'] = source_reference(source['url'])
        return {"type": "url_citation", **source}
    return None


def _portable_output(content: list[dict]) -> list[dict]:
    """Bản chữ và công cụ để CLI chạy được, đồng thời chuyển hội thoại sang nhà cung cấp khác được."""
    output = []
    for block in content:
        kind = block.get("type")
        if kind == "text" and block.get("text"):
            annotations = [citation for raw in block.get('citations') or [] if (citation := _citation(raw))]
            markers = ''.join(f" [{citation['citation_id']}]" for citation in annotations if citation.get('citation_id'))
            output.append({"type": "message", "role": "assistant", "content": [{"type": "output_text",
                "text": block["text"] + markers, "annotations": annotations}]})
        elif kind == "tool_use":
            output.append({"type": "function_call", "call_id": block["id"], "name": block["name"],
                           "arguments": json.dumps(block["input"], ensure_ascii=False)})
        elif kind == "web_fetch_tool_result":
            # Trang đã đọc thành một nguồn như kết quả tìm kiếm (action "fetch": không tính là một lượt tra web có phí).
            # Đọc lỗi (trang chặn, cần JavaScript…) thì Claude tự thấy lỗi và trả lời tiếp; không thành nguồn.
            result = block.get("content")
            if isinstance(result, dict) and result.get("type") == "web_fetch_result" and result.get("url"):
                document = result.get("content") if isinstance(result.get("content"), dict) else {}
                output.append({"type": "web_search_call", "id": block["tool_use_id"], "status": "completed",
                               "action": {"type": "fetch", "sources": [
                                   {"url": result["url"], "title": document.get("title") or result["url"]}]}})
        elif kind == "web_search_tool_result":
            results = block.get("content")
            failed = isinstance(results, dict) and results.get("type") == "web_search_tool_result_error"
            output.append({"type": "web_search_call", "id": block["tool_use_id"],
                "status": "failed" if failed else "completed", "action": {"type": "search", "sources": [
                    {"url": result["url"], "title": result.get("title") or result["url"]}
                    for result in results if isinstance(result, dict) and result.get("url")]
                    if isinstance(results, list) else []}})
    return output


def _message_text(item: dict) -> str:
    content = item.get("content")
    if isinstance(content, str):
        return content
    return "".join(str(part.get("text") or "") for part in content if isinstance(part, dict)) if isinstance(content, list) else ""


def _same_item(item: dict, original: dict) -> bool:
    """Item ứng dụng gửi lại có đúng là item đã trả không, so theo nghĩa.

    pi-ai (Peto Harness và lệnh ``peto``) dựng lại item của lượt trước: thêm ``status`` và ``id`` vào tin, bỏ
    ``annotations``, viết lại đối số công cụ bằng JSON.stringify (không có dấu cách). So từng chữ thì hầu như không khớp,
    và Claude mất phần đã nghĩ giữa các bước công cụ mà không có lỗi nào (24/12/2026).
    """
    if item == original:
        return True
    kind = original["type"]
    if item.get("type", "message") != kind:
        return False
    if kind == "message":
        return item.get("role") == original["role"] and _message_text(item) == _message_text(original)
    if kind == "function_call":
        try:
            arguments = json.loads(item.get("arguments") or "{}")
        except (ValueError, TypeError):
            return False
        return (item.get("call_id"), item.get("name"), arguments) == (
            original["call_id"], original["name"], json.loads(original["arguments"]))
    return False


def _activity_item(item: dict, inputs: dict[str, dict]) -> dict:
    """Display-only enrichment; never change native replay's portable output equality."""
    action = dict(item.get('action') or {})
    entry = inputs.get(item.get('id'), {})
    data = entry.get('input') if isinstance(entry.get('input'), dict) else {}
    if isinstance(data.get('query'), str):
        action['query'] = data['query']
    if isinstance(data.get('url'), str):
        action['url'] = data['url']
    return {**item, 'action': action}


def _server_activity(block: dict) -> dict:
    return {'type': 'web_search_call', 'id': block.get('id'), 'status': 'in_progress',
            'action': {'type': 'search' if block.get('name') == 'web_search' else 'fetch'}}


def _without_cache_marks(value):
    if isinstance(value, dict):
        return {key: _without_cache_marks(item) for key, item in value.items() if key != "cache_control"}
    if isinstance(value, list):
        return [_without_cache_marks(item) for item in value]
    return value


def prefix_digest(system, tools, messages) -> str:
    """Dấu của phần đứng trước một block suy nghĩ: system, tools và các tin trước nó, như Anthropic kiểm chữ ký.

    Tài liệu "Preserved thinking": thêm, dời hay bỏ điểm ``cache_control`` không tính là sửa prefix, nên bỏ chúng ra.
    """
    data = _without_cache_marks([system, tools or [], messages])
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def build_messages(items: list[dict], model: str, *, replay_thinking: bool = True,
                   prefix: tuple | None = None) -> list[dict]:
    """Chỉ nhận vai user/assistant (và system cho khối runtime do máy chủ tạo); khôi phục block gốc khi còn đủ nhóm item
    của cùng model.

    ``prefix`` = (system, tools) của request sắp gửi: chỉ replay khối suy nghĩ khi phần đứng trước nó trùng đúng phần
    lúc nó được tạo (dấu ``anthropic_prefix``); không thì bỏ khối suy nghĩ, giữ các block khác.
    """
    messages: list[dict] = []

    def append(role: str, blocks: list[dict]):
        if not blocks:
            return
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"].extend(blocks)
        else:
            messages.append({"role": role, "content": blocks})

    index = 0
    while index < len(items):
        item = items[index]
        index += 1
        kind = item.get("type", "message")
        if kind == "reasoning":
            content = item.get("anthropic_content")
            if (item.get("anthropic_model") == model and isinstance(content, list) and content
                    and all(isinstance(block, dict) and block.get("type") in NATIVE_BLOCK_TYPES for block in content)):
                normalized = _portable_output(content)
                following = items[index:index + len(normalized)]
                if len(following) == len(normalized) and all(map(_same_item, following, normalized)):
                    # Haiku 5.5 ràng buộc chữ ký vào prefix (system, tools, tin phía trước). Prefix đã đổi thì bỏ cả
                    # block suy nghĩ, không sửa chữ/chữ ký. Giữ nguyên các block công cụ và kết quả khác.
                    replay = replay_thinking if prefix is None else (
                        item.get("anthropic_prefix") == prefix_digest(prefix[0], prefix[1], messages))
                    append("assistant", content if replay else [block for block in content
                           if block.get('type') not in {'thinking', 'redacted_thinking'}])
                    index += len(normalized)
            continue
        if kind == "function_call":
            try:
                arguments = json.loads(item.get("arguments") or "{}")
            except (ValueError, TypeError) as err:
                raise ProviderError("Lịch sử gọi công cụ không hợp lệ. Bắt đầu hội thoại mới nhé.") from err
            append("assistant", [{"type": "tool_use", "id": item["call_id"], "name": item["name"], "input": arguments}])
        elif kind == "function_call_output":
            append("user", [{"type": "tool_result", "tool_use_id": item["call_id"], "content": item.get("output") or ""}])
        elif kind == "message":
            role = item.get("role")
            # Vai system chỉ dành cho khối runtime máy chủ tự tạo (ServerBlock): lịch sử từ DB hay từ CLI là dict thường,
            # nên không ai đưa được một tin system vào bằng cách gõ hay gửi item có vai đó.
            if role not in {"user", "assistant"} and not (role == "system" and isinstance(item, ServerBlock)):
                raise ProviderError("Lịch sử Claude chỉ được có tin của bạn và Peto.")
            content = item.get("content", "")
            if isinstance(content, str):
                content = [{"type": "input_text", "text": content}]
            blocks = []
            for part in content:
                if part.get("type") in {"input_text", "output_text", "text"} and part.get("text"):
                    blocks.append({"type": "text", "text": part["text"]})
                elif part.get("type") == "input_image" and role == "user":
                    header, separator, data = str(part.get("image_url", "")).partition(",")
                    mime = header.removeprefix("data:").removesuffix(";base64")
                    if not separator or not header.startswith("data:") or not header.endswith(";base64") or mime not in {
                            "image/jpeg", "image/png", "image/gif", "image/webp"}:
                        raise ProviderError("Ảnh gửi tới Claude không đúng định dạng.")
                    blocks.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}})
            append(role, blocks)
    return messages


def _failure(err: Exception) -> ProviderError:
    # Chỉ ghi mã HTTP: lời lỗi của dịch vụ có thể chứa khóa hoặc nội dung người dùng.
    if isinstance(err, AuthenticationError):
        return ProviderError("Khóa Claude của máy chủ không dùng được. Chọn Peto hoặc gõ /model peto để tiếp tục nhé.")
    if isinstance(err, RateLimitError):
        return ProviderError("Claude đang giới hạn lượt hoặc đã hết hạn mức. Thử lại sau nhé.", retryable=True)
    if isinstance(err, APIConnectionError):
        return ProviderError("Peto chưa kết nối được Claude. Thử lại sau nhé.", retryable=True)
    if isinstance(err, APIStatusError):
        # Loại lỗi (không có nội dung) để biết vì sao Claude từ chối, ví dụ invalid_request_error.
        body = getattr(err, "body", None)
        error = body.get("error") if isinstance(body, dict) and isinstance(body.get("error"), dict) else {}
        logger.warning("Claude trả HTTP %s (%s)", err.status_code, str(error.get("type") or "không rõ loại")[:60])
        if err.status_code in {400, 403, 404}:
            return ProviderError("Claude chưa nhận được yêu cầu này. Kiểm tra quyền model và tìm web trong Claude Console; "
                                 "thử tắt tìm web hoặc bắt đầu hội thoại mới nhé.")
        return ProviderError("Claude gặp lỗi dịch vụ. Thử lại sau nhé.", retryable=err.status_code >= 500)
    return ProviderError("Kết nối Claude bị ngắt trước khi trả lời xong. Thử lại nhé.", retryable=True)


CACHE = {"type": "ephemeral"}
CACHEABLE_BLOCKS = {"text", "image", "tool_result"}


def cached_system(text: str) -> list[dict] | str:
    """System prompt thành hai khối: phần ổn định có điểm cache, mốc thời gian (Agent, làm tròn theo giờ) đứng sau.

    Cache của Anthropic khớp theo tiền tố: chỉ một byte khác ở giữa (giờ hiện tại) là mọi thứ sau nó phải tính lại.
    Snapshot của tab Trò chuyện không còn ở đây (gói G1.1): nó là tin system ở đuôi ``messages``, nên không còn tách
    theo tiêu đề, và chữ người dùng có cùng tiêu đề nằm trong system chỉ là chữ.
    """
    static, clock = split_time_context(text)
    blocks = [{"type": "text", "text": static, "cache_control": CACHE}] if static.strip() else []
    if clock:
        blocks.append({"type": "text", "text": clock})
    return blocks or text


def mark_history(messages: list[dict], position: int = -1, limit: int | None = None) -> None:
    """Điểm cache ở block cuối (đọc được cache) của tin ``position``, để lần gọi sau đọc lại cả lịch sử phía trước.

    ``limit``: chỉ xét các block trước vị trí này của tin đó. Gắn trên bản sao: danh sách block có thể là của lịch sử
    người gọi (khối gốc khôi phục từ nhóm reasoning).
    """
    if not messages:
        return
    last = messages[position]
    content = list(last["content"])
    for index in range((len(content) if limit is None else limit) - 1, -1, -1):
        if content[index].get("type") in CACHEABLE_BLOCKS:
            content[index] = {**content[index], "cache_control": CACHE}
            messages[position] = {**last, "content": content}
            return


def _in_tool_loop(messages: list[dict]) -> bool:
    return bool(messages) and messages[-1]["role"] == "user" and any(
        block.get("type") == "tool_result" for block in messages[-1]["content"])


class ClaudeClient:
    """Giao diện nội bộ giống Responses; bên ngoài luôn gọi SDK Messages của Anthropic.

    ``cache_history``: "always" (Agent: lịch sử gửi lại ở mọi bước, mốc giờ đã làm tròn nên các bước trong một giờ đọc
    lại được) hoặc "loop" (Chat: chỉ trong vòng công cụ của một lượt; giờ chính xác đến giây đổi mỗi lượt, nên ghi
    cache lịch sử ở lượt một vòng chỉ tốn thêm phí ghi mà không bao giờ được đọc lại).
    """

    def __init__(self, sdk=None, *, cache_history: str = "loop", web_fetch: bool = False, adaptive: bool = True,
                 bind_thinking: bool = False):
        self.sdk = sdk or AsyncAnthropic(api_key=config.ANTHROPIC_API_KEY or "chua-co-khoa", max_retries=0,
                                        timeout=config.AGENT_STEP_TIMEOUT_SECONDS)
        self.responses = self
        self.cache_history = cache_history
        # Agent không có: trình duyệt của CLI đã hỏi quyền theo từng tên miền, đọc trang phía máy chủ sẽ đi vòng qua đó.
        self.web_fetch = web_fetch
        # Khóa riêng của người dùng với Claude đời cũ (ai/byok.py): không gửi suy nghĩ tự điều chỉnh và mức suy nghĩ.
        self.adaptive = adaptive
        # Agent: ghi dấu prefix vào khối suy nghĩ và chỉ gửi lại khối đó khi system, tools và các tin trước nó còn y
        # nguyên. Chỉ dẫn Agent đổi giữa các yêu cầu (mục tiêu việc trong task_state), và Haiku 5.5 trả HTTP 400 khi
        # chữ ký suy nghĩ không khớp prefix: mọi câu sau câu đầu của hội thoại đều hỏng (gặp 2026-12-07).
        self.bind_thinking = bind_thinking
        # Anthropic từ chối chế độ dòng suy nghĩ (beta đổi hay bị gỡ) thì thôi xin tới khi máy chủ khởi động lại.
        self.titles = True

    def native_tools(self, portable):
        """Cùng bản chuyển schema dùng khi gửi SDK và khi mô tả capability của Chat."""
        tools = []
        for tool in portable:
            if tool.get("type") == "web_search":
                # Tìm trực tiếp, giới hạn phí công cụ; không mở thêm môi trường chạy mã ở Anthropic.
                tools.append({"type": "web_search_20250305", "name": "web_search", "max_uses": 5})
                if self.web_fetch:
                    tools.append(dict(WEB_FETCH_TOOL))
            elif tool.get("type") == "function":
                tools.append({"name": tool["name"], "description": tool.get("description", ""),
                              "input_schema": tool.get("parameters") or {"type": "object", "properties": {}}})
        return tools

    async def create(self, **kwargs):
        effort = kwargs.get("reasoning", {}).get("effort", "low")
        if effort not in CLAUDE_EFFORTS:
            raise ProviderError("Mức suy nghĩ này không được Claude hỗ trợ.")
        tools = self.native_tools(kwargs.get('tools', []))
        items = kwargs["input"]
        system = cached_system(kwargs.get("instructions", ""))
        # Lượt Chat có khối runtime (ServerBlock, tin system ở đuôi): system và tools đóng băng cả lượt, input chỉ nối
        # thêm, nên khối suy nghĩ cũ replay được khi phần đứng trước nó còn y nguyên (kiểm bằng dấu prefix). Lượt Chat
        # không có khối runtime (test gọi thẳng) giữ cách cũ: bỏ suy nghĩ. Agent/Companion giữ cơ chế replay gốc.
        # Hướng dẫn chính thức: bỏ thinking/redacted_thinking khi prefix đổi; không retry request đã tính phí.
        runtime_at = next((index for index, item in enumerate(items) if isinstance(item, ServerBlock)), None)
        if runtime_at is not None:
            messages = build_messages(items, kwargs["model"], prefix=(system, tools))
            # Điểm cache ở block cuối của lịch sử cũ (trước tin người dùng hiện tại), cả ở lượt một vòng: lượt sau
            # đọc lại được, còn tin hiện tại và khối runtime đứng sau điểm đó.
            old = build_messages(items[:max(runtime_at - 1, 0)], kwargs["model"], replay_thinking=False)
            if old:
                mark_history(messages, len(old) - 1, len(old[-1]["content"]))
            if any(item.get("type") == "function_call_output" for item in items[runtime_at:]):
                mark_history(messages)
        elif self.bind_thinking:
            messages = build_messages(items, kwargs["model"], prefix=(system, tools))
            if self.cache_history == "always" or _in_tool_loop(messages):
                mark_history(messages)
        else:
            messages = build_messages(items, kwargs["model"], replay_thinking=web_request_context.get() is None)
            if self.cache_history == "always" or _in_tool_loop(messages):
                mark_history(messages)
        if messages and messages[-1]["role"] == "assistant":
            messages.append({"role": "user", "content": [{"type": "text", "text": CLOSING_REQUEST}]})
        request = {"model": kwargs["model"], "system": system,
                   "messages": messages,
                   "max_tokens": kwargs["max_output_tokens"]}
        if self.adaptive:
            request["thinking"] = {"type": "adaptive"}
            request["output_config"] = {"effort": effort}
            if kwargs.get("reasoning", {}).get("summary") == "titles" and self.titles:
                request["thinking"]["display"] = "titles"
                request["extra_headers"] = TITLES_HEADERS
        if tools:
            # Ép tool_choice không tương thích adaptive thinking. Lượt bắt buộc tìm web đã có chỉ dẫn và kiểm chứng
            # sau khi stream xong trong ResponsesProvider; không tự nhận đã tra nếu Claude chưa chạy công cụ.
            request["tools"] = tools
            # Lượt "wrapup" của Agent (CLI 0.25.0): lịch sử còn lời gọi công cụ nên vẫn khai báo công cụ, nhưng cấm gọi.
            # Suy nghĩ tự điều chỉnh chỉ nhận tool_choice auto hoặc none, nên none dùng được cùng nó.
            if kwargs.get("tool_choice") == "none":
                request["tool_choice"] = {"type": "none"}
        return ClaudeStream(self.sdk, request, bind_prefix=runtime_at is not None or self.bind_thinking, client=self)


class ClaudeStream:
    def __init__(self, sdk, request, *, bind_prefix=False, client=None):
        self.client = client
        self.sdk = sdk
        self.request = request
        self.stream = None
        self.closed = False
        # Lượt Chat: ghi dấu prefix của request vào nhóm reasoning, để vòng sau biết replay khối suy nghĩ được không.
        self.bind_prefix = bind_prefix

    def __aiter__(self):
        return self._events()

    async def close(self):
        self.closed = True
        if self.stream is not None:
            with anyio.CancelScope(shield=True):
                await self.stream.close()
            self.stream = None

    @asynccontextmanager
    async def _open(self):
        """Mở stream; Anthropic từ chối riêng phần xin dòng suy nghĩ (400, chưa tính phí) thì gọi lại không xin."""
        manager = self.sdk.messages.stream(**self.request)
        try:
            stream = await manager.__aenter__()
        except APIStatusError as err:
            text = str(err.message).lower()
            if err.status_code != 400 or "extra_headers" not in self.request or not ("display" in text or "beta" in text):
                raise
            logger.warning("Claude từ chối dòng suy nghĩ (HTTP 400); trả lời không có dòng suy nghĩ")
            if self.client is not None:
                self.client.titles = False
            self.request.pop("extra_headers")
            self.request["thinking"] = {"type": "adaptive"}
            manager = self.sdk.messages.stream(**self.request)
            stream = await manager.__aenter__()
        try:
            yield stream
        finally:
            await manager.__aexit__(None, None, None)

    async def _events(self):
        output: list[dict] = []
        usage = {"input_tokens": 0, "output_tokens": 0}
        cache_read = cache_write = 0
        web_inputs: dict[str, dict] = {}
        activity_enabled = web_request_context.get() is not None
        try:
            for pause in range(MAX_SEARCH_PAUSES + 1):
                if self.closed:
                    return
                binding = ({"anthropic_prefix": prefix_digest(self.request["system"], self.request.get("tools"),
                                                               self.request["messages"])} if self.bind_prefix else {})
                async with self._open() as stream:
                    self.stream = stream
                    stopped = False
                    tool_blocks: dict[int, str] = {}  # vị trí block -> id của tool_use đang viết
                    async for event in stream:
                        kind = event.type
                        if kind == "message_stop":
                            stopped = True
                        elif kind == "content_block_start":
                            block = event.content_block
                            if block.type == "tool_use":
                                # call_id trùng item cuối (_portable_output), để cổng agent mở ô lời gọi đúng mã.
                                tool_blocks[event.index] = block.id
                                yield SimpleNamespace(type="response.output_item.added",
                                    item=SimpleNamespace(type="function_call", name=block.name, call_id=block.id,
                                                         id=None))
                            elif block.type == "server_tool_use" and block.name == "web_search":
                                if activity_enabled:
                                    raw = block.model_dump(mode='json', exclude_none=True)
                                    web_inputs[block.id] = raw
                                    yield SimpleNamespace(type='peto.source_activity', item=_activity_item(_server_activity(raw), web_inputs))
                                yield SimpleNamespace(type="response.web_search_call.searching")
                            elif block.type == "server_tool_use" and block.name == "web_fetch":
                                if activity_enabled:
                                    raw = block.model_dump(mode='json', exclude_none=True)
                                    web_inputs[block.id] = raw
                                    yield SimpleNamespace(type='peto.source_activity', item=_activity_item(_server_activity(raw), web_inputs))
                                # Đọc trang từ link, không phải tra web: nhật ký "Đang làm" ghi "Đang đọc trang…".
                                yield SimpleNamespace(type="peto.page_fetch.started")
                        elif kind == "content_block_delta":
                            delta = event.delta
                            if delta.type == "text_delta":
                                yield SimpleNamespace(type="response.output_text.delta", delta=delta.text)
                            elif delta.type == "thinking_delta":
                                yield SimpleNamespace(type="response.reasoning_summary_text.delta", delta=delta.thinking)
                            elif delta.type == "citations_delta":
                                raw_citation = delta.citation.model_dump(mode="json", exclude_none=True)
                                citation = _citation(raw_citation)
                                if citation:
                                    if activity_enabled and isinstance(raw_citation.get('cited_text'), str):
                                        yield SimpleNamespace(type='peto.source_activity', item={'type': 'message', 'content': [
                                            {'type': 'output_text', 'text': '', 'annotations': [{**citation, 'snippet': raw_citation['cited_text']}]}]})
                                    yield SimpleNamespace(type="response.output_text.annotation.added", annotation=citation)
                                    if citation.get('citation_id'):
                                        yield SimpleNamespace(type='peto.citation', delta=f" [{citation['citation_id']}]")
                            elif delta.type == "input_json_delta" and event.index in tool_blocks:
                                # Đoạn JSON đối số công cụ đang viết (công cụ dài có thể mất vài phút). Chat bỏ qua
                                # sự kiện này; cổng agent chuyển ngay cho ứng dụng để hiện tiến độ.
                                yield SimpleNamespace(type="response.function_call_arguments.delta",
                                                      item_id=tool_blocks[event.index], delta=delta.partial_json)
                            else:
                                # Dấu hiệu stream còn chạy khi Claude đang soạn JSON công cụ dài.
                                yield SimpleNamespace(type="peto.pulse")
                        elif kind == "content_block_stop":
                            block = stream.current_message_snapshot.content[event.index]
                            if activity_enabled and block.type == 'server_tool_use' and block.name in {'web_search', 'web_fetch'}:
                                raw = block.model_dump(mode='json', exclude_none=True)
                                web_inputs[block.id] = raw
                                yield SimpleNamespace(type='peto.source_activity', item=_activity_item(_server_activity(raw), web_inputs))
                            if block.type in {"web_search_tool_result", "web_fetch_tool_result"}:
                                items = _portable_output([block.model_dump(mode="json", exclude_none=True)])
                                for item in items:
                                    if activity_enabled:
                                        yield SimpleNamespace(type='peto.source_activity', item=_activity_item(item, web_inputs))
                                    yield SimpleNamespace(type="response.output_item.done", item=item)
                                # Trang không đọc được (chặn, cần JavaScript…) không thành nguồn nào; vẫn báo để nhật
                                # ký không để bước "Đang đọc trang…" treo tới hết lượt.
                                if block.type == "web_fetch_tool_result" and not items:
                                    if activity_enabled:
                                        item = {'type': 'web_search_call', 'id': block.tool_use_id, 'status': 'failed',
                                                'action': {'type': 'fetch'}}
                                        yield SimpleNamespace(type='peto.source_activity', item=_activity_item(item, web_inputs))
                                    yield SimpleNamespace(type="peto.page_fetch.failed")
                    if not stopped:
                        raise ProviderError("Kết nối Claude bị ngắt trước khi trả lời xong. Thử lại nhé.", retryable=True)
                    message = await stream.get_final_message()
                self.stream = None
                content = [block.model_dump(mode="json", exclude_none=True) for block in message.content]
                normalized = _portable_output(content)
                output.extend([{"type": "reasoning", "anthropic_model": self.request["model"],
                                "anthropic_content": content, "anthropic_output_count": len(normalized), "summary": [],
                                **binding},
                               *normalized])
                # Tiếp tục pause_turn là một request mới, tính đủ token của mọi request.
                usage["input_tokens"] += (message.usage.input_tokens + (message.usage.cache_read_input_tokens or 0)
                                          + (message.usage.cache_creation_input_tokens or 0))
                usage["output_tokens"] += message.usage.output_tokens
                cache_read += message.usage.cache_read_input_tokens or 0
                cache_write += message.usage.cache_creation_input_tokens or 0
                if message.stop_reason == "pause_turn":
                    if pause == MAX_SEARCH_PAUSES:
                        raise ProviderError("Claude chưa tra cứu xong trong giới hạn lượt này. Thử thu gọn yêu cầu nhé.")
                    self.request["messages"].append({"role": "assistant", "content": content})
                    continue
                if message.stop_reason == "max_tokens":
                    yield SimpleNamespace(type="response.incomplete", response=SimpleNamespace(
                        incomplete_details=None, usage=message.usage.model_copy(update={**usage, "input_tokens_details": {
                            "cached_tokens": cache_read, "cache_write_tokens": cache_write}})))
                    return
                if message.stop_reason not in {"end_turn", "tool_use", "refusal"}:
                    raise ProviderError("Claude chưa hoàn tất lượt này. Thử lại nhé.")
                if not any(item.get("type") in {"message", "function_call"} for item in output):
                    raise ProviderError("Claude chưa trả nội dung câu trả lời. Thử mức suy nghĩ thấp hơn nhé.")
                # Usage của SDK giữ dạng model để phần chat và Agent đọc cùng một cách.
                # Token đọc từ cache báo theo dạng của Responses (input_tokens_details.cached_tokens), để log
                # model_usage, ops.report và trang Quản trị tính giá Claude như OpenAI. Token ghi cache (Anthropic tính
                # 1,25 lần giá đầu vào) đi kèm riêng để trang Quản trị cộng phần phụ phí đó.
                final_usage = message.usage.model_copy(update={**usage, "input_tokens_details": {
                    "cached_tokens": cache_read, "cache_write_tokens": cache_write}})
                yield SimpleNamespace(type="response.completed",
                    response=SimpleNamespace(status="completed", output=output, usage=final_usage))
                return
        except ProviderError:
            raise
        except (APIError, ValueError, AssertionError) as err:
            raise _failure(err) from err
        finally:
            await self.close()


class ClaudeProvider(ResponsesProvider):
    supported_efforts = CLAUDE_EFFORTS
    name = "anthropic"
    service = "Anthropic"
    # Tài liệu "Mid-conversation system messages": Haiku 5.5 nhận tin vai system trong messages, ngay sau một lượt user,
    # không cần header beta; phần đứng trước giữ nguyên nên cache và chữ ký suy nghĩ còn dùng được.
    runtime_role = "system"
    thinking_summary = "titles"

    def __init__(self, slug: str, label: str):
        self.model = slug
        self.max_output_tokens = config.ANTHROPIC_MAX_OUTPUT_TOKENS
        self._client = ClaudeClient(web_fetch=True)

    async def _prepare(self):
        if not config.ANTHROPIC_API_KEY:
            raise ProviderError("Máy chủ Peto chưa có khóa Claude. Chọn Peto để tiếp tục nhé.")
