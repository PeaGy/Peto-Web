import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { WebSource } from '../../shared/api/api';
import LazyBoundary from '../../shared/ui/LazyBoundary';
import SourcesPanel, { SourcesList } from '../chat/SourcesPanel';
import type { WebActivity } from '../chat/sourceActivity';
import { DiagramIcon } from '../diagrams/DiagramCard';
import { diagramPanel } from '../diagrams/diagramPanelLazy';
import { describe } from '../diagrams/diagrams';
import { ExpandIcon } from '../documents/DocumentArtifactCard';
import DocumentView, { DocumentFormatIcon, documentFilename } from '../documents/DocumentView';
import NewTabView from './NewTabView';
import { activeTab, type PanelState, type PanelTab } from './panelTabs';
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
export default function RightPanel({ panel: live, actions, visible, conversationId, refreshKey, diagrams, sourcesOf, onCloseSources, onStart, onEditDocument, onUnauthorized }: {
  panel: PanelState; actions: RightPanelActions;
  /** Tab Trò chuyện đang hiện. */
  visible: boolean; conversationId: string | null; refreshKey: number; diagrams: string[];
  sourcesOf: (index: number) => { sources?: WebSource[]; web?: WebActivity } | null;
  onCloseSources: () => void;
  onStart?: (text: string) => void; onEditDocument: (item: { id: string; version: number }) => void; onUnauthorized: () => void;
}) {
  const element = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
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
      onStart={onStart && start} onOpenDocument={actions.openDocument} onOpenDiagram={actions.openDiagram} onUnauthorized={onUnauthorized} />;
    if (tab.kind === 'sources') return mounted && !narrow && <div className="sources-panel in-tab" id="chat-sources-panel"><SourcesList key={tab.index} {...sourcesOf(tab.index)} /></div>;
    if (tab.kind === 'diagram') return <LazyBoundary><Suspense fallback={<p className="diagram-panel-loading" role="status">Đang mở sơ đồ…</p>}>
      <diagramPanel.View codes={diagrams} current={tab.code} onPick={code => actions.pickDiagram(tab.key, code)} />
    </Suspense></LazyBoundary>;
    return <DocumentView id={tab.id} version={tab.version} conversationId={conversationId} visible={shownTab} refreshKey={refreshKey}
      onVersion={version => actions.updateDocument(tab.id, { version })}
      onInfo={item => actions.updateDocument(tab.id, { title: item.title, format: item.format })}
      onEdit={onEditDocument} onUnauthorized={onUnauthorized} />;
  }

  return <>
    {sheet && <SourcesPanel key={sheet.index} {...sourcesOf(sheet.index)} onClose={onCloseSources} />}
    <dialog ref={element} id="right-panel" role={narrow ? 'dialog' : 'complementary'} aria-label="Khung bên phải" aria-modal={narrow && open ? true : undefined}
      className={`right-panel${closing ? ' closing' : ''}${sourcesOnly ? ' sources-only' : ''}`}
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
              <button type="button" className="panel-tab-close" aria-label={`Đóng thẻ ${name}`} tabIndex={selected ? 0 : -1} onClick={() => closeAndFocusNext(tab.key)}><CloseIcon /></button>
            </div>;
          })}
        </div>
        <button type="button" className="artifact-icon" aria-label="Thẻ mới" data-tip onClick={actions.newTab}><PlusIcon /></button>
        <span className="panel-head-space" />
        <button type="button" className="artifact-icon panel-expand" aria-label={panel.expanded ? 'Thu khung lại' : 'Phóng rộng khung'} data-tip={panel.expanded ? 'Thu gọn' : 'Phóng rộng'} onClick={actions.expand}><ExpandIcon /></button>
        <button type="button" className="artifact-icon" aria-label="Đóng khung bên phải" data-tip="Đóng khung" data-tip-kbd="Ctrl+Alt+B" aria-keyshortcuts="Control+Alt+B" onClick={actions.close}><RightPanelIcon /></button>
      </header>
      <div id="right-panel-content" className="panel-content">
        {panel.tabs.map(tab => <div key={tab.key} role="tabpanel" aria-label={tabName(tab)} className={`panel-body ${tab.kind}`} hidden={tab.key !== active?.key}>
          {content(tab, mounted && tab.key === active?.key)}
        </div>)}
      </div>
      {!narrow && !panel.expanded && <div {...handleProps} className="panel-resize-handle" role="separator" aria-orientation="vertical" aria-label="Đổi độ rộng khung bên phải"
        aria-valuemin={MIN_PANEL_WIDTH} aria-valuemax={now?.max} aria-valuenow={now?.value ?? width ?? undefined} tabIndex={0} />}
    </dialog>
  </>;
}
