import { test, expect } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

// Nghiên cứu sâu (5/12/2026, mẫu "Duyệt kế hoạch"): menu + → nhãn → gửi → thẻ kế hoạch chờ duyệt → Bắt đầu → tiến độ →
// Dừng ở khung nhập gửi lệnh dừng nghiên cứu → báo cáo. Luồng trả lời do test đẩy từng sự kiện như máy chủ thật.
test('Nghiên cứu sâu: chọn, duyệt kế hoạch, theo dõi tiến độ và nhận báo cáo', async ({ page }, testInfo) => {
  await mockPeto(page);
  await page.addInitScript(() => {
    const original = window.fetch;
    const log: { path: string; body: unknown }[] = [];
    Object.assign(window, { requests: log });
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url, location.href).pathname;
      if (init?.method === 'POST' && (path === '/api/chat' || path === '/api/chat/research')) {
        log.push({ path, body: JSON.parse(String(init.body)) });
      }
      if (path === '/api/chat/research') return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
      if (path !== '/api/chat' || init?.method !== 'POST') return original(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        Object.assign(window, { pushChat: (event: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)) });
      } });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  const push = (event: object) => page.evaluate(value => (window as unknown as { pushChat: (event: object) => void }).pushChat(value), event);
  const requests = () => page.evaluate(() => (window as unknown as { requests: { path: string; body: Record<string, unknown> }[] }).requests);
  const question = 'Nên chọn VF 5 hay xe xăng để đi làm ở Hà Nội?';
  const steps = [
    { text: 'Tra giá và chi phí lăn bánh ở Hà Nội.', status: 'wait' },
    { text: 'So sánh chi phí điện với xăng cho 1.000 km.', status: 'wait' },
    { text: 'Tổng hợp thành bảng chi phí 5 năm.', status: 'wait' },
  ];
  const state = (patch: object) => ({ type: 'research', research: { phase: 'awaiting', title: 'So sánh chi phí VF 5 và xe xăng', steps,
    deadline: Date.now() / 1000 + 60, can_revise: true, sources: 0, searches: 0, started_at: null, finished_at: null, partial: false,
    request_id: 'req-research', ...patch } });

  await page.goto('/');
  await page.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }).click();
  await page.getByRole('button', { name: /Nghiên cứu sâu/ }).click();
  await expect(page.locator('.research-chip')).toContainText('Nghiên cứu sâu');
  await page.getByLabel('Nhắn cho Peto', { exact: true }).fill(question);
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.waitForFunction(() => 'pushChat' in window);
  expect((await requests())[0].body.research).toBe(true);
  await expect(page.locator('.research-chip')).toHaveCount(0);

  await push({ type: 'meta', conversation_id: 'A', effort: 'low', message: { id: 10, role: 'user', content: question } });
  await push(state({ phase: 'planning', steps: [], deadline: null }));
  await expect(page.getByText(/Đang tìm hiểu câu hỏi/)).toBeVisible();
  await push(state({}));
  const card = page.locator('.research-card');
  await expect(card.getByRole('heading', { name: 'So sánh chi phí VF 5 và xe xăng' })).toBeVisible();
  await expect(page.locator('.research-label')).toHaveText('Nghiên cứu sâu');
  await expect(card.getByRole('button', { name: 'Sửa' })).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('awaiting.png') });
  await card.getByRole('button', { name: /Bắt đầu nghiên cứu/ }).click();
  await expect.poll(async () => (await requests()).at(-1)?.body).toEqual({ request_id: 'req-research', action: 'start', feedback: '' });

  await push(state({ phase: 'searching', deadline: null, can_revise: false, started_at: Date.now() / 1000, sources: 5, searches: 2,
    steps: [{ ...steps[0], status: 'done', sources: 5 }, { ...steps[1], status: 'live' }, steps[2]] }));
  await expect(card.getByText('Đang nghiên cứu…')).toBeVisible();
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
  await page.screenshot({ path: testInfo.outputPath('searching.png') });
  // Dừng ở khung nhập lúc đang tra: lệnh dừng nghiên cứu (Peto viết bản ngắn), không phải dừng cả lượt.
  await page.getByRole('button', { name: 'Dừng', exact: true }).click();
  await expect.poll(async () => (await requests()).at(-1)?.body).toEqual({ request_id: 'req-research', action: 'stop', feedback: '' });
  expect((await requests()).filter(item => item.path === '/api/chat/stop')).toHaveLength(0);

  await push(state({ phase: 'writing', started_at: Date.now() / 1000 - 300, partial: true,
    steps: [{ ...steps[0], status: 'done', sources: 5 }, { ...steps[1], status: 'done', sources: 3 }, { ...steps[2], status: 'live' }] }));
  await push({ type: 'delta', text: '*Báo cáo chưa đầy đủ: nghiên cứu đã dừng giữa chừng.*\n\n# Chi phí VF 5 và xe xăng\n\n**Tóm tắt:** Có chỗ sạc tại nhà thì VF 5 rẻ hơn.' });
  // Giai đoạn 3: báo cáo cũng là tài liệu Word; xong thì chữ báo cáo nằm trong thẻ báo cáo có Word, PDF và ⤢.
  const artifact = { id: 'doc-research', title: 'So sánh chi phí VF 5 và xe xăng', version: 1, style: 'classic', format: 'docx',
    filename: 'So-sanh-chi-phi-VF-5.docx', pages: 3 };
  await push({ type: 'artifact', artifact });
  await push(state({ phase: 'done', started_at: 1000, finished_at: 1372, partial: true, sources: 8, searches: 4,
    steps: steps.map(step => ({ ...step, status: 'done' })), document: { id: artifact.id, version: 1 } }));
  await push({ type: 'done', message_id: 11 });
  await expect(page.getByRole('button', { name: /Đã nghiên cứu xong trong 6 phút 12 giây · 8 nguồn · 4 lần tìm · đã dừng giữa chừng/ })).toBeVisible();
  const report = page.getByRole('region', { name: 'Báo cáo nghiên cứu' });
  await expect(report.getByRole('heading', { name: 'Chi phí VF 5 và xe xăng' })).toBeVisible();
  await expect(report.getByRole('link', { name: 'Tải báo cáo dạng Word' })).toHaveAttribute('href', '/api/documents/doc-research/export/docx?version=1');
  await expect(report.getByRole('button', { name: 'Mở báo cáo ở bảng bên' })).toBeVisible();
  await expect(page.locator('.document-artifact')).toHaveCount(0);
  await noPageOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('done.png') });
});
