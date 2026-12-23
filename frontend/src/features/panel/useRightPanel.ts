import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isPage, type DocumentStyle, type DocumentSummary } from '../documents/documentApi';
import {
  CLOSED_PANEL, activeTab, closeTab, documentTab, newPageTab, pickDiagram, selectTab, showDiagram, showTab, togglePanel, updateDocument, type PanelState,
} from './panelTabs';

/** Bỏ thẻ Nguồn. Màn hẹp xem nguồn bằng bảng trồi lên, đóng nó là về lại chat chứ không bật thẻ khác ra phủ màn hình. */
function dropSources(state: PanelState): PanelState {
  const next = closeTab(state, 'sources');
  const sheet = activeTab(state)?.kind === 'sources' && window.matchMedia?.('(max-width: 1100px)')?.matches;
  return sheet && next.open ? { ...next, open: false, expanded: false } : next;
}

let pageCount = 0; // đánh số trang trống, không dùng lại

/** Khung bên phải của tab Trò chuyện (23/12/2026): tài liệu, sơ đồ và nguồn là các thẻ trong cùng một khung. Trước đó là ba
 * bảng riêng, mở bảng này thì mất bảng kia. Đổi hội thoại thì khung đóng và quên các thẻ. */
export function useRightPanel(view: string, conversationId: string | null) {
  const [panel, setPanel] = useState<PanelState>(CLOSED_PANEL);
  const [documentRefresh, setDocumentRefresh] = useState(0);
  const current = panel.open ? activeTab(panel) : null;
  const sourcesIndex = current?.kind === 'sources' ? current.index : null;
  const diagram = current?.kind === 'diagram' ? current.code : null;

  const actions = useMemo(() => ({
    toggle: () => setPanel(togglePanel),
    close: () => setPanel(state => ({ ...state, open: false, expanded: false })),
    expand: () => setPanel(state => ({ ...state, expanded: !state.expanded })),
    newTab: () => setPanel(state => showTab(state, { key: 'new', kind: 'new' })),
    select: (key: string) => setPanel(state => selectTab(state, key)),
    closeTab: (key: string) => setPanel(state => closeTab(state, key)),
    /** Tài liệu bằng chữ luôn mở bản mới nhất, vì người dùng có thể đã sửa tiếp trên trang; tệp chỉ xem thì mở đúng bản của thẻ. */
    openDocument: (item: { id: string; version?: number; title?: string; format?: DocumentSummary['format']; style?: DocumentStyle }) =>
      setPanel(state => showTab(state, { key: documentTab(state, item.id)?.key ?? `document:${item.id}`, kind: 'document', id: item.id,
        version: item.format !== undefined && isPage(item) ? undefined : item.version,
        ...(item.title ? { title: item.title, format: item.format, style: item.style } : {}) })),
    /** Mở lại tài liệu của một cuộc trò chuyện chưa có tin nhắn, trừ khi người dùng đã kịp mở thứ khác. */
    reopenDocument: (item: DocumentSummary) => setPanel(state => state.tabs.length ? state
      : showTab(state, { key: `document:${item.id}`, kind: 'document', id: item.id, title: item.title, format: item.format, style: item.style })),
    newPage: () => { const key = `page:${++pageCount}`; setPanel(state => newPageTab(state, key)); },
    updateDocument: (key: string, change: Parameters<typeof updateDocument>[2]) => setPanel(state => updateDocument(state, key, change)),
    openDiagram: (code: string) => setPanel(state => showDiagram(state, code)),
    pickDiagram: (key: string, code: string) => setPanel(state => pickDiagram(state, key, code)),
  }), []);
  const closeSources = useCallback(() => setPanel(dropSources), []);
  const openSources = useCallback((index: number) => setPanel(state => {
    const shown = state.open ? activeTab(state) : null;
    return shown?.kind === 'sources' && shown.index === index ? dropSources(state) : showTab(state, { key: 'sources', kind: 'sources', index });
  }), []);
  const diagramApi = useMemo(() => ({ current: diagram, open: actions.openDiagram }), [diagram, actions]);
  // Phiên đăng nhập hết hạn: đóng hết, quên tài liệu đang xem.
  const [session, setSession] = useState(0);
  const resetPanels = useCallback(() => { setPanel(CLOSED_PANEL); setSession(value => value + 1); }, []);

  useEffect(() => closeSources(), [view, closeSources]);
  // Cuộc trò chuyện mới vừa có mã vì tin đầu được gửi hay trang trống vừa được lưu: để nguyên khung cho người dùng.
  const previous = useRef(conversationId);
  useEffect(() => {
    if (previous.current !== null && previous.current !== conversationId) resetPanels();
    previous.current = conversationId;
  }, [conversationId, resetPanels]);
  useEffect(() => {
    if (view !== 'chat') return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && event.code === 'KeyB' && !document.querySelector('.settings-dialog[open]')) {
        event.preventDefault(); actions.toggle();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [view, actions]);
  return {
    /** Tăng mỗi lần quên hết thẻ: làm key để khung cũ mất ngay, không trượt ra bằng nội dung của hội thoại trước. */
    panelSession: session,
    panel, panelActions: actions, sourcesIndex, closeSources, openSources, documentRefresh, setDocumentRefresh,
    diagramApi, resetPanels,
  };
}
export type RightPanelActions = ReturnType<typeof useRightPanel>['panelActions'];
