import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import RightPanel from '../src/features/panel/RightPanel';
import { useRightPanel } from '../src/features/panel/useRightPanel';
import { closeTab, showDiagram, showTab, CLOSED_PANEL, type PanelState } from '../src/features/panel/panelTabs';
import * as api from '../src/features/documents/documentApi';
vi.mock('../src/features/documents/documentApi', async original => ({ ...await original<typeof import('../src/features/documents/documentApi')>(), listDocuments: vi.fn(), getDocument: vi.fn(), getSheet: vi.fn(), getWordPreview: vi.fn() }));
import { sheetGrid } from './sheetFixture';
import { preloadLazyParts } from './lazyParts';
beforeAll(preloadLazyParts);
const one: api.SavedDocument = { id: 'D1', conversation_id: 'C1', title: 'Bài văn', version: 1, created_at: 1, content: '# Bài văn\nNội dung', format: 'docx', pages: 3, versions: [{ version: 2, title: 'Bản mới', created_at: 2 }, { version: 1, title: 'Bài văn', created_at: 1 }] };
const two: api.SavedDocument = { ...one, id: 'D2', title: 'Kế hoạch', format: 'pdf', pages: 1 };
const spies = { onStart: vi.fn(), onEditDocument: vi.fn(), onUnauthorized: vi.fn() };
type Opened = { id: string; version?: number };
/** Khung thật nối với hook thật, như trong App. `open` mở sẵn một tài liệu, không có thì mở Thẻ mới. */
function Panel({ open, sources = [], diagrams = [], readOnly = false }: { open?: Opened; sources?: { url: string; title: string }[]; diagrams?: string[]; readOnly?: boolean }) {
  const { panel, panelActions, closeSources, openSources, documentRefresh, setDocumentRefresh } = useRightPanel('chat', 'C1');
  useEffect(() => { if (open) panelActions.openDocument(open); else panelActions.newTab(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <><button onClick={panelActions.toggle}>Bật tắt khung</button><button onClick={() => openSources(0)}>Mở nguồn</button>
    <button onClick={() => setDocumentRefresh(value => value + 1)}>Tài liệu vừa đổi</button>
    <RightPanel panel={panel} actions={panelActions} visible conversationId="C1" refreshKey={documentRefresh} diagrams={diagrams}
      sourcesOf={() => ({ sources })} onCloseSources={closeSources} {...spies} onStart={readOnly ? undefined : spies.onStart} /></>;
}
const frame = () => within(screen.getByRole('complementary', { name: 'Khung bên phải' }));
const tabs = () => frame().getAllByRole('tab').filter(tab => tab.hasAttribute('data-tab')).map(tab => `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? '*' : ''}`);
afterEach(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(api.listDocuments).mockResolvedValue({ documents: [one, two] });
  vi.mocked(api.getDocument).mockImplementation(async id => id === 'D1' ? one : two);
});
const narrowScreen = () => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));

it('Thẻ mới liệt kê tệp; mỗi tệp một thẻ, giữ trang đang xem, tải đúng phiên bản', async () => {
  render(<Panel />);
  expect(tabs()).toEqual(['Thẻ mới*']);
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Bài văn.docx' }));
  expect(await frame().findByRole('img', { name: 'Bài văn — trang 1' })).toBeTruthy();
  expect(tabs()).toEqual(['Bài văn.docx*']); // thẻ mới nhường chỗ cho tệp vừa chọn
  fireEvent.click(frame().getByRole('button', { name: 'Trang sau' }));
  expect(frame().getByRole('img').getAttribute('src')).toContain('version=1&page=2');
  fireEvent.click(frame().getByRole('button', { name: 'Tải xuống' }));
  expect(frame().getByRole('menuitem', { name: 'Tải Bài văn.docx' }).getAttribute('href')).toContain('/D1/export/docx?version=1');
  expect(frame().getByRole('menuitem', { name: 'Tải Bài văn.pdf' }).getAttribute('href')).toContain('/D1/export/pdf?version=1');
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(frame().queryByRole('menu')).toBeNull(); // Escape chỉ đóng menu, khung còn nguyên

  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Kế hoạch.pdf' }));
  expect(await frame().findByRole('img', { name: 'Kế hoạch — trang 1' })).toBeTruthy();
  expect(frame().getByRole('button', { name: 'Trang sau' })).toHaveProperty('disabled', true);
  expect(tabs()).toEqual(['Bài văn.docx', 'Kế hoạch.pdf*']);
  fireEvent.click(frame().getByRole('button', { name: 'Sửa nội dung' }));
  expect(spies.onEditDocument).toHaveBeenCalledWith(two);

  fireEvent.click(frame().getByRole('tab', { name: 'Bài văn.docx' }));
  expect(frame().getByText('Trang 2 / 3')).toBeTruthy();
  // Mở lại tệp đang có thẻ thì về thẻ đó, không thêm thẻ.
  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Bài văn.docx' }));
  expect(tabs()).toEqual(['Bài văn.docx*', 'Kế hoạch.pdf']);
});

it('đóng khung giữ thẻ, đóng thẻ thì sang thẻ bên cạnh, đóng thẻ cuối là đóng khung', async () => {
  render(<Panel open={{ id: 'D1', version: 1 }} />);
  await frame().findByRole('img');
  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Kế hoạch.pdf' }));
  fireEvent.click(frame().getByRole('button', { name: 'Đóng khung bên phải' }));
  expect(screen.getByRole('complementary').className).toContain('closing'); // trượt ra rồi mới mất
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, altKey: true });
  expect(tabs()).toEqual(['Bài văn.docx', 'Kế hoạch.pdf*']);
  fireEvent.click(frame().getByRole('button', { name: 'Đóng thẻ Kế hoạch.pdf' }));
  expect(tabs()).toEqual(['Bài văn.docx*']);
  fireEvent.keyDown(frame().getByRole('tab', { name: 'Bài văn.docx' }), { key: 'Delete' });
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Bật tắt khung' }));
  expect(tabs()).toEqual(['Thẻ mới*']);
});

it('mũi tên đi giữa các thẻ, Escape đóng khung', async () => {
  render(<Panel open={{ id: 'D1', version: 1 }} />);
  await frame().findByRole('img');
  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.keyDown(frame().getByRole('tab', { name: 'Thẻ mới' }), { key: 'ArrowLeft' });
  expect(tabs()).toEqual(['Bài văn.docx*', 'Thẻ mới']);
  await waitFor(() => expect(document.activeElement).toBe(frame().getByRole('tab', { name: 'Bài văn.docx' })));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

it('ô Tạo mới đưa câu mở đầu ra ô nhắn; hội thoại chỉ xem thì không có ô nào; sơ đồ nằm chung danh sách', async () => {
  const { unmount } = render(<Panel diagrams={['---\ntitle: Luồng mượn sách\n---\nflowchart TD\n  A --> B']} />);
  fireEvent.click(frame().getByRole('button', { name: /Bảng tính/ }));
  expect(spies.onStart).toHaveBeenCalledWith('Làm bảng tính ');
  expect(frame().getByRole('button', { name: 'Mở sơ đồ Luồng mượn sách' })).toBeTruthy();
  unmount();
  render(<Panel readOnly />);
  expect(await frame().findByRole('button', { name: 'Mở Bài văn.docx' })).toBeTruthy();
  expect(frame().queryByText('Tạo mới')).toBeNull();
});

it('thẻ trong chat mở bản cũ, có thể chọn lại bản mới đã sửa', async () => {
  vi.mocked(api.getDocument).mockResolvedValueOnce(one).mockResolvedValueOnce({ ...one, version: 2, content: '# Bản sửa\nNội dung đã sửa', format: null, pages: null });
  render(<Panel open={{ id: 'D1', version: 1 }} />);
  await screen.findByRole('img');
  expect(api.getDocument).toHaveBeenCalledWith('D1', 1, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('combobox', { name: 'Phiên bản xem trước' }));
  fireEvent.click(screen.getByRole('option', { name: 'Phiên bản 2' }));
  expect((await screen.findByRole('article', { name: 'Nội dung tài liệu' })).textContent).toContain('Nội dung đã sửa');
  fireEvent.click(frame().getByRole('button', { name: 'Tải xuống' }));
  expect(screen.getByRole('menuitem', { name: 'Tải Bài văn.docx' }).getAttribute('href')).toContain('version=2');
});

it('phản hồi đến muộn của phiên bản trước không đè lên phiên bản đang chọn', async () => {
  let resolve!: (value: api.SavedDocument) => void;
  render(<Panel open={{ id: 'D1', version: 1 }} />);
  await screen.findByRole('img');
  vi.mocked(api.getDocument).mockImplementation((_id, version) => version === 2 ? new Promise(done => { resolve = done; }) : Promise.resolve({ ...one, title: 'Bản một' }));
  fireEvent.click(screen.getByRole('combobox', { name: 'Phiên bản xem trước' }));
  fireEvent.click(screen.getByRole('option', { name: 'Phiên bản 2' }));
  const late = { ...one, version: 2, title: 'Đến muộn' };
  // Bản 2 còn đang tải thì tab đã được mở lại ở bản 1.
  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Bài văn.docx' }));
  await screen.findByRole('img', { name: 'Bản một — trang 1' });
  await act(async () => resolve(late));
  expect(screen.queryByRole('img', { name: 'Đến muộn — trang 1' })).toBeNull();
});

it('tài liệu vừa đổi thì chỉ thẻ đang xem tải lại; thẻ nằm sau tải lại khi quay về', async () => {
  render(<Panel open={{ id: 'D1' }} />);
  await screen.findByRole('img');
  fireEvent.click(frame().getByRole('button', { name: 'Thẻ mới' }));
  fireEvent.click(await frame().findByRole('button', { name: 'Mở Kế hoạch.pdf' }));
  await screen.findByRole('img', { name: 'Kế hoạch — trang 1' });
  vi.mocked(api.getDocument).mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Tài liệu vừa đổi' }));
  await waitFor(() => expect(vi.mocked(api.getDocument).mock.calls.map(call => call[0])).toEqual(['D2']));
  fireEvent.click(frame().getByRole('tab', { name: 'Bài văn.docx' }));
  await waitFor(() => expect(vi.mocked(api.getDocument).mock.calls.map(call => call[0])).toEqual(['D2', 'D1']));
});

it('danh sách lỗi có thể thử lại, không làm mất lối đóng khung', async () => {
  vi.mocked(api.listDocuments).mockRejectedValueOnce(new Error('Offline'));
  render(<Panel />);
  const error = await screen.findByRole('alert');
  fireEvent.click(within(error).getByRole('button', { name: 'Thử lại' }));
  expect(await screen.findByRole('button', { name: 'Mở Bài văn.docx' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Đóng khung bên phải' })).toBeTruthy();
});

it('màn hẹp: khung là hộp thoại phủ kín, nguồn vẫn là bảng trồi lên và đóng xong về thẳng chat', async () => {
  narrowScreen();
  render(<Panel open={{ id: 'D1', version: 1 }} sources={[{ url: 'https://a.vn/1', title: 'Trang A' }]} />);
  expect(screen.getByRole('dialog', { name: 'Khung bên phải' }).getAttribute('aria-modal')).toBe('true');
  await screen.findByRole('img');
  fireEvent.click(screen.getByRole('button', { name: 'Mở nguồn' }));
  expect(within(screen.getByRole('dialog', { name: 'Nguồn tham khảo' })).getByText('Trang A')).toBeTruthy();
  expect(document.querySelectorAll('#chat-sources-panel')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Đóng bảng nguồn' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('màn hẹp: bấm ô Tạo mới thì khung đóng hẳn rồi mới đưa chữ và con trỏ ra ô nhắn', async () => {
  narrowScreen();
  render(<Panel />);
  fireEvent.click(screen.getByRole('button', { name: /Slide/ }));
  expect(spies.onStart).not.toHaveBeenCalled();
  await waitFor(() => expect(spies.onStart).toHaveBeenCalledWith('Làm slide về '));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('nguồn là một thẻ; chỉ có nguồn thì khung hẹp, bấm lại nút nguồn thì đóng', async () => {
  render(<Panel sources={[{ url: 'https://a.vn/1', title: 'Trang A' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Mở nguồn' }));
  expect(tabs()).toEqual(['Nguồn*']);
  expect(screen.getByRole('complementary').className).toContain('sources-only');
  expect(frame().getByText('Trang A')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mở nguồn' }));
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

it('kéo mép và phím mũi tên đổi độ rộng, nhớ lại lần sau, bấm đúp về mặc định', () => {
  render(<Panel />);
  const panel = screen.getByRole('complementary');
  const handle = frame().getByRole('separator', { name: 'Đổi độ rộng khung bên phải' });
  let width = 700;
  panel.getBoundingClientRect = () => ({ width }) as DOMRect;
  panel.parentElement!.getBoundingClientRect = () => ({ width: 1200 }) as DOMRect;
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
    Object.defineProperty(event, 'pointerId', { value: 7 });
    fireEvent(handle, event);
  };
  pointer('pointerdown', 500); pointer('pointermove', 420);
  expect(panel.style.getPropertyValue('--panel-width')).toBe('780px'); // chưa thả tay đã bám theo
  expect(localStorage.getItem('peto-panel-width')).toBeNull();
  pointer('pointermove', -900); pointer('pointerup', -900);
  expect(localStorage.getItem('peto-panel-width')).toBe('840'); // chừa cho chat 360px
  width = 390;
  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(localStorage.getItem('peto-panel-width')).toBe('380');
  fireEvent.doubleClick(handle);
  expect(localStorage.getItem('peto-panel-width')).toBeNull();
  expect(panel.style.getPropertyValue('--panel-width')).toBe('');
});

it('trạng thái thẻ: mỗi sơ đồ một thẻ, đóng thẻ không xem thì thẻ đang xem giữ nguyên', () => {
  let state: PanelState = showDiagram(showDiagram(showDiagram(CLOSED_PANEL, 'a'), 'b'), 'a');
  expect(state.tabs).toHaveLength(2);
  expect(state.active).toBe(state.tabs[0].key);
  state = closeTab(state, state.tabs[1].key);
  expect(state.tabs).toHaveLength(1);
  expect(showTab(state, { key: 'new', kind: 'new' }).tabs).toHaveLength(2);
});

it('bài thuyết trình lật theo slide và hiện ghi chú cho người thuyết trình của đúng slide', async () => {
  const deck: api.SavedDocument = { ...one, id: 'P1', title: 'Thư viện số', format: 'pptx', pages: 2, style: 'clean',
    content: JSON.stringify({ title: 'Thư viện số', theme: 'clean', slides: [{ layout: 'cover', title: 'Bìa', notes: 'Chào thầy cô.' }, { layout: 'bullets', title: 'Bài toán', bullets: ['a'] }] }) };
  vi.mocked(api.listDocuments).mockResolvedValue({ documents: [deck] });
  vi.mocked(api.getDocument).mockResolvedValue(deck);
  render(<Panel open={{ id: 'P1' }} />);
  const panel = frame();
  const notes = await panel.findByRole('region', { name: 'Ghi chú cho người thuyết trình' });
  expect(notes.textContent).toContain('Chào thầy cô.');
  expect(panel.getByText('Slide 1 / 2')).toBeTruthy();
  fireEvent.click(panel.getByRole('button', { name: 'Slide sau' }));
  expect(panel.getByRole('img').getAttribute('src')).toContain('page=2');
  expect(panel.getByRole('region', { name: 'Ghi chú cho người thuyết trình' }).textContent).toContain('Slide này không có ghi chú.');
  fireEvent.click(panel.getByRole('button', { name: 'Tải xuống' }));
  expect(panel.getByRole('menuitem', { name: 'Tải Thư viện số.pdf' }).getAttribute('href')).toContain('/P1/export/pdf?version=1');
  expect(panel.getByRole('menuitem', { name: 'Tải Thư viện số.pptx' }).getAttribute('href')).toContain('/P1/export/pptx?version=1');
  expect(panel.queryByRole('button', { name: 'Sửa nội dung' })).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Thẻ mới' }));
  expect((await panel.findByRole('button', { name: 'Mở Thư viện số.pptx' })).textContent).toContain('2 slide');
});

it('bảng tính mở lưới kiểu Excel: thanh công thức theo ô chọn, phím mũi tên, hiện công thức, tab trang tính và biểu đồ', async () => {
  const book: api.SavedDocument = { ...one, id: 'X1', title: 'Bảng điểm', format: 'xlsx', pages: 2, style: 'sheet', content: '{}',
    versions: [{ version: 1, title: 'Bảng điểm', created_at: 1 }] };
  vi.mocked(api.listDocuments).mockResolvedValue({ documents: [book] });
  vi.mocked(api.getDocument).mockResolvedValue(book);
  vi.mocked(api.getSheet).mockResolvedValue(sheetGrid);
  render(<Panel open={{ id: 'X1' }} />);
  const panel = frame();
  const grid = await panel.findByRole('region', { name: 'Lưới trang tính Bảng điểm' });
  expect(api.getSheet).toHaveBeenCalledWith('X1', 1, expect.any(AbortSignal));
  // Mở ra là chọn ô công thức đầu tiên, để thấy ngay công thức.
  expect(panel.getByLabelText('Ô đang chọn').textContent).toBe('C2');
  expect(panel.getByLabelText('Nội dung ô').textContent).toBe('=ROUND((B2*2+8)/3,1)= 7,8');
  fireEvent.keyDown(grid, { key: 'ArrowDown' });
  expect(panel.getByLabelText('Ô đang chọn').textContent).toBe('C3');
  fireEvent.click(panel.getByText('Trung bình lớp'));
  expect(panel.getByLabelText('Ô đang chọn').textContent).toBe('A4');
  expect(panel.getByLabelText('Nội dung ô').textContent).toBe('Trung bình lớp');
  fireEvent.keyDown(grid, { key: '`', ctrlKey: true });
  expect(panel.getByRole('button', { name: 'Công thức' }).getAttribute('aria-pressed')).toBe('true');
  expect(panel.getByText('=AVERAGE(C2:C3)')).toBeTruthy();
  expect(panel.queryByRole('combobox', { name: 'Phiên bản xem trước' })).toBeNull();
  expect(panel.getByRole('link', { name: 'Tải Bảng điểm.xlsx', exact: true }).getAttribute('href')).toContain('/X1/export/xlsx?version=1');
  expect(panel.queryByRole('button', { name: 'Tải xuống' })).toBeNull(); // một kiểu tải thì là liên kết, không có menu
  fireEvent.click(panel.getByRole('tab', { name: /Thống kê/ }));
  expect(await panel.findByRole('region', { name: 'Lưới trang tính Thống kê' })).toBeTruthy();
  expect(panel.getByRole('img', { name: 'Biểu đồ: Số học sinh theo xếp loại' })).toBeTruthy();
  expect(panel.getByRole('img', { name: 'Biểu đồ: Tỉ lệ xếp loại' }).textContent).toContain('50%');
  expect(panel.getByLabelText('Nội dung ô').textContent).toContain("=COUNTIF('Bảng điểm'!C2:C3");
  expect(panel.getByText(/Bấm một ô để xem công thức/)).toBeTruthy();
});

it('tệp Word Peto đã sửa: danh sách thay đổi trỏ đúng chỗ theo mã dấu sửa, phần chèn và xóa được tô, chỉ tải DOCX', async () => {
  const edited: api.SavedDocument = { ...one, id: 'W1', title: 'Bài tập 05', format: 'docx', pages: 0, style: 'wordedit', version: 2,
    content: 'x', versions: [{ version: 2, title: 'Bài tập 05', created_at: 2 }, { version: 1, title: 'Bài tập 05', created_at: 1 }] };
  vi.mocked(api.listDocuments).mockResolvedValue({ documents: [edited, one] });
  vi.mocked(api.getDocument).mockImplementation(async id => id === 'W1' ? edited : one);
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent ?? ''); };
  vi.mocked(api.getWordPreview).mockResolvedValue({ kind: 'word', title: 'Bài tập 05', truncated: false, blocks: [
    { type: 'p', number: 1, parts: [{ text: 'Ghi chú cũ', state: 'del' }], state: 'del', revs: [3] },
    { type: 'p', number: 2, label: 'a)', parts: [{ text: 'Lập bảng giá trị của F.' }] },
    // Lời giải của lần sửa trước (mã 1–2) và của lần này (mã 4–6): dòng thay đổi của lần này phải tới khối sau.
    { type: 'p', number: 3, parts: [{ text: 'Lời giải cũ', state: 'ins' }], state: 'ins', revs: [1, 2] },
    { type: 'p', number: 4, parts: [{ text: 'Ta có ', state: 'ins' }, { math: '\\overline{x}', display: false, state: 'ins' }], state: 'ins', revs: [4, 5] },
    { type: 'table', rows: [{ state: 'ins', cells: [{ parts: [{ text: 'x', state: 'ins' }] }, { parts: [{ text: 'F', state: 'ins' }] }] }], revs: [6] },
  ], changes: [{ text: 'Xóa Đoạn 1', revs: [3, 3] }, { text: 'Chèn sau Đoạn 2: 1 đoạn, 1 bảng', revs: [4, 6] }, { text: 'Xóa Đoạn 9', revs: [] }] });
  render(<Panel open={{ id: 'W1', version: 2 }} />);
  const log = await screen.findByRole('region', { name: 'Peto đã sửa' });
  expect(within(log).getAllByRole('button').slice(1).map(button => button.textContent)).toEqual(['Đoạn 1Xóa đoạn', 'Đoạn 2Chèn 1 đoạn, 1 bảng', 'Đoạn 9Xóa đoạn']);
  expect((within(log).getByRole('button', { name: 'Đoạn 9Xóa đoạn' }) as HTMLButtonElement).disabled).toBe(true);
  scrolled.length = 0;
  fireEvent.click(within(log).getByRole('button', { name: 'Đoạn 2Chèn 1 đoạn, 1 bảng' }));
  expect(scrolled[0]).toContain('Ta có');
  const doc = screen.getByLabelText('Nội dung Bài tập 05');
  expect(doc.querySelectorAll('.wv-active')).toHaveLength(2);
  expect(doc.querySelector('.wv-del')?.textContent).toBe('Ghi chú cũ');
  expect(doc.querySelector('.katex')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Tải Bài tập 05.docx' }).getAttribute('href')).toBe('/api/documents/W1/export/docx?version=2');
  expect(screen.queryByRole('button', { name: 'Sửa nội dung' })).toBeNull();
  expect(screen.getByText(/Accept All Changes/)).toBeTruthy();
  expect(api.getWordPreview).toHaveBeenCalledWith('W1', 2, expect.anything());
});
