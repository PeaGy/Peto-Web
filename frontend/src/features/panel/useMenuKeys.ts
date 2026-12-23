import { useEffect, useRef, type RefObject } from 'react';

const ITEMS = '[role^="menuitem"]:not(:disabled)';

/** Bàn phím và bấm ra ngoài của một menu đang mở: mũi tên, Home, End đi giữa các mục; Escape chỉ đóng menu, không đóng cả
 * khung bên phải, và trả con trỏ về nút mở. */
export function useMenuKeys(root: RefObject<HTMLElement | null>, opener: HTMLElement | null, open: boolean, onClose: () => void, focusFirst = true) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const items = () => [...root.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []];
    if (focusFirst) items()[0]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node) && !opener?.contains(event.target as Node)) close.current();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation(); event.preventDefault();
        const inside = root.current?.contains(document.activeElement);
        close.current();
        if (inside) opener?.focus({ preventScroll: true });
      } else if (event.key === 'Tab') close.current();
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const list = items(), at = list.indexOf(document.activeElement as HTMLElement);
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1
          : at < 0 ? (event.key === 'ArrowDown' ? 0 : list.length - 1) : (at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
        list[next]?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key, true);
    };
  }, [open, root, opener, focusFirst]);
}
