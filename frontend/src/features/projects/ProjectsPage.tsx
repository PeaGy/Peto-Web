import { useEffect } from 'react';
import { dayLabel } from '../settings/settingsDates';
import { PendingRows } from '../settings/settingsUi';
import type { Conversation } from '../../shared/api/api';
import { pressMenu } from '../../shared/ui/pressMenu';
import { FolderIcon } from './FolderIcon';
import type { Project } from './projectApi';
import type { useProjects } from './useProjects';
import './projectsPage.css';

/**
 * Trang Dự án (25/12/2026): thanh bên chỉ còn một mục, danh sách dự án và các cuộc trò chuyện của từng dự án nằm ở đây,
 * như Claude. `/projects` là danh sách, `/projects/<mã>` là một dự án.
 */
export default function ProjectsPage({ state, projectId, disabled, onOpen, onList, onCreate, onNewChat, onChat, onMenu, onConversationMenu, menuButton }: {
  state: ReturnType<typeof useProjects>; projectId: string | null; disabled: boolean;
  onOpen: (id: string) => void; onList: (replace?: boolean) => void; onCreate: () => void;
  onNewChat: (id: string) => void; onChat: (id: string) => void;
  onMenu: (item: Project, rect: DOMRect) => void; onConversationMenu: (item: Conversation, rect: DOMRect) => void;
  menuButton: React.ReactNode;
}) {
  const { projects, loading, error, ensureChats } = state;
  const project = projectId ? projects.find(item => item.id === projectId) : undefined;
  const missing = Boolean(projectId) && !project && !loading && !error;
  // Dự án vừa bị xóa, hay đường dẫn cũ: về danh sách.
  useEffect(() => { if (missing) onList(true); }, [missing]);
  useEffect(() => { if (project) void ensureChats(project.id); }, [project?.id, ensureChats]);
  const page = project && state.chats[project.id];
  const waiting = projectId ? !project && loading || Boolean(project) && !page?.loaded && !page?.error : loading && !projects.length;

  return <main className="hub" aria-label={project ? `Dự án ${project.name}` : 'Dự án'}>
    {menuButton}
    <div className="hub-body">
      {projectId && <button type="button" className="hub-back" onClick={() => onList()}><BackIcon />Dự án</button>}
      <header className="hub-head">
        <h1>{projectId ? project?.name ?? ' ' : 'Dự án'}</h1>
        {project && <button type="button" className="hub-more" aria-label={`Tùy chọn dự án ${project.name}`} data-tip="Tùy chọn dự án" disabled={disabled}
          onClick={event => onMenu(project, event.currentTarget.getBoundingClientRect())}>⋯</button>}
        {projectId ? <button type="button" className="hub-primary" disabled={disabled || !project} onClick={() => project && onNewChat(project.id)}>Cuộc trò chuyện mới</button>
          : <button type="button" className="hub-primary" disabled={disabled} onClick={onCreate}>Dự án mới</button>}
      </header>
      {error && <p className="hub-error" role="alert">{error} <button type="button" onClick={() => void state.refresh()}>Thử lại</button></p>}
      {page?.error && <p className="hub-error" role="alert">{page.error} <button type="button" onClick={() => void state.refreshChats(project!.id)}>Thử lại</button></p>}
      {waiting && <div className="hub-pending" role="status" aria-label="Đang tải dự án"><PendingRows rows={4} action={false} /></div>}
      {!waiting && !projectId && !error && !projects.length && <p className="hub-empty">Chưa có dự án. Dự án gom các cuộc trò chuyện của cùng một việc vào một chỗ.</p>}
      {!projectId && projects.length > 0 && <ul className="hub-list">{projects.map(item => <li key={item.id} className="hub-row" {...(disabled ? {} : pressMenu(rect => onMenu(item, rect)))}>
        <button type="button" className="hub-open" onClick={() => onOpen(item.id)}>
          <FolderIcon /><span><strong>{item.name}</strong><small>{item.conversation_count ?? 0} cuộc trò chuyện</small></span></button>
        <button type="button" className="hub-more" aria-label={`Tùy chọn dự án ${item.name}`} data-tip="Tùy chọn dự án" disabled={disabled}
          onClick={event => onMenu(item, event.currentTarget.getBoundingClientRect())}>⋯</button>
      </li>)}</ul>}
      {project && page?.loaded && !page.items.length && <p className="hub-empty">Chưa có cuộc trò chuyện nào trong dự án này.</p>}
      {project && Boolean(page?.items.length) && <ul className="hub-list">{page!.items.map(item => {
        const title = item.title || 'Chưa có tiêu đề', day = dayLabel(item.updated_at);
        return <li key={item.id} className="hub-row" {...(disabled ? {} : pressMenu(rect => onConversationMenu(item, rect)))}>
          <button type="button" className="hub-open" disabled={disabled} onClick={() => onChat(item.id)}>
            <span><strong>{title}</strong><small>Cập nhật {day.charAt(0).toLowerCase() + day.slice(1)}</small></span></button>
          <button type="button" className="hub-more" aria-label={`Tùy chọn ${title}`} data-tip="Tùy chọn hội thoại" disabled={disabled}
            onClick={event => onConversationMenu(item, event.currentTarget.getBoundingClientRect())}>⋯</button>
        </li>;
      })}</ul>}
      {project && page?.more && <button type="button" className="sidebar-more" disabled={disabled || page.loading} onClick={() => void state.refreshChats(project.id, true)}>Xem hội thoại cũ hơn</button>}
    </div>
  </main>;
}

function BackIcon() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14.5 5-7 7 7 7" /></svg>;
}
