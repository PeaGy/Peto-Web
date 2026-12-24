import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LibraryPage from '../src/features/library/LibraryPage';
import { kindLabel, loadLibrary, paperKind, splitMatch, type LibraryItem, type LibraryTab } from '../src/features/library/libraryApi';
import { libraryRoute, libraryTab, appView } from '../src/app/routes';
import type { Conversation } from '../src/shared/api/api';

const now = Date.now() / 1000;
const chat = (id: string, extra: Partial<Conversation> = {}): Conversation => ({ id, title: `Cuộc ${id}`, created_at: 1, updated_at: now, message_count: 2, ...extra });
const word: LibraryItem = { kind: 'document', id: 'D', title: 'Đơn xin nghỉ phép', at: now, place: 'Viết đơn', conversation_id: 'A', version: 2, format: 'docx', style: 'report', preview: true, excerpt: '' };
const written: LibraryItem = { ...word, id: 'P', title: 'Ghi chú họp', format: null, preview: false, excerpt: 'Dòng đầu tiên' };
const image: LibraryItem = { kind: 'image', id: 'I', title: 'bang-diem.png', at: now, place: 'Xem điểm', conversation_id: 'A', message_id: 7 };
const made: LibraryItem = { kind: 'imagine', id: 'M', title: 'Mèo đội mũ', at: now - 86_400 * 40, place: '', conversation_id: null };
const recent: LibraryItem = { kind: 'chat', id: 'A', title: 'Cuộc A', at: now, place: '', conversation_id: 'A' };

let answer: (url: URL) => { status?: number; body: unknown };
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  answer = url => ({ body: url.pathname === '/api/conversations' ? { conversations: [chat('A')], has_more: false }
    : { items: url.searchParams.get('tab') === 'documents' ? [word, written] : url.searchParams.get('tab') === 'images' ? [image, made] : [recent, word, image, made], has_more: false } });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    calls.push(input);
    const { status = 200, body } = answer(new URL(input, 'http://x'));
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }));
  // jsdom chưa có hộp thoại modal.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { vi.unstubAllGlobals(); });

function setup(tab: LibraryTab = 'recent', extra: Partial<Parameters<typeof LibraryPage>[0]> = {}) {
  const props = { tab, conversations: [chat('A')], loadingList: false, disabled: false, onTab: vi.fn(), onOpen: vi.fn(), onConversationMenu: vi.fn(), onCreate: vi.fn(),
    onOpenImagine: vi.fn(), onUnauthorized: vi.fn(), menuButton: null, ...extra };
  const view = render(<LibraryPage {...props} />);
  return { ...props, update: (next: Partial<typeof props>) => view.rerender(<LibraryPage {...props} {...next} />) };
}

it('mỗi thẻ một đường dẫn, đường dẫn lạ không phải Thư viện', () => {
  for (const tab of ['recent', 'chats', 'archived', 'documents', 'images'] as const) {
    expect(libraryTab(libraryRoute(tab))).toBe(tab);
    expect(appView(libraryRoute(tab))).toBe('library');
  }
  expect(libraryTab('/library/')).toBe('recent');
  expect(appView('/library/khac')).toBe('chat');
});

it('tô đậm chữ tìm trong tên, không phân biệt dấu', () => {
  expect(splitMatch('Đồ án Lịch sử', 'do an')).toEqual(['', 'Đồ án', ' Lịch sử']);
  expect(splitMatch('Bài về lịch', 'LỊCH ')).toEqual(['Bài về ', 'lịch', '']);
  expect(splitMatch('Không có', 'xyz')).toEqual(['Không có', '', '']);
});

it('tên loại tệp theo thứ người dùng tải về', () => {
  expect(kindLabel(word)).toBe('Word');
  expect(kindLabel(written)).toBe('Trang viết');
  expect(kindLabel({ ...word, format: null, style: 'workbook' })).toBe('Excel');
  expect(paperKind({ kind: 'file', id: 'F', title: 'So.XLSX', at: 1, place: '', conversation_id: 'A' })).toBe('sheet');
});

it('Gần đây: khối xám lúc tải, rồi chia theo ngày; bấm hàng thì mở đúng thứ đó', async () => {
  const { onOpen, onConversationMenu } = setup();
  expect(screen.getByRole('status', { name: 'Đang tải Thư viện' })).toBeTruthy();
  const today = await screen.findByRole('region', { name: 'Hôm nay' });
  expect(screen.queryByRole('status')).toBeNull();
  expect(within(today).getAllByRole('listitem')).toHaveLength(3);
  expect(within(today).getByText(/^Word · .* · Viết đơn$/)).toBeTruthy();
  fireEvent.click(within(today).getByRole('button', { name: /^Đơn xin nghỉ phép/ }));
  expect(onOpen).toHaveBeenLastCalledWith(word);
  fireEvent.click(within(today).getByRole('button', { name: 'Tùy chọn Cuộc A' }));
  expect(onConversationMenu.mock.calls[0][0]).toMatchObject({ id: 'A', message_count: 2 });
});

it('bấm ảnh thì xem ngay tại trang, rồi mới sang cuộc trò chuyện hay Tạo ảnh', async () => {
  const { onOpen, onOpenImagine } = setup('images');
  fireEvent.click(await screen.findByRole('button', { name: 'Ảnh bạn gửi: bang-diem.png' }));
  const viewer = screen.getByRole('dialog', { name: 'Xem ảnh đính kèm' });
  expect(viewer.querySelector('img')!.getAttribute('src')).toBe('/api/attachments/I');
  fireEvent.click(within(viewer).getByRole('button', { name: 'Mở cuộc trò chuyện' }));
  expect(onOpen).toHaveBeenCalledWith(image);
  fireEvent.click(within(viewer).getByRole('button', { name: 'Ảnh tiếp theo' }));
  expect(viewer.querySelector('img')!.getAttribute('src')).toBe('/api/imagine/images/M');
  fireEvent.click(within(viewer).getByRole('button', { name: 'Mở ở Tạo ảnh' }));
  expect(onOpenImagine).toHaveBeenCalledWith('M');
});

it('Tài liệu: trang đầu thật hoặc vài dòng đầu; nút tạo theo từng thẻ', async () => {
  const { onCreate, onOpen } = setup('documents');
  const card = await screen.findByRole('button', { name: /Đơn xin nghỉ phép/ });
  expect(card.querySelector('img')!.getAttribute('src')).toBe('/api/library/thumbs/document/D/2');
  expect(screen.getByText('Dòng đầu tiên')).toBeTruthy();
  fireEvent.click(card);
  expect(onOpen).toHaveBeenCalledWith(word);
  fireEvent.click(screen.getByRole('button', { name: 'Trang mới' }));
  expect(onCreate).toHaveBeenCalledWith('page');
});

it('Gần đây có menu Mới với ba lựa chọn', async () => {
  const { onCreate } = setup();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo mới' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Tạo mới' })).getByRole('button', { name: 'Tạo ảnh' }));
  expect(onCreate).toHaveBeenCalledWith('image');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('lọc cuộc đã lưu trữ và gọi đúng danh sách', async () => {
  const { onTab, update } = setup('chats');
  await screen.findByRole('button', { name: /^Cuộc A/ });
  fireEvent.click(screen.getByRole('button', { name: 'Đang dùng' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Lọc cuộc trò chuyện' })).getByRole('button', { name: 'Đã lưu trữ' }));
  expect(onTab).toHaveBeenCalledWith('archived');
  answer = () => ({ body: { conversations: [], has_more: false } });
  update({ tab: 'archived' });
  await screen.findByText('Chưa có cuộc trò chuyện nào được lưu trữ.');
  expect(calls.at(-1)).toContain('&archived=true');
});

it('gõ tìm: giữ danh sách cũ tới khi có kết quả, chỉ hỏi một lần, báo khi không thấy', async () => {
  setup('chats');
  await screen.findByRole('button', { name: /^Cuộc A/ });
  answer = () => ({ body: { conversations: [], has_more: false } });
  const box = screen.getByRole('searchbox', { name: 'Tìm trong thư viện' });
  for (const value of ['k', 'kh', 'không có']) fireEvent.change(box, { target: { value } });
  expect(screen.getByRole('button', { name: /^Cuộc A/ })).toBeTruthy();
  await screen.findByText('Không tìm thấy gì cho “không có”.');
  expect(calls).toHaveLength(2);
  expect(calls[1]).toContain(`q=${encodeURIComponent('không có')}`);
});

it('xem thêm thì nối vào danh sách, không lặp; danh sách ở thanh bên đổi thì tải lại', async () => {
  answer = url => ({ body: url.searchParams.get('offset') === '0' ? { conversations: [chat('A')], has_more: true } : { conversations: [chat('A'), chat('B')], has_more: false } });
  const { update } = setup('chats');
  fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm' }));
  await screen.findByRole('button', { name: /^Cuộc B/ });
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  answer = () => ({ body: { conversations: [chat('A', { title: 'Tên mới' })], has_more: false } });
  update({ conversations: [chat('A', { title: 'Tên mới' })] });
  await screen.findByRole('button', { name: /^Tên mới/ });
  expect(screen.queryByRole('button', { name: /^Cuộc B/ })).toBeNull();
});

it('hỏng thì có nút thử lại; hết phiên đăng nhập thì báo cho ứng dụng', async () => {
  answer = () => ({ status: 500, body: {} });
  const { onUnauthorized } = setup();
  await screen.findByText('Không tải được Thư viện.');
  answer = () => ({ body: { items: [], has_more: false } });
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await screen.findByText(/^Chưa có gì ở đây/);
  answer = () => ({ status: 401, body: {} });
  await act(async () => { fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } }); });
  await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  await expect(loadLibrary('images', '', 0, 1, new AbortController().signal)).rejects.toThrow();
});
