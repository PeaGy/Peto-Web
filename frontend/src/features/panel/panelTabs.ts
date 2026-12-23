import type { DocumentSummary } from '../documents/documentApi';

/** Một thẻ của khung bên phải. ``key`` cố định trong lúc thẻ còn mở, nên đổi phiên bản hay chuyển sơ đồ không mở thẻ mới. */
export type PanelTab =
  | { key: 'new'; kind: 'new' }
  | { key: 'sources'; kind: 'sources'; index: number }
  /** ``id`` là null khi trang trống chưa lưu lần nào; ``version`` không có là bản mới nhất. */
  | { key: string; kind: 'document'; id: string | null; version?: number; title?: string; format?: DocumentSummary['format']; style?: DocumentSummary['style'] }
  | { key: string; kind: 'diagram'; code: string };
export type DocumentTab = Extract<PanelTab, { kind: 'document' }>;

export interface PanelState { open: boolean; expanded: boolean; tabs: PanelTab[]; active: string | null }

export const CLOSED_PANEL: PanelState = { open: false, expanded: false, tabs: [], active: null };
export const activeTab = (state: PanelState) => state.tabs.find(tab => tab.key === state.active) ?? null;

/** Mở một thẻ. Đã có thẻ cùng khóa thì cập nhật và chuyển tới; đang đứng ở Thẻ mới thì thẻ này thay chỗ Thẻ mới. */
export function showTab(state: PanelState, tab: PanelTab): PanelState {
  const at = state.tabs.findIndex(item => item.key === tab.key);
  const blank = state.active === 'new' && tab.kind !== 'new';
  let tabs = at >= 0 ? state.tabs.map(item => item.key === tab.key ? { ...item, ...tab } as PanelTab : item) : [...state.tabs];
  if (at < 0) {
    if (blank) tabs = tabs.map(item => item.key === 'new' ? tab : item);
    else tabs.push(tab);
  } else if (blank) tabs = tabs.filter(item => item.key !== 'new');
  return { ...state, open: true, tabs, active: tab.key };
}

export const selectTab = (state: PanelState, key: string): PanelState =>
  state.tabs.some(tab => tab.key === key) ? { ...state, open: true, active: key } : state;

/** Đóng thẻ đang xem thì sang thẻ bên phải nó, hết thì sang trái; đóng thẻ cuối cùng là đóng cả khung. */
export function closeTab(state: PanelState, key: string): PanelState {
  const at = state.tabs.findIndex(tab => tab.key === key);
  if (at < 0) return state;
  const tabs = state.tabs.filter(tab => tab.key !== key);
  if (!tabs.length) return CLOSED_PANEL;
  return { ...state, tabs, active: state.active === key ? tabs[Math.min(at, tabs.length - 1)].key : state.active };
}

export const documentTab = (state: PanelState, id: string) => state.tabs.find(tab => tab.kind === 'document' && tab.id === id);
/** Trang trống mới. Khóa không theo mã tài liệu vì mã chỉ có sau lần lưu đầu, và không dùng lại khóa của trang đã đóng. */
export function newPageTab(state: PanelState, key: string): PanelState {
  return showTab(state, { key, kind: 'document', id: null, title: 'Chưa đặt tên', format: null });
}
export function updateDocument(state: PanelState, key: string, change: Partial<Pick<DocumentTab, 'id' | 'version' | 'title' | 'format' | 'style'>>): PanelState {
  const at = state.tabs.findIndex(tab => tab.kind === 'document' && tab.key === key);
  if (at < 0) return state;
  const tab = state.tabs[at] as DocumentTab;
  if (Object.entries(change).every(([name, value]) => tab[name as 'title'] === value)) return state;
  return { ...state, tabs: state.tabs.map((item, index) => index === at ? { ...tab, ...change } : item) };
}

/** Nút ‹ › của sơ đồ đổi sơ đồ ngay trong thẻ; sơ đồ kia đã có thẻ riêng thì chuyển sang thẻ đó. */
export function pickDiagram(state: PanelState, key: string, code: string): PanelState {
  const other = state.tabs.find(tab => tab.kind === 'diagram' && tab.code === code);
  if (other) return selectTab(state, other.key);
  return { ...state, tabs: state.tabs.map(tab => tab.key === key && tab.kind === 'diagram' ? { ...tab, code } : tab) };
}

export function showDiagram(state: PanelState, code: string): PanelState {
  const own = state.tabs.find(tab => tab.kind === 'diagram' && tab.code === code);
  if (own) return selectTab(state, own.key);
  // Khóa theo lượt mở chứ không theo mã: mã của thẻ đổi được bằng nút ‹ ›.
  let count = state.tabs.length;
  while (state.tabs.some(tab => tab.key === `diagram:${count}`)) count += 1;
  return showTab(state, { key: `diagram:${count}`, kind: 'diagram', code });
}

export const togglePanel = (state: PanelState): PanelState => state.open
  ? { ...state, open: false, expanded: false }
  : state.tabs.length ? { ...state, open: true } : showTab(state, { key: 'new', kind: 'new' });
