import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PageAsking } from '../src/features/panel/PageAskBox';
import RightPanel from '../src/features/panel/RightPanel';
import { useRightPanel } from '../src/features/panel/useRightPanel';
import * as api from '../src/features/documents/documentApi';
import { preloadLazyParts } from './lazyParts';
vi.mock('../src/features/documents/documentApi', async original => ({ ...await original<typeof import('../src/features/documents/documentApi')>(),
  listDocuments: vi.fn(), getDocument: vi.fn(), savePage: vi.fn(), newPage: vi.fn(), getPages: vi.fn(), getChatImages: vi.fn(), copyDocument: vi.fn(), deleteDocument: vi.fn(), getSuggestions: vi.fn(), decideSuggestions: vi.fn() }));
beforeAll(async () => {
  await preloadLazyParts();
  // jsdom không đo được chữ; trang soạn chỉ cần có số để đặt hộp nổi và cuộn tới con trỏ.
  const rect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
  Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => rect;
});

/** Máy chủ giả: một tài liệu, mỗi phiên bản một nội dung. */
let store: Record<number, string>, title: string, revision: number;
const latest = () => Math.max(...Object.keys(store).map(Number));
const item = (version = latest(), extra: Partial<api.SavedDocument> = {}): api.SavedDocument => ({ id: 'D1', conversation_id: 'C1', title, version, created_at: 1, content: store[version], format: 'docx', pages: null, style: 'report', revision,
  versions: Object.keys(store).map(Number).reverse().map(number => ({ version: number, title, created_at: number, hand: number > 1 ? 1 : 0 })), ...extra });
const ASKING: PageAsking = { quote: null, draft: '', files: 0, onAsk: vi.fn(), onRemoveQuote: vi.fn(), onDraftChange: vi.fn(), canSend: true, busy: false, stopping: false, onSubmit: vi.fn(), onStop: vi.fn(), suggested: null, error: null };
const spies = { onStart: vi.fn(), onConversation: vi.fn(), onDocumentsChanged: vi.fn(), onUnauthorized: vi.fn() };
function Panel({ blank, conversationId = 'C1', readOnly, asking }: { blank?: boolean; conversationId?: string | null; readOnly?: boolean; asking?: Partial<PageAsking> }) {
  const { panel, panelActions, closeSources, documentRefresh, setDocumentRefresh } = useRightPanel('chat', conversationId);
  useEffect(() => { if (blank) panelActions.newTab(); else panelActions.openDocument({ id: 'D1', version: 1, title: 'Bài văn', format: 'docx', style: 'report' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <><button onClick={() => setDocumentRefresh(value => value + 1)}>Peto vừa trả lời</button>
    <RightPanel panel={panel} actions={panelActions} visible conversationId={conversationId} refreshKey={documentRefresh} diagrams={[]} sourcesOf={() => ({ sources: [] })} onCloseSources={closeSources} {...spies} onStart={readOnly ? undefined : spies.onStart} asking={asking && { ...ASKING, ...asking }} /></>;
}
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks();
  store = { 1: '# Bài văn\n\nĐoạn *một*.\n\n+ gạch\n' }; title = 'Bài văn'; revision = 0;
  vi.mocked(api.listDocuments).mockResolvedValue({ documents: [] });
  vi.mocked(api.getChatImages).mockResolvedValue({ images: [] });
  vi.mocked(api.getSuggestions).mockResolvedValue({ suggestions: [] });
  vi.mocked(api.decideSuggestions).mockResolvedValue({ suggestions: [] });
  vi.mocked(api.getDocument).mockImplementation(async (_id, version) => item(version));
  vi.mocked(api.savePage).mockImplementation(async (_id, page, _base, options) => {
    if (latest() === 1 || options?.newVersion) store[latest() + 1] = page.content; else store[latest()] = page.content;
    title = page.title; revision += 1;
    return item();
  });
  vi.mocked(api.newPage).mockImplementation(async page => { store = { 1: page.content }; title = page.title; return item(1, { conversation_id: 'C9', format: null, style: 'classic' }); });
});
const name = () => screen.findByRole('textbox', { name: 'Tên tài liệu' }) as Promise<HTMLTextAreaElement>;
const body = () => screen.getByRole('textbox', { name: 'Nội dung tài liệu' });
const menu = (entry: string) => { fireEvent.click(screen.getByRole('button', { name: /^Tùy chọn của/ })); fireEvent.click(screen.getByRole('menuitem', { name: entry })); };
const status = (text: string) => waitFor(() => expect(document.querySelector('.page-status')!.textContent).toBe(text), { timeout: 3000 });

it('mở thẻ cũ ra bản mới nhất để gõ thẳng; sửa tên thì tự lưu, phần không đụng tới giữ nguyên từng chữ', async () => {
  render(<Panel />);
  expect((await name()).value).toBe('Bài văn');
  expect(api.getDocument).toHaveBeenCalledWith('D1', undefined, expect.any(AbortSignal));
  expect(body().getAttribute('contenteditable')).toBe('true');
  fireEvent.change(await name(), { target: { value: 'Bài văn mới' } });
  expect(screen.getByRole('tab', { name: 'Bài văn mới.docx' })).toBeTruthy();
  await status('Đã lưu');
  expect(api.savePage).toHaveBeenCalledTimes(1);
  expect(spies.onDocumentsChanged).toHaveBeenCalledTimes(1); // danh sách hội thoại có thể đang gọi chat bằng tên này
  expect(vi.mocked(api.savePage).mock.calls[0].slice(0, 3)).toEqual(['D1', { title: 'Bài văn mới', content: '# Bài văn mới\n\nĐoạn *một*.\n\n+ gạch', style: 'report' }, { id: 'D1', version: 1, revision: 0 }]);
});

it('chèn khối từ thanh công cụ, xem lịch sử, xem bản cũ rồi khôi phục', async () => {
  render(<Panel />);
  await name();
  fireEvent.click(screen.getByRole('button', { name: 'Chèn' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Đường kẻ' }));
  await status('Đã lưu');
  expect(store[2]).toMatch(/^\*\*\*$/m);
  menu('Lịch sử phiên bản');
  const history = within(screen.getByRole('region', { name: 'Lịch sử phiên bản' }));
  expect(history.getAllByRole('listitem').map(row => row.querySelector('strong')!.textContent)).toEqual(['Phiên bản 2, mới nhất', 'Phiên bản 1']);
  expect(history.getByText(/Peto viết/)).toBeTruthy();
  fireEvent.click(history.getByRole('button', { name: /Phiên bản 1/ }));
  expect(await screen.findByText(/Đang xem phiên bản 1/)).toBeTruthy();
  const restore = screen.getByRole('button', { name: 'Khôi phục bản này' }) as HTMLButtonElement;
  await waitFor(() => expect(restore.disabled).toBe(false));
  await act(async () => { fireEvent.click(restore); });
  await waitFor(() => expect(screen.queryByText(/Đang xem phiên bản/)).toBeNull());
  expect(store[3]).toBe(store[1]); // khôi phục là thêm phiên bản, không xóa bản nào
  expect(Object.keys(store)).toHaveLength(3);
});

it('Peto viết bản mới: trang đổi theo; đang viết dở thì hỏi, không ghi đè', async () => {
  render(<Panel />);
  await name();
  store[2] = '# Bài văn\n\nPeto viết lại.\n';
  fireEvent.click(screen.getByRole('button', { name: 'Peto vừa trả lời' }));
  await waitFor(() => expect(body().textContent).toContain('Peto viết lại.'));
  fireEvent.change(await name(), { target: { value: 'Tên của mình' } });
  store[3] = '# Bài văn\n\nPeto viết lần nữa.\n';
  fireEvent.click(screen.getByRole('button', { name: 'Peto vừa trả lời' }));
  await screen.findByRole('button', { name: 'Lưu phần của mình thành phiên bản mới' });
  expect((await name()).value).toBe('Tên của mình');
  expect(api.savePage).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lưu phần của mình thành phiên bản mới' })); });
  await status('Đã lưu');
  expect(store[3]).toContain('Peto viết lần nữa.');
  expect(store[4]).toContain('# Tên của mình');
});

it('trang trống: chưa viết thì chưa có gì trên máy chủ, có chữ đầu tiên thì tạo và báo hội thoại mới', async () => {
  render(<Panel blank conversationId={null} />);
  fireEvent.click(screen.getByRole('button', { name: /Tài liệu/ }));
  const field = await name();
  expect(document.activeElement).toBe(field);
  expect(document.querySelector('.page-status')!.textContent).toBe('Chưa có gì để lưu');
  expect(screen.queryByRole('button', { name: 'Tải xuống' })).toBeNull();
  fireEvent.change(field, { target: { value: 'Kế hoạch' } });
  await status('Đã lưu');
  expect(vi.mocked(api.newPage).mock.calls[0].slice(0, 3)).toEqual([{ title: 'Kế hoạch', content: expect.any(String), style: 'classic' }, null, null]);
  expect(spies.onConversation).toHaveBeenCalledWith('C9');
  expect(await name()).toBe(field); // vẫn là trang đang gõ, không dựng lại
  expect(screen.getByRole('button', { name: 'Tải xuống' })).toBeTruthy();
});

it('trang trống nhờ Peto viết giúp thì về ô nhắn; hai trang trống là hai thẻ', async () => {
  render(<Panel blank />);
  fireEvent.click(screen.getByRole('button', { name: /Tài liệu/ }));
  await name();
  fireEvent.click(screen.getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(screen.getByRole('button', { name: /Tài liệu.*Mở trang trống/ }));
  await waitFor(() => expect(screen.getAllByRole('tab', { name: 'Chưa đặt tên.docx' })).toHaveLength(2));
  fireEvent.click(await screen.findByRole('button', { name: 'Nhờ Peto viết giúp trong chat' }));
  expect(spies.onStart).toHaveBeenCalledWith('Viết tài liệu về ');
  expect(screen.getAllByRole('tab', { name: 'Chưa đặt tên.docx' })).toHaveLength(1);
});

it('menu thẻ: đổi tên, tạo bản sao, xóa có hỏi lại', async () => {
  render(<Panel />);
  await name();
  menu('Đổi tên');
  const dialog = within(screen.getByRole('dialog', { name: 'Đổi tên tài liệu' }));
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Tên khác' } });
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Lưu' })); });
  expect((await name()).value).toBe('Tên khác');
  expect(title).toBe('Tên khác');
  vi.mocked(api.copyDocument).mockResolvedValue({ ...item(), id: 'D2', title: 'Tên khác (bản sao)' });
  vi.mocked(api.getDocument).mockImplementation(async id => id === 'D2' ? { ...item(), id: 'D2', title: 'Tên khác (bản sao)' } : item());
  menu('Tạo bản sao');
  expect(await screen.findByRole('tab', { name: 'Tên khác (bản sao).docx', selected: true })).toBeTruthy();
  vi.mocked(api.deleteDocument).mockResolvedValue(undefined as never);
  // Thẻ gốc vẫn được giữ (ẩn) và cùng tên, nên chỉ tìm trang đang hiện.
  expect((await name()).value).toBe('Tên khác');
  menu('Xóa');
  expect(api.deleteDocument).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: /^Xóa/ })).getByRole('button', { name: /^Xóa/ })); });
  expect(api.deleteDocument).toHaveBeenCalledWith('D2');
  expect(screen.queryByRole('tab', { name: 'Tên khác (bản sao).docx' })).toBeNull();
});

it('Bản Word lưu phần đang viết trước khi dựng, lỗi thì thử lại được; hội thoại chỉ xem thì không gõ được', async () => {
  vi.mocked(api.getPages).mockRejectedValueOnce(new Error('Máy chủ đang bận')).mockResolvedValue({ pages: 2, revision: 1 });
  const { unmount } = render(<Panel />);
  fireEvent.change(await name(), { target: { value: 'Bài sửa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chế độ: Sửa' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Bản Word/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
  expect(await screen.findAllByRole('img')).toHaveLength(2);
  expect(screen.getAllByRole('img')[1].getAttribute('src')).toBe('/api/documents/D1/preview?version=2&r=1&page=2&retry=0');
  expect(api.savePage).toHaveBeenCalledTimes(1);
  unmount();
  render(<Panel readOnly />);
  expect((await name()).readOnly).toBe(true);
  expect(body().getAttribute('contenteditable')).toBe('false');
  expect(screen.queryByRole('toolbar', { name: 'Công cụ soạn thảo' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Tùy chọn của/ }));
  expect(screen.queryByRole('menuitem', { name: 'Xóa' })).toBeNull();
});

const rewrite: api.PageSuggestion = { id: 'S1', original: 'Đoạn *một*.', replacement: 'Đoạn **hai**.', quote: null };

it('gợi ý của Peto: hiện ngay trên trang, Nhận thì vào tài liệu rồi báo máy chủ; báo hỏng thì lần sau báo lại chứ không hiện lại', async () => {
  vi.mocked(api.getSuggestions).mockResolvedValue({ suggestions: [rewrite] });
  vi.mocked(api.decideSuggestions).mockRejectedValueOnce(new Error('mất mạng')).mockImplementation(async () => { vi.mocked(api.getSuggestions).mockResolvedValue({ suggestions: [] }); return { suggestions: [] }; });
  render(<Panel />);
  await name();
  expect(await screen.findByText('Peto để một gợi ý trên trang')).toBeTruthy();
  expect(api.savePage).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('group', { name: 'Gợi ý của Peto' })).getByRole('button', { name: 'Nhận' }));
  expect(api.decideSuggestions).toHaveBeenCalledWith('D1', ['S1'], 'accepted');
  await status('Đã lưu');
  expect(store[2]).toContain('Đoạn **hai**.');
  await act(async () => { fireEvent.click(screen.getByText('Peto vừa trả lời')); });
  await waitFor(() => expect(api.decideSuggestions).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(api.getSuggestions).toHaveBeenCalledTimes(2));
  expect(store[2].match(/hai/g)).toHaveLength(1);
});

it('gợi ý mất chỗ thì nói ra và bỏ được; hội thoại chỉ xem thì thấy gợi ý nhưng không có nút quyết định', async () => {
  vi.mocked(api.getSuggestions).mockResolvedValue({ suggestions: [{ ...rewrite, original: 'Đoạn không còn.' }] });
  const { unmount } = render(<Panel />);
  expect(await screen.findByText(/chưa đặt vào được/)).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Gợi ý của Peto' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Bỏ' }));
  expect(api.decideSuggestions).toHaveBeenCalledWith('D1', ['S1'], 'dropped');
  await waitFor(() => expect(screen.queryByText(/chưa đặt vào được/)).toBeNull());
  unmount();
  vi.mocked(api.getSuggestions).mockResolvedValue({ suggestions: [rewrite] });
  render(<Panel readOnly />);
  expect(await screen.findByRole('group', { name: 'Gợi ý của Peto' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Nhận' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hỏi Peto' })).toBeNull();
});

it('Hỏi Peto lưu phần vừa gõ rồi mới đưa trang vào ô nhắn; chưa lưu được thì nói lý do', async () => {
  const onAsk = vi.fn();
  render(<Panel asking={{ onAsk }} />);
  fireEvent.change(await name(), { target: { value: 'Bài sửa' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Hỏi Peto' })); });
  await waitFor(() => expect(onAsk).toHaveBeenCalledTimes(1));
  expect(api.savePage).toHaveBeenCalledTimes(1);
  expect(onAsk).toHaveBeenCalledWith({ message_id: null, text: '', page: { id: 'D1', title: 'Bài sửa', markdown: '', before: '', after: '', inline: false } });
  vi.mocked(api.savePage).mockRejectedValue(new Error('mất mạng'));
  fireEvent.change(await name(), { target: { value: 'Bài sửa nữa' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Hỏi Peto' })); });
  expect(await screen.findByText(/Peto chưa đọc được trang/)).toBeTruthy();
  expect(onAsk).toHaveBeenCalledTimes(1);
});
