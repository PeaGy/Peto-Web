import { FolderIcon } from './FolderIcon';

export default function ProjectChatHeader({name,onOpen}:{name?:string; onOpen:()=>void}) {
  const title=name || 'Dự án';
  return <button type="button" className="project-chat-name" data-tip="Mở dự án" aria-label={`Mở dự án ${title}`} onClick={onOpen}><FolderIcon/><span>{title}</span></button>;
}
