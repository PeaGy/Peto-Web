import { test, expect } from '@playwright/test';
import { mockPeto, openChat, noPageOverflow, chatMessages } from './fixtures';

// Ảnh từ web trong câu trả lời (27/12/2026): khung lưới, xem lớn, ảnh hỏng, và không tải gì từ trang lạ.
const PHOTOS = [1, 2, 3, 4].map(n => ({ url: `https://anh.example.net/${n}/m/smart/filters:format(webp)`, title: `Porsche 911 số ${n} | Porsche USA`,
  kind: 'image', src: `/api/web-images/${String(n).repeat(32)}/YWJj` }));
const picture = (n: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="hsl(${Number(n) * 80} 50% 50%)"/></svg>`;

test('khung ảnh từ web: ba ô đều khít, xem lớn, ảnh hỏng thì ảnh dư thế chỗ', async ({ page }, testInfo) => {
  await mockPeto(page);
  const outside: string[] = [];
  page.on('request', request => { if (request.url().includes('anh.example.net')) outside.push(request.url()); });
  let broken = '';
  await page.route('**/api/web-images/**', route => {
    const n = route.request().url().match(/web-images\/(\d)/)![1];
    return n === broken ? route.fulfill({ status: 404, json: { detail: 'Không lấy được ảnh này' } }) : route.fulfill({ contentType: 'image/svg+xml', body: picture(n) });
  });
  const content = `Vài chiếc 911 đây:\n\n${PHOTOS.map(photo => `![${photo.title}](${photo.url})`).join('\n')}\n\nBạn thích chiếc nào?`;
  await page.route('**/api/conversations/A/messages', route => route.fulfill({ json: { messages: [...chatMessages,
    { id: 201, role: 'user', content: 'Cho xem ảnh 911' }, { id: 202, role: 'assistant', content, sources: PHOTOS, status: 'complete' }] } }));
  await openChat(page);
  const answer = page.locator('article.bubble.assistant').last();
  const tiles = answer.locator('.web-image');
  await expect(tiles).toHaveCount(3);
  await expect(answer.locator('.web-image img.ready')).toHaveCount(3);
  await expect(answer.locator('.web-image-more')).toHaveText('+1');
  await answer.locator('.web-images').scrollIntoViewIfNeeded();
  const [grid, big, top, bottom] = await Promise.all([answer.locator('.web-images-grid'), tiles.nth(0), tiles.nth(1), tiles.nth(2)].map(item => item.boundingBox()));
  expect(Math.abs(big!.height - grid!.height)).toBeLessThan(1.5);
  expect(Math.abs(big!.width - top!.width)).toBeLessThan(1.5);
  expect(Math.abs(top!.height - bottom!.height)).toBeLessThan(1.5);
  expect(bottom!.y + bottom!.height).toBeLessThanOrEqual(grid!.y + grid!.height + 1);
  await noPageOverflow(page);
  await tiles.nth(2).click();
  const viewer = page.getByRole('dialog', { name: 'Xem ảnh từ web' });
  await expect(viewer.locator('.chat-image-stage.ready')).toBeVisible();
  await expect(viewer.getByText('3/4')).toBeVisible();
  const origin = viewer.getByRole('link', { name: 'Porsche USA' });
  await expect(origin).toHaveAttribute('href', PHOTOS[2].url);
  // Điện thoại: tên trang xuống mép dưới, không chen với tên ảnh ở thanh trên.
  const link = (await origin.boundingBox())!;
  expect(link.y > page.viewportSize()!.height / 2).toBe(testInfo.project.name === 'mobile');
  await viewer.getByRole('button', { name: 'Đóng ảnh' }).click();
  await expect(viewer).toHaveCount(0);
  broken = '1';
  await page.reload();
  await expect(answer.locator('.web-image img.ready')).toHaveCount(3);
  await expect(answer.locator('.web-image-more')).toHaveCount(0);
  await expect(tiles.first()).toHaveAttribute('aria-label', 'Xem ảnh: Porsche 911 số 2 | Porsche USA');
  expect(outside).toEqual([]);
});
