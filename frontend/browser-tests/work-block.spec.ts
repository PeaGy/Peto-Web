import { expect, test, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

// Khối suy nghĩ + làm việc kiểu Claude (24/12/2026): một dòng nói Peto đang nghĩ gì, bấm mở khung có từng ý và từng việc.

type Gate = Window & { gate: { open: (name: string) => void; wait: (name: string) => Promise<void> } };
const open = (page: Page, name: string) => page.evaluate(step => (window as unknown as Gate).gate.open(step), name);

async function start(page: Page) {
  await mockPeto(page);
  await page.addInitScript(() => {
    const opened = new Set<string>();
    const gate = { open: (name: string) => { opened.add(name); },
      wait: async (name: string) => { while (!opened.has(name)) await new Promise(resolve => setTimeout(resolve, 20)); } };
    (window as unknown as { gate: typeof gate }).gate = gate;
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.endsWith('/api/chat') || init?.method !== 'POST') return original(input, init);
      const body = JSON.parse(String(init.body));
      const stream = new ReadableStream({ async start(controller) {
        const send = (value: object) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`));
        const first = 'Đang xem lần ra mắt gần nhất của Grok. Bản chính ra hồi đầu tháng 10.';
        const second = 'Đang so các bản phát hành gần đây với thứ hạng của Grok trên nhiều bảng xếp hạng khác nhau, kể cả bảng cũ hồi tháng 8.';
        const think = { id: 't1', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 0, end: 2100, summary: first };
        const search = { id: 's1', kind: 'search', label: 'Đã tìm trên web', state: 'done', start: 2100, end: 4400, detail: '12 nguồn', calls: ['q1'] };
        const sources = Array.from({ length: 12 }, (_, index) => ({ url: `https://trang${index + 1}.example/bai`, access: 'search',
          title: index ? `Grok bản mới: tin số ${index + 1}` : 'Ghi chú phát hành Grok 4.7: mọi thay đổi trong bản chính, giá và giới hạn cho nhà phát triển' }));
        const code = { id: 'c1', kind: 'code', label: 'Đã chạy mã', state: 'done', start: 4400, end: 5200, detail: 'Python · 2 dòng', code: 'x = 2\nprint(x)', output: '2' };
        const failed = { id: 'f1', kind: 'tool', label: 'Chưa sửa được tệp', state: 'failed', start: 5200, end: 5400, detail: 'bao-cao-doanh-thu-quy-4.xlsx', problems: ['Ô F10 nằm trong vùng gộp E10:F10'] };
        const last = { id: 't2', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 5400, end: 8000, summary: second };
        send({ type: 'meta', conversation_id: 'W', effort: 'low', message: { id: 201, role: 'user', content: body.message } });
        send({ type: 'step', step: { id: 't1', kind: 'think', label: 'Đang suy nghĩ…', state: 'live', start: 0 } });
        await gate.wait('think');
        send({ type: 'thinking', step: 't1', text: first });
        await gate.wait('search');
        send({ type: 'step', step: think });
        send({ type: 'step', step: { ...search, state: 'live', label: 'Đang tìm trên web…', end: undefined, detail: undefined } });
        send({ type: 'source_activity', web: { version: 1, sources: [], calls: [{ id: 'q1', kind: 'search', queries: ['grok bản mới nhất'], state: 'live', source_urls: [] }] } });
        await gate.wait('done');
        const web = { version: 1, sources, calls: [{ id: 'q1', kind: 'search', queries: ['grok bản mới nhất'], state: 'done', source_urls: sources.map(item => item.url) }] };
        send({ type: 'source_activity', web });
        for (const step of [search, code, failed, last]) send({ type: 'step', step });
        send({ type: 'delta', text: 'Bản chính gần nhất ra hồi đầu tháng 10.' });
        send({ type: 'work', work: { ms: 8200, complete: true, steps: [think, search, code, failed, last], web } });
        send({ type: 'done', message_id: 202 });
        controller.close();
      } });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    };
  });
  await page.goto('/');
  const composer = page.getByLabel('Nhắn cho Peto', { exact: true });
  await composer.fill('Lâu rồi Grok chưa có model mới nhỉ?');
  await composer.press('Enter');
}

test('dòng đầu đổi theo việc Peto đang nghĩ, xong giữ ý cuối, bấm mở khung thấy đủ các việc', async ({ page }, info) => {
  await start(page);
  const head = page.locator('.bubble.assistant .work-head').last();
  const title = head.locator('.work-title');
  await expect(title).toHaveText('Đang suy nghĩ');
  await open(page, 'think');
  await expect(title).toHaveText('Đang xem lần ra mắt gần nhất của Grok');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(head.locator('.work-clock')).toBeVisible();
  await page.screenshot({ path: info.outputPath('1-dang-nghi.png') });
  await open(page, 'search');
  await expect(title).toHaveText('Đang tìm trên web: grok bản mới nhất');
  await head.click();
  await expect(page.locator('.work-box')).toBeVisible();
  await page.screenshot({ path: info.outputPath('2-dang-tim-mo-khung.png') });
  await open(page, 'done');
  await expect(page.getByText('Bản chính gần nhất ra hồi đầu tháng 10.', { exact: true })).toBeVisible();
  // Xong lượt: khung thu lại, dòng đầu kể các việc đã làm.
  await expect(page.locator('.work-box')).toHaveCount(0);
  await expect(title).toHaveText('Đã tìm trên web, chạy mã');
  expect((await head.boundingBox())!.height).toBeLessThan(32);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('3-xong.png') });

  await head.click();
  const box = page.locator('.work-box');
  await expect(box.getByText('Đã suy nghĩ 5 giây, làm trong 8 giây')).toBeVisible();
  // Khung vừa mở: mỗi việc một hàng, chưa hàng nào bung.
  await expect(box.locator('.work-body')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('4-mo-khung.png') });
  for (const row of await box.locator('.work-row').all()) expect((await row.boundingBox())!.height).toBeLessThan(info.project.name === 'mobile' ? 90 : 60);
  await box.getByRole('button', { name: /^Đã tìm trên web grok bản mới nhất/ }).click();
  await expect(box.locator('.work-results a')).toHaveCount(10);
  await box.getByRole('button', { name: 'Xem thêm 2 nguồn' }).click();
  await expect(box.locator('.work-results a')).toHaveCount(12);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('5-ket-qua-tim.png') });
  await box.getByRole('button', { name: /^Đã tìm trên web grok bản mới nhất/ }).click();
  await expect(box.getByText('Ô F10 nằm trong vùng gộp E10:F10')).toHaveCount(0);
  await box.getByRole('button', { name: 'Sửa tệp bao-cao-doanh-thu-quy-4.xlsx Chưa được' }).click();
  await expect(box.getByText('Ô F10 nằm trong vùng gộp E10:F10')).toBeVisible();
  await box.getByRole('button', { name: 'Đang xem lần ra mắt gần nhất của Grok.' }).click();
  await expect(box.locator('.work-thought')).toHaveText('Bản chính ra hồi đầu tháng 10.');
  await box.getByRole('button', { name: 'Đã chạy mã Python · 2 dòng' }).click();
  await expect(box.getByLabel('Kết quả in ra')).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('6-mo-het.png') });
});

test('nhiều từ khóa trong một bước tìm: mỗi từ khóa một nhóm kết quả, chữ dài không tràn, cả nền sáng và tối', async ({ page }, info) => {
  await mockPeto(page);
  const s = (n: number, title: string) => ({ url: `https://trang${n}.example/bai`, title, access: 'search' });
  const sources = [s(1, 'Ghi chú phát hành Grok 4.7'), s(2, 'Grok bản mới có gì'), s(3, 'Bảng xếp hạng model tháng 12'), s(4, 'So giá API các model')];
  const work = { ms: 24000, complete: true, web: { version: 1, sources, calls: [
    { id: 'a', kind: 'search', queries: ['grok bản mới nhất'], state: 'done', source_urls: [sources[0].url, sources[1].url] },
    { id: 'b', kind: 'search', queries: ['bảng xếp hạng model ngôn ngữ tháng 12 2026'], state: 'done', source_urls: [sources[2].url] }] },
    steps: [
      { id: 'r', kind: 'read', label: 'Đã đọc bang_luong_thang_12.xlsx', state: 'done', start: 0, end: 900, detail: '5 trang tính · 152 công thức' },
      { id: 't1', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 900, end: 3000, summary: 'Đang xem lại tùy chọn giọng điệu.\nĐang rà soát cách trả lời theo tùy chọn đã lưu.\n' },
      { id: 's', kind: 'search', label: 'Đã tìm trên web · 2 lần', state: 'done', start: 3000, end: 9500, detail: '4 nguồn', calls: ['a', 'b'] },
      { id: 'n', kind: 'note', label: 'Mình sửa bảng lương trước nhé.', state: 'done', start: 9500, end: 9500 },
      { id: 'x', kind: 'tool', label: 'Đã sửa bang_luong_thang_12.xlsx', state: 'done', start: 9500, end: 21000, detail: '40 thay đổi · tính lại 64 công thức' }] };
  await page.route('**/api/conversations/*/messages*', route => route.fulfill({ json: { messages: [
    { id: 1, role: 'user', content: 'Sửa giúp mình' }, { id: 2, role: 'assistant', content: 'Xong rồi nhé.', status: 'complete', work }] } }));
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(value => localStorage.setItem('peto-theme', value), theme);
    await page.goto('/chat/NOW');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.locator('.work-head').click();
    await page.getByRole('button', { name: /^Đang rà soát/ }).click();
    await page.getByRole('button', { name: /^Đã tìm trên web grok/ }).click();
    await noPageOverflow(page);
    await expect(page.locator('.work-results > p')).toHaveText(['grok bản mới nhất', 'bảng xếp hạng model ngôn ngữ tháng 12 2026', 'Nguồn khác']);
    await expect(page.getByText('40 thay đổi · tính lại 64 công thức')).toBeVisible();
    await page.locator('.work-log').screenshot({ path: info.outputPath(`nhieu-tu-khoa-${theme}.png`) });
  }
});
