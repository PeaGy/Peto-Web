import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SearchDialog from '../src/features/search/SearchDialog';
import { searchEverything, type SearchItem, type SearchPage } from '../src/features/search/searchApi';
import { findRanges, findSpans, markParts } from '../src/features/search/searchText';
import { UnauthorizedError } from '../src/shared/api/api';

const now = Date.now() / 1000;
const chat = (id: string, extra: Partial<SearchItem> = {}) => ({ kind: 'chat', id, title: `Cuộc ${id}`, at: now, place: '', conversation_id: id, ...extra }) as SearchItem;
const ITEMS: SearchItem[] = [chat('A', { snippet: 'Uống cà phê trước 4 giờ' } as Partial<SearchItem>),
  { kind: 'document', id: 'D', title: 'Kế hoạch quán cà phê', at: now - 86_400, place: 'Mở quán', conversation_id: 'A', version: 1, format: 'docx', style: 'report', preview: false, excerpt: '' },
  { kind: 'imagine', id: 'M', title: 'Ly cà phê', at: now, place: '', conversation_id: null },
  { kind: 'project', id: 'P', title: 'Mở quán cà phê', at: now, place: '', conversation_id: null, count: 3 }];
const calls: URL[] = [];
let answer: (url: URL, signal: AbortSignal) => SearchPage | Promise<SearchPage> | number;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const options = () => screen.getAllByRole('option');
const chosen = () => options().find(item => item.getAttribute('aria-selected') === 'true')!;

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  answer = () => ({ items: ITEMS, more: false });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: { signal: AbortSignal }) => {
    const url = new URL(input, 'http://x');
    calls.push(url);
    const result = await answer(url, init.signal);
    if (init.signal.aborted) throw new DOMException('Hủy', 'AbortError');
    return typeof result === 'number' ? new Response('{}', { status: result }) : new Response(JSON.stringify({ items: result.items, has_more: result.more }));
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open() {
  const props = { onClose: vi.fn(), onOpen: vi.fn(), onNewChat: vi.fn(), onAsk: vi.fn(), onUnauthorized: vi.fn() };
  const view = render(<SearchDialog {...props} />);
  await tick(0);
  return { ...props, ...view, box: screen.getByRole('combobox', { name: 'Tìm kiếm' }) };
}
async function type(box: HTMLElement, value: string) { fireEvent.change(box, { target: { value } }); await tick(160); }

it('mở ra thấy những thứ mới nhất; gõ thì tô đậm chữ khớp, có câu trích, ngày và loại', async () => {
  const { box, container, onNewChat } = await open();
  expect(document.activeElement).toBe(box);
  expect(calls[0].searchParams.get('limit')).toBe('8');
  expect(screen.getByText('Gần đây')).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: 'Cuộc trò chuyện mới' }));
  expect(onNewChat).toHaveBeenCalledOnce();

  await type(box, 'ca phe');
  expect(calls.at(-1)!.searchParams.get('q')).toBe('ca phe');
  expect([...container.querySelectorAll('mark')].map(node => node.textContent)).toEqual(['cà phê', 'cà phê', 'cà phê', 'cà phê']);
  expect(within(options()[0]).getByText('Hôm nay')).toBeTruthy();
  expect(within(options()[1]).getByText('Word · Mở quán')).toBeTruthy();
  expect(within(options()[3]).getByText('Dự án · 3 cuộc trò chuyện')).toBeTruthy();
  expect(container.querySelector('.search-thumb img')!.getAttribute('src')).toBe('/api/library/thumbs/imagine/M');
  expect(screen.queryByText('Gần đây')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa' }));
  await tick(0);
  expect((box as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(box);
});

it('bàn phím: ↑ ↓ vòng quanh, Enter mở, Tab đổi loại, đang gõ dấu thì không mở', async () => {
  const { box, onOpen, onAsk } = await open();
  await type(box, 'cà phê');
  expect(chosen().textContent).toContain('Cuộc A');
  fireEvent.keyDown(box, { key: 'ArrowUp' });
  expect(chosen().textContent).toBe('Hỏi Peto “cà phê”');
  expect(box.getAttribute('aria-activedescendant')).toBe(chosen().id);
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onAsk).toHaveBeenCalledExactlyOnceWith('cà phê');
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(ITEMS[1], 'cà phê');

  fireEvent.keyDown(box, { key: 'Tab' });
  await tick(0);
  expect(calls.at(-1)!.searchParams.get('kind')).toBe('chats');
  expect(screen.getByRole('button', { name: 'Trò chuyện' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText(/^Hỏi Peto/)).toBeNull();
  fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
  fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
  await tick(0);
  expect(calls.at(-1)!.searchParams.get('kind')).toBe('projects');
});

it('Enter khi kết quả chưa về thì đợi, không mở nhầm kết quả của chữ cũ', async () => {
  answer = url => ({ more: false, items: url.searchParams.get('q') === 'mới' ? [chat('MOI')] : ITEMS });
  const { box, onOpen } = await open();
  await type(box, 'cũ');
  fireEvent.change(box, { target: { value: 'mới' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onOpen).not.toHaveBeenCalled();
  await tick(160);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(onOpen.mock.calls[0]).toEqual([chat('MOI'), 'mới']);
});

it('phản hồi cũ về muộn bị bỏ, danh sách cũ vẫn hiện tới khi có kết quả mới', async () => {
  let release!: (page: SearchPage) => void;
  answer = url => url.searchParams.get('q') === 'chậm' ? new Promise<SearchPage>(done => { release = done; }) : { items: url.searchParams.get('q') ? [chat('NHANH')] : ITEMS, more: false };
  const { box } = await open();
  await type(box, 'chậm');
  expect(screen.getByText('Cuộc A')).toBeTruthy();
  await type(box, 'nhanh');
  await act(async () => { release({ items: [chat('SAI')], more: false }); });
  expect(options()[0].querySelector('.search-title')!.textContent).toBe('Cuộc NHANH');
});

it('không có kết quả, lỗi thì thử lại được, xem thêm thì nối vào', async () => {
  let status = 0;
  answer = url => status || (url.searchParams.get('offset') === '1' ? { items: [chat('A'), chat('B')], more: false } : { items: url.searchParams.get('q') === 'trống' ? [] : [chat('A')], more: url.searchParams.get('q') === 'nhiều' });
  const { box } = await open();
  await type(box, 'trống');
  expect(screen.getByText('Không tìm thấy gì khớp.')).toBeTruthy();
  expect(options()).toHaveLength(1);
  status = 500;
  await type(box, 'nhiều');
  expect(screen.getByRole('alert').textContent).toContain('Chưa tìm được');
  status = 0;
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await tick(0);
  fireEvent.click(screen.getByRole('option', { name: 'Xem thêm' }));
  await tick(0);
  expect(options().map(item => item.querySelector('.search-title')!.textContent)).toEqual(['Cuộc A', 'Cuộc B', 'Hỏi Peto “nhiều”']);
});

it('Escape đóng và trả con trỏ về nút đã mở; hết phiên đăng nhập thì xóa danh sách', async () => {
  function Harness() {
    const [shown, setShown] = useState(false);
    return <><button type="button" onClick={() => setShown(true)}>Mở</button>
      {shown && <SearchDialog onClose={() => setShown(false)} onOpen={() => {}} onNewChat={() => {}} onAsk={() => {}} onUnauthorized={() => {}} />}</>;
  }
  const { unmount } = render(<Harness />);
  const button = screen.getByRole('button', { name: 'Mở' });
  button.focus();
  fireEvent.click(button);
  await tick(0);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(button);
  unmount();

  const { box, onUnauthorized } = await open();
  answer = () => 401;
  await type(box, 'x');
  expect(onUnauthorized).toHaveBeenCalledOnce();
  expect(screen.queryByText('Cuộc A')).toBeNull();
  await expect(searchEverything('all', '', 0, 8, new AbortController().signal)).rejects.toBeInstanceOf(UnauthorizedError);
});

it('chữ khớp: đúng cụm trước, không thì từng từ đứng gần nhau; dấu viết rời vẫn khớp', () => {
  const words = (text: string, query: string) => findSpans(text, query).map(([start, end]) => text.slice(start, end));
  expect(words('Đồ án và ĐỒ ÁN', 'do an')).toEqual(['Đồ án', 'ĐỒ ÁN']);
  expect(words(`So sánh pin iPhone 18 ${'rơi mãi '.repeat(15)} không so gì`, 'so sánh iphone')).toEqual(['So', 'sánh', 'iPhone']);
  expect(words('So sánh pin iPhone 18', 'pin so ipho')).toEqual(['So', 'pin', 'iPho']);
  // Từ ngắn không khớp một phần của từ khác, và phải đứng gần nhau.
  expect(words('tiền của ông', 'tieng on')).toEqual([]);
  expect(words(`tiếng mưa ${'rơi mãi '.repeat(15)} ồn`, 'tiếng ồn')).toEqual([]);
  expect(words('Tiếng ông nói, tiếng ồn', 'tieng on')).toEqual(['tiếng ồn']);
  expect(words('Tiếng ông nói', 'tieng on')).toEqual(['Tiếng ôn']);
  expect(words('ca\u0300 phe\u0302 sữa', 'cà phê')).toEqual(['ca\u0300 phe\u0302']);
  expect(words('🙂 trà', 'tra')).toEqual(['trà']);
  expect(findSpans('gì đó', '  ')).toEqual([]);
  expect(markParts('Quán cà phê yên', 'ca phe')).toEqual([{ text: 'Quán ', match: false }, { text: 'cà phê', match: true }, { text: ' yên', match: false }]);
  const root = document.createElement('div');
  root.innerHTML = '<p>Uống <strong>cà</strong> phê</p><p>phê</p>';
  expect(findRanges(root, 'cà phê').map(String)).toEqual(['cà phê']);
  // Hai đoạn văn khác nhau không ghép thành một cụm.
  expect(findRanges(root, 'phêphê')).toEqual([]);
});
