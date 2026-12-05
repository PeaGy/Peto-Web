import { test, expect } from '@playwright/test';
import { mockPeto } from './fixtures';

// Markdown viết dở của câu trả lời đang chạy (5/12/2026, remend): chữ đậm chưa đóng hiện đậm ngay, link chưa xong hiện
// chữ thường, không còn dấu ** hay ]( thô. Luồng trả lời do test đẩy từng mảnh, dừng ở giữa mỗi dấu.
test('chữ đậm và link còn dở hiện gọn khi Peto đang viết', async ({ page }, testInfo) => {
  await mockPeto(page);
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).pathname !== '/api/chat' || init?.method !== 'POST') return original(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        Object.assign(window, {
          pushChat: (event: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)),
        });
      } });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  const push = (event: object) => page.evaluate(value => (window as unknown as { pushChat: (event: object) => void }).pushChat(value), event);
  await page.goto('/');
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Giải thích giúp mình');
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.waitForFunction(() => 'pushChat' in window);
  await push({ type: 'meta', conversation_id: 'A', effort: 'low', message: { id: 10, role: 'user', content: 'Giải thích giúp mình' } });

  const reply = page.locator('article[data-role="assistant"]').last();
  await push({ type: 'delta', text: 'Mở đầu.\n\nĐiều quan trọng nhất là **giữ nhịp đều' });
  await expect(reply.locator('strong', { hasText: 'giữ nhịp đều' })).toBeVisible();
  await expect(reply).not.toContainText('**');
  await page.screenshot({ path: testInfo.outputPath('bold-open.png') });

  await push({ type: 'delta', text: '** mỗi ngày. Xem thêm [hướng dẫn này](https://vi.wikipedia.org/wi' });
  await expect(reply).toContainText('Xem thêm hướng dẫn này');
  await expect(reply).not.toContainText('](');
  await expect(reply.getByRole('link', { name: 'hướng dẫn này' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('link-open.png') });

  await push({ type: 'delta', text: 'ki/Nh%E1%BB%8Bp).' });
  await push({ type: 'done' });
  await expect(reply.getByRole('link', { name: 'hướng dẫn này' })).toHaveAttribute('href', 'https://vi.wikipedia.org/wiki/Nh%E1%BB%8Bp');
  await expect(reply.locator('strong', { hasText: 'giữ nhịp đều' })).toBeVisible();
});
