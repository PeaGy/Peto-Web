import { test, expect } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

test('đăng nhập từ Peto Agent: trang hỏi phủ kín màn hình, cho phép xong thì vào Peto Web được', async ({ page }) => {
  await mockPeto(page);
  let answer: boolean | undefined;
  await page.route('**/api/agent/device/KXMT-4P2Q', route => {
    if (route.request().method() === 'POST') {
      answer = route.request().postDataJSON().allow;
      return route.fulfill({ json: { allowed: answer, name: 'LAPTOP-PETO' } });
    }
    return route.fulfill({ json: { user_code: 'KXMT-4P2Q', name: 'LAPTOP-PETO', requested_at: 1795067460, expires_in: 500 } });
  });
  await page.goto('/?agent_code=KXMT-4P2Q');
  const screen = page.getByRole('dialog');
  await expect(screen.getByRole('heading', { name: 'Cho Peto Agent dùng tài khoản này?' })).toBeFocused();
  const viewport = page.viewportSize()!;
  expect(await screen.boundingBox()).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
  await noPageOverflow(page);
  // Đang hỏi thì Esc không bỏ qua được: phải chọn Từ chối hoặc Cho phép.
  await page.keyboard.press('Escape');
  await expect(screen.getByRole('button', { name: 'Từ chối' })).toBeVisible();
  await screen.getByRole('button', { name: 'Cho phép', exact: true }).click();
  await expect(screen.getByRole('heading', { name: 'Đã kết nối Peto Agent' })).toBeFocused();
  expect(answer).toBe(true);
  await screen.getByRole('button', { name: 'Về Peto Web' }).click();
  await expect(screen).toHaveCount(0);
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('chào');
  // Tải lại không hỏi lần nữa.
  await page.reload();
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
