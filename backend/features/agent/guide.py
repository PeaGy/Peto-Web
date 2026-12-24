"""Hướng dẫn Peto Agent (app và lệnh peto) cho chat web. Danh mục lệnh lấy từ bài /docs/lenh-agent/."""
import re
import unicodedata

COMMANDS_ARTICLE = 'lenh-agent'


def _fold(text):
    return ''.join(c for c in unicodedata.normalize('NFD', text.lower().replace('đ', 'd'))
                   if unicodedata.category(c) != 'Mn')


def _commands() -> str:
    """Các dòng "- `/lệnh`: …" của bài về lệnh, để chat và trang docs không bao giờ nói khác nhau."""
    from features.docs import api as docs_api      # docs nằm trên Agent, nên chỉ nạp khi cần
    page = next((page for page in docs_api.pages() if page['slug'] == COMMANDS_ARTICLE), None)
    return '\n'.join(line for line in (page['body'] if page else '').splitlines() if line.startswith('- `/'))


def build_agent_guide(*, install_command: str, question: str = '') -> str:
    """Hướng dẫn Peto Agent cho chat web, chỉ khi vài tin gần đây nói tới Agent/CLI hay một lệnh `peto …`: không chèn cả hướng dẫn CLI
    vào câu hỏi không liên quan. Danh mục lệnh thật giữ nguyên ngôn ngữ của nó."""
    folded = _fold(question[-12000:])
    # "peto" đứng một mình không tính (G1.1b, 13/11/2026): người dùng hay gọi tên trợ lý ("mấy giờ rồi peto?"), và mỗi
    # lần chữ đó vào hay ra khỏi cửa sổ ba tin, hướng dẫn này bật tắt. Chỉ tính khi đi với một lệnh CLI có thật.
    # "agents", "desktop" và "ứng dụng/app máy tính" (1/12/2026): người dùng hỏi "peto agents app" mà hướng dẫn không bật.
    if not re.search(r'(?<!\w)(agents?|cli|harness|desktop|(?:ung dung|app) (?:may tinh|desktop)|peto-(?:moi|cu)'
                     r'|peto\s+(?:login|logout|status|update|engine|--version|--resume)'
                     r'|/skills?|/mcp|/models?|/connect|/effort|/permissions?|/compact|/resume|/usage|/undo|/doctor)'
                     r'(?!\w)', folded):
        return ''
    install = install_command or 'irm https://<địa chỉ Peto>/install.ps1 | iex'
    site = re.search(r'https://[^/\s]+', install_command or '')
    site = site.group(0) if site else 'https://<địa chỉ Peto>'
    blocks = [
        '## Peto Agent reference',
        'Peto Agent comes in two forms that share sessions, settings, the Peto account and its usage limits. Point people '
        f'who ask for an app, an installer or a .exe to the desktop app first: {site}/download/',
        'Desktop app: Windows 10/11 64-bit installer (.exe) from that page; no Python or terminal needed. Open it, click '
        '“Sign in”, then approve with “Cho phép” on Peto Web. The preview build is not code-signed, so SmartScreen may show '
        '“Windows protected your PC”: “More info” → “Run anyway”. Models: Peto, Luna or Haiku through the Peto account; '
        'own API keys are optional (Settings → Models). Permission modes: Read Only or Workspace Write; broader actions ask '
        'first. It updates itself (a notice bottom left); builds installed before 2026-11-07 need the new installer once. '
        'No macOS build yet.',
        'CLI: the `peto` command in a Windows terminal, 1.0 or later. Web chat can explain Agent but cannot run commands or '
        'access the computer. CLI slash commands do not execute in web chat. Use only documented commands; link '
        '/docs/lenh-agent/ for details.',
        f'CLI needs Windows 10/11 64-bit (not ARM); no Python, Node or admin rights. Install in PowerShell: `{install}` (the '
        'first install downloads about 150 MB). Replace a placeholder with the current site HTTPS URL, never guess a domain. '
        'Update with `/update` in peto or `peto update`; it announces new versions. Check with `peto --version`. For “is not '
        'recognized”, close the terminal app fully and reopen it for PATH.',
        'Run `peto` in the project folder. Sign-in happens inside: Enter opens the browser, then “Cho phép”; `/login` and '
        '`/logout` later (shared with the app). There is no `peto login` in 1.0. `/` lists commands; Esc twice stops work; '
        'Alt+V pastes an image; `@` mentions a file. `/doctor` checks the account, terminal, engine, git and MCP.',
        'Usage: there is no daily step count any more (removed 2026-12-11). Agent shares the account\'s usage limits with '
        'Chat, Companion and Imagine: a 5-hour session and a week, shown as percentages with reset times. Larger models '
        'and higher effort use more of them. Use /usage, the desktop app\'s Settings → Account or Cài đặt → Mức dùng on Peto '
        'Web for the actual numbers; do not infer account rights or remaining usage.',
        'Own API keys: `/connect` in peto, then `/model`. They skip Peto usage and the Peto server, are billed by that '
        'provider and stay on the user\'s machine; never ask the user to paste a key or token into web chat.',
        'Permissions: `/permission` picks read only, inside the project (default) or full access. Writes are limited to the '
        'project, reading is not. Peto asks before opening files such as .env. Content it reads may reach the AI service; '
        'history is local.',
        'Old CLI: before 1.0 (December 2026) `peto` was a Python program. Installing 1.0 renames it to `peto-cu`; its '
        'conversations stay there and do not appear in the new `peto`. It keeps working at least until the end of March 2027 '
        'and still has what 1.0 lacks: signing in with a ChatGPT plan (`peto-cu connect chatgpt`) and Peto\'s own browser. '
        'Details: /docs/peto-cu/.',
        'CLI commands (reference data):\n' + _commands(),
    ]
    return '\n'.join(blocks)
