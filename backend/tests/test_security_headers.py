"""Header bảo mật (G3.4): bắt buộc nosniff/referrer/chống nhúng khung, CSP chỉ báo cáo có mã băm script nhúng, và
endpoint báo cáo không ghi nội dung."""
import base64
import hashlib
import logging
import os

import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from httpx import ASGITransport, AsyncClient

import storage as db
from conftest import TEST_OWNER
from core import config, security_headers, static_files
from features.accounts import auth

# Trang Companion bản AIRI chỉ mở cho người đã đăng nhập (core/airi_static.py).
SIGNED_IN = {config.SESSION_COOKIE: auth._sign(TEST_OWNER)}

THEME = "\n      (function () { document.documentElement.dataset.theme = 'dark'; })();\n    "
INDEX = f"<!doctype html><html><head><script>{THEME}</script><script type=\"module\" src=\"/assets/a.js\"></script>" \
        "</head><body><div id=\"root\"></div></body></html>"


def expected_hash(body):
    return "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"


@pytest.fixture
def site(tmp_path, monkeypatch):
    async def identity():
        return {'name': 'Peto', 'avatar_url': None}
    monkeypatch.setattr(static_files, 'get_app_identity', identity)
    (tmp_path / 'assets').mkdir()
    (tmp_path / 'index.html').write_text(INDEX, encoding='utf-8')
    (tmp_path / '404.html').write_text('<h1>Không có</h1>', encoding='utf-8')
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(security_headers.SecurityHeaders, static_dir=tmp_path)
    app.include_router(security_headers.router)

    @app.get('/api/stream')
    async def stream():
        async def body():
            yield 'data: 1\n\n'
            yield 'data: 2\n\n'
        return StreamingResponse(body(), media_type='text/event-stream')

    assert static_files.mount(app, tmp_path)
    security_headers._window.update(start=0.0, count=0, dropped=0)
    return app, tmp_path


@pytest.fixture
async def web(site):
    async with AsyncClient(transport=ASGITransport(app=site[0]), base_url='http://test') as client:
        yield client


@pytest.mark.parametrize('path', ['/', '/chat/abc', '/docs/', '/api/stream', '/khong-co'])
async def test_every_response_gets_the_enforced_headers_and_report_only_csp(web, path):
    response = await web.get(path)
    assert response.headers['x-content-type-options'] == 'nosniff'
    assert response.headers['referrer-policy'] == 'strict-origin-when-cross-origin'
    assert response.headers['x-frame-options'] == 'DENY'
    assert response.headers['content-security-policy'] == "frame-ancestors 'none'"
    report_only = response.headers['content-security-policy-report-only']
    assert expected_hash(THEME) in report_only
    assert "'unsafe-inline'" not in report_only.split('script-src', 1)[1].split(';', 1)[0]
    assert 'frame-src https://www.youtube.com' in report_only and 'report-uri /api/csp-report' in report_only
    # Cloudflare Web Analytics tự chèn script này khi trang đi qua proxy (báo cáo thật 13/11/2026).
    assert 'https://static.cloudflareinsights.com' in report_only.split('script-src', 1)[1].split(';', 1)[0]


async def test_streams_still_arrive_in_pieces(web):
    async with web.stream('GET', '/api/stream') as response:
        chunks = [chunk async for chunk in response.aiter_text()]
    assert ''.join(chunks) == 'data: 1\n\ndata: 2\n\n'
    assert response.headers['content-type'].startswith('text/event-stream')


async def test_hashes_follow_a_new_build(web, site):
    _, folder = site
    new = "document.documentElement.dataset.motion = 'full';"
    (folder / 'index.html').write_text(f'<html><head><script>{new}</script></head></html>', encoding='utf-8')
    header = (await web.get('/')).headers['content-security-policy-report-only']
    assert expected_hash(new) in header and expected_hash(THEME) not in header


async def test_report_logs_only_directive_origin_and_page_section(web, caplog):
    caplog.set_level(logging.WARNING, logger='peto_web.csp')
    report = {'csp-report': {'effective-directive': 'script-src-elem',
                             'blocked-uri': 'https://evil.example/x.js?token=SECRET',
                             'document-uri': 'https://peto.example/chat/0123abcd?q=private',
                             'disposition': 'report', 'script-sample': 'alert(SECRET)'}}
    response = await web.post('/api/csp-report', json=report, headers={'content-type': 'application/csp-report'})
    assert response.status_code == 204
    line = caplog.records[-1].getMessage()
    assert line == 'csp_violation directive=script-src-elem blocked=https://evil.example page=/chat mode=report'
    modern = [{'type': 'csp-violation', 'body': {'effectiveDirective': 'img-src', 'blockedURL': 'data',
                                                  'documentURL': 'https://peto.example/docs/abc', 'disposition': 'report'}}]
    assert (await web.post('/api/csp-report', json=modern)).status_code == 204
    assert caplog.records[-1].getMessage() == 'csp_violation directive=img-src blocked=data page=/docs mode=report'
    assert 'SECRET' not in caplog.text and '0123abcd' not in caplog.text and 'private' not in caplog.text


async def test_report_endpoint_rejects_large_or_broken_bodies_and_caps_logs(web, caplog, monkeypatch):
    caplog.set_level(logging.WARNING, logger='peto_web.csp')
    assert (await web.post('/api/csp-report', content=b'x' * 20_000)).status_code == 413
    assert (await web.post('/api/csp-report', content=b'{not json')).status_code == 400
    monkeypatch.setattr(security_headers, 'MAX_LOGS_PER_MINUTE', 3)
    report = {'csp-report': {'effective-directive': 'img-src', 'blocked-uri': 'https://a.example/x.png',
                             'document-uri': 'https://peto.example/'}}
    for _ in range(5):
        assert (await web.post('/api/csp-report', json=report)).status_code == 204
    assert sum('csp_violation directive' in record.getMessage() for record in caplog.records) == 3


async def test_the_real_app_sends_the_headers_and_accepts_reports(anon_client):
    response = await anon_client.post('/api/csp-report', json={'csp-report': {'effective-directive': 'img-src'}})
    assert response.status_code == 204
    assert response.headers['x-content-type-options'] == 'nosniff'
    health = await anon_client.get('/api/health')
    # Từ 20/11/2026 trang chính chặn thật (PETO_CSP_ENFORCE mặc định bật): một header đầy đủ, gồm cả frame-ancestors.
    enforced = health.headers['content-security-policy']
    assert "frame-ancestors 'none'" in enforced and 'report-uri /api/csp-report' in enforced
    assert "default-src 'self'" in enforced and ',' not in enforced
    assert 'content-security-policy-report-only' not in health.headers


@pytest.fixture
def enforcing(site):
    app, folder = site
    app.user_middleware.clear()
    app.middleware_stack = None
    app.add_middleware(security_headers.SecurityHeaders, static_dir=folder, enforce=True)
    return app


@pytest.mark.parametrize('path', ['/', '/chat/abc', '/docs/', '/api/stream', '/khong-co'])
async def test_enforce_mode_sends_one_blocking_policy(enforcing, path):
    async with AsyncClient(transport=ASGITransport(app=enforcing), base_url='http://test') as client:
        response = await client.get(path)
    assert [name for name, _ in response.headers.multi_items()].count('content-security-policy') == 1
    header = response.headers['content-security-policy']
    assert expected_hash(THEME) in header and "frame-ancestors 'none'" in header
    assert 'report-uri /api/csp-report' in header
    assert 'content-security-policy-report-only' not in response.headers
    assert response.headers['x-frame-options'] == 'DENY'


def test_the_switch_reads_false_as_report_only(monkeypatch):
    import importlib
    from core import config
    for value, expected in (('false', False), ('0', False), ('no', False), ('true', True), ('', True)):
        monkeypatch.setenv('PETO_CSP_ENFORCE', value)
        assert importlib.reload(config).CSP_ENFORCE is expected
    monkeypatch.delenv('PETO_CSP_ENFORCE')
    importlib.reload(config)


AIRI_THEME = "\n      ;(function () { document.documentElement.classList.toggle('dark', true) })()\n    "
AIRI_INDEX = (f"<!doctype html><html><head><script>{AIRI_THEME}</script>"
              "<script type=\"module\" crossorigin src=\"/companion/assets/index-x.js\"></script></head><body>"
              "<div id=\"app\"></div><button type=\"button\" onclick=\"location.reload()\">Retry</button></body></html>")


@pytest.fixture(params=[False, True], ids=['report-only', 'enforce'])
async def airi_web(tmp_path, monkeypatch, request):
    """Như main.py khi đặt PETO_AIRI_DIR: /companion/ (Companion bản AIRI) có chính sách riêng, phần còn lại giữ chính sách của trang chính.
    Chạy cả hai chế độ của PETO_CSP_ENFORCE: AIRI luôn chỉ báo cáo (bản build còn tải từ jsdelivr và huggingface)."""
    from core import airi_static

    async def identity():
        return {'name': 'Peto', 'avatar_url': None}
    monkeypatch.setattr(static_files, 'get_app_identity', identity)
    site, airi = tmp_path / 'site', tmp_path / 'airi'
    (site / 'assets').mkdir(parents=True)
    (airi / 'assets').mkdir(parents=True)
    (site / 'index.html').write_text(INDEX, encoding='utf-8')
    (airi / 'index.html').write_text(AIRI_INDEX, encoding='utf-8')
    (airi / 'assets' / 'index-x.js').write_text('console.log(1)', encoding='utf-8')
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(security_headers.SecurityHeaders, static_dir=site, airi_dir=airi, enforce=request.param)
    assert airi_static.mount(app, airi)
    assert static_files.mount(app, site)
    await db.init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test', cookies=SIGNED_IN) as client:
        yield client, airi


def directive(header: str, name: str) -> str:
    return next(part.strip() for part in header.split(';') if part.strip().startswith(name + ' '))


@pytest.mark.parametrize('path', ['/companion/', '/companion/settings/modules', '/companion/settings/modules/voice', '/companion/assets/index-x.js'])
async def test_airi_pages_get_their_own_report_only_policy(airi_web, path):
    web, _ = airi_web
    response = await web.get(path)
    assert response.status_code == 200
    assert response.headers['x-frame-options'] == 'DENY'
    header = response.headers['content-security-policy-report-only']
    # Dù trang chính chặn thật, AIRI chỉ có header frame-ancestors chặn thật, phần còn lại chỉ báo cáo.
    assert response.headers['content-security-policy'] == "frame-ancestors 'none'"
    script = directive(header, 'script-src')
    assert expected_hash(AIRI_THEME) in script and expected_hash(THEME) not in script
    assert f"'unsafe-hashes' {expected_hash('location.reload()')}" in script
    assert "'wasm-unsafe-eval'" in script and "'unsafe-inline'" not in script
    assert directive(header, 'connect-src') == "connect-src 'self' data: blob:"
    assert directive(header, 'worker-src') == "worker-src 'self' blob:"
    assert directive(header, 'font-src') == "font-src 'self' data:"
    # Không máy chủ đám mây nào của AIRI, không CDN font, không https: chung, không YouTube của trang chính.
    for host in ('airi', 'jsdelivr', 'https:', 'youtube', 'fonts.g'):
        assert host not in header.replace('https://static.cloudflareinsights.com', '')
    assert 'report-uri /api/csp-report' in header


def main_policy(response) -> str:
    """Chính sách đầy đủ của trang chính, ở chế độ nào cũng được (chỉ báo cáo, hay chặn thật)."""
    return response.headers.get('content-security-policy-report-only') or response.headers['content-security-policy']


async def test_rest_of_the_site_keeps_its_policy(airi_web):
    web, _ = airi_web
    header = main_policy(await web.get('/'))
    assert expected_hash(THEME) in header and expected_hash(AIRI_THEME) not in header
    assert "connect-src 'self' https:" in header and 'frame-src https://www.youtube.com' in header
    # Đường dẫn chỉ trông giống /companion, và cổng /api/companion/v1, thì không đổi chính sách.
    other = main_policy(await web.get('/companionkhac'))
    assert other == header
    api = main_policy(await web.get('/api/companion/v1/models'))
    assert expected_hash(AIRI_THEME) not in api and "connect-src 'self' https:" in api


async def test_airi_hashes_follow_a_new_build(airi_web):
    web, folder = airi_web
    new = "document.title = 'Peto';"
    (folder / 'index.html').write_text(f'<html><head><script>{new}</script></head></html>', encoding='utf-8')
    header = (await web.get('/companion/')).headers['content-security-policy-report-only']
    assert expected_hash(new) in header and expected_hash(AIRI_THEME) not in header
    assert "'unsafe-hashes'" not in header


async def test_react_companion_keeps_the_site_policy_without_airi(tmp_path, monkeypatch):
    """Không đặt PETO_AIRI_DIR (hoặc thư mục không có index.html): /companion là Companion React, giữ chính sách chung."""
    async def identity():
        return {'name': 'Peto', 'avatar_url': None}
    monkeypatch.setattr(static_files, 'get_app_identity', identity)
    site = tmp_path / 'site'
    site.mkdir()
    (site / 'index.html').write_text(INDEX, encoding='utf-8')
    for airi_dir in (None, tmp_path / 'khong-co'):
        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        app.add_middleware(security_headers.SecurityHeaders, static_dir=site, airi_dir=airi_dir)
        assert static_files.mount(app, site)
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as web:
            response = await web.get('/companion/settings/modules/voice')
            assert response.status_code == 200
            header = response.headers['content-security-policy-report-only']
            assert expected_hash(THEME) in header and 'frame-src https://www.youtube.com' in header


def _symlink_or_skip(link, target):
    """Symlink thư mục; Windows không bật Developer Mode thì không tạo được: bỏ qua thay vì báo hỏng."""
    try:
        link.symlink_to(target, target_is_directory=True)
    except (OSError, NotImplementedError) as error:
        pytest.skip(f'Hệ điều hành không cho tạo symlink: {error}')


def _switch(link, target):
    """Đổi symlink như deploy/update-companion.sh: tạo link tạm rồi thay link cũ trong một bước."""
    temp = link.with_name(link.name + '.moi')
    temp.symlink_to(target, target_is_directory=True)
    try:
        os.replace(temp, link)
    except PermissionError:
        # Windows không thay được symlink thư mục bằng một lần đổi tên (Linux thì được, như mv -T của script):
        # gỡ link cũ rồi đổi tên, chỉ trong bài kiểm tra.
        os.rmdir(link)
        os.replace(temp, link)


async def test_airi_hashes_follow_a_switched_symlink(tmp_path, monkeypatch):
    """PETO_AIRI_DIR là symlink current: đổi sang bản build khác thì chính sách đọc index.html mới, kể cả khi hai tệp
    trùng cỡ và trùng giờ sửa."""
    from core import airi_static

    async def identity():
        return {'name': 'Peto', 'avatar_url': None}
    monkeypatch.setattr(static_files, 'get_app_identity', identity)
    site = tmp_path / 'site'
    site.mkdir()
    (site / 'index.html').write_text(INDEX, encoding='utf-8')
    first, second = "document.title = 'Peto 1';", "document.title = 'Peto 2';"
    for name, script in (('b1', first), ('b2', second)):
        (tmp_path / name).mkdir()
        page = tmp_path / name / 'index.html'
        page.write_text(f'<html><head><script>{script}</script></head></html>', encoding='utf-8')
        os.utime(page, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
    current = tmp_path / 'current'
    _symlink_or_skip(current, tmp_path / 'b1')
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(security_headers.SecurityHeaders, static_dir=site, airi_dir=current)
    assert airi_static.mount(app, current)
    assert static_files.mount(app, site)
    await db.init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test', cookies=SIGNED_IN) as web:
        header = (await web.get('/companion/')).headers['content-security-policy-report-only']
        assert expected_hash(first) in header and expected_hash(second) not in header
        _switch(current, tmp_path / 'b2')
        response = await web.get('/companion/')
        assert 'Peto 2' in response.text
        header = response.headers['content-security-policy-report-only']
        assert expected_hash(second) in header and expected_hash(first) not in header
