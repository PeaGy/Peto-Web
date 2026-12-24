import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openSidebar, noPageOverflow } from './fixtures';

// Hộp Cài đặt kiểu "Kẻ thoáng" (24/12/2026): sáu mục, khối xám giữ chỗ lúc tải và không hàng nào nhảy khi dữ liệu tới.
const NOW = Math.floor(Date.UTC(2026, 11, 24, 8, 0) / 1000);
const DAY = 86400;
const memory = (id: number, section: string, title: string, summary: string) => ({ id, section, title, summary, details: ['Một ý'],
  fixed: false, legacy: false, created_at: NOW - 9 * DAY, updated_at: NOW - id * DAY });
const conversation = (id: string, title: string, days: number) => ({ id, title, project_id: null, archived: true, created_at: NOW - days * DAY,
  updated_at: NOW - days * DAY, message_count: 2, title_state: 'generated' });
const DATA: Record<string, unknown> = {
  '/api/profile': { profile: { full_name: 'Nguyễn An', nickname: 'An', occupation: 'student', instructions: 'Trả lời ngắn gọn.' },
    limits: { full_name: 80, nickname: 40, instructions: 1500 }, occupations: [{ value: 'student', label: 'Học sinh, sinh viên' }] },
  '/api/usage': { measuring: false, unlimited: false, tier: 'basic', tier_label: 'Free', started_at: NOW - 4 * DAY, resets_at: NOW + 3 * DAY,
    used_percent: 47.2, groups: [{ key: 'chat', label: 'Trò chuyện', percent: 24 }, { key: 'agent', label: 'Peto Agent', percent: 15.1 },
      { key: 'companion', label: 'Companion', percent: 6 }, { key: 'imagine', label: 'Tạo ảnh', percent: 2.1 }],
    session: { hours: 5, share_percent: 30, started_at: NOW - 7200, resets_at: NOW + 3 * 3600, used_percent: 22 }, blocked: null, resets: [], unpriced_calls: 0 },
  '/api/agent/devices': { devices: [{ id: 'd1', name: 'LAPTOP-AN', created_at: NOW - 48 * DAY, last_used_at: NOW - 3600 },
    { id: 'd2', name: 'LAPTOP-AN', created_at: NOW - 98 * DAY, last_used_at: NOW - 2 * DAY }] },
  '/api/account/discord-memory': { enabled: true, available: true },
  '/api/companion/memory': { available: true, enabled: true, past_chats: true, pending: false, sorting: false, limit: 20, memories: [
    memory(1, 'you', 'Hồ sơ', 'Bạn là ai, đang làm gì'), memory(2, 'topic', 'Máy và game', 'Máy mới và tiến trình game'), memory(3, 'area', 'Đồ án', 'Mạch đo nhiệt độ dùng ESP32')] },
  '/api/connectors': { connectors: [{ id: 'github', name: 'GitHub', configured: true, status: 'connected', login: 'nguoi-kiem-thu', updated_at: 1,
    install_url: 'https://github.com/apps/peto-test/installations/new' }] },
  '/api/shares': { shares: [{ id: 'link-1', conversation_id: 'A', title: 'Một cửa hàng giảm giá 20%', include_images: true, created_at: NOW - 3 * DAY, updated_at: NOW - 3 * DAY, message_count: 2 }] },
};
const ARCHIVED = { has_more: false, conversations: [conversation('X', 'Bài toán 12 đồng xu giả', 4), conversation('Y', 'Tán xạ ánh sáng làm trời xanh', 6)] };

async function setup(page: Page) {
  await page.clock.setFixedTime(new Date(NOW * 1000));
  await mockPeto(page);
  let open: () => void = () => {};
  const state = { gate: Promise.resolve(), hold() { state.gate = new Promise<void>(resolve => { open = resolve; }); }, release: () => open() };
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const body = url.pathname === '/api/conversations' && url.searchParams.get('archived') === 'true' ? ARCHIVED : DATA[url.pathname];
    if (route.request().method() !== 'GET' || !body) return route.fallback();
    await state.gate;
    return route.fulfill({ json: body });
  });
  await page.goto('/');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await openSidebar(page);
  await page.getByRole('button', { name: 'Tài khoản · Người kiểm thử' }).click();
  await page.getByRole('menuitem', { name: 'Cài đặt', exact: true }).click();
  return { state, dialog: page.getByRole('dialog', { name: 'Cài đặt', exact: true }) };
}

const PAGES = [
  ['Tài khoản', 'Máy chạy Peto Agent'], ['Mức dùng', 'Tuần này dùng vào đâu'], ['Giao diện', 'Khi Peto đang làm'], ['Cá nhân hóa', 'Hướng dẫn cho Peto'],
  ['Trí nhớ', 'Peto đang nhớ'], ['Dữ liệu và kết nối', 'Cuộc trò chuyện'],
] as const;

test('sáu mục, ba cụm; lúc tải có khối xám và nhãn không xê dịch khi dữ liệu tới', async ({ page }, info) => {
  const { state, dialog } = await setup(page);
  await expect(dialog.locator('.settings-nav-item')).toHaveText(PAGES.map(([name]) => name));
  await expect(dialog.locator('.settings-nav-list')).toHaveCount(3);
  const mobile = info.project.name === 'mobile';
  const shot = async (name: string) => {
    if (process.env.PETO_SHOTS) await dialog.screenshot({ path: `${process.env.PETO_SHOTS}/${info.project.name}-${name}.png` });
  };
  await shot('danh-sach');
  for (const [index, [name, group]] of PAGES.entries()) {
    state.hold();
    await dialog.getByRole('button', { name, exact: true }).click();
    const heading = dialog.getByRole('heading', { name: group, exact: true });
    await expect(heading).toBeVisible();
    const waiting = dialog.locator('.settings-page:not([hidden]) .settings-pending[data-state="waiting"]');
    if (name !== 'Giao diện') {
      expect(await waiting.count()).toBeGreaterThan(0);
      // Quá 250 ms thì khối xám đã hiện hẳn.
      await expect.poll(() => waiting.first().evaluate(node => getComputedStyle(node, '::after').opacity)).toBe('1');
    }
    await page.waitForTimeout(150);
    const before = await heading.boundingBox();
    await shot(`${index + 1}-cho`);
    state.release();
    await expect(waiting).toHaveCount(0);
    const after = await heading.boundingBox();
    expect(Math.abs(after!.y - before!.y), name).toBeLessThanOrEqual(1);
    await page.waitForTimeout(200);
    await noPageOverflow(page);
    expect(await dialog.locator('.settings-page-body').evaluate(node => node.scrollWidth <= node.clientWidth), name).toBe(true);
    await shot(`${index + 1}-xong`);
    if (mobile) await dialog.getByRole('button', { name: 'Quay lại danh sách cài đặt' }).click();
  }
  // Mục đã xem rồi thì mở lại không có khối xám nữa, kể cả khi đang tải lại.
  state.hold();
  await dialog.getByRole('button', { name: 'Trí nhớ', exact: true }).click();
  await expect(dialog.getByText('Máy mới và tiến trình game')).toBeVisible();
  await expect(dialog.locator('.settings-page:not([hidden]) .settings-pending[data-state="waiting"]')).toHaveCount(0);
  state.release();
});

test('Dữ liệu và kết nối: đếm, mở trang con rồi quay lại đúng chỗ', async ({ page }, info) => {
  const { dialog } = await setup(page);
  await dialog.getByRole('button', { name: 'Dữ liệu và kết nối', exact: true }).click();
  await expect(dialog.getByText('2 cuộc')).toBeVisible();
  await expect(dialog.getByText('1 link')).toBeVisible();
  for (const [button, title, item] of [['Quản lý đã lưu trữ', 'Đã lưu trữ', 'Bài toán 12 đồng xu giả'], ['Quản lý link chia sẻ', 'Link chia sẻ', 'Một cửa hàng giảm giá 20%']]) {
    await dialog.getByRole('button', { name: button }).click();
    await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(dialog.getByText(item)).toBeVisible();
    const back = dialog.getByRole('button', { name: 'Quay lại Dữ liệu và kết nối' });
    await expect(back).toBeFocused();
    await noPageOverflow(page);
    if (process.env.PETO_SHOTS) await dialog.screenshot({ path: `${process.env.PETO_SHOTS}/${info.project.name}-con-${title.length}.png` });
    await back.click();
    await expect(dialog.getByRole('button', { name: button })).toBeFocused();
  }
});
