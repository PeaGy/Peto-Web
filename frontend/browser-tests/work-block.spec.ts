import { expect, test, type Page } from '@playwright/test';
import { mockPeto, noPageOverflow } from './fixtures';

// Khối suy nghĩ + làm việc, dáng của Grok (24/12/2026): đang làm thì các việc xếp dần dưới dòng đầu, xong thì gập còn một dòng.

type Gate = Window & { gate: { open: (name: string) => void; wait: (name: string) => Promise<void> } };
const open = (page: Page, name: string) => page.evaluate(step => (window as unknown as Gate).gate.open(step), name);

async function start(page: Page, tail = 'hồi đầu tháng 10.') {
  await mockPeto(page);
  await page.addInitScript((tail: string) => {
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
        send({ type: 'delta', text: 'Bản chính gần nhất ra ' });
        await gate.wait('write');
        send({ type: 'delta', text: tail });
        await gate.wait('end');
        send({ type: 'work', work: { ms: 8200, complete: true, steps: [think, search, code, failed, last], web } });
        send({ type: 'done', message_id: 202 });
        controller.close();
      } });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    };
  }, tail);
  await page.goto('/');
  const composer = page.getByLabel('Nhắn cho Peto', { exact: true });
  await composer.fill('Lâu rồi Grok chưa có model mới nhỉ?');
  await composer.press('Enter');
}

test('mới nghĩ là một hàng, có việc thì xếp dần dưới "Đang làm", xong gập còn một dòng, bấm mở thấy đủ', async ({ page }, info) => {
  await start(page);
  const block = page.locator('.bubble.assistant .work-log').last();
  const rows = block.locator('.work-item');
  await expect(rows).toHaveText(['Đang suy nghĩ']);
  await open(page, 'think');
  await expect(rows).toHaveText(['Đang xem lần ra mắt gần nhất của Grok']);
  await expect(block.locator('.work-head')).toHaveCount(0);
  await expect(rows.locator('.work-indicator')).toBeVisible();
  await page.screenshot({ path: info.outputPath('1-dang-nghi.png') });
  await open(page, 'search');
  await expect(rows).toHaveText(['Đang tìm trên web grok bản mới nhất']);
  const head = block.locator('.work-head');
  await expect(head).toHaveText(/^Đang làm · \d+ giây$/);
  await page.screenshot({ path: info.outputPath('2-dang-tim.png') });
  await open(page, 'done');
  // Đang viết: các việc vẫn mở, từ mới hiện dần, từ cũ giữ nguyên.
  await expect(page.locator('.fade-word')).toHaveText(['Bản', 'chính', 'gần', 'nhất', 'ra']);
  await expect(rows).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('3-dang-viet.png') });
  await page.locator('.fade-word').first().evaluate(node => { (node as HTMLElement).dataset.cu = '1'; });
  await open(page, 'write');
  await expect(page.locator('.fade-word')).toHaveCount(9);
  await expect(page.locator('.fade-word').first()).toHaveAttribute('data-cu', '1');
  await open(page, 'end');
  await expect(page.locator('.fade-word')).toHaveCount(0);
  await expect(page.getByText('Bản chính gần nhất ra hồi đầu tháng 10.', { exact: true })).toBeVisible();
  // Xong lượt: gập lại, dòng đầu luôn ngắn.
  await expect(head).toHaveText('Đã suy nghĩ 8 giây');
  await expect(rows).toHaveCount(0);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('4-xong.png') });

  await head.click();
  const box = block;
  // Khung vừa mở: mỗi việc một hàng, chưa hàng nào bung.
  await expect(box.locator('.work-body')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('5-mo-khoi.png') });
  for (const row of await box.locator('.work-row').all()) expect((await row.boundingBox())!.height).toBeLessThan(info.project.name === 'mobile' ? 90 : 60);
  await box.getByRole('button', { name: /^Đã tìm trên web grok bản mới nhất/ }).click();
  await expect(box.locator('.work-results a')).toHaveCount(10);
  await box.getByRole('button', { name: 'Xem thêm 2 nguồn' }).click();
  await expect(box.locator('.work-results a')).toHaveCount(12);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('6-ket-qua-tim.png') });
  await box.getByRole('button', { name: /^Đã tìm trên web grok bản mới nhất/ }).click();
  await expect(box.getByText('Ô F10 nằm trong vùng gộp E10:F10')).toHaveCount(0);
  await box.getByRole('button', { name: 'Sửa tệp bao-cao-doanh-thu-quy-4.xlsx Chưa được' }).click();
  await expect(box.getByText('Ô F10 nằm trong vùng gộp E10:F10')).toBeVisible();
  await box.getByRole('button', { name: 'Đang xem lần ra mắt gần nhất của Grok' }).click();
  await expect(box.locator('.work-thought')).toHaveText('Bản chính ra hồi đầu tháng 10.');
  // Ý dài không lên hàng, mở ra vẫn đọc được.
  await box.getByRole('button', { name: 'Đã suy nghĩ', exact: true }).click();
  await expect(box.getByText(/^Đang so các bản phát hành gần đây/)).toBeVisible();
  await box.getByRole('button', { name: 'Đã chạy mã Python · 2 dòng' }).click();
  await expect(box.getByLabel('Kết quả in ra')).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath('7-mo-het.png') });
});

test('đang đọc giữa câu trả lời dài mà lượt xong: khối phía trên gập lại không làm chữ nhảy', async ({ page }) => {
  await start(page, `hồi đầu tháng 10.\n\n${Array.from({ length: 40 }, (_, index) => `Đoạn số ${index + 1} của câu trả lời, viết dài một chút để trang phải cuộn qua nhiều màn hình.`).join('\n\n')}`);
  for (const step of ['think', 'search', 'done', 'write']) await open(page, step);
  const middle = page.getByText(/^Đoạn số 20 /);
  await expect(page.getByText(/^Đoạn số 40 /)).toBeAttached();
  await middle.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await expect(page.locator('.work-log')).not.toBeInViewport();
  // Đợi hai khung hình cho vị trí cuộn đứng yên.
  const top = () => middle.evaluate(node => new Promise<number>(done => requestAnimationFrame(() => requestAnimationFrame(() => done(node.getBoundingClientRect().top)))));
  const before = await top();
  await open(page, 'end');
  await expect(page.locator('.work-head')).toHaveText('Đã suy nghĩ 8 giây');
  expect(Math.abs(await top() - before)).toBeLessThan(3);
});

test('nhiều từ khóa trong một bước tìm: mỗi từ khóa một nhóm kết quả, chữ dài không tràn, cả nền sáng và tối', async ({ page }, info) => {
  await mockPeto(page);
  const s = (n: number, title: string) => ({ url: `https://trang${n}.example/bai`, title, access: 'search' });
  const sources = [s(1, 'Ghi chú phát hành Grok 4.7'), s(2, 'Grok bản mới có gì'), s(3, 'Bảng xếp hạng model tháng 12'),
    // Grok chỉ gửi tên miền: tên lấy từ địa chỉ.
    { url: 'https://trang4.example/tin/so-gia-api-cac-model.html', title: 'trang4.example', access: 'search' }];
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
    await expect(page.locator('.work-results a').last()).toHaveText('So gia api cac model trang4.example');
    await expect(page.getByText('40 thay đổi · tính lại 64 công thức')).toBeVisible();
    await page.locator('.work-log').screenshot({ path: info.outputPath(`nhieu-tu-khoa-${theme}.png`) });
  }
});

test('Grok nghĩ nhiều ý: mỗi ý gộp sẵn một dòng, bấm mới hiện đoạn giải thích, đủ vùng chạm', async ({ page }, info) => {
  await mockPeto(page);
  const ideas = [['Người dùng yêu cầu viết một trang web mẫu.', ''], ['Sẽ viết một trang HTML mẫu hoàn chỉnh để người dùng copy.', 'Trang gồm một tệp duy nhất.'],
    ['Đã quyết định cấu trúc trả lời: phần mở đầu ngắn gọn, khối code HTML đầy đủ, và hướng dẫn sử dụng.', 'Không lan man.'],
    ['Đang thiết kế cấu trúc trang web mẫu cụ thể.', 'Sẽ viết một file HTML tự chứa CSS, không phụ thuộc bên ngoài. Trang sẽ có sticky nav, hero gradient, ba thẻ tính năng, phần giới thiệu và footer.']];
  const work = { ms: 9000, complete: true, steps: [{ id: 't', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 0, end: 8000, summary: ideas.map(idea => idea.join(' ').trim()).join('\n\n') }] };
  await page.route('**/api/conversations/*/messages*', route => route.fulfill({ json: { messages: [
    { id: 1, role: 'user', content: 'viết trang web mẫu giúp mình' }, { id: 2, role: 'assistant', content: 'Đây nhé.', status: 'complete', work }] } }));
  await page.goto('/chat/NOW');
  await page.locator('.work-head').click();
  await page.getByRole('button', { name: /^Đang thiết kế cấu trúc trang web mẫu cụ thể 8 giây/ }).click();
  const list = page.locator('.work-thoughts');
  await expect(list.locator('.work-idea')).toHaveCount(3);
  await expect(list.locator('.work-thought')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('y-gop.png') });
  await list.getByRole('button', { name: 'Đang thiết kế cấu trúc trang web mẫu cụ thể.' }).click();
  await expect(list.locator('.work-thought')).toHaveText(ideas[3][1]);
  if (info.project.name === 'mobile') for (const idea of await list.locator('.work-idea').all()) expect((await idea.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await noPageOverflow(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: info.outputPath('y-mo.png') });
});
