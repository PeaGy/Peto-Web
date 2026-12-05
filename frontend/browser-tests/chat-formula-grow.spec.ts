import { test, expect } from '@playwright/test';
import { mockPeto } from './fixtures';

// Công thức đang viết dở được vẽ dần (chủ web chọn "Vẽ dần" ngày 5/12/2026): mờ khi đang viết, không lộ $$ thô, không
// có lỗi KaTeX; viết xong thì rõ hẳn. Luồng trả lời do test đẩy từng mảnh.
test('công thức đang viết hiện mờ và lớn dần, xong thì rõ', async ({ page }, testInfo) => {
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
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill('Chứng minh công thức nghiệm');
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.waitForFunction(() => 'pushChat' in window);
  await push({ type: 'meta', conversation_id: 'A', effort: 'low', message: { id: 10, role: 'user', content: 'Chứng minh công thức nghiệm' } });

  const reply = page.locator('article[data-role="assistant"]').last();
  await push({ type: 'delta', text: '**Bước 3.** Thêm bớt để thành bình phương:\n\n$$\\left(x+\\frac{b}{2a}\\right)^{2}=\\frac{b^{2}-4ac}{4a' });
  const growing = reply.locator('.katex-display .katex.math-growing');
  await expect(growing).toBeVisible();
  expect(Number(await growing.evaluate(element => getComputedStyle(element).opacity))).toBeLessThan(0.7);
  await expect(reply).not.toContainText('$$');
  await expect(reply.locator('.katex-error')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('formula-growing.png') });

  await push({ type: 'delta', text: '^{2}}$$\n\nRồi lấy căn hai vế.' });
  await push({ type: 'done' });
  await expect(reply.locator('.math-growing')).toHaveCount(0);
  await expect(reply.locator('.katex-display')).toHaveCount(1);
  await expect(reply).toContainText('Rồi lấy căn hai vế.');
});
