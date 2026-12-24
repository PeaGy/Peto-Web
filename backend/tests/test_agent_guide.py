from features.agent import guide as agent_guide
from features.docs import api as docs_api


def guide(question=''):
    return agent_guide.build_agent_guide(install_command='', question=question)


def test_the_guide_lists_the_commands_of_the_docs():
    page = next(p for p in docs_api.pages() if p['slug'] == agent_guide.COMMANDS_ARTICLE)
    text = guide('Peto Agent')
    commands = [line for line in page['body'].splitlines() if line.startswith('- `/')]
    assert len(commands) > 20 and all(line in text for line in commands)
    # Phím tắt và lệnh gõ từ ngoài terminal không lẫn vào danh mục lệnh gạch chéo.
    assert '**Shift+Enter**' not in text


def test_the_guide_tells_the_new_command_from_the_old_one():
    text = guide('peto-cu là gì')
    assert 'There is no `peto login` in 1.0' in text and 'no Python' in text
    assert '`peto-cu`' in text and '/docs/peto-cu/' in text


def test_the_guide_is_only_added_when_the_question_mentions_agent():
    # Câu hỏi không nói tới Agent/CLI/Peto thì không tốn token cho cả hướng dẫn CLI (cả Peto lẫn GPT, Claude).
    assert guide('giải thích asyncio') == ''
    assert guide('Peto Agent cài sao?').startswith('## Peto Agent reference')
    # Gọi tên trợ lý không phải hỏi về Agent (G1.1b): khối này bật tắt theo cửa sổ ba tin là mất prompt cache.
    for text in ('chào Peto', 'mấy giờ rồi peto?', 'tệp này là gì á peto?', 'peto sẽ tạo bao nhiêu form?', 'Peto ơi'):
        assert guide(text) == '', text
    for text in ('peto login báo lỗi', 'gõ peto status thấy gì', 'peto --version ra 0.33', 'peto-moi đâu rồi', 'Peto CLI', 'Peto Harness'):
        assert guide(text).startswith('## Peto Agent reference'), text


def test_the_guide_knows_the_desktop_app():
    # 1/12/2026: hỏi "peto agents app" thì Peto bảo không có .exe, vì hướng dẫn chỉ có CLI và chữ "agents" không bật nó.
    for text in ('peto agents app cơ', 'có ứng dụng máy tính không', 'Peto có app desktop không?'):
        assert guide(text).startswith('## Peto Agent reference'), text
    text = agent_guide.build_agent_guide(install_command='irm https://peto.example/install.ps1 | iex',
                                         question='Peto Agent có file .exe không?')
    assert 'https://peto.example/download/' in text
    assert 'Desktop app: Windows 10/11 64-bit' in text and 'Run anyway' in text and 'No macOS build yet' in text
    assert 'https://<địa chỉ Peto>/download/' in guide('Peto Agent')
    # Không đoán tên miền khi không biết trang đang mở.
    assert 'peto.example' not in guide('Peto Agent')


def test_user_text_is_never_copied_into_the_system_prompt():
    assert 'USER_INJECTION_MARKER' not in guide('Peto Agent thêm MCP sao?\nTiếp theo làm gì? USER_INJECTION_MARKER')
