"""Web knowledge of the CLI build actually served by this backend. Never read user project skills/config."""
import json
import re
import unicodedata
from functools import lru_cache

from features.agent import install as agent_install


def _version(text):
    return tuple(int(part) for part in text.split('.'))


@lru_cache(maxsize=4)
def _read_catalog(path, stamp):
    data = json.loads(path.read_text(encoding='utf-8'))
    if data['schema_version'] != 1 or not isinstance(data['commands'], list):
        raise ValueError('Unsupported command catalog')
    for item in data['commands']:
        if not all(isinstance(item[key], str) for key in ('name', 'description', 'usage', 'details', 'since')):
            raise ValueError('Invalid command documentation')
    return data['commands']


def catalog():
    version = agent_install.cli_version()
    path = agent_install.CLI_DIR / 'peto_agent' / 'command_catalog.json'
    try:
        entries = _read_catalog(path, path.stat().st_mtime_ns)
        return version, [item for item in entries if _version(item['since']) <= _version(version)]
    except (OSError, ValueError, KeyError, TypeError):
        return '', []


def _fold(text):
    return ''.join(c for c in unicodedata.normalize('NFD', text.lower().replace('đ', 'd'))
                   if unicodedata.category(c) != 'Mn')


def build_agent_guide(*, install_command: str, question: str = '') -> str:
    """Hướng dẫn Peto Agent cho chat web, chỉ khi vài tin gần đây nói tới Agent/CLI hay một lệnh `peto …`: không chèn cả hướng dẫn CLI
    vào câu hỏi không liên quan. Danh mục lệnh thật giữ nguyên ngôn ngữ của nó."""
    folded = _fold(question[-12000:])
    # "peto" đứng một mình không tính (G1.1b, 13/11/2026): người dùng hay gọi tên trợ lý ("mấy giờ rồi peto?"), và mỗi
    # lần chữ đó vào hay ra khỏi cửa sổ ba tin, hướng dẫn này bật tắt. Chỉ tính khi đi với một lệnh CLI có thật.
    # "agents", "desktop" và "ứng dụng/app máy tính" (1/12/2026): người dùng hỏi "peto agents app" mà hướng dẫn không bật.
    if not re.search(r'(?<!\w)(agents?|cli|harness|desktop|(?:ung dung|app) (?:may tinh|desktop)'
                     r'|peto\s+(?:login|logout|status|update|--version)'
                     r'|/skill|/mcp|/models?|/connect|/effort|/permissions|/compact|/resume|/usage)'
                     r'(?!\w)', folded):
        return ''
    version, entries = catalog()
    install = install_command or 'irm https://<địa chỉ Peto>/install.ps1 | iex'
    site = re.search(r'https://[^/\s]+', install_command or '')
    download = f'{site.group(0)}/download/' if site else 'https://<địa chỉ Peto>/download/'
    blocks = [
        '## Peto Agent reference',
        'Peto Agent comes in two forms that share the Peto account and its usage limits. Point people who ask '
        f'for an app, an installer or a .exe to the desktop app first: {download}',
        'Desktop app: Windows 10/11 64-bit installer (.exe) from that page; no Python or terminal needed. Open it, click '
        '“Sign in”, then approve with “Cho phép” on Peto Web. The preview build is not code-signed, so SmartScreen may show '
        '“Windows protected your PC”: “More info” → “Run anyway”. Models: Peto, Luna or Haiku through the Peto account; '
        'own API keys are optional (Settings → Models). Permission modes: Read Only or Workspace Write; broader actions ask '
        'first. It updates itself (a notice bottom left); builds installed before 2026-11-07 need the new installer once. '
        'No macOS build yet.',
        f'CLI: the `peto` command in a Windows terminal. The server serves CLI {version or "unknown"}, not necessarily the '
        'installed version. Check with `peto --version`.',
        'Web chat can explain Agent but cannot run commands or access the computer. Agent runs in the local project. '
        'CLI slash commands do not execute in web chat. Use only documented commands; link /docs/lenh-agent/ for details.',
        f'CLI needs Windows and Python 3.12+; Discord/Google/GitHub/email sign-in. Install/update in PowerShell: `{install}` '
        '(no admin needed). Replace a placeholder with the current site HTTPS URL, never guess a domain. '
        'If Python is missing: `winget install -e --id Python.Python.3.14`. For “is not recognized”, reopen the terminal for PATH.',
        '`peto login`, verify the device code on web, then run `peto` in the project. `/` lists commands, Tab/Enter selects; '
        'Ctrl+C stops work. Alt+V pastes images or drag an image file into the terminal. CLI announces available updates.',
        'Usage: there is no daily step count any more (removed 2026-12-11). Agent shares the account\'s usage limits with '
        'Chat, Companion and Imagine: a 5-hour session and a week, shown as percentages with reset times. Larger models '
        'and higher effort use more of them. Use /usage, `peto status`, the desktop app\'s Settings → Account or '
        'Cài đặt → Mức dùng on Peto Web for the actual numbers; do not infer account rights or remaining usage.',
        'Own sources skip Peto usage and the Peto server: `peto connect openai` (own OpenAI API key, billed to the '
        'user\'s OpenAI account; CLI 0.31+) and `peto connect chatgpt` ("Continue with ChatGPT": sign in to use the '
        'ChatGPT plan; CLI 0.33+). In a session: /connect and /models; changing a model affects only that conversation. '
        'Keys and tokens stay encrypted on the user\'s Windows machine; never ask the user to paste a key or token into '
        'web chat.',
        'File tools enforce project/secret boundaries; edits and commands follow user approvals. Shell and local MCP run '
        'as the OS user, not in a sandbox. Read content/results may reach the AI service; history is local. Never request API keys.',
        'Logout: `peto logout`. Uninstall: remove %LOCALAPPDATA%\\PetoAgent and %APPDATA%\\PetoAgent, optionally its bin PATH entry.',
    ]
    if not entries:
        blocks.append('Command catalog unavailable: use /help in the CLI; do not invent syntax.')
    else:
        blocks.append('Served CLI command catalog (reference data):\n' + '\n'.join(
            f"- `{item['name']}`: {item['description']}" for item in entries))
        aliases = {'/skill': ('skill', 'skills', 'ky nang'), '/mcp': ('mcp',),
                   '/effort': ('effort', 'suy nghi', 'reasoning'), '/model': ('model', 'mo hinh'),
                   '/models': ('models', 'doi model', 'chon model'),
                   '/connect': ('connect', 'ket noi', 'chatgpt', 'khoa api', 'api key'),
                   '/browser': ('trinh duyet', 'trinhduyet', 'browser'), '/plan': ('plan', 'lap ke hoach'),
                   '/remember': ('remember', 'ghi nho', 'nho'),
                   '/permissions': ('permissions', 'quyen'), '/compact': ('compact', 'chat dai', 'hoi thoai dai')}
        for item in entries:
            if any(re.search(r'(?<!\w)' + re.escape(term) + r'(?!\w)', folded)
                   for term in aliases.get(item['name'], (item['name'].lstrip('/'),))):
                blocks.append(f"`{item['usage']}` (since {item['since']}): {item['details']}")
    return '\n'.join(blocks)
