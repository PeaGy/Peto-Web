import type { CSSProperties, Ref } from 'react';
import { useSidebarResize } from './useSidebarResize';
import type { AppInfo, AuthState } from '../shared/api/api';
import type { AccountMenuPlace } from './AccountMenu';
import type { AppView } from './preferences';
import { AccountAvatar } from './accountUi';
import SidebarHistory, { type SidebarHistoryProps } from './SidebarHistory';
import { CloseIcon, CompanionIcon, ImageIcon, LibraryIcon, PlusIcon, SearchIcon, SidebarIcon } from './navigationIcons';
import { FolderIcon } from '../features/projects/FolderIcon';
import { PlayerIcon } from '../shared/ui/PlayerIcon';

type SidebarProps = {
  sidebarRef?: Ref<HTMLElement>;
  sidebarOpen: boolean; collapsed: boolean;
  appInfo: AppInfo | null; auth: AuthState; view: AppView;
  accountRef: Ref<HTMLButtonElement>; accountMenu: AccountMenuPlace | null;
  setSearchOpen: (open: boolean) => void; onToggleCollapsed: () => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onNewChat: () => void; go: (view: AppView) => void;
  preloadImagine: () => void; preloadCompanion: () => void; preloadSettings: () => void;
  setSidebarOpen: (open: boolean) => void; onOpenScenes: () => void;
  onOpenCharacters: () => void; onOpenPlayer: () => void;
  toggleAccountMenu: () => void;
  history: SidebarHistoryProps;
};

/**
 * Thanh bên theo Claude (chủ web chọn mẫu "Như Claude" ngày 25/12/2026): cùng một nội dung ở mọi trang, thu gọn thì ẩn
 * hẳn và mỗi trang hiện nút mở ở góc trên bên trái (`.menu-btn`). Điện thoại: ngăn kéo phủ kín màn hình.
 */
export default function Sidebar({
  sidebarRef, sidebarOpen, collapsed, appInfo, auth, view, accountRef, accountMenu, setSearchOpen, onToggleCollapsed,
  onCollapsedChange, onNewChat, go, preloadImagine, preloadCompanion, preloadSettings, setSidebarOpen, onOpenScenes,
  onOpenCharacters, onOpenPlayer, toggleAccountMenu, history,
}: SidebarProps) {
  const { width, expandedWidth, maxWidth, resizing, visualCollapsed, handleProps } = useSidebarResize(collapsed, onCollapsedChange);
  const { streaming, conversationId } = history;
  const fresh = view === 'chat' && !conversationId;
  const item = (on: boolean) => on ? 'nav-item on' : 'nav-item';
  return (
    <aside ref={sidebarRef} id="peto-sidebar" tabIndex={-1} aria-label="Điều hướng Peto"
      className={['sidebar', sidebarOpen && 'open', visualCollapsed && 'collapsed', resizing && 'resizing'].filter(Boolean).join(' ')}
      style={{ '--sidebar-width': `${expandedWidth}px` } as CSSProperties}>
      <div className="sidebar-inner">
        <div className="sidebar-head">
          <button type="button" className="sidebar-toggle" aria-label={sidebarOpen ? 'Đóng thanh bên' : 'Thu gọn thanh bên'} data-tip data-tip-side="right"
            onClick={() => sidebarOpen ? setSidebarOpen(false) : onToggleCollapsed()}>
            {sidebarOpen ? <CloseIcon /> : <SidebarIcon />}
          </button>
          <strong>{appInfo?.name ?? 'Peto'}</strong>
        </div>
        <div className="sidebar-scroll" onScroll={event => event.currentTarget.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 2)}>
          <nav className="app-nav" aria-label="Khu vực">
            <button type="button" className={item(fresh)} aria-current={fresh ? 'page' : undefined} onClick={onNewChat}>
              <PlusIcon /><span>Cuộc trò chuyện mới</span>
            </button>
            <button type="button" className="nav-item sidebar-search" aria-keyshortcuts="Control+K" disabled={streaming} onClick={() => setSearchOpen(true)}>
              <SearchIcon /><span>Tìm kiếm</span><kbd aria-hidden="true">Ctrl+K</kbd>
            </button>
            <button type="button" className={item(view === 'projects')} aria-current={view === 'projects' ? 'page' : undefined} onClick={() => go('projects')}>
              <FolderIcon /><span>Dự án</span>
            </button>
            <button type="button" className={item(view === 'library')} aria-current={view === 'library' ? 'page' : undefined} onClick={() => go('library')}>
              <LibraryIcon /><span>Thư viện</span>
            </button>
            <button type="button" className={item(view === 'imagine')} aria-current={view === 'imagine' ? 'page' : undefined}
              onClick={() => go('imagine')} onPointerEnter={preloadImagine} onFocus={preloadImagine}>
              <ImageIcon /><span>Tạo ảnh</span>
            </button>
            <button type="button" className={item(view === 'companion')} aria-current={view === 'companion' ? 'page' : undefined}
              onClick={() => go('companion')} onPointerEnter={preloadCompanion} onFocus={preloadCompanion}>
              <CompanionIcon /><span>Companion</span>
            </button>
            {view === 'companion' && <div className="mobile-companion-nav">
              <button type="button" className="nav-item" onClick={() => { setSidebarOpen(false); onOpenScenes(); }}><ImageIcon /><span>Bối cảnh</span></button>
              <button type="button" className="nav-item" onClick={() => { setSidebarOpen(false); onOpenCharacters(); }}><span aria-hidden="true">◇</span><span>Nhân vật</span></button>
              <button type="button" className="nav-item" aria-controls="companion-player" onClick={() => { setSidebarOpen(false); onOpenPlayer(); }}><PlayerIcon /><span>Player</span></button>
            </div>}
          </nav>
          <SidebarHistory {...history} conversationId={view === 'chat' ? conversationId : null} />
        </div>
        <div className="sidebar-foot">
          <button ref={accountRef} type="button" className="account" aria-haspopup="menu"
            aria-expanded={Boolean(accountMenu && !accountMenu.closing)}
            aria-label={`Tài khoản · ${auth.user?.display_name}${auth.user?.plan ? ` · ${auth.user.plan}` : ''}`}
            onClick={toggleAccountMenu} onPointerEnter={preloadSettings} onFocus={preloadSettings}>
            <AccountAvatar user={auth.user} size={26} />
            <span className="account-name"><span className="account-title"><strong>{auth.user?.display_name}</strong>
              {auth.user?.plan && <span className="account-plan">· {auth.user.plan}</span>}</span></span>
          </button>
        </div>
      </div>
      <div {...handleProps} className="sidebar-resize-handle" role="separator" aria-orientation="vertical"
        aria-label="Đổi độ rộng thanh bên" aria-valuemin={0} aria-valuemax={maxWidth} aria-valuenow={width} tabIndex={0} />
    </aside>
  );
}
