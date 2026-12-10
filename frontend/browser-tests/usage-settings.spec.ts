import { expect, test } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

const NOW = Math.floor(Date.now() / 1000);
const usage = {
  measuring: false, unlimited: false, tier: 'basic', tier_label: 'Free',
  started_at: NOW - 4 * 86400, resets_at: NOW + 3 * 86400, used_percent: 47.2,
  groups: [{ key: 'chat', label: 'Trò chuyện', percent: 24 }, { key: 'agent', label: 'Peto Agent', percent: 15.1 },
    { key: 'companion', label: 'Companion', percent: 6 }, { key: 'imagine', label: 'Tạo ảnh', percent: 2.1 }],
  session: { hours: 5, share_percent: 30, started_at: NOW - 2 * 3600, resets_at: NOW + 3 * 3600, used_percent: 22 },
  blocked: null, resets: [{ id: 4, granted_at: NOW - 3600, expires_at: NOW + 6 * 86400 }], unpriced_calls: 0,
};

// Cài đặt → Mức dùng, mẫu "Hai thanh" (10/12/2026): mở thẳng bằng ?settings=muc-dung, số liệu giả từ /api/usage.
test('mục Mức dùng hiện thanh Phiên và Tuần, vạch Bây giờ và lượt đặt lại trên máy tính lẫn điện thoại', async ({ page }, info) => {
  await mockPeto(page);
  await page.route('**/api/usage', route => route.fulfill({ json: usage }));
  await page.goto('/?settings=muc-dung');
  const panel = page.locator('.usage-panel');
  await expect(panel).toContainText('Phiên hiện tại');
  await expect(panel).toContainText('Tuần này');
  await expect(panel).toContainText('Bây giờ: ngày 5/7');
  await expect(panel).toContainText('Đúng nhịp.');
  await expect(panel.getByRole('button', { name: 'Dùng ngay' })).toBeVisible();
  // Phần tô của thanh Tuần đúng 47% bề ngang.
  const share = await panel.locator('.usage-track').nth(1).evaluate(track =>
    track.querySelector('.usage-track-fill')!.getBoundingClientRect().width / track.getBoundingClientRect().width);
  expect(share).toBeGreaterThan(0.44);
  expect(share).toBeLessThan(0.5);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('usage.png') });
});

test('hết mức tuần thì khung chat báo giờ đặt lại và khóa nút gửi', async ({ page }, info) => {
  await mockPeto(page);
  await page.route('**/api/usage', route => route.fulfill({ json: { ...usage, used_percent: 100,
    blocked: { scope: 'week', resets_at: NOW + 3 * 86400, message: 'Bạn đã dùng hết mức dùng tuần này.' } } }));
  await page.goto('/');
  const banner = page.locator('.usage-banner.blocked');
  await expect(banner).toContainText('Hết mức dùng tuần này.');
  await expect(banner.getByRole('button', { name: 'Dùng lượt đặt lại' })).toBeVisible();
  await page.getByRole('textbox').first().fill('Chào Peto');
  await expect(page.getByRole('button', { name: 'Gửi', exact: true })).toBeDisabled();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('usage-blocked.png') });
});

test('tên gói nằm cạnh tên ở góc thanh bên, như Claude', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'Điện thoại giấu thanh bên sau nút menu.');
  await mockPeto(page);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { authenticated: true, login_configured: true,
    providers: { discord: true }, user: { id: 'acc-1', provider: 'discord', username: 'peagy', display_name: 'Peagy',
      avatar_url: '', plan: 'Owner' } } }));
  await page.goto('/');
  const account = page.getByRole('button', { name: 'Tài khoản · Peagy · Owner' });
  await expect(account.locator('.account-title')).toHaveText('Peagy· Owner');
  await account.screenshot({ path: info.outputPath('account-plan.png') });
});
