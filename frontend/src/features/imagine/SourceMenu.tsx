import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ImagineImage } from '../../shared/api/api';
import { thumbOf } from './PictureTile';
import StudioIcon from './studioIcons';

/** Nút thêm ảnh: chưa có ảnh nào thì mở thẳng hộp chọn tệp; có rồi thì mở bảng "Tải ảnh lên" và các ảnh vừa tạo. */
export default function SourceMenu({ className, label, tip, disabled, recent, children, onUpload, onPick }: {
  className: string;
  label: string;
  tip?: string;
  disabled: boolean;
  recent: ImagineImage[];
  children: ReactNode;
  onUpload: () => void;
  onPick: (image: ImagineImage) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function close() { setOpen(false); trigger.current?.focus({ preventScroll: true }); }
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
  }
  return <div ref={root} className="source-menu" onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className={className} disabled={disabled} aria-label={label} data-tip={open ? undefined : tip}
      aria-haspopup={recent.length ? 'menu' : undefined} aria-expanded={recent.length ? open : undefined} aria-controls={recent.length ? menuId : undefined}
      onClick={() => { if (recent.length) setOpen(value => !value); else onUpload(); }}>{children}</button>
    {open && <div id={menuId} role="menu" aria-label={label} className="effort-options source-menu-list" onKeyDown={onKey}>
      <button type="button" role="menuitem" className="effort-option" onClick={() => { close(); onUpload(); }}><StudioIcon name="share" /><span className="effort-option-label">Tải ảnh lên</span></button>
      <p className="effort-heading">Ảnh đã tạo</p>
      <div className="source-menu-recent">{recent.map((image, index) => <button key={image.id} type="button" role="menuitem" aria-label={`Dùng ảnh đã tạo ${index + 1}`}
        onClick={() => { close(); onPick(image); }}><img src={thumbOf(image)} alt="" loading="lazy" /></button>)}</div>
    </div>}
  </div>;
}
