"""Tên hội thoại là câu tóm tắt do AI đặt, không phải tin nhắn đầu bị cắt."""

from __future__ import annotations

import asyncio

import pytest

from features.chat import titles
from conftest import read_events


async def _send(client, message: str, conversation_id: str = "") -> tuple[str, list[dict]]:
    body = {"message": message}
    if conversation_id:
        body["conversation_id"] = conversation_id
    events = await read_events(await client.post("/api/chat", json=body))
    meta = next(event for event in events if event["type"] == "meta")
    return meta["conversation_id"], events


async def _title(client, conversation_id: str) -> str:
    body = (await client.get("/api/conversations")).json()
    return next(item["title"] for item in body["conversations"] if item["id"] == conversation_id)


async def test_ten_la_tom_tat_chu_khong_phai_tin_nhan_dau(client):
    conversation_id, _ = await _send(client, "asyncio trong python là gì vậy ad")
    # Nhà cung cấp giả rút còn sáu từ đầu và viết hoa chữ cái đầu.
    assert await _title(client, conversation_id) == "Asyncio trong python là gì vậy"


async def test_khong_doi_ten_o_luot_sau(client):
    conversation_id, _ = await _send(client, "chào Peto")
    before = await _title(client, conversation_id)
    await _send(client, "kể chuyện gì vui đi", conversation_id)
    assert await _title(client, conversation_id) == before


async def test_dat_ten_hong_thi_giu_ten_cat_tam(client, monkeypatch):
    async def vo(*args, **kwargs):
        raise RuntimeError("nhà cung cấp chết giữa chừng")

    monkeypatch.setattr(titles, "suggest_title", vo)
    conversation_id, events = await _send(client, "một câu hỏi rất dài dòng về cuộc đời")
    assert events[-1]["type"] == "done"
    assert await _title(client, conversation_id) == "một câu hỏi rất dài dòng về cuộc đời"


async def test_dat_ten_cham_thi_khong_giu_luot_chat(client, monkeypatch):
    """Lượt đặt tên treo thì vẫn phải trả lời xong và giữ tên cắt tạm."""

    async def cham(*args, **kwargs):
        await asyncio.sleep(30)
        return "Không bao giờ tới đây"

    monkeypatch.setattr(titles, "suggest_title", cham)
    monkeypatch.setattr(titles, "GENERATE_TIMEOUT", 0.1)
    conversation_id, events = await _send(client, "hỏi nhanh thôi")
    assert events[-1]["type"] == "done"
    assert await _title(client, conversation_id) == "hỏi nhanh thôi"


@pytest.mark.parametrize("raw, expected", [
    ('"Học Python cơ bản"', "Học Python cơ bản"),
    ("Tiêu đề: Học Python cơ bản", "Học Python cơ bản"),
    ("Học Python cơ bản.", "Học Python cơ bản"),
    ("  Học   Python\ncơ bản  ", "Học Python cơ bản"),
    ("**Học Python**", "Học Python"),
])
def test_lam_gon_ten(raw, expected):
    assert titles.clean_title(raw) == expected


def test_ten_dai_bi_cat_gon():
    title = titles.clean_title("Cách dùng " + "package manager " * 10)
    assert len(title) <= titles.MAX_TITLE_CHARS
    assert title.endswith("…")


async def test_retry_uses_first_exchange_then_locks(client, monkeypatch):
    contexts = []
    async def suggest(*args, **kwargs):
        contexts.append(kwargs['context'])
        return '' if len(contexts) == 1 else 'Giải thích registry .shop'
    monkeypatch.setattr(titles, 'suggest_title', suggest)
    cid, _ = await _send(client, 'registry shop là gì')
    assert [m.role for m in contexts[0]] == ['user', 'assistant']
    await _send(client, 'ý tôi là tên miền .shop', cid)
    assert len(contexts[1]) == 4
    assert contexts[1][0].content == 'registry shop là gì'
    await _send(client, 'giờ nói chuyện khác', cid)
    assert len(contexts) == 2
    assert await _title(client, cid) == 'Giải thích registry .shop'


async def test_title_failure_retries_at_most_three_times(client, monkeypatch):
    calls = []
    async def suggest(*args, **kwargs):
        calls.append(1)
        return ''
    monkeypatch.setattr(titles, 'suggest_title', suggest)
    cid, _ = await _send(client, 'hỏi một việc')
    for _ in range(4):
        await _send(client, 'hỏi thêm', cid)
    assert len(calls) == 3


async def test_title_provider_has_no_tools(monkeypatch):
    from ai import ChatMessage
    from test_clock_tools import FakeStream, done, fake_provider
    provider, requests = fake_provider(monkeypatch, [FakeStream([done()])])
    _ = [chunk async for chunk in provider.stream(
        system_prompt='Title', messages=[ChatMessage('user', 'Title please')],
        web_search='off', tools_enabled=False,
    )]
    assert requests[0]['tools'] == []
    assert requests[0]['max_output_tokens'] <= 1024


async def test_manual_title_wins_over_pending_generation(client, monkeypatch):
    import storage as db
    from storage import connection as db_connection
    async def manual(*args, **kwargs):
        async with db_connection.connect() as connection:
            owner, cid = await (await connection.execute("SELECT owner, id FROM conversations WHERE title_state='pending' LIMIT 1")).fetchone()
        await db.set_title(owner, cid, 'Tên tôi chọn')
        return 'Tên tự sinh'
    monkeypatch.setattr(titles, 'suggest_title', manual)
    cid, _ = await _send(client, 'đặt tên')
    assert await _title(client, cid) == 'Tên tôi chọn'


PNG = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


async def _send_image(client) -> str:
    events = await read_events(await client.post("/api/chat", json={"message": "", "attachments": [
        {"name": "image.png", "mime": "image/png", "data": PNG}]}))
    assert events[-1]["type"] == "done"
    return next(event for event in events if event["type"] == "meta")["conversation_id"]


async def test_chi_gui_anh_van_dat_ten_theo_cau_tra_loi(client, monkeypatch):
    """Tin đầu không có chữ từng làm bước đặt tên bị bỏ qua, cuộc trò chuyện giữ mãi tên "Ảnh: image.png"."""
    from ai.mock import MockProvider
    calls = []
    original = MockProvider.stream

    async def stream(self, *, system_prompt, messages, **kwargs):
        if titles.TITLE_MARKER in system_prompt:
            calls.append(messages)
            yield "SVI và định tuyến giữa các VLAN"
            return
        async for chunk in original(self, system_prompt=system_prompt, messages=messages, **kwargs):
            yield chunk

    monkeypatch.setattr(MockProvider, "stream", stream)
    conversation_id = await _send_image(client)
    assert await _title(client, conversation_id) == "SVI và định tuyến giữa các VLAN"
    assert [message.role for message in calls[0]] == ["user", "assistant"]
    assert calls[0][0].content == "[Only attachments, no text: image.png]"
    assert calls[0][1].content.strip()


async def test_chi_gui_anh_ma_dat_ten_hong_thi_giu_ten_tep(client, monkeypatch):
    async def hong(*args, **kwargs):
        return ""

    monkeypatch.setattr(titles, "suggest_title", hong)
    assert await _title(client, await _send_image(client)) == "Ảnh: image.png"
