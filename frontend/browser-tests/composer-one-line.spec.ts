import { test, expect, type Page } from '@playwright/test';
import { mockPeto, openChat, openSidebar, noPageOverflow, title } from './fixtures';

const note = (page: Page) => page.getByRole('link', { name: 'Peto là AI và có thể trả lời sai.' });
const box = (page: Page) => page.getByLabel('Nhắn cho Peto', { exact: true });

test('dòng nhắc Peto là AI: chat mới không có, trong cuộc trò chuyện đổi chỗ theo bề rộng cột chat', async ({ page, isMobile }) => {
  await mockPeto(page);
  await page.goto('/');
  await expect(box(page)).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await openChat(page);
  await expect(note(page)).toHaveCount(1);
  await expect(note(page)).toHaveAttribute('href', '/docs/dieu-khoan/#cau-tra-loi-cua-ai');
  await noPageOverflow(page);
  if (isMobile) {
    await expect(page.locator('.messages > .ai-note')).toBeVisible();
    return;
  }
  await expect(page.locator('.composer-foot > .ai-note')).toBeVisible();
  // Mở khung bên phải: cột chat hẹp lại, dòng nhắc về dưới câu trả lời cuối; đóng khung thì về chỗ cũ.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Mở khung bên phải' }).click();
  await expect(page.locator('.messages > .ai-note')).toBeVisible();
  await expect(note(page)).toHaveCount(1);
  const [last, line] = await Promise.all([page.locator('.messages > article').last().boundingBox(), note(page).boundingBox()]);
  expect(line!.y).toBeGreaterThanOrEqual(last!.y + last!.height);
  await noPageOverflow(page);
  await page.getByRole('button', { name: 'Đóng khung bên phải' }).first().click();
  await expect(page.locator('.composer-foot > .ai-note')).toBeVisible();
  await expect(note(page)).toHaveCount(1);
});

test('máy tính: ô nhắn một hàng trong cuộc trò chuyện, cao lên khi chữ dài hay xuống dòng, không mất con trỏ', async ({ page, isMobile }) => {
  await mockPeto(page);
  await page.goto('/');
  const composer = page.locator('.chat-dock .composer');
  await expect(box(page)).toBeVisible();
  await expect(composer).not.toHaveClass(/one-line/);
  await openChat(page);
  if (isMobile) {
    await expect(composer).not.toHaveClass(/one-line/);
    return;
  }
  await expect(composer).toHaveClass(/one-line/);
  const height = async () => (await composer.boundingBox())!.height;
  const low = await height();
  const centers = await Promise.all([page.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }), box(page), page.getByRole('button', { name: 'Gửi', exact: true })]
    .map(async item => { const rect = (await item.boundingBox())!; return rect.y + rect.height / 2; }));
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);

  // Gõ từng chữ qua ranh giới một hàng: lên hai hàng đúng một lần, không nhảy qua lại.
  await box(page).focus();
  const seen: boolean[] = [];
  for (let i = 0; i < 24; i++) {
    await page.keyboard.type('chữ dài ');
    seen.push(await composer.evaluate(node => node.classList.contains('one-line')));
  }
  expect(seen[0]).toBe(true);
  expect(seen.at(-1)).toBe(false);
  expect(seen.filter((value, i) => i > 0 && value !== seen[i - 1])).toHaveLength(1);
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue('chữ dài '.repeat(24));

  await box(page).fill('');
  await expect(composer).toHaveClass(/one-line/);
  expect(await height()).toBe(low);
  await page.keyboard.type('một');
  await page.keyboard.press('Shift+Enter');
  await expect(composer).not.toHaveClass(/one-line/);
  expect(await height()).toBeGreaterThan(low);
  await box(page).fill('');

  // Có tệp đính kèm thì cũng về hai hàng.
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') });
  await expect(page.locator('.attach-chip')).toHaveCount(1);
  await expect(composer).not.toHaveClass(/one-line/);
  await noPageOverflow(page);
});

test('đi trang khác rồi quay lại, tin cuối vẫn nằm trên ô nhắn', async ({ page }) => {
  await mockPeto(page, { long: true });
  await page.goto('/');
  await expect(box(page)).toBeVisible();
  await openSidebar(page);
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.locator('.bubble')).toHaveCount(40);
  const gap = () => page.locator('.messages').evaluate(node => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight));
  await expect.poll(gap).toBeLessThan(2);
  await openSidebar(page);
  await page.locator('.app-nav').getByRole('button', { name: 'Thư viện', exact: true }).click();
  await expect(box(page)).toBeHidden();
  await openSidebar(page);
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(box(page)).toBeVisible();
  await expect.poll(gap).toBeLessThan(2);
});
