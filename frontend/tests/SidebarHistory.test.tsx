import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { groupByDay } from '../src/app/groupByDay';
import SidebarHistory, { updatedLabel, type SidebarHistoryProps } from '../src/app/SidebarHistory';
import type { Conversation } from '../src/shared/api/api';

const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day, 9).getTime() / 1000;
const chat = (id: string, updated_at: number, extra: Partial<Conversation> = {}): Conversation => ({ id, title: `Cuộc ${id}`, created_at: 1, updated_at, message_count: 2, ...extra });

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: new Date(2026, 11, 25, 12) }); });
afterEach(() => { vi.useRealTimers(); });

function setup(props: Partial<SidebarHistoryProps> = {}) {
  const all: SidebarHistoryProps = { conversations: [], conversationId: null, loadingList: false, streaming: false, deleting: false,
    onOpen: vi.fn(), onMenu: vi.fn(), onPin: vi.fn(async () => undefined), onViewAll: vi.fn(), onOpenArchive: vi.fn(), ...props };
  const view = render(<SidebarHistory {...all} />);
  return { ...all, ...view, update: (next: Partial<SidebarHistoryProps>) => view.rerender(<SidebarHistory {...all} {...next} />) };
}

it('chia nhóm theo ngày: hôm nay, hôm qua, 7 ngày qua, rồi từng tháng', () => {
  const groups = groupByDay([chat('a', at(12, 25)), chat('b', at(12, 24)), chat('c', at(12, 20)), chat('d', at(12, 2)), chat('e', at(11, 30)), chat('f', at(12, 30, 2025))], item => item.updated_at);
  expect(groups.map(group => [group.label, group.items.map(item => item.id).join()])).toEqual([
    ['Hôm nay', 'a'], ['Hôm qua', 'b'], ['7 ngày qua', 'c'], ['Tháng 12', 'd'], ['Tháng 11', 'e'], ['Tháng 12, 2025', 'f']]);
  expect(updatedLabel(at(12, 24))).toBe('Cập nhật hôm qua');
});

it('đang tải thì hiện khối xám chứ không báo trống; chỉ có nhóm Đã ghim khi có cuộc được ghim', () => {
  const { update } = setup({ loadingList: true });
  expect(screen.getByRole('status', { name: 'Đang tải danh sách hội thoại' })).toBeTruthy();
  expect(screen.queryByText('Chưa có cuộc trò chuyện nào.')).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'Đã ghim' })).toBeNull();
  update({ loadingList: false, conversations: [chat('a', at(12, 25), { pinned: true }), chat('b', at(12, 24))] });
  expect(within(screen.getByRole('navigation', { name: 'Đã ghim' })).getByRole('button', { name: 'Cuộc a' })).toBeTruthy();
  expect(within(screen.getByRole('navigation', { name: 'Gần đây' })).getByRole('button', { name: 'Cuộc b' })).toBeTruthy();
  update({ loadingList: false, conversations: [] });
  expect(screen.getByText('Chưa có cuộc trò chuyện nào.')).toBeTruthy();
});

it('cuộc có tài liệu hay ảnh có biểu tượng nhỏ; Xem tất cả mở Thư viện', () => {
  const { onViewAll, update } = setup({ conversations: [chat('a', at(12, 25), { media: 'document' }), chat('b', at(12, 24), { media: 'image' }), chat('c', at(12, 24), { media: null })] });
  expect(within(screen.getByRole('button', { name: /^Cuộc a/ })).getByRole('img', { name: 'Có tài liệu' })).toBeTruthy();
  expect(within(screen.getByRole('button', { name: /^Cuộc b/ })).getByRole('img', { name: 'Có ảnh' })).toBeTruthy();
  expect(within(screen.getByRole('button', { name: 'Cuộc c' })).queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả' }));
  expect(onViewAll).toHaveBeenCalledOnce();
  update({ conversations: [] });
  expect(screen.queryByRole('button', { name: 'Xem tất cả' })).toBeNull();
});

it('gập nhóm và nhớ cho lần sau', () => {
  const { unmount } = setup({ conversations: [chat('b', at(12, 24))] });
  fireEvent.click(screen.getByRole('button', { name: 'Gần đây' }));
  expect(screen.queryByRole('button', { name: 'Cuộc b' })).toBeNull();
  unmount();
  setup({ conversations: [chat('b', at(12, 24))] });
  expect(screen.getByRole('button', { name: 'Gần đây' }).getAttribute('aria-expanded')).toBe('false');
});

/** jsdom không có PointerEvent đủ trường nên tự gắn. */
function pointer(node: Element | Window, type: string, x: number, y: number, pointerType = 'mouse') {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, detail: 1 });
  Object.defineProperties(event, { pointerType: { value: pointerType }, isPrimary: { value: true } });
  act(() => { node.dispatchEvent(event); });
}
/** Nhóm Đã ghim vừa hiện ra thì khung hình kế tiếp mới nhận ra con trỏ đang ở trong đó. */
const frame = () => act(() => { vi.advanceTimersByTime(40); });

it('kéo lên Đã ghim thì ghim; hàng nằm ngay ở chỗ mới trong lúc chờ; thả ra ngoài hay Escape thì thôi', async () => {
  let finish!: () => void;
  const onPin = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const { onOpen } = setup({ conversations: [chat('a', at(12, 25)), chat('b', at(12, 24))], onPin });
  const row = screen.getByRole('button', { name: 'Cuộc b' });
  // Nhích vài điểm ảnh vẫn là bấm.
  pointer(row, 'pointerdown', 50, 100); pointer(window, 'pointermove', 52, 102);
  expect(document.querySelector('.conv-ghost')).toBeNull();
  pointer(window, 'pointerup', 52, 102);

  // jsdom trả mọi khung bằng 0, nên y = 0 là nằm trong nhóm, y = 300 là ở ngoài.
  pointer(row, 'pointerdown', 50, 100); pointer(window, 'pointermove', 50, 300);
  expect(document.querySelector('.conv-ghost')!.textContent).toBe('Cuộc b');
  expect(screen.getByText('Thả vào đây')).toBeTruthy();
  pointer(window, 'pointerup', 50, 300);
  pointer(row, 'pointerdown', 50, 100); pointer(window, 'pointermove', 20, 0); frame();
  expect(screen.getByText('Thả ra để ghim')).toBeTruthy();
  fireEvent.keyDown(window, { key: 'Escape' });
  pointer(window, 'pointerup', 20, 0);
  expect(onPin).not.toHaveBeenCalled();

  pointer(row, 'pointerdown', 50, 100); pointer(window, 'pointermove', 20, 0); frame(); pointer(window, 'pointerup', 20, 0);
  expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), true);
  const moved = within(screen.getByRole('navigation', { name: 'Đã ghim' })).getByRole('button', { name: 'Cuộc b' });
  // Cú nhả chuột sau khi kéo không mở cuộc trò chuyện.
  fireEvent.click(moved, { detail: 1 });
  expect(onOpen).not.toHaveBeenCalled();
  // Máy chủ báo lỗi thì hàng về chỗ cũ.
  await act(async () => { finish(); });
  expect(screen.queryByRole('navigation', { name: 'Đã ghim' })).toBeNull();
});

it('kéo từ Đã ghim xuống Gần đây thì bỏ ghim', () => {
  const { onPin } = setup({ conversations: [chat('a', at(12, 25), { pinned: true }), chat('b', at(12, 24))] });
  pointer(screen.getByRole('button', { name: 'Cuộc a' }), 'pointerdown', 50, 100);
  pointer(window, 'pointermove', 20, 0); frame(); pointer(window, 'pointerup', 20, 0);
  expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), false);
});

it('nhấn giữ trên màn hình cảm ứng mở menu và chặn cú bấm kèm theo; cuộn thì không', () => {
  const { onMenu, onOpen } = setup({ conversations: [chat('a', at(12, 25))] });
  const row = screen.getByRole('button', { name: 'Cuộc a' });
  pointer(row, 'pointerdown', 50, 100, 'touch'); pointer(row, 'pointermove', 50, 130, 'touch');
  act(() => { vi.advanceTimersByTime(600); });
  expect(onMenu).not.toHaveBeenCalled();

  pointer(row, 'pointerdown', 50, 100, 'touch');
  act(() => { vi.advanceTimersByTime(600); });
  expect(onMenu).toHaveBeenCalledOnce();
  pointer(row, 'pointerup', 50, 100, 'touch');
  fireEvent.click(row, { detail: 1 });
  expect(onOpen).not.toHaveBeenCalled();
  // Lần chạm sau vẫn mở bình thường.
  pointer(row, 'pointerdown', 50, 100, 'touch'); pointer(row, 'pointerup', 50, 100, 'touch');
  fireEvent.click(row, { detail: 1 });
  expect(onOpen).toHaveBeenCalledWith('a');
  fireEvent.contextMenu(row);
  expect(onMenu).toHaveBeenCalledTimes(2);
});
