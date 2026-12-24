import { useState, type ReactNode } from 'react';
import type { ChatAttachment, Conversation } from '../../shared/api/api';
import { pressMenu } from '../../shared/ui/pressMenu';
import ConversationMenu from '../../app/ConversationMenu';
import { CheckIcon, ChevronIcon, ImageIcon, PlusIcon, SearchIcon } from '../../app/navigationIcons';
import { groupByDay } from '../../app/groupByDay';
import ChatImageViewer from '../chat/ChatImageViewer';
import { DocumentIcon } from '../documents/DocumentIcon';
import { dayLabel, dayTimeLabel } from '../settings/settingsDates';
import { LoadFailed, PendingRows } from '../settings/settingsUi';
import { kindLabel, paperKind, pictureUrl, splitMatch, thumbUrl, type LibraryItem, type LibraryTab } from './libraryApi';
import { useLibrary } from './useLibrary';
import '../projects/projectsPage.css';
import './libraryPage.css';

const TABS: { tab: LibraryTab; label: string }[] = [
  { tab: 'recent', label: 'Gần đây' }, { tab: 'chats', label: 'Trò chuyện' }, { tab: 'documents', label: 'Tài liệu' }, { tab: 'images', label: 'Ảnh' }];
const EMPTY: Record<LibraryTab, string> = {
  recent: 'Chưa có gì ở đây. Cuộc trò chuyện, tài liệu và ảnh của bạn sẽ hiện ở trang này.',
  chats: 'Chưa có cuộc trò chuyện nào.',
  archived: 'Chưa có cuộc trò chuyện nào được lưu trữ.',
  documents: 'Chưa có tài liệu. Nhờ Peto viết một bản Word, bảng tính, bài thuyết trình, hay tự viết một trang mới.',
  images: 'Chưa có ảnh. Ảnh bạn gửi trong trò chuyện và ảnh ở Tạo ảnh sẽ hiện ở đây.',
};
type Create = 'chat' | 'page' | 'image';
const CREATE: Record<Exclude<LibraryTab, 'recent'>, { label: string; make: Create }> = {
  chats: { label: 'Cuộc trò chuyện mới', make: 'chat' }, archived: { label: 'Cuộc trò chuyện mới', make: 'chat' },
  documents: { label: 'Trang mới', make: 'page' }, images: { label: 'Tạo ảnh', make: 'image' } };

/**
 * Trang Thư viện (25/12/2026, theo mẫu "Như Claude"): cuộc trò chuyện, tài liệu và ảnh của mọi nơi ở một chỗ. Mỗi thẻ có đường
 * dẫn riêng nên nút Back và tải lại trang đều về đúng thẻ.
 */
export default function LibraryPage({ tab, conversations, loadingList, disabled, onTab, onOpen, onConversationMenu, onCreate, onOpenImagine, onUnauthorized, menuButton }: {
  tab: LibraryTab; conversations: Conversation[]; loadingList: boolean; disabled: boolean;
  onTab: (tab: LibraryTab) => void; onOpen: (item: LibraryItem) => void;
  onConversationMenu: (item: Conversation, rect: DOMRect) => void; onCreate: (what: Create) => void;
  onOpenImagine: (id: string) => void; onUnauthorized: () => void; menuButton: ReactNode;
}) {
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<{ kind: 'filter' | 'create'; left: number; top: number } | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const { shown, settled, query, loading, failed, retry, loadMore } = useLibrary(tab, text, conversations, loadingList, onUnauthorized);
  const items = shown?.items ?? [];
  const waiting = !shown && !failed;
  const pictures = items.filter(item => item.kind === 'image' || item.kind === 'imagine');
  const at = pictures.findIndex(item => item.id === viewing);
  const picture = pictures[at];
  const openMenu = (kind: 'filter' | 'create', button: HTMLElement) => {
    const box = button.getBoundingClientRect();
    setMenu({ kind, left: Math.max(8, Math.min(box.left, window.innerWidth - 204)), top: box.bottom + 6 });
  };
  const open = (item: LibraryItem) => item.kind === 'image' || item.kind === 'imagine' ? setViewing(item.id) : onOpen(item);
  const row = (item: LibraryItem) => <Row key={`${item.kind}:${item.id}`} item={item} query={query} disabled={disabled} dated={tab !== 'recent'} onOpen={() => open(item)}
    onMenu={item.kind !== 'chat' ? undefined : rect => onConversationMenu(item.chat ?? conversations.find(chat => chat.id === item.id)
      ?? { id: item.id, title: item.title, created_at: item.at, updated_at: item.at, message_count: 0 }, rect)} />;
  const create = tab === 'recent' ? null : CREATE[tab];

  return <main className="hub library" aria-label="Thư viện">
    {menuButton}
    <div className="hub-body">
      <header className="hub-head">
        <h1>Thư viện</h1>
        <label className="lib-search"><SearchIcon /><input type="search" aria-label="Tìm trong thư viện" placeholder="Tìm trong thư viện" maxLength={200} value={text}
          onChange={event => setText(event.target.value)} /></label>
      </header>
      <div className="lib-bar">
        <nav className="lib-tabs" aria-label="Loại mục">{TABS.map(item => {
          const on = item.tab === tab || item.tab === 'chats' && tab === 'archived';
          return <button key={item.tab} type="button" aria-current={on ? 'page' : undefined} onClick={() => { if (!on) onTab(item.tab); }}>{item.label}</button>;
        })}</nav>
        {(tab === 'chats' || tab === 'archived') && <button type="button" className="lib-filter" aria-haspopup="menu" aria-expanded={menu?.kind === 'filter'}
          onClick={event => openMenu('filter', event.currentTarget)}>{tab === 'archived' ? 'Đã lưu trữ' : 'Đang dùng'}<ChevronIcon /></button>}
        <button type="button" className="hub-primary lib-create" disabled={disabled} aria-haspopup={create ? undefined : 'menu'} aria-expanded={create ? undefined : menu?.kind === 'create'}
          aria-label={create?.label ?? 'Tạo mới'} onClick={event => create ? onCreate(create.make) : openMenu('create', event.currentTarget)}>
          <PlusIcon /><span>{create?.label ?? 'Mới'}</span></button>
      </div>
      {failed && <LoadFailed text="Không tải được Thư viện." onRetry={retry} />}
      {waiting && <div className="hub-pending" role="status" aria-label="Đang tải Thư viện">
        {tab === 'documents' ? <Blank className="lib-grid" /> : tab === 'images' ? <Blank className="lib-pictures" /> : <PendingRows rows={6} action={false} />}</div>}
      {settled && !failed && !items.length && <p className="lib-empty">{query ? `Không tìm thấy gì cho “${query}”.` : EMPTY[tab]}</p>}
      <div key={tab} className="lib-items" aria-busy={loading}>
        {tab === 'recent' && groupByDay(items, item => item.at).map(group => <section key={group.label} aria-label={group.label}>
          <h2 className="lib-day">{group.label}</h2><ul className="hub-list">{group.items.map(row)}</ul></section>)}
        {(tab === 'chats' || tab === 'archived') && items.length > 0 && <ul className="hub-list">{items.map(row)}</ul>}
        {tab === 'documents' && items.length > 0 && <ul className="lib-grid">{items.map(item => <li key={item.id}>
          <button type="button" className="lib-card" disabled={disabled} onClick={() => open(item)}>
            <span className="lib-cover"><Paper item={item} /></span>
            <strong><Name item={item} query={query} /></strong>
            <small>{kindLabel(item)} · {dayLabel(item.at)}</small>
          </button></li>)}</ul>}
        {tab === 'images' && items.length > 0 && <ul className="lib-pictures">{items.map(item => <li key={item.id}>
          <button type="button" className="lib-picture" aria-label={`${kindLabel(item)}: ${item.title}`} onClick={() => open(item)}><Thumb src={thumbUrl(item)} /></button></li>)}</ul>}
      </div>
      {settled && shown?.more && <button type="button" className="sidebar-more" disabled={loading} onClick={loadMore}>{loading ? 'Đang tải…' : 'Xem thêm'}</button>}
    </div>
    {menu?.kind === 'filter' && <ConversationMenu label="Lọc cuộc trò chuyện" left={menu.left} top={menu.top} onClose={() => setMenu(null)}>
      {(['chats', 'archived'] as const).map(value => <button key={value} aria-pressed={tab === value} onClick={() => { setMenu(null); if (tab !== value) onTab(value); }}>
        <span className="menu-check">{tab === value && <CheckIcon />}</span>{value === 'chats' ? 'Đang dùng' : 'Đã lưu trữ'}</button>)}
    </ConversationMenu>}
    {menu?.kind === 'create' && <ConversationMenu label="Tạo mới" left={menu.left} top={menu.top} onClose={() => setMenu(null)}>
      <button onClick={() => { setMenu(null); onCreate('chat'); }}><PlusIcon />Cuộc trò chuyện mới</button>
      <button onClick={() => { setMenu(null); onCreate('page'); }}><DocumentIcon />Trang mới</button>
      <button onClick={() => { setMenu(null); onCreate('image'); }}><ImageIcon />Tạo ảnh</button>
    </ConversationMenu>}
    {picture && <ChatImageViewer index={at} onIndexChange={index => setViewing(pictures[index].id)} onClose={() => setViewing(null)}
      images={pictures.map((item): ChatAttachment => ({ id: item.id, name: item.title, mime: '', kind: 'image', size: 0, url: pictureUrl(item) }))}
      action={picture.kind === 'imagine' ? { label: 'Mở ở Tạo ảnh', run: () => onOpenImagine(picture.id) }
        : disabled ? undefined : { label: 'Mở cuộc trò chuyện', run: () => onOpen(picture) }} />}
  </main>;
}

function Name({ item, query }: { item: LibraryItem; query: string }) {
  const [before, match, after] = splitMatch(item.title || 'Chưa có tiêu đề', query);
  return <>{before}{match && <mark>{match}</mark>}{after}</>;
}

function Row({ item, query, disabled, dated, onOpen, onMenu }: {
  item: LibraryItem; query: string; disabled: boolean; dated: boolean; onOpen: () => void; onMenu?: (rect: DOMRect) => void;
}) {
  const day = dayLabel(item.at), title = item.title || 'Chưa có tiêu đề';
  // Hôm nay và hôm qua đã có ở tên nhóm, nên chỉ cần giờ.
  const when = day.startsWith('Hôm') ? dayTimeLabel(item.at).split(' lúc ')[1] : day;
  const place = item.place && item.place !== item.title ? ` · ${item.place}` : '';
  return <li className="hub-row" {...(onMenu && !disabled ? pressMenu(onMenu) : {})}>
    <button type="button" className="hub-open" disabled={disabled && item.kind !== 'image' && item.kind !== 'imagine'} onClick={onOpen}>
      <span><strong><Name item={item} query={query} /></strong>
        <small>{dated ? `Cập nhật ${day.charAt(0).toLowerCase()}${day.slice(1)}` : `${kindLabel(item)} · ${when}${place}`}</small></span>
      {item.kind !== 'chat' && <span className="lib-thumb" aria-hidden="true">{item.kind === 'image' || item.kind === 'imagine' ? <Thumb src={thumbUrl(item)} /> : <Paper item={item} />}</span>}
    </button>
    {onMenu && <button type="button" className="hub-more" aria-label={`Tùy chọn ${title}`} data-tip="Tùy chọn hội thoại" disabled={disabled}
      onClick={event => onMenu(event.currentTarget.getBoundingClientRect())}>⋯</button>}
  </li>;
}

/** Ảnh hỏng thì để ô trống, không hiện biểu tượng ảnh vỡ của trình duyệt. */
function Thumb({ src }: { src: string }) {
  return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={event => { event.currentTarget.hidden = true; }} />;
}

/** Tờ giấy nhỏ: trang đầu thật nếu tệp có ảnh xem trước, vài dòng đầu nếu là trang viết, còn lại là hình theo loại tệp. */
function Paper({ item }: { item: LibraryItem }) {
  if (item.kind === 'document' && item.preview) return <span className="lib-paper"><Thumb src={thumbUrl(item)} /></span>;
  if (item.kind === 'document' && item.excerpt) return <span className="lib-paper written"><b>{item.title}</b>{item.excerpt}</span>;
  const kind = paperKind(item);
  return <span className={`lib-paper blank ${kind}`}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'sheet' ? <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15" /></>
        : kind === 'slides' ? <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M12 16v4M8.5 20h7M7.5 9h6M7.5 12h4" /></>
        : <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8M8 17h6" /></>}
    </svg></span>;
}

function Blank({ className }: { className: string }) {
  return <div className={`${className} lib-blank`} aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <span key={index}><i /></span>)}</div>;
}
