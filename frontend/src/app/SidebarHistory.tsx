import { useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FolderIcon } from '../features/projects/FolderIcon';
import { SettingsIcon } from '../features/settings/settingsUi';
import { dayLabel } from '../features/settings/settingsDates';
import { isConversation, type Conversation } from '../shared/api/api';
import { pressMenu } from '../shared/ui/pressMenu';
import ConversationMenu from './ConversationMenu';
import { CheckIcon, ChevronIcon, FilterIcon, PinIcon } from './navigationIcons';
import { useConversationDrag } from './useConversationDrag';

// Phần cuộn của thanh bên (25/12/2026, theo Claude): nhóm Đã ghim và Gần đây, bấm tên nhóm để gập lại, khối xám lúc tải.

const CLOSED_KEY = 'peto-sidebar-closed';
const GROUP_KEY = 'peto-sidebar-by-day';

function read(key: string) { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } }
function write(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Trình duyệt chặn lưu thì chỉ nhớ tới khi tải lại. */ } }

/** "Cập nhật hôm qua", "Cập nhật 21/12". */
export function updatedLabel(seconds: number) {
  const day = dayLabel(seconds);
  return `Cập nhật ${day.charAt(0).toLowerCase()}${day.slice(1)}`;
}

/** Chia danh sách (đã xếp mới trước) thành Hôm nay, Hôm qua, 7 ngày qua, rồi từng tháng. */
export function groupByDay(items: Conversation[], now = Date.now() / 1000) {
  const midnight = new Date(now * 1000).setHours(0, 0, 0, 0) / 1000;
  const groups: { label: string; items: Conversation[] }[] = [];
  for (const item of items) {
    const at = new Date(item.updated_at * 1000);
    const month = `Tháng ${at.getMonth() + 1}${at.getFullYear() === new Date(now * 1000).getFullYear() ? '' : `, ${at.getFullYear()}`}`;
    const label = item.updated_at >= midnight ? 'Hôm nay' : dayLabel(item.updated_at, now) === 'Hôm qua' ? 'Hôm qua'
      : item.updated_at >= midnight - 7 * 86_400 ? '7 ngày qua' : month;
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1)!.items.push(item);
  }
  return groups;
}

export type SidebarHistoryProps = {
  conversations: Conversation[]; conversationId: string | null; loadingList: boolean; hasMore: boolean;
  streaming: boolean; deleting: boolean;
  onOpen: (id: string) => void; onMenu: (item: Conversation, rect: DOMRect) => void;
  onPin: (item: Conversation, pinned: boolean) => Promise<void>;
  onLoadMore: () => void; onOpenArchive: () => void;
};

export default function SidebarHistory(props: SidebarHistoryProps) {
  const { conversations, conversationId, loadingList, hasMore, streaming, deleting, onOpen, onMenu, onPin, onLoadMore, onOpenArchive } = props;
  const [closed, setClosed] = useState(() => new Set(read(CLOSED_KEY).split(',').filter(Boolean)));
  const [byDay, setByDay] = useState(() => read(GROUP_KEY) === '1');
  const [filter, setFilter] = useState<{ left: number; top: number } | null>(null);
  /** Hàng vừa thả: nằm ngay ở chỗ mới trong lúc chờ máy chủ, không nhảy về chỗ cũ rồi mới sang. */
  const [moved, setMoved] = useState<{ id: string; pinned: boolean } | null>(null);
  const isPinned = (item: Conversation) => moved?.id === item.id ? moved.pinned : Boolean(item.pinned);
  const pinned = conversations.filter(isPinned);
  const recent = conversations.filter(item => !isPinned(item)).sort((a, b) => moved ? b.updated_at - a.updated_at : 0);
  const { drag, handlers } = useConversationDrag(id => streaming || deleting || moved ? undefined : conversations.find(item => item.id === id), (item, pin) => {
    setMoved({ id: item.id, pinned: pin });
    if (pin && closed.has('pinned')) toggle('pinned');
    void onPin(item, pin).finally(() => setMoved(null));
  });

  function toggle(id: string) {
    const next = new Set(closed);
    if (!next.delete(id)) next.add(id);
    setClosed(next);
    write(CLOSED_KEY, [...next].join(','));
  }

  const row = (item: Conversation) => {
    const active = isConversation(item, conversationId);
    const title = item.title || 'Chưa có tiêu đề';
    return <div key={item.id} data-conv={item.id} className={['conv', active && 'active', drag?.item.id === item.id && 'dragging'].filter(Boolean).join(' ')} {...(streaming || deleting ? {} : pressMenu(rect => onMenu(item, rect)))}>
      {/* Peto đang trả lời thì chỉ mở được chính cuộc đó: từ Tạo ảnh hay Dự án vẫn quay lại xem được. */}
      <button className="conv-open" aria-current={active ? 'page' : undefined} data-tip data-tip-side="right" data-tip-note={updatedLabel(item.updated_at)}
        disabled={deleting || streaming && !active} onClick={() => onOpen(item.id)}>
        <span className="conv-title" data-tip-overflow>{title}</span>
        {item.persona === 'roleplay' && <span className="conv-persona">· Nhập vai</span>}
        {item.project_id && <FolderIcon />}
      </button>
      <div className="conv-hover-actions">
        <button type="button" aria-label={`Tùy chọn ${title}`} data-tip="Tùy chọn hội thoại" disabled={streaming || deleting}
          onClick={event => onMenu(item, event.currentTarget.getBoundingClientRect())}>⋯</button>
      </div>
    </div>;
  };

  const dropState = (zone: 'pinned' | 'recent') => drag?.target !== zone ? undefined : drag.over ? 'over' : 'ready';
  return <div className="sidebar-history" {...handlers}>
    {(pinned.length > 0 || drag?.target === 'pinned') && <Section id="pinned" title="Đã ghim" closed={closed} onToggle={toggle} drop={dropState('pinned')}>
      {pinned.map(row)}
      {drag?.target === 'pinned' && <p className="conv-drop"><PinIcon />{drag.over ? 'Thả ra để ghim' : 'Thả vào đây'}</p>}
    </Section>}
    <Section id="recent" title="Gần đây" closed={closed} onToggle={toggle} drop={dropState('recent')}
      action={<button type="button" className="sidebar-filter" aria-label="Tùy chọn mục Gần đây" data-tip aria-haspopup="menu" aria-expanded={Boolean(filter)}
        onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setFilter({ left: Math.max(8, Math.min(box.left, window.innerWidth - 204)), top: box.bottom + 6 }); }}><FilterIcon /></button>}>
      {!conversations.length && (loadingList ? <Skeleton /> : <p className="empty-hint">Chưa có cuộc trò chuyện nào.</p>)}
      {byDay ? groupByDay(recent).map(group => <div key={group.label} role="group" aria-label={group.label}>
        <p className="conv-day" aria-hidden="true">{group.label}</p>{group.items.map(row)}
      </div>) : recent.map(row)}
      {hasMore && <button className="sidebar-more" disabled={loadingList || streaming} onClick={onLoadMore}>Xem hội thoại cũ hơn</button>}
    </Section>
    {filter && <ConversationMenu label="Tùy chọn mục Gần đây" left={filter.left} top={filter.top} onClose={() => setFilter(null)}>
      <button aria-pressed={byDay} onClick={() => { write(GROUP_KEY, byDay ? '0' : '1'); setByDay(!byDay); setFilter(null); }}>
        <span className="menu-check">{byDay && <CheckIcon />}</span>Nhóm theo ngày</button>
      <div className="popup-menu-sep" role="separator" />
      <button onClick={() => { setFilter(null); onOpenArchive(); }}><SettingsIcon name="archive" />Cuộc đã lưu trữ</button>
    </ConversationMenu>}
    {drag && createPortal(<div className="conv-ghost" aria-hidden="true" style={{ width: drag.width, transform: `translate(${drag.left}px, ${drag.top}px)` }}>{drag.title}</div>, document.body)}
  </div>;
}

function Section({ id, title, closed, onToggle, action, drop, children }: {
  id: string; title: string; closed: Set<string>; onToggle: (id: string) => void; action?: ReactNode;
  drop?: 'ready' | 'over'; children: ReactNode;
}) {
  const key = useId(), open = !closed.has(id) || Boolean(drop);
  return <section className="sidebar-group" data-drop={id} data-drop-state={drop}>
    <div className="sidebar-group-head">
      <h2 className="sidebar-label" id={`${key}-title`}><button type="button" aria-expanded={open} aria-controls={`${key}-list`} onClick={() => onToggle(id)}>{title}<ChevronIcon /></button></h2>
      {action}
    </div>
    <nav className="conversation-list" id={`${key}-list`} aria-labelledby={`${key}-title`} hidden={!open}>{children}</nav>
  </section>;
}

const WIDTHS = [72, 56, 84, 62, 78, 48, 66];
function Skeleton() {
  return <div className="conv-skeleton" role="status" aria-label="Đang tải danh sách hội thoại">
    {WIDTHS.map(width => <span key={width} style={{ width: `${width}%` }} />)}
  </div>;
}
