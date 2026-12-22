import { useEffect, useRef, useState, type ReactNode } from 'react';

const ITEMS = '[role="menuitem"]';

/** Nút mở menu trên thanh của một thẻ (Tải xuống…). Menu bung từ góc nút, bấm ra ngoài hay Escape thì đóng, mũi tên lên
 * xuống đi giữa các mục. ``children`` nhận hàm đóng menu. */
export function PanelMenu({ label, icon, menuLabel, children }: {
  label: string; icon: ReactNode; menuLabel: string; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const items = () => [...root.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []];
    items()[0]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation(); event.preventDefault(); // chỉ đóng menu, không đóng cả khung
        setOpen(false); button.current?.focus({ preventScroll: true });
      } else if (event.key === 'Tab') setOpen(false);
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const list = items(), at = list.indexOf(document.activeElement as HTMLElement);
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
          : (at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
        list[next]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return <span className="panel-menu-root" ref={root}>
    <button ref={button} type="button" className="panel-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {icon}<span className="panel-button-label">{label}</span>
    </button>
    {open && <span className="panel-menu popup-menu" role="menu" aria-label={menuLabel}>{children(() => setOpen(false))}</span>}
  </span>;
}
