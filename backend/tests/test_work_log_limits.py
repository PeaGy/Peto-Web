"""Giới hạn chữ suy nghĩ của khối "Đang làm": đủ dài cho lượt nghĩ lâu, và không bao giờ cụt giữa một ý."""
import json

import pytest

from features.chat import work_log
from features.chat.work_log import WorkLog, _whole_thoughts


def events(text: str) -> list[dict]:
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith('data: ')]


def test_long_thinking_is_kept_whole():
    log = WorkLog()
    ideas = [f'Đang xét phương án số {index}. ' + 'Chi tiết của phương án này. ' * 6 for index in range(60)]
    text = '\n\n'.join(ideas)
    assert 4_000 < len(text) < work_log.MAX_SUMMARY_CHARS
    for start in range(0, len(text), 37):
        log.thinking(text[start:start + 37])
    assert log.steps[-1].summary == text


def test_full_step_drops_the_unfinished_thought_and_tells_the_browser(monkeypatch):
    monkeypatch.setattr(work_log, 'MAX_SUMMARY_CHARS', 60)
    log = WorkLog()
    log.thinking('Đang chọn màu cho trang.\n\n')
    last = events(log.thinking('Đã chọn font Fraunces cho tiêu đề và Inter cho phần còn lại.'))
    assert last[-1]['type'] == 'step' and last[-1]['step']['summary'] == 'Đang chọn màu cho trang.'
    # Chữ đến sau không được nối vào, và không gửi thêm sự kiện nào.
    assert log.thinking('\n\nĐang viết phần cuối.') == ''
    assert log.steps[-1].summary == 'Đang chọn màu cho trang.'


def test_turn_limit_leaves_later_steps_without_text(monkeypatch):
    monkeypatch.setattr(work_log, 'MAX_TOTAL_SUMMARY', 24)
    log = WorkLog()
    log.thinking('Đang chọn màu cho trang.')
    log.text()
    log.thinking('Đang viết phần cuối.')
    assert [step.summary for step in log.steps] == ['Đang chọn màu cho trang.', '']


@pytest.mark.parametrize('text, kept', [
    ('Ý một.\nÝ hai đang v', 'Ý một.'),
    ('Ý một.\n\n', 'Ý một.'),
    ('Câu đầu đã xong. Câu sau đang v', 'Câu đầu đã xong.'),
    ('Một câu rất dài chưa có dấu', 'Một câu rất dài chưa có d…'),
])
def test_whole_thoughts(text, kept):
    assert _whole_thoughts(text) == kept
