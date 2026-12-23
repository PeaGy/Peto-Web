import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_CONTENT, PageSaver, type PageBase, type PageDraft, type SaveState } from '../src/features/documents/page/pageSaver';
import type { SavedDocument } from '../src/features/documents/documentApi';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const failure = (status: number) => Object.assign(new Error(`Lỗi ${status}`), { status });
const saved = (version: number, revision: number) => ({ id: 'D1', version, revision }) as SavedDocument;
function setup(base: PageBase | null = { id: 'D1', version: 1, revision: 0 }) {
  const page: PageDraft = { title: 'Bài', content: base ? 'đầu' : '' };
  if (!base) page.title = '';
  const states: SaveState[] = [];
  const send = vi.fn(async (_draft: PageDraft, from: PageBase | null, options: { newVersion?: boolean }) => saved((from?.version ?? 0) + (options.newVersion || !from ? 1 : 0), (from?.revision ?? 0) + 1));
  const onSaved = vi.fn(), latest = vi.fn(async () => saved(5, 2));
  const saver = new PageSaver(base, { read: () => ({ ...page }), send, latest, onState: state => states.push(state), onSaved });
  return { page, states, send, onSaved, latest, saver, type: (text: string) => { page.content += text; saver.change(); } };
}

it('gom các lần gõ thành một lần lưu, gõ liên tục thì vẫn lưu sau vài giây', async () => {
  const { send, type, states } = setup();
  type(' a'); await vi.advanceTimersByTimeAsync(800); type(' b'); await vi.advanceTimersByTimeAsync(800);
  expect(send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].content).toBe('đầu a b');
  expect(states.at(-1)).toBe('saved');
  for (let i = 0; i < 20; i += 1) { type('x'); await vi.advanceTimersByTimeAsync(500); }
  expect(send).toHaveBeenCalledTimes(2); // không đợi người dùng ngừng tay
});

it('gõ rồi xóa về như cũ thì không gửi gì', async () => {
  const { send, page, saver, type } = setup();
  type(' a'); page.content = 'đầu'; saver.change();
  await vi.advanceTimersByTimeAsync(5000);
  expect(send).not.toHaveBeenCalled();
  expect(saver.state).toBe('saved');
});

it('gõ tiếp lúc đang gửi: gửi thêm lượt sau, dựa trên bản vừa lưu', async () => {
  const { send, type } = setup();
  let finish!: (value: SavedDocument) => void;
  send.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  type(' a'); await vi.advanceTimersByTimeAsync(1300);
  type(' b'); await vi.advanceTimersByTimeAsync(3000);
  expect(send).toHaveBeenCalledTimes(1); // mỗi lúc một yêu cầu
  finish(saved(2, 1)); await vi.advanceTimersByTimeAsync(3000);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual([{ title: 'Bài', content: 'đầu a b' }, { id: 'D1', version: 2, revision: 1 }, {}]);
});

it('mất mạng thì giữ chữ và tự lưu lại; có mạng thì lưu ngay', async () => {
  const { send, type, saver } = setup();
  send.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(failure(503));
  type(' a'); await vi.advanceTimersByTimeAsync(1300);
  expect(saver.state).toBe('retry');
  await vi.advanceTimersByTimeAsync(2000);
  expect(send).toHaveBeenCalledTimes(2);
  saver.online(); await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(3);
  expect(saver.state).toBe('saved');
});

it('có bản mới ở nơi khác thì dừng, không ghi đè; giữ phần của mình thì thành phiên bản đứng sau', async () => {
  const { send, type, saver, latest } = setup();
  send.mockRejectedValueOnce(failure(409));
  type(' a'); await vi.advanceTimersByTimeAsync(1300);
  type(' b'); await vi.advanceTimersByTimeAsync(10_000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(saver.state).toBe('conflict');
  expect(await saver.flush()).toBe(false);
  await saver.keepMine();
  expect(latest).toHaveBeenCalledWith('D1');
  expect(send.mock.calls[1]).toEqual([{ title: 'Bài', content: 'đầu a b' }, { id: 'D1', version: 5, revision: 2 }, { newVersion: true }]);
  expect(saver.state).toBe('saved');
});

it('máy chủ không nhận hoặc quá dài thì báo, sửa tiếp thì thử lại', async () => {
  const { send, page, type, saver } = setup();
  send.mockRejectedValueOnce(failure(400));
  type(' a'); await vi.advanceTimersByTimeAsync(1300);
  expect(saver.state).toBe('blocked');
  type('x'.repeat(MAX_CONTENT)); await vi.advanceTimersByTimeAsync(1300);
  expect(send).toHaveBeenCalledTimes(1);
  expect(saver.state).toBe('blocked');
  page.content = 'ngắn lại'; saver.change(); await vi.advanceTimersByTimeAsync(1300);
  expect(saver.state).toBe('saved');
});

it('trang trống không lên máy chủ; đóng thẻ khi vừa gõ xong thì vẫn được lưu và vẫn báo để hội thoại hiện ra', async () => {
  const blank = setup(null);
  blank.saver.change(); await vi.advanceTimersByTimeAsync(3000);
  blank.saver.close(); await vi.advanceTimersByTimeAsync(0);
  expect(blank.send).not.toHaveBeenCalled();
  const quick = setup(null);
  quick.type('Ghi nhanh'); quick.saver.close(); await vi.advanceTimersByTimeAsync(0);
  expect(quick.send).toHaveBeenCalledTimes(1);
  expect(quick.onSaved).toHaveBeenCalledTimes(1);
});
