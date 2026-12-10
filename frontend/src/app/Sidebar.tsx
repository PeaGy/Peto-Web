import type { CSSProperties, Ref, ReactNode } from 'react';
import { COLLAPSED_SIDEBAR_WIDTH, useSidebarResize } from './useSidebarResize';
import { isConversation, type AppInfo, type AuthState, type Conversation, type ImagineJob } from '../shared/api/api';
import type { AccountMenuPlace } from './AccountMenu';
import type { AppView } from './preferences';
import { PetoAvatar, AccountAvatar, accountSubtitle } from './accountUi';
import { SearchIcon, SidebarIcon, ComposeIcon, ImageIcon, CompanionIcon } from './navigationIcons';
import { PlayerIcon } from '../shared/ui/PlayerIcon';

type SidebarProps = {
  projects: ReactNode;
  sidebarRef?: Ref<HTMLElement>;
  sidebarOpen: boolean; collapsed: boolean; streaming: boolean; deleting: boolean;
  appInfo: AppInfo | null; auth: AuthState; view: AppView;
  imagineJobs: ImagineJob[]; conversations: Conversation[]; conversationId: string | null;
  loadingList: boolean; hasMore: boolean;
  accountRef: Ref<HTMLButtonElement>; accountMenu: AccountMenuPlace | null;
  setSearchOpen: (open: boolean) => void; onToggleCollapsed: () => void;
  onCollapsedChange: (collapsed: boolean) => void;
  goChat: () => void; go: (view: AppView) => void;
  preloadImagine: () => void; preloadCompanion: () => void; preloadSettings: () => void;
  setSidebarOpen: (open: boolean) => void; onOpenScenes: () => void;
  onOpenCharacters: () => void; onOpenPlayer: () => void; setFocusJobId: (id: string) => void;
  openConversation: (id: string) => Promise<void>;
  setConversationMenu: (menu: {item: Conversation; left: number; top: number}) => void;
  onLoadMore: () => void; toggleAccountMenu: () => void;
  onOpenImagineLibrary: () => void;
};

export default function Sidebar({
  projects, sidebarRef,
  sidebarOpen, collapsed, streaming, deleting, appInfo, auth, view, imagineJobs,
  conversations, conversationId, loadingList, hasMore, accountRef, accountMenu,
  setSearchOpen, onToggleCollapsed, goChat, go, preloadImagine, preloadCompanion,
  preloadSettings, setSidebarOpen, onOpenScenes, onOpenCharacters, onOpenPlayer,
  setFocusJobId, openConversation, setConversationMenu, onLoadMore, toggleAccountMenu,
  onOpenImagineLibrary, onCollapsedChange,
}: SidebarProps) {
  const { width, expandedWidth, maxWidth, resizing, visualCollapsed, contentOpacity, handleProps } = useSidebarResize(collapsed, onCollapsedChange);
  return (
      <aside ref={sidebarRef} id="peto-sidebar" tabIndex={-1} aria-label="Điều hướng Peto"
        className={["sidebar", sidebarOpen && "open", visualCollapsed && "collapsed", resizing && "resizing"].filter(Boolean).join(" ")}
        style={{ '--sidebar-width': `${expandedWidth}px`, '--sidebar-drag-width': `${width}px`, '--sidebar-content-opacity': contentOpacity } as CSSProperties}>
        <div className="sidebar-head">
          <div className="sidebar-brand">
            <PetoAvatar info={appInfo} />
            <strong>{appInfo?.name ?? "Peto"}</strong>
          </div>
          <button type="button" className="sidebar-search-button" aria-label="Tìm kiếm hội thoại" data-tip data-tip-kbd="Ctrl+K" aria-keyshortcuts="Control+K" disabled={streaming} onClick={() => setSearchOpen(true)}><SearchIcon /></button>
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={!visualCollapsed}
            aria-label={visualCollapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
            data-tip data-tip-side="right"
            onClick={() => onToggleCollapsed()}
          >
            <SidebarIcon />
          </button>
        </div>
        <nav className="app-nav" aria-label="Khu vực">
          <button
            type="button"
            className={view === "chat" ? "nav-item on" : "nav-item"}
            aria-current={view === "chat" ? "page" : undefined}
            data-tip={view === "chat" ? "Trò chuyện mới" : collapsed ? "Trò chuyện" : undefined} data-tip-side="right"
            onClick={goChat}
          >
            <ComposeIcon />
            <span className="nav-label">Trò chuyện</span>
          </button>
          <button
            type="button"
            className={view === "imagine" ? "nav-item on" : "nav-item"}
            aria-current={view === "imagine" ? "page" : undefined}
            data-tip={collapsed ? "Tạo ảnh" : undefined} data-tip-side="right"
            onClick={() => go("imagine")}
            onPointerEnter={preloadImagine}
            onFocus={preloadImagine}
          >
            <ImageIcon />
            <span className="nav-label">Tạo ảnh</span>
          </button>
          <button
            type="button"
            className={view === "companion" ? "nav-item on" : "nav-item"}
            aria-current={view === "companion" ? "page" : undefined}
            data-tip={collapsed ? "Companion" : undefined} data-tip-side="right"
            onClick={() => go("companion")}
            onPointerEnter={preloadCompanion}
            onFocus={preloadCompanion}
          >
            <CompanionIcon />
            <span className="nav-label">Companion</span>
          </button>
          {view === "companion" && <div className="mobile-companion-nav">
            <button type="button" className="nav-item" onClick={() => { setSidebarOpen(false); onOpenScenes(); }}><ImageIcon /><span>Bối cảnh</span></button>
            <button type="button" className="nav-item" onClick={() => { setSidebarOpen(false); onOpenCharacters(); }}><span aria-hidden="true">◇</span><span>Nhân vật</span></button>
            <button type="button" className="nav-item" aria-controls="companion-player" onClick={() => { setSidebarOpen(false); onOpenPlayer(); }}><PlayerIcon /><span>Player</span></button>
          </div>}
        </nav>
        {view === "imagine" && (
          <div className="sidebar-section">
            <div className="imagine-library">
              <h2 className="imagine-library-title"><button type="button" onClick={onOpenImagineLibrary}>Thư viện</button></h2>
              <nav className="imagine-job-list" aria-label="Thư viện">
                {imagineJobs.length === 0 && (
                  <p className="empty-hint">Chưa có ảnh nào. Ảnh bạn tạo sẽ hiện ở đây.</p>
                )}
                {imagineJobs.map((job) => (
                  <button
                    key={job.id}
                    className="job-link"
                    title={job.prompt}
                    aria-label={job.prompt}
                    onClick={() => {
                      setFocusJobId(job.id);
                      setSidebarOpen(false);
                    }}
                  >
                    {job.images[0] ? (
                      <img src={job.images[0].url} alt="" loading="lazy" />
                    ) : (
                      <span className="job-link-blank" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </nav>
            </div>
          </div>
        )}
        {view === "chat" && (
        <div className="sidebar-section sidebar-history">
        {projects}
        <h2 className="sidebar-label" id="sidebar-recent">Gần đây</h2>
        <nav className="conversation-list" aria-labelledby="sidebar-recent">
          {conversations.length === 0 && !loadingList && (
            <p className="empty-hint">Chưa có cuộc trò chuyện nào.</p>
          )}
          {conversations.map((conversation) => (
            <div
              key={conversation.id}
              className={
                isConversation(conversation, conversationId) ? "conv active" : "conv"
              }
            >
              <button
                className="conv-open"
                aria-current={isConversation(conversation, conversationId) ? "page" : undefined}
                data-tip data-tip-side="right"
                onClick={() => void openConversation(conversation.id)}
                disabled={streaming || deleting}
              >
                <span className="conv-title" data-tip-overflow>{conversation.title || "Chưa có tiêu đề"}</span>
                {conversation.persona === "roleplay" && <span className="conv-persona">· Nhập vai</span>}
              </button>
              <div className="conv-hover-actions">
                <button type="button" aria-label={`Tùy chọn ${conversation.title}`} data-tip="Tùy chọn hội thoại" disabled={streaming || deleting} onClick={e => { const r=e.currentTarget.getBoundingClientRect(); setConversationMenu({item:conversation,left:Math.max(8,Math.min(r.left,window.innerWidth-192)),top:Math.max(8,Math.min(r.bottom+6,window.innerHeight-242))}); }}>⋯</button>
              </div>
            </div>
          ))}
          {loadingList && <p className="empty-hint" role="status">Đang tải danh sách…</p>}
          {hasMore && <button className="load-more" disabled={loadingList || streaming} onClick={() => {
            onLoadMore();
          }}>Xem hội thoại cũ hơn</button>}
        </nav>
        </div>
        )}

        {/* Ô tài khoản gọn như ChatGPT (chủ web chọn ngày 2026-09-29): bấm vào mở menu tài khoản. */}
        <div className="sidebar-foot">
          <button
            ref={accountRef}
            type="button"
            className="account"
            aria-haspopup="menu"
            aria-expanded={Boolean(accountMenu && !accountMenu.closing)}
            aria-label={`Tài khoản · ${auth.user?.display_name}${auth.user?.plan ? ` · ${auth.user.plan}` : ''}`}
            data-tip={collapsed ? auth.user?.display_name : undefined} data-tip-side="right"
            onClick={toggleAccountMenu}
            onPointerEnter={preloadSettings}
            onFocus={preloadSettings}
          >
            <AccountAvatar user={auth.user} size={24} />
            <span className="account-name">
              <span className="account-title"><strong>{auth.user?.display_name}</strong>
                {auth.user?.plan && <span className="account-plan">· {auth.user.plan}</span>}</span>{" "}
              <span>{accountSubtitle(auth.user)}</span>
            </span>
          </button>
        </div>
        <div {...handleProps} className="sidebar-resize-handle" role="separator" aria-orientation="vertical"
          aria-label="Đổi độ rộng thanh bên" aria-valuemin={COLLAPSED_SIDEBAR_WIDTH} aria-valuemax={maxWidth}
          aria-valuenow={width} tabIndex={0} />
      </aside>
  );
}
