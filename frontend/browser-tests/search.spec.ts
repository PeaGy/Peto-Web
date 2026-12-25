import { expect, test, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow, openSidebar } from './fixtures';

// Ô Tìm kiếm một cột (25/12/2026): kết quả có câu trích, mở là tới đúng chỗ khớp, kể cả trong câu trả lời rất dài.

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const filler = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name} ${index + 1}: phần này viết dài một chút để trang phải cuộn qua nhiều màn hình trước khi tới chỗ cần tìm.`).join('\n\n');

async function fixture(page: Page) {
  await mockPeto(page);
  const noon = new Date(2026, 11, 25, 14).getTime(), now = noon / 1000, day = 86_400;
  await page.clock.setFixedTime(noon);
  const items = [
    { kind: 'chat', id: 'B', title: 'Lên lịch ôn thi cuối kỳ', at: now, conversation_id: 'B', place: '', message_id: 12, snippet: '…rồi học thêm 50 phút. Uống cà phê thì nên trước 4 giờ chiều để không mất ngủ.' },
    { kind: 'chat', id: 'A', title: 'Quán cà phê yên tĩnh để làm việc', at: now - day, conversation_id: 'A', place: '' },
    { kind: 'document', id: 'D', title: 'Kế hoạch mở quán cà phê', at: now - 5 * day, conversation_id: 'A', place: 'Mở quán', version: 1, format: 'docx', style: 'report', snippet: '…lịch khai trương của quán cà phê nhỏ 20 chỗ.' },
    { kind: 'imagine', id: 'M', title: 'Ly cà phê trên bàn gỗ, nắng sớm', at: now - 6 * day, conversation_id: null, place: '' },
    { kind: 'project', id: 'P', title: 'Mở quán cà phê', at: now - 5 * day, conversation_id: null, place: '', count: 4 },
    { kind: 'chat', id: 'B2', title: 'Ghi chú dài gửi hôm qua', at: now - day, conversation_id: 'B', place: '', message_id: 13, snippet: '…nhớ mua trà zaxu ở cuối danh sách' },
    { kind: 'chat', id: 'C', title: 'Sửa lỗi hàm tính tổng trong bảng lương tháng mười hai của cả phòng kinh doanh', at: now - 40 * day, conversation_id: 'A', place: '' }];
  const sent: string[] = [];
  await page.route('**/api/library/search*', route => {
    const url = new URL(route.request().url()), query = plain(url.searchParams.get('q') ?? ''), kind = url.searchParams.get('kind');
    const kinds: Record<string, string[]> = { chats: ['chat'], documents: ['document', 'file'], images: ['image', 'imagine'], projects: ['project'] };
    const found = items.filter(item => (kind === 'all' || kinds[kind!].includes(item.kind)) && (plain(item.title).includes(query) || query && plain(item.snippet ?? '').includes(query)));
    return route.fulfill({ json: { items: query ? found : found.map(({ ...item }) => { delete item.snippet; delete item.message_id; return item; }), has_more: false } });
  });
  await page.route('**/api/library/thumbs/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#a0683c"/></svg>' }));
  await page.route('**/api/conversations/B/messages*', route => route.fulfill({ json: { messages: [
    { id: 10, role: 'user', content: 'Lên lịch ôn thi giúp mình' }, { id: 11, role: 'assistant', content: filler('Đoạn mở đầu', 12), status: 'complete' },
    { id: 12, role: 'assistant', content: `${filler('Đoạn trước', 30)}\n\nMỗi tối học 50 phút. Uống **cà** phê thì nên trước 4 giờ chiều.\n\n${filler('Đoạn sau', 30)}`, status: 'complete' },
    { id: 13, role: 'user', content: `${Array.from({ length: 40 }, (_, index) => `Dòng ghi chú ${index + 1}`).join('\n')}\nnhớ mua trà zaxu` },
    { id: 14, role: 'assistant', content: filler('Đoạn cuối', 12), status: 'complete' }] } }));
  await page.route('**/api/chat', route => { sent.push(route.request().postData() ?? ''); return route.fulfill({ status: 500, json: {} }); });
  return { sent };
}
const box = (page: Page) => page.getByRole('combobox', { name: 'Tìm kiếm' });
const inView = (page: Page, text: string) => page.evaluate(wanted => {
  const walker = document.createTreeWalker(document.querySelector('.messages')!, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) if (walker.currentNode.textContent!.includes(wanted)) {
    const rect = walker.currentNode.parentElement!.getBoundingClientRect();
    return rect.top > 40 && rect.bottom < window.innerHeight - 60;
  }
  return null;
}, text);

test('mở, gõ, đổi loại: một cột, không tràn, cả nền sáng và tối', async ({ page }, info) => {
  await fixture(page);
  await page.goto('/');
  await openSidebar(page);
  await page.locator('.app-nav').getByRole('button', { name: 'Tìm kiếm' }).click();
  await expect(box(page)).toBeFocused();
  const dialog = page.getByRole('dialog', { name: 'Tìm kiếm' });
  await expect(dialog.getByRole('option')).toHaveCount(8);
  await page.screenshot({ path: info.outputPath('1-gan-day.png') });
  await box(page).fill('ca phe');
  await expect(dialog.getByRole('option')).toHaveCount(6);
  await expect(dialog.locator('mark').first()).toHaveText('cà phê');
  await expect(dialog.locator('.search-thumb img')).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('2-tim.png') });
  if (info.project.name === 'mobile') for (const row of await dialog.getByRole('option').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await dialog.getByRole('button', { name: 'Dự án' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await expect(box(page)).toBeFocused();
  await dialog.getByRole('button', { name: 'Tất cả' }).click();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await expect(dialog.getByRole('option')).toHaveCount(6);
  await page.screenshot({ path: info.outputPath('3-sang.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('mở kết quả là đứng ngay ở chỗ khớp, giữa câu trả lời dài lẫn trong tin nhắn đang gập', async ({ page }, info) => {
  await fixture(page);
  await page.goto('/chat/A');
  await expect(page.locator('.messages article').first()).toBeVisible();
  const open = async (query: string, title: string) => {
    await page.keyboard.press('Control+k');
    await box(page).fill(query);
    await expect(page.locator('.search-row mark').first()).toBeVisible();
    // Máy tính mở bằng Enter, điện thoại chạm vào kết quả.
    if (info.project.name === 'mobile') await page.getByRole('option', { name: title }).click();
    else await box(page).press('Enter');
    await expect(page).toHaveURL(/\/chat\/B$/);
  };
  await open('cà phê', 'Lên lịch ôn thi cuối kỳ');
  await expect(page.locator('article[data-message-id="12"]')).toBeFocused();
  await expect.poll(() => inView(page, 'Mỗi tối học 50 phút')).toBe(true);
  expect(await page.evaluate(() => [...(CSS.highlights.get('search-hit') ?? [])].map(String))).toEqual(['cà phê']);
  await page.screenshot({ path: info.outputPath('4-toi-tin-nhan.png') });
  // Vẫn đứng yên ở đó sau khi trang ổn định, không bị kéo về đáy.
  await page.waitForTimeout(500);
  expect(await inView(page, 'Mỗi tối học 50 phút')).toBe(true);
  // Viền mờ quanh tin tự mất, không để lại viền trắng của trình duyệt.
  await expect(page.locator('article[data-message-id="12"]')).toHaveCSS('outline-style', 'none');
  // Cuộc này đang mở sẵn: vẫn tới được chỗ khác, và tin dài đang gập được mở ra.
  await open('zaxu', 'Ghi chú dài gửi hôm qua');
  await expect(page.getByRole('button', { name: 'Thu gọn', exact: true })).toBeVisible();
  // Dòng cuối của tin (chỗ khớp) nằm trong màn hình.
  await expect.poll(() => page.evaluate(() => {
    const rect = ([...(CSS.highlights.get('search-hit') ?? [])][0] as Range | undefined)?.getBoundingClientRect();
    return Boolean(rect && rect.top > 40 && rect.bottom < window.innerHeight - 60);
  })).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/\/chat\/A$/);
});

test('dùng bàn phím: xuống, Enter mở dự án; Hỏi Peto chỉ đặt chữ vào ô nhắn', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile');
  const { sent } = await fixture(page);
  await page.route('**/api/projects', route => route.fulfill({ json: { projects: [{ id: 'P', name: 'Mở quán cà phê', created_at: 1, updated_at: 1, conversation_count: 4 }] } }));
  await page.goto('/chat/A');
  await expect(page.locator('.messages article').first()).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('quán cà phê');
  await expect(page.getByRole('option')).toHaveCount(4);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects\/P$/);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('pha trà sữa');
  await expect(page.getByText('Không tìm thấy gì khớp.')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toHaveValue('pha trà sữa');
  await expect(page.getByLabel('Nhắn cho Peto', { exact: true })).toBeFocused();
  expect(sent).toEqual([]);
});
