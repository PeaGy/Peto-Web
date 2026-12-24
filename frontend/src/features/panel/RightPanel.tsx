import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { WebSource } from '../../shared/api/api';
import LazyBoundary from '../../shared/ui/LazyBoundary';
import SourcesPanel, { SourcesList } from '../chat/SourcesPanel';
import type { WebActivity } from '../chat/sourceActivity';
import { DiagramIcon } from '../diagrams/DiagramCard';
import { diagramPanel } from '../diagrams/diagramPanelLazy';
import { describe } from '../diagrams/diagrams';
import { ExpandIcon } from '../documents/DocumentArtifactCard';
import TextEditDialog from '../../shared/ui/TextEditDialog';
import { ProjectConfirm } from '../projects/ProjectControls';
import { copyDocument, deleteDocument, isPage } from '../documents/documentApi';
import { FloatingMenu } from '../documents/page/Floating';
import { PageIcon } from '../documents/page/pageIcons';
import type { DocumentHandle } from '../documents/page/PageTab';
import DocumentView, { DocumentFormatIcon, documentFilename } from '../documents/DocumentView';
import NewTabView, { WRITE_FOR_ME } from './NewTabView';
import { UnauthorizedError } from '../../shared/api/api';
import { activeTab, type DocumentTab, type PanelState, type PanelTab } from './panelTabs';
import { PageAskBox, type PageAsking } from './PageAskBox';
import { MIN_PANEL_WIDTH, usePanelResize } from './usePanelResize';
import type { RightPanelActions } from './useRightPanel';
import './rightPanel.css';

const EXIT_MS = 170; // khớp với right-panel-out trong rightPanel.css

export function RightPanelIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.6" /><path d="M15 4v16" stroke="currentColor" strokeWidth="1.6" /></svg>;
}
const PlusIcon = ({ size = 18 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
const CloseIcon = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const LinkIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5" /></svg>;

function tabName(tab: PanelTab) {
  if (tab.kind === 'new') return 'Thẻ mới';
  if (tab.kind === 'sources') return 'Nguồn';
  if (tab.kind === 'diagram') return describe(tab.code).title;
  return tab.title ? documentFilename({ title: tab.title, format: tab.format }) : 'Tài liệu';
}
function TabIcon({ tab }: { tab: PanelTab }) {
  if (tab.kind === 'new') return <PlusIcon size={16} />;
  if (tab.kind === 'sources') return <LinkIcon />;
  if (tab.kind === 'diagram') return <DiagramIcon size={17} />;
  return <DocumentFormatIcon format={tab.format} />;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.('(max-width: 1100px)')?.matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 1100px)');
    if (!media) return;
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** Khung bên phải của Trò chuyện, theo khung của Claude: các thẻ ở trên, nội dung một thẻ ở dưới, kéo mép trái để đổi độ
 * rộng. Màn từ 1100px trở xuống thì khung phủ kín, riêng Nguồn vẫn là bảng trồi lên từ đáy như trước. */
export default function RightPanel({ panel: live, actions, visible, conversationId, projectId = null, refreshKey, diagrams, sourcesOf, onCloseSources, onStart, asking: ask, onConversation, onDocumentsChanged, onUnauthorized }: {
  panel: PanelState; actions: RightPanelActions;
  /** Tab Trò chuyện đang hiện. */
  visible: boolean; conversationId: string | null; projectId?: string | null; refreshKey: number; diagrams: string[];
  sourcesOf: (index: number) => { sources?: WebSource[]; web?: WebActivity } | null;
  onCloseSources: () => void;
  onStart?: (text: string) => void;
  /** "Hỏi Peto" về trang đang mở; không có thì hội thoại chỉ còn để xem. */
  asking?: PageAsking;
  /** Trang trống vừa lưu lần đầu khi chưa có hội thoại: máy chủ đã tạo hội thoại này. */
  onConversation?: (id: string) => void;
  /** Tên hay danh sách tài liệu vừa đổi: cuộc trò chuyện chưa có tin nhắn được gọi bằng tên tài liệu. */
  onDocumentsChanged?: () => void; onUnauthorized: () => void;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const handles = useRef(new Map<string, DocumentHandle>());
  const [menu, setMenu] = useState<{ tab: DocumentTab; anchor: HTMLElement; focus: boolean } | null>(null);
  const [asking, setAsking] = useState<{ kind: 'rename' | 'delete'; tab: DocumentTab } | null>(null);
  const [newName, setNewName] = useState('');
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState('');
  /** Việc làm khi khung đã đóng hẳn: khung phủ kín màn hẹp khóa mọi thứ phía sau nên chưa đưa con trỏ vào ô nhắn được. */
  const afterClose = useRef<(() => void) | null>(null);
  const narrow = useNarrow();
  const current = live.open ? activeTab(live) : null;
  const sheet = narrow && visible && current?.kind === 'sources' ? current : null;
  const open = live.open && visible && !sheet;
  // Đóng khung thì giữ nguyên nội dung thêm một nhịp để trượt ra; các thẻ có thể đã bị bỏ khỏi trạng thái trước đó.
  const [shown, setShown] = useState(open);
  const last = useRef(live);
  if (open) last.current = live;
  const closing = shown && !open && !sheet && visible;
  const panel = closing ? last.current : live;
  const active = activeTab(panel);
  const sourcesOnly = panel.tabs.length > 0 && panel.tabs.every(tab => tab.kind === 'sources');
  // Màn hẹp: hỏi ngay trong trang. ``turn`` là trang có lượt vừa gửi từ đây; Peto để gợi ý lên trang rồi thì ô hỏi tự đi.
  const [turn, setTurn] = useState<string | null>(null);
  const page = narrow && active?.kind === 'document' ? active.id : null;
  const askHere = Boolean(ask && page && (ask.quote?.page.id === page || turn === page && (ask.busy || ask.suggested !== page && !(ask.reply?.stopped && !ask.reply.content))));
  // Lượt xong với gợi ý trên trang, hay khung đã đóng: ô này hết việc, đừng hiện lượt gửi từ ô nhắn sau đó.
  const settled = !open || Boolean(turn && !ask?.busy && ask?.suggested === turn);
  useEffect(() => { if (settled) setTurn(null); }, [settled]);
  const { width, now, handleProps } = usePanelResize(sourcesOnly ? 'sources' : 'files');

  useEffect(() => {
    if (open) { setShown(true); return; }
    if (!closing) { setShown(false); return; }
    const timer = window.setTimeout(() => setShown(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, closing]);
  const mounted = open || closing;
  useEffect(() => {
    const dialog = element.current;
    if (!dialog || !mounted) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (narrow) dialog.showModal(); else dialog.show();
    // Khung tự mở khi tải trang: trình duyệt đưa focus vào thẻ đầu và tô viền như đang dùng bàn phím. Để focus ở chính khung.
    if (!opener || opener === document.body) dialog.focus({ preventScroll: true });
    return () => {
      // Người dùng đã bấm sang chỗ khác trong lúc khung trượt ra thì đừng giật focus về nút cũ.
      const mine = dialog.contains(document.activeElement) || document.activeElement === document.body;
      dialog.close();
      const next = afterClose.current;
      afterClose.current = null;
      if (next) next();
      else if (mine && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [mounted, narrow]);
  useEffect(() => {
    if (!open) return;
    strip.current?.querySelector('.panel-tab.selected')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [open, panel.active]);

  function start(text: string) {
    if (narrow) { afterClose.current = () => onStart?.(text); actions.close(); }
    else onStart?.(text);
  }
  function closeAndFocusNext(key: string) {
    const at = panel.tabs.findIndex(tab => tab.key === key), next = panel.tabs[at + 1] ?? panel.tabs[at - 1];
    actions.closeTab(key);
    if (next) focusTab(key === panel.active ? next.key : panel.active!);
  }
  /** Việc của menu ··· trên thẻ tài liệu; lỗi thì báo ngay dưới hàng thẻ. */
  async function act(run: () => Promise<void>) {
    setWorking(true); setProblem('');
    try { await run(); setAsking(null); }
    catch (error) {
      setAsking(null);
      if (error instanceof UnauthorizedError) onUnauthorized(); else setProblem(error instanceof Error ? error.message : 'Chưa làm được. Bạn thử lại nhé.');
    } finally { setWorking(false); }
  }
  const copy = (tab: DocumentTab) => void act(async () => {
    if (!await handles.current.get(tab.key)?.flush()) throw new Error('Còn phần chưa lưu nên chưa tạo được bản sao. Bạn thử lại sau ít giây nhé.');
    if (tab.id) actions.openDocument(await copyDocument(tab.id));
  });
  const focusTab = (key: string) => requestAnimationFrame(() => [...strip.current?.querySelectorAll<HTMLElement>('[data-tab]') ?? []].find(tab => tab.dataset.tab === key)?.focus());
  function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, key: string) {
    const at = panel.tabs.findIndex(tab => tab.key === key), count = panel.tabs.length;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); closeAndFocusNext(key); return; }
    const next = event.key === 'ArrowRight' ? (at + 1) % count : event.key === 'ArrowLeft' ? (at - 1 + count) % count
      : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null;
    if (next === null) return;
    event.preventDefault();
    actions.select(panel.tabs[next].key);
    focusTab(panel.tabs[next].key);
  }

  function content(tab: PanelTab, shownTab: boolean) {
    if (tab.kind === 'new') return <NewTabView conversationId={conversationId} visible={shownTab} refreshKey={refreshKey} diagrams={diagrams}
      onStart={onStart && start} onNewPage={actions.newPage} onOpenDocument={actions.openDocument} onOpenDiagram={actions.openDiagram} onUnauthorized={onUnauthorized} />;
    if (tab.kind === 'sources') return mounted && !narrow && <div className="sources-panel in-tab" id="chat-sources-panel"><SourcesList key={tab.index} {...sourcesOf(tab.index)} /></div>;
    if (tab.kind === 'diagram') return <LazyBoundary><Suspense fallback={<p className="diagram-panel-loading" role="status">Đang mở sơ đồ…</p>}>
      <diagramPanel.View codes={diagrams} current={tab.code} onPick={code => actions.pickDiagram(tab.key, code)} />
    </Suspense></LazyBoundary>;
    return <DocumentView ref={handle => { if (handle) handles.current.set(tab.key, handle); else handles.current.delete(tab.key); }}
      id={tab.id} version={tab.version} conversationId={conversationId} projectId={projectId} visible={shownTab} refreshKey={refreshKey} editable={Boolean(onStart)}
      onVersion={version => actions.updateDocument(tab.key, { version })}
      onInfo={item => actions.updateDocument(tab.key, { title: item.title, format: item.format, style: item.style })}
      onCreated={item => { actions.updateDocument(tab.key, { id: item.id }); if (!conversationId) onConversation?.(item.conversation_id); }}
      onTitled={onDocumentsChanged} onAskPeto={onStart && (() => { actions.closeTab(tab.key); start(WRITE_FOR_ME); })}
      onAsk={ask && (quote => { setTurn(null); if (!narrow && panel.expanded) actions.expand(); ask.onAsk(quote); })} askingId={ask?.quote?.page.id} onUnauthorized={onUnauthorized} />;
  }

  return <>
    {sheet && <SourcesPanel key={sheet.index} {...sourcesOf(sheet.index)} onClose={onCloseSources} />}
    <dialog ref={element} id="right-panel" tabIndex={-1} role={narrow ? 'dialog' : 'complementary'} aria-label="Khung bên phải" aria-modal={narrow && open ? true : undefined}
      className={`right-panel${closing ? ' closing' : ''}${sourcesOnly ? ' sources-only' : ''}${askHere ? ' asking-page' : ''}`}
      style={width ? { ['--panel-width' as string]: `${width}px` } : undefined}
      onCancel={event => { event.preventDefault(); actions.close(); }}
      onKeyDown={event => { if (!narrow && event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); actions.close(); } }}>
      <header className="panel-head">
        <div className="panel-tabs" ref={strip} role="tablist" aria-label="Các thẻ đang mở">
          {panel.tabs.map(tab => {
            const selected = tab.key === panel.active, name = tabName(tab);
            return <div key={tab.key} role="presentation" className={`panel-tab ${tab.kind}${selected ? ' selected' : ''}`}
              onAuxClick={event => { if (event.button === 1) { event.preventDefault(); actions.closeTab(tab.key); } }}>
              <button type="button" role="tab" data-tab={tab.key} aria-selected={selected} aria-controls="right-panel-content" tabIndex={selected ? 0 : -1} title={name}
                onClick={() => actions.select(tab.key)} onKeyDown={event => moveBetweenTabs(event, tab.key)}>
                <TabIcon tab={tab} /><span>{name}</span></button>
              {tab.kind === 'document' && selected && <button type="button" className="panel-tab-close" aria-label={`Tùy chọn của ${name}`} aria-haspopup="menu" aria-expanded={menu?.tab.key === tab.key}
                onClick={event => { const anchor = event.currentTarget, focus = event.detail === 0; setMenu(old => old ? null : { tab, anchor, focus }); }}><PageIcon name="dots" size={16} /></button>}
              <button type="button" className="panel-tab-close" aria-label={`Đóng thẻ ${name}`} tabIndex={selected ? 0 : -1} onClick={() => closeAndFocusNext(tab.key)}><CloseIcon /></button>
            </div>;
          })}
        </div>
        <button type="button" className="artifact-icon" aria-label="Thẻ mới" data-tip onClick={actions.newTab}><PlusIcon /></button>
        <span className="panel-head-space" />
        <button type="button" className="artifact-icon panel-expand" aria-label={panel.expanded ? 'Thu khung lại' : 'Phóng rộng khung'} data-tip={panel.expanded ? 'Thu gọn' : 'Phóng rộng'} onClick={actions.expand}><ExpandIcon /></button>
        <button type="button" className="artifact-icon" aria-label="Đóng khung bên phải" data-tip="Đóng khung" data-tip-kbd="Ctrl+Alt+B" aria-keyshortcuts="Control+Alt+B" onClick={actions.close}><RightPanelIcon /></button>
      </header>
      {menu && <FloatingMenu anchor={menu.anchor} focus={menu.focus} label="Tùy chọn tài liệu" onClose={() => setMenu(null)}>
        {onStart && <button type="button" role="menuitem" onClick={() => { setNewName(menu.tab.title ?? ''); setAsking({ kind: 'rename', tab: menu.tab }); setMenu(null); }}><PageIcon name="pen" /><span>Đổi tên</span></button>}
        {menu.tab.id && <button type="button" role="menuitem" onClick={() => { copy(menu.tab); setMenu(null); }}><PageIcon name="copy" /><span>Tạo bản sao</span></button>}
        {isPage(menu.tab) && menu.tab.id && <button type="button" role="menuitem" onClick={() => { handles.current.get(menu.tab.key)?.showHistory(); setMenu(null); }}><PageIcon name="history" /><span>Lịch sử phiên bản</span></button>}
        {onStart && menu.tab.id && <><div className="popup-menu-sep" /><button type="button" role="menuitem" className="danger-button" onClick={() => { setAsking({ kind: 'delete', tab: menu.tab }); setMenu(null); }}><PageIcon name="trash" /><span>Xóa</span></button></>}
      </FloatingMenu>}
      {asking?.kind === 'rename' && <TextEditDialog title="Đổi tên tài liệu" value={newName} busy={working} onChange={setNewName} onClose={() => setAsking(null)}
        onSave={() => void act(async () => { if (newName.trim()) await handles.current.get(asking.tab.key)?.rename(newName.trim()); })} />}
      {asking?.kind === 'delete' && <ProjectConfirm title={`Xóa ${tabName(asking.tab)}?`} busy={working} onClose={() => setAsking(null)}
        onConfirm={() => void act(async () => { await handles.current.get(asking.tab.key)?.flush(); await deleteDocument(asking.tab.id!); onDocumentsChanged?.(); actions.closeTab(asking.tab.key); })}>
        <p>Tài liệu và mọi phiên bản sẽ mất hẳn, không khôi phục được.</p></ProjectConfirm>}
      {problem && <div className="page-notice" role="alert"><p>{problem}</p><button type="button" onClick={() => setProblem('')}>Đóng</button></div>}
      <div id="right-panel-content" className="panel-content">
        {panel.tabs.map(tab => <div key={tab.key} role="tabpanel" aria-label={tabName(tab)} className={`panel-body ${tab.kind}`} hidden={tab.key !== active?.key}>
          {content(tab, mounted && tab.key === active?.key)}
        </div>)}
      </div>
      {ask && askHere && <PageAskBox asking={ask} sent={turn === page} onSend={() => { setTurn(page); ask.onSubmit(); }} onDone={() => setTurn(null)}
        onOpenChat={() => { setTurn(null); actions.close(); }} onOpenDocument={actions.openDocument} />}
      {!narrow && !panel.expanded && <div {...handleProps} className="panel-resize-handle" role="separator" aria-orientation="vertical" aria-label="Đổi độ rộng khung bên phải"
        aria-valuemin={MIN_PANEL_WIDTH} aria-valuemax={now?.max} aria-valuenow={now?.value ?? width ?? undefined} tabIndex={0} />}
    </dialog>
  </>;
}
