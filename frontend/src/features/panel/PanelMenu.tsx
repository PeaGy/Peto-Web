import { useRef, useState, type ReactNode } from 'react';
import { useMenuKeys } from './useMenuKeys';

/** Nút mở menu trên thanh của một thẻ (Tải xuống, chế độ…). Menu bung từ góc nút. ``children`` nhận hàm đóng menu; ``text``
 * là chữ trên nút khi khác nhãn đọc. */
export function PanelMenu({ label, text = label, icon, menuLabel, disabled, children }: {
  label: string; text?: string; icon: ReactNode; menuLabel: string; disabled?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  useMenuKeys(root, button, open, () => setOpen(false));
  return <span className="panel-menu-root" ref={root}>
    <button ref={setButton} type="button" className="panel-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(value => !value)}>
      {icon}<span className="panel-button-label">{text}</span>
    </button>
    {open && <span className="panel-menu popup-menu" role="menu" aria-label={menuLabel}>{children(() => setOpen(false))}</span>}
  </span>;
}
