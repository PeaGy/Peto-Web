import { test, expect, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow, openSidebar, title } from './fixtures';

// Thanh bên theo Claude và trang Dự án (25/12/2026). PETO_SHOTS=<thư mục> thì lưu ảnh từng bước.
const DAY = 86_400;
const noon = Math.floor(new Date(2026, 11, 25, 12).getTime() / 1000);
const chat = (id: string, name: string, days: number, extra = {}) => ({ id, title: name, created_at: 1, updated_at: noon - days * DAY, message_count: 2, title_state: 'generated', ...extra });
const list = () => [
  chat('G', 'Ghi chú học tiếng Nhật', 3, { pinned: true }),
  chat('A', title, 0),
  chat('B', 'So sánh máy lọc không khí dưới 5 triệu cho phòng ngủ nhỏ', 1),
  chat('C', 'Đề cương chương 1', 2, { project_id: 'P' }),
  ...Array.from({ length: 22 }, (_, index) => chat(`x${index}`, `Cuộc trò chuyện số ${index + 1}`, 10 + index * 5)),
];

async function setup(page: Page) {
  const CHATS = list().map(item => ({ ...item }));
  await page.clock.setFixedTime(noon * 1000);
  const state = await mockPeto(page, { preservePreferences: true });
  let release: (() => void) | null = null;
  const gate = { hold: false, open: () => { gate.hold = false; release?.(); } };
  const patches: Record<string, unknown>[] = [];
  await page.route('**/api/projects', route => route.fulfill({ json: { projects: [
    { id: 'P', name: 'Luận văn', created_at: 1, updated_at: 2, conversation_count: 1 },
    { id: 'Q', name: 'Nhà mới', created_at: 1, updated_at: 1, conversation_count: 0 }] } }));
  await page.route('**/api/conversations?*', async route => {
    if (gate.hold) await new Promise<void>(resolve => { release = resolve; });
    const query = new URL(route.request().url()).searchParams, project = query.get('project_id');
    if (Number(query.get('offset')) > 0) return route.fulfill({ json: { has_more: true, conversations: [] } });
    await route.fulfill({ json: { has_more: !project, conversations: project ? CHATS.filter(item => 'project_id' in item && item.project_id === project) : CHATS } });
  });
  await page.route('**/api/conversations/*', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    patches.push(route.request().postDataJSON());
    Object.assign(CHATS.find(item => route.request().url().endsWith(`/${item.id}`))!, route.request().postDataJSON());
    return route.fulfill({ json: { updated: true } });
  });
  return { ...state, gate, patches, total: CHATS.length };
}
const shot = async (page: Page, project: string, name: string) => {
  if (process.env.PETO_SHOTS) await page.screenshot({ path: `${process.env.PETO_SHOTS}/${project}-${name}.png` });
};

test('khối xám lúc tải rồi đủ Đã ghim, Gần đây; gập nhóm và nhóm theo ngày được nhớ qua F5', async ({ page }, info) => {
  const { gate, total } = await setup(page);
  gate.hold = true;
  await page.goto('/');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeVisible();
  await openSidebar(page);
  const sidebar = page.locator('.sidebar');
  await expect(sidebar.getByRole('status', { name: 'Đang tải danh sách hội thoại' })).toBeVisible();
  await expect(sidebar.getByText('Chưa có cuộc trò chuyện nào.')).toHaveCount(0);
  await page.waitForTimeout(500);
  await shot(page, info.project.name, 'cho');
  gate.open();
  const pinned = sidebar.getByRole('navigation', { name: 'Đã ghim' }), recent = sidebar.getByRole('navigation', { name: 'Gần đây' });
  await expect(pinned.getByRole('button', { name: 'Ghi chú học tiếng Nhật', exact: true })).toBeVisible();
  await expect(recent.locator('.conv')).toHaveCount(total - 1);
  await shot(page, info.project.name, 'mo');
  await noPageOverflow(page);

  await sidebar.getByRole('button', { name: 'Đã ghim', exact: true }).click();
  await expect(pinned).toBeHidden();
  await sidebar.getByRole('button', { name: 'Gần đây', exact: true }).hover();
  await sidebar.getByRole('button', { name: 'Tùy chọn mục Gần đây' }).click();
  await page.waitForTimeout(350);
  await shot(page, info.project.name, 'loc');
  await page.getByRole('button', { name: 'Nhóm theo ngày' }).click();
  for (const name of ['Hôm nay', 'Hôm qua', '7 ngày qua', 'Tháng 12', 'Tháng 11']) await expect(recent.getByRole('group', { name, exact: true })).toBeVisible();
  await shot(page, info.project.name, 'ngay');
  await page.reload();
  await openSidebar(page);
  await expect(recent.getByRole('group', { name: 'Hôm nay', exact: true })).toBeVisible();
  await expect(pinned).toBeHidden();
});

test('máy tính: thu gọn ẩn hẳn, nút mở đứng đúng chỗ cũ ở mọi trang, tiêu điểm đi theo', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc');
  await setup(page);
  await page.goto('/');
  const sidebar = page.locator('.sidebar'), close = sidebar.getByRole('button', { name: 'Thu gọn thanh bên' });
  await expect(sidebar.locator('.conv').first()).toBeVisible();
  const before = (await close.boundingBox())!;
  await close.focus();
  await page.keyboard.press('Enter');
  await expect(sidebar).toBeHidden();
  const open = page.getByRole('button', { name: 'Mở danh sách hội thoại' });
  await expect(open).toBeFocused();
  const after = (await open.boundingBox())!;
  expect(Math.abs(after.x + after.width / 2 - before.x - before.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.y + after.height / 2 - before.y - before.height / 2)).toBeLessThanOrEqual(1);
  await shot(page, 'pc', 'gon');
  for (const path of ['/imagine', '/projects']) {
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'Mở menu' })).toBeVisible();
    await expect(sidebar).toBeHidden();
    await shot(page, 'pc', `gon-${path.slice(1)}`);
  }
  await page.getByRole('button', { name: 'Mở menu' }).click();
  await expect(sidebar).toBeVisible();
  await expect(close).toBeFocused();
});

test('máy tính: thẻ tên đầy đủ khi rê chuột, chuột phải mở menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc');
  await setup(page);
  await page.goto('/');
  const row = page.getByRole('button', { name: /^So sánh máy lọc/ });
  await row.hover();
  await expect(page.getByRole('tooltip')).toContainText('cho phòng ngủ nhỏ');
  await expect(page.getByRole('tooltip')).toContainText('Cập nhật hôm qua');
  await shot(page, 'pc', 'the');
  await row.click({ button: 'right' });
  const menu = page.getByRole('dialog', { name: 'Tùy chọn hội thoại' });
  await expect(menu.getByRole('button', { name: 'Đổi tên' })).toBeVisible();
  await shot(page, 'pc', 'menu');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/');
});

test('máy tính: kéo lên Đã ghim để ghim, kéo xuống Gần đây để bỏ ghim, Escape thì thôi', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc');
  const { patches } = await setup(page);
  await page.goto('/');
  const sidebar = page.locator('.sidebar'), pinned = sidebar.getByRole('navigation', { name: 'Đã ghim' });
  const name = 'Cuộc trò chuyện số 2', row = sidebar.getByRole('button', { name, exact: true });
  const grab = async (y: number) => {
    const from = (await row.boundingBox())!;
    await page.mouse.move(from.x + 60, from.y + 15);
    await page.mouse.down();
    await page.mouse.move(from.x + 62, y, { steps: 6 });
  };
  const zone = async (group: string) => { const box = (await sidebar.locator(`[data-drop="${group}"]`).boundingBox())!; return box.y + 20; };
  await grab(await zone('pinned'));
  await expect(pinned.getByText('Thả ra để ghim')).toBeVisible();
  await expect(page.locator('.conv-ghost')).toHaveText(name);
  await shot(page, 'pc', 'keo');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.conv-ghost')).toHaveCount(0);
  expect(patches).toEqual([]);

  await grab(await zone('pinned'));
  await page.mouse.up();
  await expect(pinned.getByRole('button', { name, exact: true })).toBeVisible();
  await expect.poll(() => patches).toEqual([{ pinned: true }]);
  await page.waitForTimeout(300);
  await grab(await zone('recent'));
  await page.mouse.up();
  await expect.poll(() => patches).toEqual([{ pinned: true }, { pinned: false }]);
  await expect(pinned.getByRole('button', { name, exact: true })).toHaveCount(0);
  // Kéo thả không mở cuộc trò chuyện.
  expect(new URL(page.url()).pathname).toBe('/');
});

test('điện thoại: nhấn giữ mở menu từ dưới lên mà không mở cuộc trò chuyện; cuộn thì không', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  const { patches } = await setup(page);
  await page.goto('/');
  await openSidebar(page);
  await page.waitForTimeout(320);
  const row = page.getByRole('button', { name: /^So sánh máy lọc/ }), box = (await row.boundingBox())!;
  const x = Math.round(box.x + 80), y = Math.round(box.y + box.height / 2);
  const touch = await page.context().newCDPSession(page);
  const menu = page.getByRole('dialog', { name: 'Tùy chọn hội thoại' });
  // Kéo để cuộn: không mở menu dù ngón tay ở lại lâu.
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 60 }] });
  await page.waitForTimeout(700);
  await expect(menu).toHaveCount(0);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.locator('.sidebar-scroll').evaluate(node => { node.scrollTop = 0; });
  await page.waitForTimeout(200);

  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await expect(menu).toBeVisible();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  await expect(menu).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  const sheet = (await menu.boundingBox())!, screen = page.viewportSize()!;
  expect(sheet.width).toBe(screen.width);
  expect(Math.round(sheet.y + sheet.height)).toBe(screen.height);
  await shot(page, 'mobile', 'giu');
  await menu.getByRole('button', { name: 'Ghim', exact: true }).tap();
  await expect.poll(() => patches).toEqual([{ pinned: true }]);
  // Chạm thường vẫn mở cuộc trò chuyện.
  await page.getByRole('button', { name: title, exact: true }).tap();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/chat/A');
  await expect(page.locator('.sidebar')).toBeHidden();
});

test('điện thoại: ngăn kéo phủ kín, ô tìm ở lại khi cuộn, ✕ đóng lại', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  await setup(page);
  await page.goto('/');
  await openSidebar(page);
  const sidebar = page.locator('.sidebar'), search = sidebar.getByRole('button', { name: 'Tìm kiếm' });
  await page.waitForTimeout(320);
  expect((await sidebar.boundingBox())!.width).toBe(page.viewportSize()!.width);
  const top = (await search.boundingBox())!.y;
  await sidebar.locator('.sidebar-scroll').evaluate(node => { node.scrollTop = 500; });
  expect(Math.abs((await search.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
  await shot(page, 'mobile', 'cuon');
  await noPageOverflow(page);
  await sidebar.getByRole('button', { name: 'Đóng thanh bên' }).click();
  await expect(sidebar).toBeHidden();
});

test('trang Dự án: danh sách, một dự án, mở cuộc trò chuyện và quay lại', async ({ page }, info) => {
  await setup(page);
  await page.goto('/');
  await openSidebar(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Dự án', exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/);
  const main = page.getByRole('main', { name: /Dự án/ });
  await expect(main.getByRole('heading', { name: 'Dự án' })).toBeVisible();
  await expect(main.getByText('1 cuộc trò chuyện')).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, info.project.name, 'du-an');
  await main.getByRole('button', { name: /^Luận văn/ }).click();
  await expect(page).toHaveURL(/\/projects\/P$/);
  await expect(main.getByRole('heading', { name: 'Luận văn' })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Đề cương chương 1/ })).toBeVisible();
  await shot(page, info.project.name, 'mot-du-an');
  await noPageOverflow(page);
  await main.getByRole('button', { name: 'Dự án', exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/);
  // Mã lạ thì về danh sách.
  await page.goto('/projects/khong-co');
  await expect(page).toHaveURL(/\/projects$/);
});
