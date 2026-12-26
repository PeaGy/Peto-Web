import { test, expect, type Page } from '@playwright/test';
import { mockPeto } from './fixtures';

/** Chromium không giả được cú vuốt tải lại, nên kiểm điều kiện của nó: trang và vùng cuộn đều để cú vuốt dọc đi tiếp. */
const vertical = (page: Page, selector: string) =>
  page.locator(selector).evaluate(element => getComputedStyle(element).overscrollBehaviorY);

test('điện thoại vuốt xuống tải lại được trang; tắt khi mở hộp hay còn việc chưa lưu', async ({ page, isMobile }) => {
  await mockPeto(page, { preservePreferences: true });
  await page.goto('/');
  const composer = page.getByLabel('Nhắn cho Peto', { exact: true });
  await expect(composer).toBeVisible();
  const on = isMobile ? 'auto' : 'none';
  expect(await vertical(page, 'html')).toBe(on);
  expect(await vertical(page, 'body')).toBe(on);
  expect(await vertical(page, '.chat .messages')).toBe(isMobile ? 'auto' : 'contain');
  if (!isMobile) return;

  // Chữ trong ô nhắn được lưu nháp nên không chặn, và còn nguyên sau khi tải lại.
  await composer.fill('đang viết dở');
  expect(await vertical(page, 'html')).toBe('auto');
  await page.reload();
  await expect(composer).toHaveValue('đang viết dở');

  // Thanh bên và hộp mở đè lên trang thì tắt, đóng lại thì bật.
  await page.getByRole('button', { name: 'Mở danh sách hội thoại' }).click();
  expect(await vertical(page, 'html')).toBe('none');
  await page.getByRole('button', { name: 'Đóng thanh bên' }).click();
  await expect.poll(() => vertical(page, 'html')).toBe('auto');

  // Tệp chưa gửi không lưu nháp được: tắt để lỡ tay không mất.
  await page.locator('input[type=file]').first().setInputFiles({ name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') });
  await expect(page.locator('.attach-chip')).toHaveCount(1);
  expect(await vertical(page, 'html')).toBe('none');

  // Tạo ảnh: lời tả đang viết cũng vậy.
  await page.goto('/imagine');
  await expect(page.locator('#image-prompt')).toBeVisible();
  expect(await vertical(page, 'html')).toBe('auto');
  await page.locator('#image-prompt').fill('con mèo');
  expect(await vertical(page, 'html')).toBe('none');
});
