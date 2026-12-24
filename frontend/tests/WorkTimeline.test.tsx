import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WorkTimeline, { closeWork } from '../src/features/chat/WorkTimeline';
import { clock, duration, headline, rowText, thoughts, toolSummary } from '../src/features/chat/workText';
import type { WorkLog, WorkStep } from '../src/shared/api/api';

afterEach(() => vi.useRealTimers());

const steps: WorkStep[] = [
  { id: 'read-1', kind: 'read', label: 'Đã đọc bang_test.xlsx', state: 'done', start: 600, end: 2200, detail: '5 trang tính · 152 công thức' },
  { id: 'think-2', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 2200, end: 71_000,
    summary: '**Reading the rules sheet**\n\nQuy_dinh lists L1–L9.\n\n**Planning the grade sheet**\n\nE10:F10 is merged over a score.' },
  { id: 'note-3', kind: 'note', label: 'Mình sửa Bang_luong và Bang_diem trước.', state: 'done', start: 71_000, end: 71_000 },
  { id: 'compose-4', kind: 'compose', label: 'Đã soạn lệnh sửa tệp Excel', state: 'done', start: 71_000, end: 92_000 },
  { id: 'tool-5', kind: 'tool', label: 'Sửa tệp bị từ chối, chưa ghi gì', state: 'failed', start: 92_000, end: 96_000,
    problems: ['Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10'] },
  { id: 'tool-6', kind: 'tool', label: 'Đã sửa bang_test.xlsx', state: 'done', start: 141_000, end: 147_000, detail: '40 thay đổi · tính lại 64 công thức' },
];

it('định dạng thời gian như mẫu đã chọn', () => {
  expect(clock(161_400)).toBe('2:41');
  expect(duration(198_000)).toBe('3 phút 18 giây');
  expect(duration(120_000)).toBe('2 phút');
  expect(duration(300)).toBe('1 giây');
});

it('đã xong: thu lại, mở ra thấy từng bước với thời gian, tóm tắt, câu dẫn và lỗi', () => {
  render(<WorkTimeline work={{ ms: 198_000, steps, complete: true }} live={false} answering />);
  const head = screen.getByRole('button', { name: 'Đã sửa tệp' });
  expect(head.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(head);
  expect(screen.getByText('5 trang tính · 152 công thức')).toBeTruthy();
  expect(screen.getByText('Đã suy nghĩ 1 phút 9 giây, làm trong 3 phút 18 giây')).toBeTruthy();
  // Các ý của một lần suy nghĩ gom một hàng mang ý cuối; mở ra thấy từng ý và phần giải thích.
  expect(screen.queryByText('Reading the rules sheet')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Planning the grade sheet' }));
  expect(screen.getByText('Reading the rules sheet')).toBeTruthy();
  expect(screen.getByText('Quy_dinh lists L1–L9.')).toBeTruthy();
  // Bước lâu có thời gian riêng, bước ngắn thì không.
  expect(screen.getByText('21 giây')).toBeTruthy();
  expect(screen.queryByText('2 giây')).toBeNull();
  expect(screen.getByText('Mình sửa Bang_luong và Bang_diem trước.').className).toContain('work-note');
  // Hàng lỗi chỉ có một nhãn đỏ; lý do hiện khi bấm.
  expect(screen.queryByText('Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sửa tệp Bị từ chối' }));
  expect(screen.getByText('Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10').closest('.work-problems')).toBeTruthy();
  expect(screen.getAllByText('bang_test.xlsx').every(item => item.className === 'work-subject')).toBe(true);
  expect(screen.getByText('40 thay đổi · tính lại 64 công thức')).toBeTruthy();
});

it('đang chạy: đồng hồ chạy cạnh chữ, khung đóng cho tới khi bấm, bước dở lâu có đồng hồ riêng', () => {
  vi.useFakeTimers();
  const startedAt = performance.now() - 65_000;
  const live: WorkLog = { ms: 0, steps: [{ id: 'compose-1', kind: 'compose', label: 'Đang soạn lệnh sửa tệp Excel…', state: 'live', start: 60_000 }] };
  render(<WorkTimeline work={live} live startedAt={startedAt} answering={false} />);
  expect(document.querySelector('.work-clock')?.textContent).toBe('1:05');
  expect(document.querySelector('.work-timeline')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Đang soạn lệnh sửa tệp Excel' }));
  expect(screen.getByText('Đang soạn lệnh sửa tệp Excel…').className).toContain('work-shimmer');
  expect(screen.getByText('0:05')).toBeTruthy();
  act(() => { vi.advanceTimersByTime(2000); });
  expect(document.querySelector('.work-clock')?.textContent).toBe('1:07');
});

it('lượt dừng giữa chừng: mở sẵn, bước dở ghi "Đã dừng khi…"', () => {
  const work = closeWork({ ms: 0, steps: [
    { id: 'wait', kind: 'wait', label: 'Đang gửi và chờ máy chủ…', state: 'live', start: 0 },
    { id: 'compose-1', kind: 'compose', label: 'Đang soạn lại thay đổi…', state: 'live', start: 121_000 },
  ] }, false, 130_000)!;
  expect(work.steps.map(step => step.id)).toEqual(['compose-1']);
  render(<WorkTimeline work={work} live={false} answering={false} />);
  expect(screen.getByRole('button', { name: 'Đã dừng sau 2 phút 10 giây' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Đã dừng khi đang soạn lại thay đổi')).toBeTruthy();
  expect(screen.getByText('9 giây')).toBeTruthy();
});

it('tự đóng khi xong mà thiếu bản chốt: "Đang …" thành "Đã …"; không có bước nào thì chỉ hiện thời gian', () => {
  const done = closeWork({ ms: 0, steps: [{ id: 'search-1', kind: 'search', label: 'Đang tìm trên web…', state: 'live', start: 0 }] }, true, 4000)!;
  expect(done.steps[0]).toMatchObject({ state: 'done', label: 'Đã tìm trên web', end: 4000 });
  render(<WorkTimeline work={{ ms: 3000, steps: [], complete: true }} live={false} answering />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Đã làm trong 3 giây')).toBeTruthy();
});

it('đang suy nghĩ: dòng đầu là ý mới nhất đã viết trọn câu; bấm mới thấy các ý; xong thì dòng đầu giữ ý cuối', () => {
  const summary = 'Đang phân tích tệp Excel để xác định lỗi. Sẽ sửa và trả lại tệp.\n\nĐang kiểm tra từng dòng nhân viên.\n\nĐã quyết định sửa mã nh';
  const live: WorkStep = { id: 'think-1', kind: 'think', label: 'Đang suy nghĩ…', state: 'live', start: 0, summary };
  const startedAt = performance.now();
  const { rerender } = render(<WorkTimeline work={{ ms: 0, steps: [live] }} live startedAt={startedAt} answering={false} />);
  const head = screen.getByRole('button', { name: 'Đang kiểm tra từng dòng nhân viên' });
  expect(head.getAttribute('aria-expanded')).toBe('false');
  expect(head.querySelector('.work-title')!.className).toContain('work-shimmer');
  expect(screen.queryByText(/Đang phân tích/)).toBeNull();
  fireEvent.click(head);
  // Trong khung: một hàng mang ý mới nhất, bấm thấy các ý trước và phần giải thích.
  const row = document.querySelector<HTMLButtonElement>('.work-row-toggle')!;
  expect(row.textContent).toBe('Đang kiểm tra từng dòng nhân viên');
  expect(screen.queryByText('Sẽ sửa và trả lại tệp.')).toBeNull();
  fireEvent.click(row);
  expect(screen.getByText('Đang phân tích tệp Excel để xác định lỗi.')).toBeTruthy();
  expect(screen.getByText('Sẽ sửa và trả lại tệp.')).toBeTruthy();
  const done = { ...live, state: 'done' as const, label: 'Đã suy nghĩ', end: 9000, summary: summary + 'ân viên.' };
  rerender(<WorkTimeline work={{ ms: 9500, steps: [done], complete: true }} live={false} answering />);
  expect(screen.getByRole('button', { name: 'Đã quyết định sửa mã nhân viên' }).getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('.work-box')).toBeNull();
});

it('tách ý theo từng dịch vụ: dòng ngắn của Claude, đề mục của GPT, đoạn văn của Grok', () => {
  expect(thoughts('Checking the latest release.\nComparing Grok 4.7 vs. GPT rankings.\n')).toEqual([
    { title: 'Checking the latest release.', detail: '' }, { title: 'Comparing Grok 4.7 vs. GPT rankings.', detail: '' }]);
  expect(thoughts('**Checking dates**\n\nThe user asks. It is late.\n\nMore.\n\n**Comparing**\n\nTwo tables.')).toEqual([
    { title: 'Checking dates', detail: 'The user asks. It is late.\nMore.' }, { title: 'Comparing', detail: 'Two tables.' }]);
  expect(thoughts('Đang so bảng. Bảng A mới hơn.\n\nĐang vi')).toHaveLength(2);
  expect(thoughts('Đang so bảng. Bảng A mới hơn.\n\nĐang vi', true)).toEqual([{ title: 'Đang so bảng.', detail: 'Bảng A mới hơn.' }]);
  expect(thoughts(undefined)).toEqual([]);
  expect(headline('Đang so bảng.', true)).toBe('Đang so bảng');
  expect(headline('Đang ước tính chi phí…', false)).toBe('Ước tính chi phí');
  expect(headline('Đang', false)).toBe('Đang');
});

it('dòng đầu theo việc đang làm: từ khóa đang tìm, đang đọc nguồn, đang trả lời', () => {
  const search: WorkStep = { id: 'search-1', kind: 'search', label: 'Đang tìm trên web…', state: 'live', start: 0 };
  const web: WorkLog['web'] = { version: 1, sources: [], calls: [{ id: 'c1', kind: 'search', queries: ['grok bản mới nhất'], state: 'live', source_urls: [] }] };
  const show = (steps: WorkStep[], answering = false, activity?: WorkLog['web']) =>
    <WorkTimeline work={{ ms: 0, steps, web: activity }} live startedAt={performance.now()} answering={answering} />;
  const { rerender } = render(show([search], false, web));
  const title = () => document.querySelector('.work-title')!.textContent;
  expect(title()).toBe('Đang tìm trên web: grok bản mới nhất');
  const found: WorkStep = { ...search, state: 'done', label: 'Đã tìm trên web', end: 900, detail: '8 nguồn' };
  const think: WorkStep = { id: 'think-2', kind: 'think', label: 'Đang suy nghĩ…', state: 'live', start: 900 };
  rerender(show([found, think]));
  expect(title()).toBe('Đang đọc 8 nguồn');
  rerender(show([found, { ...think, state: 'done', end: 1200 }], true));
  expect(title()).toBe('Đã tìm trên web');
  expect(document.querySelector('.work-title')!.className).not.toContain('work-shimmer');
  rerender(show([{ ...think, state: 'done', end: 1200 }], true));
  expect(title()).toBe('Đang trả lời');
  // Không có gì để mở: dòng chữ thường.
  expect(screen.queryByRole('button')).toBeNull();
});

it('xong lượt thì cả khối tự thu lại, kể cả khi đã mở lúc đang chạy', () => {
  const step: WorkStep = { id: 'search-1', kind: 'search', label: 'Đang tìm trên web…', state: 'live', start: 0 };
  const startedAt = performance.now();
  const { rerender } = render(<WorkTimeline work={{ ms: 0, steps: [step] }} live startedAt={startedAt} answering />);
  const head = screen.getByRole('button', { name: 'Đang tìm trên web' });
  expect(head.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(head);
  expect(screen.getByText('Đang tìm trên web…')).toBeTruthy();
  rerender(<WorkTimeline work={{ ms: 5000, complete: true, steps: [{ ...step, state: 'done', label: 'Đã tìm trên web', end: 4000 }] }}
    live={false} answering />);
  expect(screen.getByRole('button', { name: 'Đã tìm trên web' }).getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('.work-timeline')).toBeNull();
});

it('chạy mã (Peto/xAI): bấm hàng thấy đúng mã và chữ in ra, lần lỗi có nhãn đỏ', () => {
  const code: WorkStep[] = [
    { id: 'code-1', kind: 'code', label: 'Đã chạy mã', state: 'done', start: 1000, end: 3000, detail: 'Python · 2 dòng',
      code: 'import statistics\nprint(round(statistics.mean(x), 2))', output: '161.0' },
    { id: 'code-2', kind: 'code', label: 'Mã chạy lỗi', state: 'failed', start: 3000, end: 4000,
      detail: 'Python · 1 dòng · mã thoát 1', code: 'print(1 / 0)', output: '[stderr]\nZeroDivisionError: division by zero' },
    { id: 'code-3', kind: 'code', label: 'Đã chạy mã', state: 'done', start: 4000, end: 4500, code: 'x = 1' },
  ];
  const { container } = render(<WorkTimeline work={{ ms: 5000, steps: code, complete: true }} live={false} answering />);
  fireEvent.click(screen.getByRole('button', { name: 'Đã chạy mã' }));
  expect(screen.getByText('Python · 2 dòng')).toBeTruthy();
  expect(container.querySelector('.work-item.failed')?.textContent).toBe('Chạy mã Python · 1 dòng · mã thoát 1 Lỗi');
  const toggles = [...container.querySelectorAll<HTMLButtonElement>('.work-row-toggle')];
  expect(toggles).toHaveLength(3);
  expect(container.querySelector('pre')).toBeNull();
  toggles.forEach(toggle => fireEvent.click(toggle));
  const shown = toggles[0].closest('li')!;
  // Mã giữ nguyên xuống dòng; vùng cuộn nhận Tab.
  const code0 = shown.querySelector('pre[aria-label="Mã đã chạy"]')!;
  expect(code0.textContent).toBe('import statistics\nprint(round(statistics.mean(x), 2))');
  expect(code0.getAttribute('tabindex')).toBe('0');
  expect(shown.querySelector('pre[aria-label="Kết quả in ra"]')!.textContent).toBe('161.0');
  expect(container.querySelectorAll('pre[aria-label="Kết quả in ra"]')[2].textContent).toBe('(không in gì)');
});

it('bước tìm cuộc trò chuyện cũ hiện từ khóa và từng cuộc mở lại được (cách 1)', async () => {
  const { MemoryRouter } = await import('react-router');
  const { chatDate } = await import('../src/features/chat/workText');
  const at = Date.UTC(2026, 9, 12, 5) / 1000;
  const work: WorkLog = { ms: 6000, complete: true, steps: [{ id: 'chats-1', kind: 'chats', label: 'Đã tìm trong cuộc trò chuyện cũ',
    state: 'done', start: 0, end: 900, detail: '“excel”, “công thức”',
    chats: [{ id: 'abc123', title: 'Sửa bảng lương bị lỗi #VALUE!', at }, { id: 'def456', title: 'Gộp ô', at: null }] }] };
  render(<MemoryRouter><WorkTimeline work={work} live={false} answering /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Đã tìm trong cuộc trò chuyện cũ' }));
  expect(screen.getAllByText('Đã tìm trong cuộc trò chuyện cũ')).toHaveLength(2);
  expect(screen.queryByRole('list', { name: 'Cuộc trò chuyện cũ đã tìm thấy' })).toBeNull();
  fireEvent.click(screen.getByText('“excel”, “công thức”'));
  const links = screen.getByRole('list', { name: 'Cuộc trò chuyện cũ đã tìm thấy' }).querySelectorAll('a');
  expect([...links].map(link => link.getAttribute('href'))).toEqual(['/chat/abc123', '/chat/def456']);
  expect(links[0].textContent).toContain(chatDate(at));
  expect(chatDate(at, new Date(2026, 11, 1))).toBe('12/10');
  expect(chatDate(at, new Date(2027, 0, 1))).toBe('12/10/2026');
});

const site = (name: string, title: string) => ({ url: `https://${name}.example/bai`, title, access: 'search' as const });
const many = Array.from({ length: 12 }, (_, index) => site(`trang${index + 1}`, `Bài số ${index + 1}`));

it('tìm web: hàng mang từ khóa, bấm thấy kết quả theo từng từ khóa, quá 10 thì xem thêm (24/12/2026)', () => {
  const step: WorkStep = { id: 'search-1', kind: 'search', label: 'Đã tìm trên web · 2 lần', state: 'done', start: 0, end: 900, detail: '13 nguồn', calls: ['c1', 'c2'] };
  const extra = site('khac', 'Bảng xếp hạng');
  const web: WorkLog['web'] = { version: 1, sources: [...many, extra], calls: [
    { id: 'c1', kind: 'search', queries: ['grok bản mới nhất'], state: 'done', source_urls: many.map(item => item.url) },
    { id: 'c2', kind: 'search', queries: ['bảng xếp hạng model'], state: 'done', source_urls: [extra.url] }] };
  render(<WorkTimeline work={{ ms: 2000, steps: [step], web, complete: true }} live={false} answering />);
  fireEvent.click(screen.getByRole('button', { name: 'Đã tìm trên web' }));
  const row = screen.getByRole('button', { name: 'Đã tìm trên web grok bản mới nhất và 1 từ khóa khác' });
  expect(screen.queryByText('Bài số 1')).toBeNull();
  fireEvent.click(row);
  const link = screen.getByRole('link', { name: /Bài số 1 / });
  expect(link.getAttribute('href')).toBe('https://trang1.example/bai');
  expect(link.getAttribute('rel')).toContain('noopener');
  expect(link.textContent).toBe('Bài số 1 trang1.example');
  expect(screen.getByText('bảng xếp hạng model')).toBeTruthy();
  expect(screen.queryByText('Bài số 12')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem thêm 2 nguồn' }));
  expect(screen.getByText('Bài số 12')).toBeTruthy();
});

it('câu trả lời cũ chưa ghi lần tra cứu nào thuộc bước nào: về bước tìm web cuối; nguồn của công cụ khác không tính', () => {
  const step = (id: string): WorkStep => ({ id, kind: 'search', label: 'Đã tìm trên web', state: 'done', start: 0, end: 900 });
  const web: WorkLog['web'] = { version: 1, sources: [many[0], { url: 'https://github.com/a/b', title: 'Repo', access: 'tool' }],
    calls: [{ id: 'c1', kind: 'search', queries: ['từ khóa cũ'], state: 'done', source_urls: [many[0].url] }] };
  render(<WorkTimeline work={{ ms: 2000, steps: [step('a'), step('b')], web, complete: true }} live={false} answering />);
  fireEvent.click(screen.getByRole('button', { name: 'Đã tìm trên web' }));
  const rows = [...document.querySelectorAll('.work-item')].map(item => item.textContent);
  expect(rows).toEqual(['Đã tìm trên web', 'Đã tìm trên web từ khóa cũ']);
  fireEvent.click(document.querySelector('.work-row-toggle')!);
  expect(screen.getByText('Kết quả')).toBeTruthy();
  expect(screen.queryByText('Repo')).toBeNull();
});

it('chữ của từng hàng và dòng đầu gộp các việc', () => {
  const step = (kind: WorkStep['kind'], label: string, state: WorkStep['state'] = 'done', detail?: string): WorkStep => ({ id: label, kind, label, state, start: 0, end: 1, detail });
  expect(rowText(step('read', 'Đã đọc bang_test.xlsx', 'done', '5 trang tính'))).toEqual({ verb: 'Đã đọc', subject: 'bang_test.xlsx', meta: '5 trang tính', tag: undefined });
  expect(rowText(step('tool', 'Sửa tệp bị từ chối, chưa ghi gì', 'failed', 'luong.xlsx'))).toEqual({ verb: 'Sửa tệp', subject: 'luong.xlsx', tag: 'Bị từ chối' });
  expect(rowText(step('tool', 'Chưa tạo được tệp', 'failed'))).toMatchObject({ verb: 'Tạo tệp', tag: 'Chưa được' });
  expect(rowText(step('page', 'Không đọc được 2 trang', 'failed'))).toMatchObject({ verb: 'Đọc 2 trang', tag: 'Không được' });
  expect(rowText(step('search', 'Tìm trên web · lượt bổ sung lỗi', 'failed'))).toMatchObject({ verb: 'Tìm trên web', tag: 'Lượt bổ sung lỗi' });
  expect(rowText(step('github', 'Đọc GitHub · 11 mục đã đọc · 2 mục chưa đọc được'))).toMatchObject({ verb: 'Đọc GitHub', subject: '11 mục đã đọc · 2 mục chưa đọc được' });
  expect(rowText(step('lookup', 'Đã đọc app.log, dòng 19.990–20.000'))).toMatchObject({ verb: 'Đã đọc app.log, dòng 19.990–20.000' });
  const page = { call: { id: 'p1', kind: 'page' as const, operation: 'fetch' as const, queries: [], state: 'done' as const, source_urls: [], url: 'https://www.trang.example/x' }, sources: [] };
  expect(rowText(step('page', 'Đã đọc 2 trang · 1 trang không đọc được'), { groups: [page, { ...page, sources: [many[0]] }], others: [] }))
    .toEqual({ verb: 'Đã đọc trang', subject: 'trang.example', meta: 'và 1 trang khác · 1 trang không đọc được', tag: undefined });
  expect(toolSummary([step('read', 'Đã đọc a.xlsx'), step('search', 'Đã tìm trên web'), step('code', 'Đã chạy mã'), step('code', 'Đã chạy mã '),
    step('tool', 'Đã sửa a.xlsx'), step('tool', 'Chưa tạo được tệp', 'failed')])).toBe('Đã tìm trên web, chạy mã, sửa tệp');
  expect(toolSummary([step('read', 'Đã đọc a.xlsx'), step('think', 'Đã suy nghĩ')])).toBe('');
});

it('chỉ có việc hỏng: dòng đầu nói hỏng; lượt dừng không có câu trả lời thì lý do mở sẵn', () => {
  const failed: WorkStep = { id: 'tool-1', kind: 'tool', label: 'Chưa sửa được tệp', state: 'failed', start: 0, end: 900, problems: ['Ô F10 nằm trong vùng gộp'] };
  const think: WorkStep = { id: 'think-1', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 0, end: 5, summary: 'Đang xem tệp.' };
  const { rerender } = render(<WorkTimeline work={{ ms: 2000, steps: [think, failed], complete: true }} live={false} answering />);
  expect(screen.getByRole('button', { name: 'Chưa sửa được tệp' }).getAttribute('aria-expanded')).toBe('false');
  rerender(<WorkTimeline key="dừng" work={{ ms: 2000, steps: [think, failed], complete: false }} live={false} answering={false} />);
  expect(screen.getByText('Ô F10 nằm trong vùng gộp')).toBeTruthy();
});
