import { test, expect } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

// Máy chủ đang đủ lượt chạy (2/12/2026): sự kiện "queue" tới trước "meta", dòng chờ báo thứ tự trong hàng rồi đổi lại khi
// tới lượt. Luồng trả lời do test đẩy từng sự kiện một, như máy chủ thật.
test('dòng chờ báo thứ tự trong hàng, gọn một dòng trên mọi khổ, tới lượt thì trả lời như thường', async ({ page }, testInfo) => {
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
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Chào Peto');
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await expect(page.getByText('Đang gửi và chờ máy chủ…')).toBeVisible();
  await page.waitForFunction(() => 'pushChat' in window);

  await push({ type: 'queue', position: 3 });
  const label = page.getByText('Peto đang bận, bạn đứng thứ 3…');
  await expect(label).toBeVisible();
  // Câu dài nhất vẫn nằm gọn một dòng trên điện thoại.
  expect(await label.evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(30);
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('queue.png') });
  await push({ type: 'queue', position: 1 });
  await expect(page.getByText('Peto đang bận, sắp tới lượt bạn…')).toBeVisible();

  await push({ type: 'meta', conversation_id: 'A', effort: 'low', message: { id: 10, role: 'user', content: 'Chào Peto' } });
  await expect(page.getByText(/Peto đang bận/)).toHaveCount(0);
  await push({ type: 'delta', text: 'Chào bạn nha.' });
  await push({ type: 'done' });
  await expect(page.getByText('Chào bạn nha.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gửi', exact: true })).toBeVisible();
});
