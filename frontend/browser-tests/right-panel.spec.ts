import { expect, test, type Page } from '@playwright/test';
import { chatMessages, mockPeto, noPageOverflow, openChat } from './fixtures';

// Khung bên phải của Trò chuyện (23/12/2026): thẻ tệp, Thẻ mới với các ô Tạo mới, kéo mép, phóng rộng và chuyển động.
const versions = [{ version: 1, title: 'Báo cáo thư viện', created_at: 1 }];
const report = { id: 'D1', conversation_id: 'A', title: 'Báo cáo thư viện', version: 1, created_at: 1, format: 'pptx', pages: 3, style: 'clean', content: '{}', versions };
const notes = { ...report, id: 'D2', title: 'Ghi chú họp nhóm', format: null, pages: null, style: 'classic',
  content: '# Ghi chú họp nhóm\n\nTuần này nhóm chốt phần **thiết kế lớp**.\n\n- Vẽ lại sơ đồ mượn sách\n- Viết phần kiểm thử\n\n| Việc | Ai làm |\n| --- | --- |\n| Sơ đồ | An |\n| Kiểm thử | Bình |' };
const pageImage = '<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123"><rect width="794" height="1123" fill="#fff"/><text x="90" y="140" font-size="32">Báo cáo thư viện</text></svg>';
const diagram = '```mermaid\n---\ntitle: Luồng mượn sách\n---\nflowchart TD\n  A[Chọn sách] --> B{Còn sách?}\n  B -->|Có| C[Mượn]\n  B -->|Không| D[Đặt trước]\n```';

async function prepare(page: Page) {
  await mockPeto(page);
  await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [...chatMessages,
    { id: 3, role: 'user', content: 'Vẽ sơ đồ mượn sách' }, { id: 4, role: 'assistant', content: `Sơ đồ đây:\n\n${diagram}`, status: 'complete' }] } }));
  await page.route('**/api/documents**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/preview')) return route.fulfill({ contentType: 'image/svg+xml', body: pageImage });
    if (path.endsWith('/D1')) return route.fulfill({ json: report });
    if (path.endsWith('/D2')) return route.fulfill({ json: notes });
    return route.fulfill({ json: { documents: [report, notes] } });
  });
  await openChat(page);
}
const settled = (page: Page) => expect.poll(() => page.locator('.right-panel').evaluate(node => node.getAnimations().filter(item => item.playState === 'running').length)).toBe(0);
const open = (page: Page) => page.getByRole('button', { name: 'Mở khung bên phải', exact: true }).click();

test('thẻ mới, mở tài liệu và sơ đồ thành thẻ, đóng rồi mở lại vẫn còn thẻ', async ({ page, isMobile }, info) => {
  await prepare(page);
  await open(page); await settled(page);
  const panel = page.locator('.right-panel');
  await expect(panel.getByRole('button', { name: 'Mở Báo cáo thư viện.pptx' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Mở sơ đồ Luồng mượn sách' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('new-tab.png') });
  await panel.getByRole('button', { name: 'Mở Báo cáo thư viện.pptx' }).click();
  await expect(panel.getByRole('img', { name: 'Báo cáo thư viện — trang 1' })).toBeVisible();
  await panel.getByRole('button', { name: 'Slide sau' }).click();
  await panel.getByRole('button', { name: 'Tải xuống' }).click();
  await expect(panel.getByRole('menu', { name: 'Tải tài liệu' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('document.png') });
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('menu')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Thẻ mới' }).click();
  await panel.getByRole('button', { name: 'Mở sơ đồ Luồng mượn sách' }).click();
  await expect(panel.locator('.diagram-pz-content svg')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Đóng thẻ Luồng mượn sách' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('diagram.png') });
  await panel.getByRole('button', { name: 'Thẻ mới' }).click();
  await panel.getByRole('button', { name: 'Mở Ghi chú họp nhóm.docx' }).click();
  await expect(panel.getByRole('textbox', { name: 'Nội dung tài liệu' })).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.screenshot({ path: info.outputPath('article-light.png') });
  await noPageOverflow(page);
  await panel.getByRole('button', { name: 'Đóng khung bên phải' }).click();
  await expect(panel).toBeHidden();
  await open(page);
  const tabs = panel.locator('[data-tab]');
  await expect(tabs).toHaveText(['Báo cáo thư viện.pptx', 'Luồng mượn sách', 'Ghi chú họp nhóm.docx']);
  await tabs.first().click();
  await expect(panel.getByText('Slide 2 / 3')).toBeVisible();
  if (isMobile) expect(await panel.evaluate(node => node.matches(':modal'))).toBe(true);
});

test('ô Tạo mới đặt câu mở đầu vào ô nhắn, giữ chữ đang gõ dở', async ({ page, isMobile }) => {
  await prepare(page);
  const box = page.getByRole('textbox', { name: 'Nhắn cho Peto', exact: true });
  await box.fill('chuyển đổi số');
  await open(page);
  await page.locator('.panel-new-grid').getByRole('button', { name: /Slide/ }).click();
  await expect(box).toHaveValue('Làm slide về chuyển đổi số');
  await expect(box).toBeFocused();
  if (isMobile) await expect(page.locator('.right-panel')).toBeHidden();
  else {
    await page.locator('.panel-new-grid').getByRole('button', { name: /Tài liệu/ }).click();
    await page.getByRole('button', { name: 'Nhờ Peto viết giúp trong chat' }).click();
    await expect(box).toHaveValue('Viết tài liệu về chuyển đổi số');
  }
});

test('kéo mép bám sát tay, nhớ độ rộng, chừa chỗ cho chat; phóng rộng rồi thu lại không mất chỗ đang đọc', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'Màn hẹp khung phủ kín, không có mép kéo.');
  await prepare(page);
  await open(page); await settled(page);
  const panel = page.locator('.right-panel'), handle = page.getByRole('separator', { name: 'Đổi độ rộng khung bên phải' });
  const width = async () => Math.round((await panel.boundingBox())!.width);
  const before = await width(), box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 3, 400); await page.mouse.down();
  await page.mouse.move(box.x + 153, 400);
  expect(Math.abs(await width() - (before - 150))).toBeLessThanOrEqual(1); // đang kéo, đo ngay không chờ
  await page.mouse.move(0, 400, { steps: 4 });
  await page.mouse.up();
  const chat = page.getByRole('main', { name: 'Trò chuyện với Peto' });
  expect(Math.round((await chat.boundingBox())!.width)).toBe(360);
  const wide = await width();
  await page.screenshot({ path: info.outputPath('chat-hep-nhat.png') });
  await noPageOverflow(page);
  await panel.getByRole('button', { name: 'Phóng rộng khung' }).click(); await settled(page);
  expect(await width()).toBe(wide + 360);
  await expect(chat).toBeHidden();
  await panel.getByRole('button', { name: 'Thu khung lại' }).click(); await settled(page);
  await expect(chat).toBeVisible();
  expect(await width()).toBe(wide);
  await handle.dblclick();
  await expect.poll(width).toBe(before);
});

test('khung trượt cùng chat khi mở và đóng, thẻ và menu có chuyển động', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await prepare(page);
  // Chậm lại 10 lần để đo được giữa chừng.
  const frames = await page.context().newCDPSession(page);
  await frames.send('Animation.enable'); await frames.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
  await open(page);
  const panel = page.locator('.right-panel');
  const state = () => panel.evaluate(node => ({ name: getComputedStyle(node).animationName, left: node.getBoundingClientRect().left, width: node.getBoundingClientRect().width, screen: innerWidth,
    chat: document.querySelector('.chat')!.getBoundingClientRect().right }));
  const mid = await state();
  expect(mid.name).toBe(isMobile ? 'right-panel-cover' : 'right-panel-in');
  expect(mid.left).toBeGreaterThan(mid.screen - mid.width);
  if (!isMobile) expect(Math.abs(mid.chat - mid.left)).toBeLessThanOrEqual(1); // chat co theo mép khung, không hở, không đè
  await frames.send('Animation.setPlaybackRate', { playbackRate: 1 });
  await expect.poll(async () => { const now = await state(); return Math.round(now.left + now.width - now.screen); }).toBe(0);
  await panel.getByRole('button', { name: 'Đóng khung bên phải' }).click();
  await expect(panel).toBeHidden();
  await noPageOverflow(page);
});

// 23/12/2026, thấy trên bản thật: đang đứng ở cuối cuộc trò chuyện dài, mở khung thì chữ hẹp lại, dài ra và chỗ đang đọc lùi khỏi đáy vài trăm px.
for (const motion of ['reduce', 'no-preference'] as const) {
  test(`đang ở cuối thì mở, kéo và đóng khung vẫn ở cuối; đang đọc giữa chừng thì không bị kéo xuống (${motion})`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'Màn hẹp khung phủ lên chat, chữ không xuống dòng lại.');
    await page.emulateMedia({ reducedMotion: motion });
    await prepare(page);
    const long = Array.from({ length: 40 }, (_, i) => `Đoạn ${i + 1}: ` + 'chữ đủ dài để xuống dòng lại khi khung chat hẹp đi. '.repeat(6)).join('\n\n');
    await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [
      { id: 1, role: 'user', content: 'Kể dài' }, { id: 2, role: 'assistant', content: long, status: 'complete' },
      { id: 3, role: 'user', content: 'Kể tiếp' }, { id: 4, role: 'assistant', content: long, status: 'complete' }] } }));
    await page.reload();
    await expect(page.getByText('Đoạn 40:').last()).toBeVisible();
    const box = page.locator('.messages');
    const under = () => page.evaluate(() => Math.round([...document.querySelectorAll('.messages > article')].at(-1)!.getBoundingClientRect().bottom - document.querySelector('.chat-dock .composer')!.getBoundingClientRect().top));
    await box.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect.poll(under).toBeLessThanOrEqual(0);
    await open(page); await settled(page);
    await expect.poll(under).toBeLessThanOrEqual(0);
    const handle = (await page.getByRole('separator', { name: 'Đổi độ rộng khung bên phải' }).boundingBox())!;
    await page.mouse.move(handle.x + 3, 400); await page.mouse.down();
    await page.mouse.move(handle.x - 150, 400, { steps: 6 }); await page.mouse.up();
    await expect.poll(under).toBeLessThanOrEqual(0);
    await page.locator('.right-panel').getByRole('button', { name: 'Đóng khung bên phải' }).click(); await settled(page);
    await expect(page.locator('.right-panel')).toBeHidden();
    await expect.poll(under).toBeLessThanOrEqual(0);
    await box.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
    await expect.poll(under).toBeGreaterThan(500);
    await open(page); await settled(page);
    expect(await under()).toBeGreaterThan(500);
  });
}
