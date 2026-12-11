"""Hạn mức dùng, bước 2 của pool hằng tuần (10/12/2026): chặn theo phiên 5 giờ, theo tuần (hạng Cơ bản, Plus) và mức
chung của mọi tài khoản không phải chủ web; lượt đặt lại do chủ web tặng. Không gọi AI thật."""
import time

import pytest

from conftest import TEST_OWNER
from core import config, usage_events
from features.accounts import auth
from features.admin import rates as rate_file
from features.agent import gateway
from features.usage import grok_pool, limits
from storage.connection import connect
import storage as db

OTHER = 'google:ban-cua-chu-web'
THIRD = 'google:nguoi-thu-ba'
ADMIN = 'discord:999000999000999000'
HOUR = 3600
DAY = 86_400


async def _wipe():
    await db.init_db()
    async with connect() as conn:
        for table in ('usage_ledger', 'usage_windows', 'usage_tiers', 'usage_resets'):
            await conn.execute(f'DELETE FROM {table}')
        await conn.commit()
    grok_pool.clear()


@pytest.fixture
async def clean(monkeypatch):
    await _wipe()
    monkeypatch.setattr(config, 'USAGE_ENFORCE', True)
    monkeypatch.setattr(config, 'USAGE_WEEKLY_USD', 1.0)
    monkeypatch.setattr(config, 'USAGE_PLUS_WEEKLY_USD', 3.0)
    monkeypatch.setattr(config, 'USAGE_SESSION_HOURS', 5.0)
    monkeypatch.setattr(config, 'USAGE_SESSION_PERCENT', 30.0)
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset())
    monkeypatch.setattr(rate_file, 'load', lambda: ({}, 'ok'))
    yield
    await _wipe()


async def spend(owner, usd, at, surface='chat'):
    """Một lần gọi Grok đã tính tiền (xAI tự báo), và mở cửa sổ tuần nếu tài khoản chưa có."""
    async with connect() as conn:
        await conn.execute(
            'INSERT INTO usage_ledger (owner, at, surface, service, model, slug, cost_ticks) VALUES (?, ?, ?, ?, ?, ?, ?)',
            (owner, at, surface, 'xai', 'peto', 'grok-4.7', int(usd * 1e10)))
        await conn.execute('INSERT INTO usage_windows (owner, started_at) VALUES (?, ?) ON CONFLICT(owner) DO NOTHING',
                           (owner, at))
        await conn.commit()


async def user(owner):
    await db.upsert_user(owner=owner, provider=owner.split(':')[0], discord_id=None, username=owner[-6:],
                         display_name=f'Tên {owner[-6:]}', avatar_url='')


async def test_week_used_up_blocks_until_the_window_resets(clean, client):
    now = time.time()
    await spend(TEST_OWNER, 0.25, now - 3 * DAY)
    await spend(TEST_OWNER, 0.25, now - 2 * DAY)
    await spend(TEST_OWNER, 0.25, now - 1 * DAY)
    assert await limits.check(TEST_OWNER) is None
    await spend(TEST_OWNER, 0.25, now - 10 * HOUR)
    block = await limits.check(TEST_OWNER)
    assert block.scope == 'week' and block.resets_at == pytest.approx(now - 3 * DAY + 7 * DAY)
    assert 'hết mức dùng tuần này' in block.message
    response = await client.post('/api/chat', json={'message': 'Chào Peto', 'web_search': 'off'})
    assert response.status_code == 429 and response.headers['x-peto-usage-limit'] == 'week'
    assert int(response.headers['retry-after']) > 3 * DAY
    usage = (await client.get('/api/usage')).json()
    assert usage['used_percent'] == 100.0 and usage['blocked']['scope'] == 'week' and not usage['measuring']


async def test_a_five_hour_session_takes_at_most_thirty_percent(clean):
    now = time.time()
    await spend(TEST_OWNER, 0.1, now - 2 * HOUR)
    await spend(TEST_OWNER, 0.1, now - 1 * HOUR)
    assert await limits.check(TEST_OWNER) is None
    await spend(TEST_OWNER, 0.1, now - 60)
    block = await limits.check(TEST_OWNER)
    assert block.scope == 'session' and block.resets_at == pytest.approx(now - 2 * HOUR + 5 * HOUR)
    assert 'phiên 5 giờ' in block.message
    state = await limits.account(TEST_OWNER)
    assert state.session_started_at == pytest.approx(now - 2 * HOUR)


async def test_an_old_session_no_longer_counts(clean):
    now = time.time()
    await spend(TEST_OWNER, 0.3, now - 6 * HOUR)
    assert await limits.check(TEST_OWNER) is None
    state = await limits.account(TEST_OWNER)
    assert state.session_started_at is None and state.session_rows == []


async def test_no_shared_cap_only_the_real_grok_pool_pauses_everyone(clean, client, monkeypatch):
    """11/12/2026: mức chung 40 USD trượt theo 7 ngày đã bỏ; nhiều tài khoản cộng lại tiêu nhiều cũng không chặn ai."""
    now = time.time()
    for index in range(10):
        await spend(f'google:nguoi-{index}', 0.9, now - (6 - index * 0.5) * DAY)
    assert await limits.check(THIRD) is None
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    admin = (await client.get('/api/admin/usage/accounts')).json()
    assert 'global' not in admin and 'accounts' in admin


async def test_owner_accounts_and_switching_enforcement_off_are_never_blocked(clean, monkeypatch):
    now = time.time()
    await spend(TEST_OWNER, 5, now - HOUR)
    assert (await limits.check(TEST_OWNER)).scope == 'week'
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    assert await limits.check(TEST_OWNER) is None
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset())
    monkeypatch.setattr(config, 'USAGE_ENFORCE', False)
    assert await limits.check(TEST_OWNER) is None


async def test_calls_not_yet_written_to_the_database_count(clean):
    usage_events.enable()
    try:
        usage_events.record('call', owner=TEST_OWNER, service='xai', slug='grok-4.7', surface='agent',
                            cost_ticks=int(1.2e10))
        block = await limits.check(TEST_OWNER)
        assert block and block.scope == 'week'
    finally:
        usage_events.disable()


async def test_plus_tier_set_by_the_owner_raises_the_weekly_pool(clean, client, monkeypatch):
    now = time.time()
    await user(OTHER)
    await spend(OTHER, 0.5, now - 3 * DAY)
    await spend(OTHER, 0.5, now - 2 * DAY)
    assert (await limits.check(OTHER)).scope == 'week'
    # Người không phải chủ web không thấy phần quản lý.
    assert (await client.put('/api/admin/usage/tier', json={'owner': OTHER, 'tier': 'plus'})).status_code == 404
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    assert (await client.put('/api/admin/usage/tier', json={'owner': OTHER, 'tier': 'plus'})).status_code == 200
    assert await limits.check(OTHER) is None
    listing = (await client.get('/api/admin/usage/accounts')).json()
    other = next(item for item in listing['accounts'] if item['owner'] == OTHER)
    assert other['tier'] == 'plus' and other['used_percent'] == pytest.approx(33.3) and other['name'] == 'Tên hu-web'
    assert 'usd' not in str(other).lower()
    assert (await client.put('/api/admin/usage/tier', json={'owner': OTHER, 'tier': 'basic'})).status_code == 200
    assert (await limits.check(OTHER)).scope == 'week'
    assert (await client.put('/api/admin/usage/tier', json={'owner': OTHER, 'tier': 'vip'})).status_code == 400
    assert (await client.put('/api/admin/usage/tier', json={'owner': 'google:khong-co', 'tier': 'plus'})).status_code == 404


async def test_a_gifted_reset_is_used_by_the_account_itself(clean, client, monkeypatch):
    now = time.time()
    await user(ADMIN)
    await spend(TEST_OWNER, 0.5, now - 3 * DAY)
    await spend(TEST_OWNER, 0.5, now - 2 * DAY)
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({ADMIN}))
    client.cookies.set(auth.SESSION_COOKIE, auth._sign(ADMIN))
    granted = (await client.post('/api/admin/usage/resets', json={'owner': TEST_OWNER, 'days': 7})).json()
    assert granted['expires_at'] == pytest.approx(now + 7 * DAY, abs=60)
    client.cookies.set(auth.SESSION_COOKIE, auth._sign(TEST_OWNER))
    usage = (await client.get('/api/usage')).json()
    assert usage['blocked']['scope'] == 'week' and [item['id'] for item in usage['resets']] == [granted['id']]
    assert 'còn lượt đặt lại' in usage['blocked']['message']
    used = (await client.post(f'/api/usage/resets/{granted["id"]}/use')).json()
    assert used['used_percent'] == 0 and used['blocked'] is None and used['resets'] == []
    assert used['resets_at'] == pytest.approx(time.time() + 7 * DAY, abs=60)
    assert (await client.post(f'/api/usage/resets/{granted["id"]}/use')).status_code == 404


async def test_resets_are_per_account_and_expire(clean, client):
    now = time.time()
    async with connect() as conn:
        mine = (await conn.execute('INSERT INTO usage_resets (owner, granted_at, expires_at) VALUES (?, ?, ?)',
                                   (TEST_OWNER, now - 8 * DAY, now - DAY))).lastrowid
        theirs = (await conn.execute('INSERT INTO usage_resets (owner, granted_at, expires_at) VALUES (?, ?, ?)',
                                     (OTHER, now, now + DAY))).lastrowid
        await conn.commit()
    assert (await client.post(f'/api/usage/resets/{mine}/use')).status_code == 404
    assert (await client.post(f'/api/usage/resets/{theirs}/use')).status_code == 404
    assert (await client.get('/api/usage')).json()['resets'] == []


async def test_agent_gateway_answers_like_openai_with_the_reset_time(clean):
    now = time.time()
    await spend(TEST_OWNER, 0.3, now - 60)
    with pytest.raises(gateway.GatewayError) as caught:
        await gateway._usage_guard(TEST_OWNER)
    response = gateway._error_response(caught.value)
    import json
    body = json.loads(response.body)['error']
    assert response.status_code == 429 and response.headers['x-should-retry'] == 'false'
    assert body['type'] == 'insufficient_quota' and body['code'] == 'usage_session'
    assert body['resets_at'] == int(now - 60 + 5 * HOUR) and int(response.headers['retry-after']) > 4 * HOUR


async def test_imagine_is_blocked_too(clean, client):
    await spend(TEST_OWNER, 2, time.time() - 60)
    response = await client.post('/api/imagine', json={'prompt': 'Một con mèo'})
    assert response.status_code == 429 and response.headers['x-peto-usage-limit'] == 'week'


def test_reset_times_read_in_vietnam_time():
    from datetime import datetime
    from zoneinfo import ZoneInfo
    zone = ZoneInfo('Asia/Ho_Chi_Minh')
    now = datetime(2026, 12, 10, 9, 0, tzinfo=zone).timestamp()
    assert limits.when(datetime(2026, 12, 10, 20, 5, tzinfo=zone).timestamp(), now) == '20:05'
    assert limits.when(datetime(2026, 12, 13, 13, 0, tzinfo=zone).timestamp(), now) == '13:00, Chủ nhật 13/12'



GROK_BILLING = {'config': {
    'currentPeriod': {'type': 'USAGE_PERIOD_TYPE_WEEKLY', 'start': '2026-12-09T14:11:34.415+00:00',
                      'end': '2026-12-16T14:11:34.415+00:00'},
    'creditUsagePercent': 1.0, 'productUsage': [{'product': 'GrokBot', 'usagePercent': 1.0}],
    'isUnifiedBillingUser': True, 'prepaidBalance': {'val': 0},
    'billingPeriodStart': '2026-12-09T14:11:34.415+00:00', 'billingPeriodEnd': '2026-12-16T14:11:34.415+00:00'}}


def test_grok_billing_reply_is_read_like_the_usage_page():
    """10/12/2026, thử thật trên VPS: đúng dạng trả về của billing?format=credits (lệnh /usage của Grok CLI)."""
    from datetime import datetime, timezone
    pool = grok_pool.parse(GROK_BILLING)
    assert pool.error is None and pool.percent == 1.0
    assert pool.resets_at == datetime(2026, 12, 16, 14, 11, 34, 415000, tzinfo=timezone.utc).timestamp()
    assert pool.products == [{'name': 'Grok Bot', 'percent': 1.0}]
    assert grok_pool.parse({'config': {}}).error and grok_pool.parse(['lạ']).error


async def test_grok_pool_is_off_without_xai(clean):
    assert await grok_pool.state() is None


@pytest.fixture
def grok(monkeypatch):
    """Peto chạy bằng xAI; mỗi lần đọc hạn mức trả số do bài kiểm tra đặt, và đếm số lần gọi."""
    monkeypatch.setattr(config, 'AI_PROVIDER', 'xai')
    reading = {'pool': grok_pool.Pool(percent=50.0, resets_at=time.time() + DAY), 'calls': 0}

    async def fake_fetch():
        reading['calls'] += 1
        current = reading['pool']
        return grok_pool.Pool(percent=current.percent, resets_at=current.resets_at, products=current.products,
                              error=current.error)
    monkeypatch.setattr(grok_pool, '_fetch', fake_fetch)
    return reading


async def test_nearly_full_grok_pool_pauses_everyone_but_the_owner(clean, grok, monkeypatch):
    now = time.time()
    assert await limits.check(THIRD) is None
    grok['pool'] = grok_pool.Pool(percent=93.0, resets_at=now + 2 * DAY)
    grok_pool.clear()
    block = await limits.check(THIRD)
    assert block.scope == 'global' and 'hạn mức Grok' in block.message
    assert block.resets_at == pytest.approx(now + 2 * DAY)
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({ADMIN}))
    assert await limits.check(ADMIN) is None
    monkeypatch.setattr(config, 'GROK_POOL_GUARD_PERCENT', 0.0)
    assert await limits.check(THIRD) is None


async def test_unreadable_grok_pool_never_blocks(clean, grok):
    grok['pool'] = grok_pool.Pool(error='xAI trả HTTP 500.')
    assert await limits.check(THIRD) is None


async def test_turns_never_wait_for_a_stale_grok_reading(clean, grok):
    first = await grok_pool.state()
    assert first.percent == 50.0 and grok['calls'] == 1
    assert await grok_pool.state() is first and grok['calls'] == 1          # còn mới: không gọi lại
    grok['pool'] = grok_pool.Pool(percent=95.0, resets_at=time.time() + DAY)
    stale = time.time() + grok_pool.REFRESH_SECONDS + 1
    assert (await grok_pool.state(stale, wait=False)).percent == 50.0        # số cũ trả ngay, đọc lại chạy nền
    await grok_pool._refreshing
    assert grok['calls'] == 2 and (await grok_pool.state()).percent == 95.0


async def test_admin_sees_the_grok_pool(clean, client, grok, monkeypatch):
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    grok['pool'] = grok_pool.parse(GROK_BILLING)
    body = (await client.get('/api/admin/usage/accounts')).json()
    assert body['grok_pool']['percent'] == 1.0 and body['grok_pool']['guard_percent'] == config.GROK_POOL_GUARD_PERCENT
    assert body['grok_pool']['products'] == [{'name': 'Grok Bot', 'percent': 1.0}]



async def test_plan_name_sits_with_the_account_like_claude(clean, client, monkeypatch):
    """10/12/2026: chủ web muốn tên gói tiếng Anh như mọi app (Free, Plus) và Owner cho chủ web, cạnh tên ở thanh bên."""
    assert (await client.get('/api/auth/me')).json()['user']['plan'] == 'Free'
    async with connect() as conn:
        await conn.execute('INSERT INTO usage_tiers (owner, tier, set_at) VALUES (?, ?, ?)', (TEST_OWNER, 'plus', time.time()))
        await conn.commit()
    assert (await client.get('/api/auth/me')).json()['user']['plan'] == 'Plus'
    monkeypatch.setattr(config, 'OWNER_ACCOUNTS', frozenset({TEST_OWNER}))
    assert (await client.get('/api/auth/me')).json()['user']['plan'] == 'Owner'
    usage = (await client.get('/api/usage')).json()
    assert usage['tier_label'] == 'Owner'


async def _sent_mail(monkeypatch):
    from features.accounts import email_login
    sent = []

    async def fake_deliver(to, subject, text, html, key):
        sent.append({'to': to, 'subject': subject, 'text': text, 'key': key})
    monkeypatch.setattr(email_login, 'deliver', fake_deliver)
    return sent


async def _settle():
    import asyncio
    await asyncio.gather(*list(grok_pool._mail_tasks))


async def test_unreadable_grok_pool_mails_the_owner_once_then_when_it_recovers(clean, grok, monkeypatch):
    """11/12/2026: không đọc được hạn mức Grok 30 phút thì gửi một thư; đọc lại được thì gửi thêm một thư."""
    monkeypatch.setattr(config, 'ALERT_EMAIL', 'chu-web@example.com')
    monkeypatch.setattr(config, 'RESEND_API_KEY', 're_test')
    monkeypatch.setattr(config, 'GROK_POOL_ALERT_MINUTES', 30.0)
    sent = await _sent_mail(monkeypatch)
    now = time.time()
    grok['pool'] = grok_pool.Pool(error='xAI trả HTTP 401.')
    await grok_pool.state(now)
    await grok_pool.state(now + 20 * 60)
    await _settle()
    assert sent == []                                       # chưa đủ 30 phút
    await grok_pool.state(now + 31 * 60)
    await grok_pool.state(now + 50 * 60)
    await _settle()
    assert len(sent) == 1 and sent[0]['to'] == 'chu-web@example.com'
    assert sent[0]['subject'] == 'Peto không đọc được hạn mức Grok' and 'HTTP 401' in sent[0]['text']
    grok['pool'] = grok_pool.Pool(percent=12.0, resets_at=now + DAY)
    await grok_pool.state(now + 52 * 60)
    await _settle()
    assert len(sent) == 2 and sent[1]['subject'] == 'Peto đọc lại được hạn mức Grok' and '12%' in sent[1]['text']
    # Đợt lỗi mới bắt đầu đếm lại từ đầu, khóa thư khác đợt trước.
    grok['pool'] = grok_pool.Pool(error='Chưa kết nối được tới xAI.')
    await grok_pool.state(now + 60 * 60)
    await grok_pool.state(now + 95 * 60)
    await _settle()
    assert len(sent) == 3 and sent[2]['key'] != sent[0]['key']


async def test_a_short_glitch_or_no_alert_address_sends_nothing(clean, grok, monkeypatch):
    sent = await _sent_mail(monkeypatch)
    monkeypatch.setattr(config, 'RESEND_API_KEY', 're_test')
    monkeypatch.setattr(config, 'GROK_POOL_ALERT_MINUTES', 30.0)
    now = time.time()
    monkeypatch.setattr(config, 'ALERT_EMAIL', 'chu-web@example.com')
    grok['pool'] = grok_pool.Pool(error='xAI trả HTTP 502.')
    await grok_pool.state(now)
    grok['pool'] = grok_pool.Pool(percent=5.0)
    await grok_pool.state(now + 10 * 60)                    # lỗi chốc lát rồi ổn: không thư nào
    monkeypatch.setattr(config, 'ALERT_EMAIL', '')
    grok['pool'] = grok_pool.Pool(error='xAI trả HTTP 502.')
    await grok_pool.state(now + 20 * 60)
    await grok_pool.state(now + 60 * 60)                    # lỗi lâu nhưng chưa đặt địa chỉ: chỉ ghi log
    await _settle()
    assert sent == []
