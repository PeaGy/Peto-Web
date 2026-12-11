import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openSidebar, noPageOverflow } from './fixtures';

// Cài đặt → Tài khoản → Máy chạy Peto Agent (11/12/2026, theo bảng "Where you're logged in" của Claude). Trước đó là
// mục Cài đặt → Peto Agent riêng, kèm số bước trong ngày.
const HOUR = 3600;
const now = Math.floor(Date.UTC(2026, 11, 11, 8, 0) / 1000);
const DEVICES = [
  { id: 'd1', name: 'LAPTOP-A6IQQS38', created_at: now - 28 * 24 * HOUR, last_used_at: now - 34 * 60 },
  { id: 'd2', name: 'P1046', created_at: now - 40 * 24 * HOUR, last_used_at: now - 11 * 24 * HOUR },
  { id: 'd3', name: 'Bài thi Peto · LAPTOP-A6IQQS38', created_at: now - 60 * 24 * HOUR, last_used_at: now - 54 * 24 * HOUR },
];

async function fixture(page: Page) {
  await page.clock.setFixedTime(new Date(now * 1000));
  await mockPeto(page);
  const state = { devices: [...DEVICES] };
  await page.route('**/api/agent/devices**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() === 'GET') return route.fulfill({ json: { devices: state.devices } });
    if (path === '/api/agent/devices') { state.devices = []; return route.fulfill({ json: { revoked: 3 } }); }
    state.devices = state.devices.filter(device => !path.endsWith(`/${device.id}`));
    return route.fulfill({ json: { revoked: true } });
  });
  return state;
}

async function accountSettings(page: Page) {
  await page.goto('/');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await openSidebar(page);
  await page.getByRole('button', { name: 'Tài khoản · Người kiểm thử' }).click();
  await page.getByRole('menuitem', { name: 'Cài đặt', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cài đặt', exact: true });
  await dialog.getByRole('button', { name: 'Tài khoản', exact: true }).click();
  return dialog;
}

test('Tài khoản có bảng máy chạy Peto Agent; mục Peto Agent riêng không còn', async ({ page }, info) => {
  const state = await fixture(page);
  const dialog = await accountSettings(page);
  await expect(dialog.getByRole('button', { name: 'Peto Agent', exact: true })).toHaveCount(0);
  const table = dialog.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(DEVICES.length + 1);
  await expect(dialog.getByText(/bước/)).toHaveCount(0);
  await table.getByRole('row', { name: /P1046/ }).scrollIntoViewIfNeeded();
  await noPageOverflow(page);
  if (process.env.PETO_SHOTS) await page.screenshot({ path: `${process.env.PETO_SHOTS}/account-devices-${info.project.name}.png` });

  await dialog.getByRole('button', { name: 'Tùy chọn cho P1046' }).click();
  await dialog.getByRole('menuitem', { name: 'Ngắt kết nối' }).click();
  await expect(table.getByRole('row')).toHaveCount(DEVICES.length);
  expect(state.devices.map(device => device.id)).toEqual(['d1', 'd3']);

  await dialog.getByRole('button', { name: 'Ngắt mọi máy' }).click();
  await dialog.getByRole('button', { name: 'Bấm lần nữa để ngắt mọi máy' }).click();
  await expect(dialog.getByText(/Chưa có máy nào/)).toBeVisible();
});
