import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WorkTimeline, { clock, closeWork, duration, headline, thoughts } from '../src/features/chat/WorkTimeline';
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
  const head = screen.getByRole('button', { name: 'Planning the grade sheet' });
  expect(head.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(head);
  expect(screen.getByText('5 trang tính · 152 công thức')).toBeTruthy();
  expect(screen.getByText('Đã suy nghĩ 1 phút 9 giây, làm trong 3 phút 18 giây')).toBeTruthy();
  expect(screen.queryByText('Quy_dinh lists L1–L9.')).toBeNull();
  fireEvent.click(screen.getByText('Reading the rules sheet'));
  expect(screen.getAllByText('Planning the grade sheet')).toHaveLength(2);
  expect(screen.getByText('Quy_dinh lists L1–L9.')).toBeTruthy();
  // Bước lâu có thời gian riêng, bước ngắn thì không.
  expect(screen.getByText('21 giây')).toBeTruthy();
  expect(screen.queryByText('2 giây')).toBeNull();
  expect(screen.getByText('Mình sửa Bang_luong và Bang_diem trước.').className).toBe('work-note');
  expect(screen.getByText('Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10').closest('.work-problems')).toBeTruthy();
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
  // Câu đầu là một ý; phần giải thích chỉ hiện khi bấm vào ý đó.
  const line = screen.getByRole('button', { name: 'Đang phân tích tệp Excel để xác định lỗi.' });
  expect(screen.queryByText('Sẽ sửa và trả lại tệp.')).toBeNull();
  fireEvent.click(line);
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

it('chạy mã (Peto/xAI): bước có biểu tượng riêng, mở "Xem mã và kết quả" thấy đúng mã và chữ in ra, lần lỗi tô đỏ', () => {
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
  expect(container.querySelector('.work-item.failed')?.textContent).toContain('Mã chạy lỗi');
  const toggles = screen.getAllByText('Xem mã và kết quả');
  expect(toggles).toHaveLength(3);
  fireEvent.click(toggles[0]);
  const shown = toggles[0].closest('details')!;
  shown.open = true;
  // Mã giữ nguyên xuống dòng; vùng cuộn nhận Tab.
  const code0 = shown.querySelector('pre[aria-label="Mã đã chạy"]')!;
  expect(code0.textContent).toBe('import statistics\nprint(round(statistics.mean(x), 2))');
  expect(code0.getAttribute('tabindex')).toBe('0');
  expect(shown.querySelector('pre[aria-label="Kết quả in ra"]')!.textContent).toBe('161.0');
  expect(container.querySelectorAll('pre[aria-label="Kết quả in ra"]')[2].textContent).toBe('(không in gì)');
});

it('bước tìm cuộc trò chuyện cũ hiện từ khóa và từng cuộc mở lại được (cách 1)', async () => {
  const { MemoryRouter } = await import('react-router');
  const { chatDate } = await import('../src/features/chat/WorkTimeline');
  const at = Date.UTC(2026, 9, 12, 5) / 1000;
  const work: WorkLog = { ms: 6000, complete: true, steps: [{ id: 'chats-1', kind: 'chats', label: 'Đã tìm trong cuộc trò chuyện cũ',
    state: 'done', start: 0, end: 900, detail: '“excel”, “công thức”',
    chats: [{ id: 'abc123', title: 'Sửa bảng lương bị lỗi #VALUE!', at }, { id: 'def456', title: 'Gộp ô', at: null }] }] };
  render(<MemoryRouter><WorkTimeline work={work} live={false} answering /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Đã tìm trong cuộc trò chuyện cũ' }));
  expect(screen.getAllByText('Đã tìm trong cuộc trò chuyện cũ')).toHaveLength(2);
  expect(screen.getByText('“excel”, “công thức”')).toBeTruthy();
  const links = screen.getByRole('list', { name: 'Cuộc trò chuyện cũ đã tìm thấy' }).querySelectorAll('a');
  expect([...links].map(link => link.getAttribute('href'))).toEqual(['/chat/abc123', '/chat/def456']);
  expect(links[0].textContent).toContain(chatDate(at));
  expect(chatDate(at, new Date(2026, 11, 1))).toBe('12/10');
  expect(chatDate(at, new Date(2027, 0, 1))).toBe('12/10/2026');
});
