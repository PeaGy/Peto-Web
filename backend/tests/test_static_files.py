"""Kiểm thử phần phục vụ frontend đã build."""

from __future__ import annotations

import re
import struct

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from core import static_files

SITE_INDEX = (
    "<!doctype html><html><head><title>Peto</title></head>"
    "<body><div id=\"root\"></div><h1>Peto</h1></body></html>"
)
AVATAR = "https://cdn.discordapp.com/app-icons/1/abc.png?size=256"


@pytest.fixture(autouse=True)
def identity(monkeypatch):
    """Trang chủ hỏi avatar của bot để làm ảnh xem trước link.

    Trong test thì trả giá trị giả: conftest có đặt DISCORD_CLIENT_ID, để hàm
    thật chạy là nó gọi ra discord.com.
    """
    value: dict[str, str | None] = {"name": "Peto", "avatar_url": None}

    async def fake_identity() -> dict[str, str | None]:
        return dict(value)

    monkeypatch.setattr(static_files, "get_app_identity", fake_identity)
    return value


@pytest.fixture
def site(tmp_path):
    """Một bản build giả, đủ giống thứ Vite sinh ra."""
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text(SITE_INDEX, encoding="utf-8")
    (tmp_path / "404.html").write_text("<h1>Ở đây không có gì cả.</h1>", encoding="utf-8")
    (tmp_path / "assets" / "index-abc123.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "favicon.ico").write_text("x", encoding="utf-8")

    # File bí mật NGOÀI thư mục build, dùng để thử path traversal.
    (tmp_path.parent / "bi-mat.txt").write_text("TOKEN_THAT", encoding="utf-8")

    # Như app thật: không có trang tài liệu API tự sinh, nên /docs là trang hướng dẫn.
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/api/health")
    async def health() -> dict:
        return {"ok": True}

    assert static_files.mount(app, tmp_path)
    return app


@pytest.fixture
async def site_client(site):
    async with AsyncClient(
        transport=ASGITransport(app=site), base_url="http://test"
    ) as client:
        yield client


async def test_serves_index(site_client):
    response = await site_client.get("/")
    assert response.status_code == 200
    assert "Peto" in response.text


async def test_docs_deep_links(site_client):
    for path in ['/docs', '/docs/', '/docs/bat-dau/', '/docs/mcp/']:
        response = await site_client.get(path)
        assert response.status_code == 200
        assert 'Peto Docs' in response.text
        assert response.headers['cache-control'] == 'no-cache'
    assert (await site_client.get('/docs/nonexistent/')).status_code == 404
    # Địa chỉ của bài đã gộp chuyển sang bài thay nó.
    for path in ('/docs/lenh-peto-moi/', '/docs/lenh-peto-moi'):
        moved = await site_client.get(path, follow_redirects=False)
        assert moved.status_code == 301 and moved.headers['location'] == '/docs/lenh-agent/'


def reader_text(page: str) -> str:
    """Phần thân trang như bộ đổi HTML sang Markdown của Peto Agent bản desktop thấy: bỏ nguyên script, style, noscript, và
    phần tử ẩn bằng thuộc tính (packages/web/tool-web/src/fetch.ts của ph)."""
    body = page[page.index('<body'):]
    for tag in ('script', 'style', 'noscript'):
        body = re.sub(rf'<{tag}\b.*?</{tag}>', '', body, flags=re.S)
    text = re.search(r'<div id="page-text"([^>]*)>(.*)</div>', body, flags=re.S)
    assert text and not text[1].strip(), 'thẻ chữ không được có hidden, aria-hidden hay style'
    return text[2]


async def test_docs_pages_carry_their_text_for_readers_without_javascript(site_client):
    """Ngày 6/10/2026 Peto tra web về docs của chính nó và chỉ thấy trang trống: bài được vẽ bằng JavaScript. Ngày
    12/12/2026 Peto Agent bản desktop vẫn thấy trang trống, vì chữ nằm trong <noscript>."""
    from features.docs import api as docs_api
    article = next(page for page in docs_api.pages() if page['slug'] == 'bat-dau')
    page = (await site_client.get('/docs/bat-dau/')).text
    snapshot = reader_text(page)
    # Trình duyệt ẩn chữ này bằng CSS khi #root có nội dung, như màn khởi động.
    assert '#root:not(:empty)~#page-text{display:none}' in page and page.index('id="root"') < page.index('id="page-text"')
    assert f'<h1>{article["title"]}</h1>' in snapshot and '<h2>Chọn cách bạn muốn bắt đầu</h2>' in snapshot
    assert '<strong>Trò chuyện</strong>' in snapshot and '<a href="/docs/khac-phuc/">' in snapshot
    assert '<link rel="alternate" type="text/markdown" href="/api/docs/bat-dau.md" />' in page
    home = (await site_client.get('/docs/')).text
    assert home.count('<a href="/docs/') == len(docs_api.pages()) and 'text/markdown' not in home


@pytest.mark.parametrize('path', ['/download', '/download/'])
async def test_download_page_has_its_title_and_text_without_javascript(site_client, monkeypatch, path):
    from features.agent import desktop_release
    url = 'https://github.com/PeaGy/peto-harness/releases/download/v1/peto-x64.exe'
    monkeypatch.setattr(desktop_release, 'peek', lambda: {
        'available': True, 'version': '1.0.0', 'releases_url': 'https://github.com/PeaGy/peto-harness/releases',
        'installers': [{'name': 'peto-x64.exe', 'url': url}]})
    response = await site_client.get(path)
    assert response.status_code == 200
    assert '<title>Tải Peto Agent · Peto</title>' in response.text
    text = reader_text(response.text)
    assert '<h1>Peto Agent</h1>' in text and f'<a href="{url}">Tải peto-x64.exe</a>' in text


async def test_download_page_never_waits_for_github(site_client, monkeypatch):
    from features.agent import desktop_release

    async def fail():
        raise AssertionError('trang không được chờ GitHub')
    monkeypatch.setattr(desktop_release, 'latest', fail)
    monkeypatch.setattr(desktop_release, 'peek', lambda: None)
    text = reader_text((await site_client.get('/download/')).text)
    assert '<main><h1>Peto Agent</h1>' in text and 'Tải ' not in text.split('</p>', 1)[1]


def test_snapshot_escapes_text_and_drops_unsafe_links():
    from features.docs.snapshot import markdown_html
    out = markdown_html('## Tiêu <b>đề</b>\n- [x](javascript:alert(1)) và [y](//evil.test) và [z](/docs/a/)\n'
                        '| A | B |\n|---|---|\n| 1 | `<s>` |\n```\n<script>\n```')
    assert '<h2>Tiêu &lt;b&gt;đề&lt;/b&gt;</h2>' in out and 'javascript' not in out and 'evil' not in out
    assert '<a href="/docs/a/">z</a>' in out and '<p>1 · <code>&lt;s&gt;</code></p>' in out and '---' not in out
    assert '<pre><code>&lt;script&gt;</code></pre>' in out


async def test_serves_hashed_asset_with_long_cache(site_client):
    response = await site_client.get("/assets/index-abc123.js")
    assert response.status_code == 200
    assert "immutable" in response.headers["cache-control"]


async def test_index_is_not_cached(site_client):
    response = await site_client.get("/")
    assert response.headers["cache-control"] == "no-cache"


async def test_unknown_path_serves_custom_404(site_client):
    """Chỉ trang ứng dụng có fallback; đường dẫn gõ sai vẫn là 404 thật."""
    response = await site_client.get("/hoi-thoai/abc")
    assert response.status_code == 404
    assert "Ở đây không có gì cả." in response.text


async def test_custom_404_is_not_cached(site_client):
    response = await site_client.get("/khong-co-that")
    assert response.headers["cache-control"] == "no-cache"


async def test_unknown_path_is_404_even_without_a_custom_page(tmp_path):
    """Bản build thiếu 404.html vẫn không được trả trang chủ kèm status 200."""
    (tmp_path / "index.html").write_text("<h1>Peto</h1>", encoding="utf-8")
    app = FastAPI()
    assert static_files.mount(app, tmp_path)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/khong-co-that")
    assert response.status_code == 404
    assert "Peto" not in response.text


async def test_api_routes_are_not_shadowed(site_client):
    assert (await site_client.get("/api/health")).json() == {"ok": True}


async def test_unknown_api_path_is_404_not_html(site_client):
    """API sai đường dẫn phải ra 404, không được trả về trang web."""
    response = await site_client.get("/api/khong-co-that")
    assert response.status_code == 404
    assert "Peto" not in response.text


@pytest.mark.parametrize('path', ['/chat/thread-id', '/chat/thread-id/', '/companion', '/companion/', '/imagine', '/imagine/', '/imagine/root/version', '/admin', '/admin/', '/projects', '/projects/', '/projects/ma-du-an',
    '/library', '/library/', '/library/chats', '/library/archived', '/library/documents', '/library/images/',
    '/companion/settings', '/companion/settings/', '/companion/settings/modules', '/companion/settings/modules/voice',
    '/companion/settings/modules/hearing/', '/companion/settings/modules/web-search', '/companion/settings/modules/beat-sync',
    '/companion/settings/scene', '/companion/settings/memory', '/companion/settings/diagnostics',
    '/companion/settings/character', '/companion/settings/character/',
    '/companion/settings/modules/brain', '/companion/settings/providers', '/companion/settings/providers/',
    '/companion/settings/providers/deepseek', '/companion/settings/providers/azure-openai/', '/companion/settings/providers/groq',
    '/companion/settings/cards', '/companion/settings/cards/', '/companion/settings/cards/new', '/companion/settings/cards/peto',
    '/companion/settings/cards/peto/edit', '/companion/settings/cards/0123456789abcdef0123456789abcdef/',
    '/companion/settings/cards/0123456789abcdef0123456789abcdef/edit'])
@pytest.mark.parametrize('method', ['get', 'head'])
async def test_app_deep_links_have_spa_fallback(site_client, path, method):
    """F5 và mở tab mới nhận SPA; HEAD cũng dùng được cho kiểm tra deploy."""
    response = await getattr(site_client, method)(path)
    assert response.status_code == 200
    assert response.headers['content-type'].startswith('text/html')
    assert response.headers['cache-control'] == 'no-cache'
    if method == 'get':
        assert response.text == SITE_INDEX


@pytest.mark.parametrize('path', [
    '/api', '/api/khong-co', '/assets/missing.js', '/favicon-missing.ico',
    '/docs/khong-co/', '/companion/missing', '/imagine/root', '/imagine/root/version/extra',
    '/companion/settings/missing', '/companion/settings/modules/missing', '/companion/settings/voice', '/companion/settings/scene/extra',
    '/companion/settings/providers/evil', '/companion/settings/providers/deepseek/extra', '/companion/settings/brain',
    '/companion/settings/character/extra', '/companion/settings/models',
    '/companion/settings/cards/evil', '/companion/settings/cards/new/edit', '/companion/settings/cards/peto/extra',
    '/companion/settings/cards/0123456789ABCDEF0123456789ABCDEF', '/companion/settings/cards/peto/edit/more',
    '/imagine/missing.js/asset.png', '/redoc', '/openapi.json', '/install-missing.ps1',
    '/chat', '/projects/ma/thua', '/library/khac', '/library/images/thua', '/projects/missing.js', '/chat/thread/extra', '/chat/missing.js', '/admin/overview', '/admin/x.js',
    '/download/windows', '/download/x/', '/downloads',
])
async def test_fallback_does_not_hide_missing_endpoints_or_assets(site_client, path):
    response = await site_client.get(path)
    assert response.status_code == 404
    assert response.text != SITE_INDEX


@pytest.mark.parametrize(
    "attack",
    [
        "../bi-mat.txt",
        "..%2Fbi-mat.txt",
        "assets/../../bi-mat.txt",
        "....//bi-mat.txt",
    ],
)
async def test_path_traversal_cannot_escape_build_dir(site_client, attack):
    response = await site_client.get(f"/{attack}")
    assert "TOKEN_THAT" not in response.text


def test_mount_is_skipped_without_a_build(tmp_path):
    app = FastAPI()
    assert static_files.mount(app, tmp_path / "khong-ton-tai") is False


async def test_head_is_supported(site_client):
    """`curl -I` và công cụ giám sát uptime dùng HEAD.

    FastAPI không tự thêm HEAD cho route GET, nên phải khai báo rõ — thiếu là
    kiểm tra deploy bằng `curl -sI` sẽ ra 405 và làm người ta tưởng hỏng.
    """
    response = await site_client.head("/")
    assert response.status_code == 200


async def test_head_on_unknown_path_is_also_404(site_client):
    assert (await site_client.head("/hoi-thoai/abc")).status_code == 404


@pytest.mark.parametrize("path", ["/", "/index.html"])
async def test_index_carries_link_preview_image(site_client, identity, path):
    """Discord đọc og:image trong HTML chứ không chạy JS.

    Thiếu thẻ này thì link dán vào Discord không có ảnh thu nhỏ.
    """
    identity["avatar_url"] = AVATAR
    page = (await site_client.get(path)).text
    tag = f'<meta property="og:image" content="{AVATAR}" />'
    assert tag in page
    assert page.index(tag) < page.index("</head>")
    assert '<meta property="og:image:alt" content="Ảnh đại diện của Peto" />' in page


async def test_preview_image_url_cannot_break_out_of_the_tag(site_client, identity):
    identity["avatar_url"] = 'https://x.test/a.png?a=1&b="><script>alert(1)</script>'
    page = (await site_client.get("/")).text
    assert "<script>alert(1)" not in page
    assert 'content="https://x.test/a.png?a=1&amp;b=&quot;&gt;&lt;script&gt;' in page


@pytest.mark.parametrize("avatar", [None, "", "javascript:alert(1)", "/tuong-doi.png"])
async def test_without_usable_avatar_index_is_unchanged(site_client, identity, avatar):
    """Không có ảnh dùng được thì bỏ og:image, trang vẫn phục vụ nguyên vẹn."""
    identity["avatar_url"] = avatar
    response = await site_client.get("/")
    assert response.status_code == 200
    assert response.text == SITE_INDEX


def test_page_without_head_is_left_alone():
    page = "<h1>Peto</h1>"
    assert static_files._with_preview_image(page, AVATAR, "Peto") == page


def _png(width: int, height: int) -> bytes:
    """Header PNG đủ để đọc kích thước, không cần là ảnh vẽ được."""
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", 13)
        + b"IHDR"
        + struct.pack(">II", width, height)
    )


async def test_banner_is_the_link_preview(tmp_path, identity):
    """Ảnh ngang og.png phải thành khung lớn, không dùng avatar vuông.

    Discord chỉ hiện thumbnail khi og:image là icon vuông nhỏ. URL phải tuyệt
    đối theo đúng host người dùng gọi, không ghi cứng domain.
    """
    identity["avatar_url"] = AVATAR
    (tmp_path / "index.html").write_text(SITE_INDEX, encoding="utf-8")
    (tmp_path / "og.png").write_bytes(_png(1731, 909))
    app = FastAPI()
    assert static_files.mount(app, tmp_path)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://peto.example"
    ) as client:
        page = (await client.get("/")).text
        image = await client.get("/og.png")
    assert '<meta property="og:image" content="https://peto.example/og.png" />' in page
    assert page.index("og:image") < page.index("</head>")
    assert '<meta property="og:image:width" content="1731" />' in page
    assert '<meta property="og:image:height" content="909" />' in page
    assert '<meta property="og:image:type" content="image/png" />' in page
    assert '<meta name="twitter:image" content="https://peto.example/og.png" />' in page
    assert 'content="Peto, trợ lý AI"' in page
    assert AVATAR not in page
    assert image.status_code == 200
    assert image.headers["content-type"].startswith("image/png")


async def test_banner_is_not_published_on_a_private_origin(tmp_path, identity):
    """Không biết địa chỉ https công khai thì đừng đưa Discord một URL vô dụng."""
    identity["avatar_url"] = AVATAR
    (tmp_path / "index.html").write_text(SITE_INDEX, encoding="utf-8")
    (tmp_path / "og.png").write_bytes(_png(1200, 630))
    app = FastAPI()
    assert static_files.mount(app, tmp_path)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        page = (await client.get("/")).text
    assert f'<meta property="og:image" content="{AVATAR}" />' in page
    assert "/og.png" not in page


@pytest.mark.parametrize("path", ["/docs", "/docs/", "/docs/bat-dau/"])
async def test_docs_pages_share_the_banner(tmp_path, identity, path):
    """Link Peto Docs dán vào Discord cũng phải ra khung ảnh lớn og.png như trang chủ."""
    identity["avatar_url"] = AVATAR
    (tmp_path / "index.html").write_text(SITE_INDEX, encoding="utf-8")
    (tmp_path / "og.png").write_bytes(_png(1731, 909))
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    assert static_files.mount(app, tmp_path)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://peto.example"
    ) as client:
        page = (await client.get(path)).text
    assert '<meta property="og:image" content="https://peto.example/og.png" />' in page
    assert '<meta property="og:image:width" content="1731" />' in page
    assert page.index("og:image") < page.index("</head>")
    assert "Peto Docs" in page
    assert AVATAR not in page


async def test_docs_pages_fall_back_to_the_avatar(site_client, identity):
    """Không có địa chỉ https công khai thì trang docs dùng avatar như trang chủ."""
    identity["avatar_url"] = AVATAR
    page = (await site_client.get("/docs/")).text
    assert f'<meta property="og:image" content="{AVATAR}" />' in page
    assert "/og.png" not in page


async def test_real_app_leaves_docs_to_the_guide():
    """/docs không có dấu "/" cuối từng ra trang Swagger tự sinh của FastAPI, còn /docs/ mới ra trang hướng dẫn."""
    import main

    assert main.app.docs_url is None and main.app.redoc_url is None and main.app.openapi_url is None
    async with AsyncClient(transport=ASGITransport(app=main.app), base_url="http://test") as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            response = await client.get(path)
            assert "swagger" not in response.text.lower() and '"openapi"' not in response.text, path


def test_real_404_page_links_only_to_real_pages_and_assets():
    """Trang 404 kiểu Peto (1/12/2026): mọi link phải là trang có thật (có lối tải Peto Agent, không có Tạo ảnh theo
    lời chủ web), ảnh phải có trong public/, và không có onclick nhúng vì CSP chỉ nhận script nhúng có mã băm."""
    import re
    from pathlib import Path

    from core.security_headers import handler_hashes, inline_script_hashes

    public = Path(__file__).resolve().parents[2] / "frontend" / "public"
    page = (public / "404.html").read_text(encoding="utf-8")
    links = set(re.findall(r'href="(/[^"]*)"', page))
    assert links == {"/", "/docs/", "/download/", "/companion"}
    for path in links - {"/", "/docs/", "/download/"}:
        assert static_files._APP_PATH.fullmatch(path.lstrip("/")), path
    for source in re.findall(r'src="(/[^"]+)"', page):
        assert (public / source.lstrip("/")).is_file(), source
    assert handler_hashes(page) == [] and not re.search(r"\son[a-z]+=", page)
    assert len(inline_script_hashes(page)) == 2
    assert "Tải Peto Agent" in page and "/imagine" not in page
