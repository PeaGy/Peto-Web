import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isReducedMotion } from '../../shared/motion';

function Chevron({ back }: { back?: boolean }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={back ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'} /></svg>;
}

/**
 * Hàng đính kèm trong ô nhắn (22/12/2026, theo Peto Harness): luôn một hàng, cuộn ngang bằng con lăn, vuốt hoặc mũi tên
 * ở mép, nên thêm nhiều tệp không làm ô nhắn cao lên.
 */
export default function AttachmentRail({ count, children }: { count: number; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const shown = useRef<number | null>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const element = track.current;
    if (!element) return;
    // Trừ 1 px: vị trí cuộn ở hai đầu có thể là số lẻ.
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft < element.scrollWidth - element.clientWidth - 1;
    setMore(before => before.left === left && before.right === right ? before : { left, right });
  }, []);

  useLayoutEffect(() => {
    // Tệp vừa thêm nằm ở cuối hàng: đưa nó vào tầm nhìn. Lần đầu hiện lại nháp cũ thì giữ nguyên ở đầu hàng.
    const grew = shown.current !== null && count > shown.current;
    shown.current = count;
    if (grew && track.current) track.current.scrollLeft = track.current.scrollWidth;
    measure();
  }, [count, measure]);

  useEffect(() => {
    const element = track.current!;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || event.deltaX || element.scrollWidth <= element.clientWidth) return;
      event.preventDefault();
      element.scrollLeft += event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => { observer?.disconnect(); element.removeEventListener('wheel', wheel); };
  }, [measure]);

  function page(direction: 1 | -1) {
    const element = track.current!;
    element.scrollBy({ left: direction * Math.max(element.clientWidth - 72, 160), behavior: isReducedMotion() ? 'instant' : 'smooth' });
  }

  return <div className="attach-rail">
    {more.left && <button type="button" className="attach-rail-arrow left" aria-label="Xem đính kèm phía trước" onClick={() => page(-1)}><Chevron back /></button>}
    <ul ref={track} className="attach-list" aria-label="Đính kèm của tin sắp gửi" onScroll={measure}>{children}</ul>
    {more.right && <button type="button" className="attach-rail-arrow right" aria-label="Xem đính kèm phía sau" onClick={() => page(1)}><Chevron /></button>}
  </div>;
}

/** Nút ✕ tròn ở góc mỗi thẻ. */
export function RemoveAttachment({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="chip-remove" aria-label={label} disabled={disabled} onClick={onClick}>
    <svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m1.5 1.5 7 7m0-7-7 7" /></svg>
  </button>;
}
