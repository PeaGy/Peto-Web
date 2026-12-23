import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useMenuKeys } from '../../panel/useMenuKeys';

type Anchor = () => { left: number; right: number; top: number; bottom: number } | null;

/** Hộp nổi bám một chỗ trên trang hay một nút; tự lật khi hết chỗ và đi theo lúc cuộn. ``keep`` giữ con trỏ ở trang soạn
 * khi bấm chuột vào hộp. */
export function Floating({ anchor, side = 'down', center, className = '', keep, label, role, children }: {
  anchor: Anchor; side?: 'up' | 'down'; center?: boolean; className?: string; keep?: boolean; label?: string; role?: string; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const place = useRef(() => {});
  place.current = () => {
    const element = box.current, rect = anchor();
    if (!element) return;
    element.style.visibility = rect ? '' : 'hidden';
    if (!rect) return;
    const view = window.visualViewport, height = view ? view.height + view.offsetTop : window.innerHeight;
    const wide = element.offsetWidth, tall = element.offsetHeight;
    const below = rect.bottom + 6, above = rect.top - tall - 6;
    const top = side === 'down' ? (below + tall > height - 8 && above > 8 ? above : below) : above < 8 ? below : above;
    element.style.top = `${Math.max(8, Math.min(top, height - tall - 8))}px`;
    element.style.left = `${Math.max(8, Math.min(center ? (rect.left + rect.right - wide) / 2 : rect.left, window.innerWidth - wide - 8))}px`;
    element.style.transformOrigin = top < rect.top ? 'bottom left' : 'top left';
  };
  useLayoutEffect(() => { place.current(); });
  useEffect(() => {
    const move = () => place.current();
    document.addEventListener('scroll', move, true);
    window.addEventListener('resize', move);
    window.visualViewport?.addEventListener('resize', move);
    return () => {
      document.removeEventListener('scroll', move, true);
      window.removeEventListener('resize', move);
      window.visualViewport?.removeEventListener('resize', move);
    };
  }, []);
  return <div ref={box} className={`page-float ${className}`} role={role} aria-label={label} onMouseDown={keep ? event => { if (!(event.target as HTMLElement).closest('input, textarea')) event.preventDefault(); } : undefined}>{children}</div>;
}

/** Menu nổi: mũi tên đi giữa các mục, Escape hoặc bấm ra ngoài thì đóng. */
export function FloatingMenu({ anchor, side, label, focus, onClose, children }: {
  /** Nút mở menu; bấm lại nút không tính là bấm ra ngoài. */
  anchor: HTMLElement; side?: 'up' | 'down'; label: string; focus?: boolean; onClose: () => void; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useMenuKeys(root, anchor, true, onClose, focus);
  return <Floating anchor={() => anchor.isConnected ? anchor.getBoundingClientRect() : null} side={side} keep className="page-menu popup-menu" role="menu" label={label}>
    <div ref={root} style={{ display: 'contents' }}>{children}</div>
  </Floating>;
}
