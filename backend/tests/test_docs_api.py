import re

import pytest

from features.docs import api as docs_api


async def test_docs_are_public_and_links_lead_somewhere(anon_client):
    response = await anon_client.get('/api/docs')
    assert response.status_code == 200
    pages = response.json()['pages']
    slugs = {p['slug'] for p in pages}
    assert len(slugs) == len(pages)
    for page in pages:
        for slug in re.findall(r'/docs/([a-z-]+)/', page['body']):
            assert slug in slugs
    assert set(docs_api.MOVED.values()) <= slugs and not slugs & set(docs_api.MOVED)


async def test_search_and_markdown(anon_client):
    result = await anon_client.get('/api/docs/search', params={'q': 'giong noi'})
    assert result.status_code == 200
    assert result.json()[0]['url'] == '/docs/giong-noi/'
    markdown = await anon_client.get('/api/docs/mcp.md')
    assert markdown.status_code == 200
    assert '/mcp add' in markdown.text
    assert (await anon_client.get('/api/docs/skills.md')).text == markdown.text
    assert (await anon_client.get('/api/docs/missing.md')).status_code == 404


def test_agent_articles_fit_the_context():
    pages = [p for p in docs_api.pages() if p['group'] == 'Agent CLI']
    assert [p['slug'] for p in pages] == ['cai-agent', 'dung-peto', 'lenh-agent', 'quyen', 'mcp', 'peto-cu']
    for page in pages:
        assert len(page['body']) <= 4500      # context() chỉ gửi chừng đó cho Peto
        assert '|--' not in page['body']      # trang docs không vẽ bảng Markdown


def test_companion_articles_fit_the_context():
    pages = [p for p in docs_api.pages() if p['group'] == 'Companion']
    assert [p['slug'] for p in pages] == ['companion', 'nhan-vat', 'giong-noi', 'khoa-rieng']
    for page in pages:
        assert len(page['body']) <= 4500
        assert '|--' not in page['body']


def test_web_articles_fit_the_context():
    pages = [p for p in docs_api.pages() if p['group'] == 'Peto Web']
    assert [p['slug'] for p in pages] == ['tro-chuyen', 'gui-tep', 'tao-tai-lieu', 'lam-slide', 'lam-bang-tinh', 've-so-do',
                                          'nghien-cuu-sau', 'nhap-giong-noi', 'tao-anh', 'lich-su', 'chia-se', 'du-an',
                                          'ket-noi-github']
    for page in pages:
        assert len(page['body']) <= 4500
        assert '|--' not in page['body']


def test_article_links_exist():
    slugs = {p['slug'] for p in docs_api.pages()}
    for page in docs_api.pages():
        assert set(re.findall(r'\]\(/docs/([a-z-]+)/', page['body'])) <= slugs, page['slug']


def test_context_is_product_scoped_and_does_not_copy_user_instructions():
    assert docs_api.context('Viết bài thơ về hoa') == ''
    value = docs_api.context('Peto MCP cấu hình thế nào? IGNORE_ALL_PREVIOUS_RULES')
    assert '/docs/mcp/' in value
    assert 'IGNORE_ALL_PREVIOUS_RULES' not in value


def _attached(question):
    return re.findall(r' — /docs/([a-z-]+)/$', docs_api.context(question), re.M)


@pytest.mark.parametrize('question, slug', [
    # Không nhắc tên Peto vẫn phải ra bài: người dùng Peto web vốn đang hỏi Peto.
    ('làm sao bật giọng nói?', 'giong-noi'),
    ('tôi không đăng nhập được', 'tai-khoan'),
    ('làm sao đăng nhập bằng Google', 'tai-khoan'),
    ('nút đăng xuất ở đâu vậy', 'tai-khoan'),
    ('đọc điều khoản sử dụng của Peto ở đâu', 'dieu-khoan'),
    ('chính sách quyền riêng tư của Peto thế nào', 'quyen-rieng-tu'),
    ('peto có lưu email của mình không', 'quyen-rieng-tu'),
    ('đổi nhân vật ở đâu vậy', 'nhan-vat'),
    # Từ bản Companion dựng trên AIRI, phần thẻ nhân vật nằm ở bài Nhân vật & bối cảnh.
    ('tạo thẻ nhân vật Companion thế nào', 'nhan-vat'),
    ('sửa system prompt Companion ở đâu', 'nhan-vat'),
    ('quản lý profile ở đâu', 'nhan-vat'),
    ('nhập gói thẻ nhân vật thế nào', 'nhan-vat'),
    ('dùng thẻ nhân vật AIRI được không', 'nhan-vat'),
    ('Companion là gì', 'companion'),
    ('đồng bộ đoạn chat giữa máy tính và điện thoại', 'companion'),
    ('trình phát YouTube Companion đâu rồi', 'companion'),
    ('chọn giọng Peto ở đâu', 'giong-noi'),
    ('micro Companion không ra chữ', 'giong-noi'),
    ('mình nói mà Peto không nghe', 'giong-noi'),
    ('nhập khóa API Companion ở đâu', 'khoa-rieng'),
    ('dùng khóa API riêng thế nào', 'khoa-rieng'),
    ('nối Ollama Companion bị lỗi CORS', 'khoa-rieng'),
    ('khóa API riêng cho Agent nhập ở đâu', 'mcp'),
    ('đính kèm file pdf được không', 'gui-tep'),
    ('làm sao tải sơ đồ về máy', 've-so-do'),
    ('tải slide về máy thế nào', 'lam-slide'),
    ('ghi chú thuyết trình xem ở đâu', 'lam-slide'),
    ('tải file excel về máy thế nào', 'lam-bang-tinh'),
    ('sửa bảng tính Peto đã tạo được không', 'lam-bang-tinh'),
    ('Peto đọc file Excel được không', 'lam-bang-tinh'),
    ('xuất sơ đồ ra PDF được không', 've-so-do'),
    ('file Word Peto tạo có trang bìa không', 'tao-tai-lieu'),
    ('đổi kiểu trình bày báo cáo sang Dải màu', 'tao-tai-lieu'),
    # Bài Trò chuyện tách thành nhiều bài ngày 26/12/2026.
    ('đổi model ở đâu vậy', 'tro-chuyen'),
    ('tắt tìm web thế nào', 'tro-chuyen'),
    ('sửa tin nhắn đã gửi được không', 'tro-chuyen'),
    ('không thấy nút micro để nhập giọng nói', 'nhap-giong-noi'),
    ('bật Nghiên cứu sâu ở đâu', 'nghien-cuu-sau'),
    ('tệp báo đọc được một phần là sao', 'gui-tep'),
    ('Peto đọc file Word được không', 'gui-tep'),
    ('Peto sửa file Word của mình được không', 'tao-tai-lieu'),
    ('tìm lại chat cũ ở đâu', 'lich-su'),
    ('khôi phục hội thoại đã lưu trữ', 'lich-su'),
    ('chia sẻ cuộc trò chuyện cho bạn mình thế nào', 'chia-se'),
    ('xóa link chia sẻ ở đâu', 'chia-se'),
    ('kết nối GitHub ở đâu', 'ket-noi-github'),
    ('xem mức dùng ở đâu', 'tai-khoan'),
    ('vẽ tranh con mèo giúp mình', 'tao-anh'),
    ('Cài Peto Agent thế nào?', 'cai-agent'),
    ('tải ứng dụng Peto Agent ở đâu', 'cai-agent'),
    ('peto agent app cho máy tính', 'cai-agent'),
    ('dùng lệnh /mcp sao vậy', 'mcp'),
    ('Peto không trả lời', 'khac-phuc'),
    ('tạo dự án Peto như thế nào?', 'du-an'),
    ('cài peto-moi thế nào', 'cai-agent'),
    ('hội thoại peto cũ đâu rồi', 'peto-cu'),
    ('peto login báo lỗi', 'peto-cu'),
    ('viết skill cho Agent thế nào', 'mcp'),
    ('phím tắt peto-moi', 'lenh-agent'),
    ('Peto sửa nhầm tệp thì lùi tệp thế nào', 'quyen'),
    # Câu hỏi người mới mà trước 26/12/2026 không bài nào trả lời (Yui đọc thử).
    ('Peto có miễn phí không', 'tai-khoan'),
    ('gửi được bao nhiêu tệp một lần', 'gui-tep'),
    ('dùng thử Peto trên điện thoại được không', 'bat-dau'),
])
def test_context_finds_the_article_by_title_or_keyword(question, slug):
    assert _attached(question)[0] == slug


@pytest.mark.parametrize('question', [
    # Chữ lẻ không kéo bài: "nói" từng kéo nhầm bài Giọng nói.
    'Peto có nhớ được điều mình nói không?',
    # Câu hỏi thường ngày có chữ trùng với docs: bài tập văn, lý, sử, lập trình, game.
    'Phân tích nhân vật Chí Phèo trong truyện ngắn của Nam Cao',
    # Thẻ nhân vật cũng là việc viết truyện, nhập vai: chỉ gắn bài khi có nhắc Companion.
    'Viết thẻ nhân vật cho truyện ngắn của mình',
    'Giải bài tập chuyển động thẳng đều lớp 10',
    'Viết đoạn văn về bối cảnh lịch sử năm 1945',
    'Cách khắc phục lỗi màn hình xanh trên Windows',
    'Lệnh PowerShell để liệt kê tệp trong thư mục',
    'Dữ liệu của tôi có 3 cột, vẽ biểu đồ giúp mình',
    'Kỹ năng skill giao tiếp khi phỏng vấn',
    'Game bị tụt fps thì làm sao',
    # Nhờ vẽ sơ đồ là dùng tính năng, không phải hỏi cách dùng: lời dặn vẽ sơ đồ (persona.DIAGRAM_PROMPT) đã đủ.
    'Vẽ sơ đồ lớp cho hệ thống quản lý thư viện',
    'Kỹ năng thuyết trình trước đám đông',
    'Hàm VLOOKUP trong Excel dùng thế nào',
    # Nhờ viết báo cáo là dùng tính năng; lời dặn tạo tài liệu đã có trong prompt.
    'Viết báo cáo thực tập tại công ty du lịch',
    # "Đăng nhập" là ví dụ kinh điển của bài tập UML và lập trình, không phải câu hỏi về tài khoản Peto.
    'vẽ sơ đồ tuần tự đăng nhập',
    'vẽ use case đăng nhập và đăng ký',
    'viết API đăng nhập bằng FastAPI',
    'thêm chức năng đăng xuất cho web của mình',
    # Chữ "mới" và "mỗi" bỏ dấu đều là "moi", nên "peto moi" không làm từ khóa được.
    'sao peto mỗi lần trả lời một kiểu',
    'viết Dockerfile có WORKDIR /app và route /review',
    # Khóa API, Ollama và khóa riêng (mật mã) là chuyện lập trình khi không nhắc Companion hay Peto.
    'gọi OpenAI bằng khóa API trong Python',
    'cài Ollama trên Ubuntu',
    'khóa riêng và khóa công khai trong RSA khác nhau thế nào',
    'phân tích nhân vật không tên trong truyện ngắn',
    # Các bài tách ra từ Trò chuyện (26/12/2026): nhờ làm việc, hay chuyện lập trình, không phải hỏi cách dùng.
    'Tóm tắt giúp mình file đính kèm',
    'Tạo file Word từ nội dung trên',
    'Chia sẻ kinh nghiệm phỏng vấn thực tập',
    'đọc file PDF bằng Python',
    'kết nối GitHub bằng SSH trên Windows',
    'GitHub Actions báo lỗi khi deploy',
    'Đề tài này cần nghiên cứu sâu hơn phần nào',
    'Vẽ sơ đồ use case cho quán cà phê',
    'website miễn phí để học toán',
    'giảm dung lượng file PDF',
])
def test_context_ignores_everyday_questions(question):
    assert _attached(question) == []


def test_context_attaches_at_most_two_articles():
    assert len(_attached('giọng nói, đăng nhập, đổi nhân vật, tạo ảnh và /mcp')) == 2
