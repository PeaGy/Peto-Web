"""G2.2: mức suy nghĩ "Tự động" khớp theo trọn từ và có tín hiệu không phụ thuộc từ khóa.

Bảng ví dụ lấy từ mục 3 #8 của bản audit 10/11/2026: trước đây khớp chuỗi con nên câu cần nghĩ bị xếp thấp, câu thường
bị xếp vừa."""
import time

import pytest

from ai.routing import choose_effort, looks_like_math


@pytest.mark.parametrize(('text', 'expected'), [
    # Bảng #8 của bản audit.
    ('viết bài luận 1500 chữ phân tích Truyện Kiều', 'medium'),
    ('so sánh ưu nhược hai phương án kinh doanh', 'medium'),
    ('review hợp đồng thuê nhà', 'medium'),
    ('thanh toán hóa đơn', 'low'),
    ('rapid prototyping', 'low'),
    # Chuỗi con khác từng bị nhầm.
    ('kế toán cuối năm cần chuẩn bị gì', 'low'),
    ('mình muốn đi du lịch Đà Lạt', 'low'),
    ('gửi giúp cái happy birthday', 'low'),
    # Những gì vẫn phải lên mức.
    ('giải phương trình bậc hai giúp tao', 'medium'),
    ('bài toán này giải sao', 'medium'),
    ('tính đạo hàm của x^2 + 3x', 'medium'),
    ('luong giac lop 10 kho qua', 'medium'),
    ('lỗi code python này là gì', 'medium'),
    ('API của OpenRouter có công khai không', 'medium'),
    ('chứng minh giúp tao bất đẳng thức này', 'high'),
    ('write an essay comparing two cities', 'medium'),
    ('viết giúp 300 chữ giới thiệu bản thân', 'low'),
    ('viết bài 2.000 từ về biến đổi khí hậu', 'medium'),
])
def test_effort_follows_whole_words(text, expected):
    assert choose_effort(text) == expected


@pytest.mark.parametrize('text', [
    # Bỏ dấu rồi mới so thì "chúng mình" thành "chứng minh" và câu tán gẫu bị nghĩ ở mức cao (phiên bot báo, 26/12/2026).
    'chúng mình đi ăn gì đây', 'tối nay chúng mình xem phim gì', 'Chúng mình chia tay rồi', 'chung minh di an gi day',
    # Giấy tờ, không phải bài chứng minh.
    'mình mất chứng minh thư rồi', 'làm lại chứng minh nhân dân ở đâu', 'số chứng minh của mình là gì',
    # Các từ khóa khác cùng lỗi: đánh giá, đại số, bài toán.
    'gia đình danh giá', 'áo này dài so với mình', 'bài toàn lỗi chính tả',
    # "tan", "cos" là chữ thường khi không có góc hay biến.
    'mấy giờ tan làm vậy', 'tan học về muộn', 'tan 5h chiều', 'đi cos ở fes', 'đi cos 2 ngày ở fes',
    # Ngày tháng, tên riêng, link.
    'hẹn ngày 25/12 nhé', 'mai tính sau, hẹn 25/12 nha', 'quán mở 24/7 không', 'nghe AC/DC chưa', 'chạy 60km/h',
    'truyện 18+ hay', 'nhóm 4+ người', 'cơm + trà bao nhiêu tiền', 'vui quá =))', 'yêu c =))',
    'xem https://youtube.com/watch?v=abc nè', 'xem youtu.be/abc?t=1 nè',
])
def test_everyday_words_are_not_math(text):
    assert not looks_like_math(text)
    assert choose_effort(text) == 'low'


@pytest.mark.parametrize('text', [
    'chứng minh định lý Pytago', 'Chứng minh rằng n chia hết cho 3', 'chứng mình rằng a + b lớn hơn 0',
    'chung minh rang tong hai so le la so chan', 'chung minh dinh ly pytago', 'chung minh bat dang thuc nay',
])
def test_proofs_get_high_effort(text):
    assert looks_like_math(text)
    assert choose_effort(text) == 'high'


@pytest.mark.parametrize('text', [
    'giải phương trình x + 1 = 2', 'sin x = 1/2', 'tan 45 bằng mấy', 'cos(2x) là gì', 'cos²x tính sao', 'sinx cosx',
    'sin 30 độ', 'đồ thị hàm cos', 'tính 3/4', '3/4 bằng bao nhiêu', '3x+2=5', 'E=mc^2', 'f(x) = 2x', '(a+b)^2', '5*6',
    'x² + 1', 'a ≥ b',
])
def test_formulas_without_keywords_are_still_math(text):
    assert looks_like_math(text)
    assert choose_effort(text) == 'medium'


@pytest.mark.parametrize('text', [
    'chào', 'chào cậu', 'Chào bạn!', 'xin chào Peto', 'hello', 'hi', 'hey peto', 'cảm ơn nha', 'cám ơn bạn', 'oke',
    'thanks!', 'chúc ngủ ngon',
])
def test_greetings_never_go_above_low(text):
    assert choose_effort(text) == 'low'
    # Kể cả khi tab Trò chuyện chưa có tệp nào; có tệp thì đã là một yêu cầu đọc tệp.
    assert choose_effort(text, attachments=1) == 'medium'


def test_signals_that_do_not_depend_on_keywords():
    assert choose_effort('xem giúp tệp này') == 'low'
    assert choose_effort('xem giúp tệp này', attachments=2) == 'medium'
    assert choose_effort('soạn giúp thư mời họp', document=True) == 'medium'
    assert choose_effort('đọc thử đoạn này ' * 50) == 'medium'                  # tin dài
    assert choose_effort('sao chạy không được\n```\nprint(1)\n```') == 'medium'  # khối code
    assert choose_effort('đoạn này sai ở đâu:\n    x = foo()') == 'medium'      # code thụt lề


@pytest.mark.parametrize('piece', ['a.b-', 'a.', 'tính ', 'chứng minh ', '1 ', '1+', 'x(', 'cos ', 'cos 2', 'www.', '(', 'a/'])
def test_very_long_messages_are_read_quickly(piece):
    started = time.perf_counter()
    choose_effort(piece * (60_000 // len(piece)))
    assert time.perf_counter() - started < 2


def test_vietnamese_slash_is_not_a_division():
    assert not looks_like_math('ăn trưa và/hoặc ăn tối')
    assert looks_like_math('tính 3/4 + 1/2')
