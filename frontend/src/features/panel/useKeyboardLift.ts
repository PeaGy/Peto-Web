import { useEffect, type RefObject } from 'react';

/** Bàn phím điện thoại che đáy khung: ghi chiều cao phần bị che vào biến CSS ``--page-keyboard`` của phần tử. */
export function useKeyboardLift(target: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const lift = () => target.current?.style.setProperty('--page-keyboard', `${Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))}px`);
    lift();
    viewport.addEventListener('resize', lift); viewport.addEventListener('scroll', lift);
    return () => { viewport.removeEventListener('resize', lift); viewport.removeEventListener('scroll', lift); };
  }, [target]);
}
