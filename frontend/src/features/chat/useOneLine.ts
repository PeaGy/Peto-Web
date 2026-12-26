import { useLayoutEffect, useState, type RefObject } from 'react';

/** Phần trong ô nhắn không dành cho chữ khi mọi thứ nằm một hàng: lề của ô và của ô chữ, khoảng cách với nút, chỗ con trỏ. */
const AROUND_TEXT = 48;

let canvas: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, font: string) {
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return 0;
  canvas.font = font;
  return canvas.measureText(text).width;
}

/**
 * Ô nhắn máy tính gom về một hàng như Claude (27/12/2026) khi chữ còn vừa giữa nút + và các nút bên phải; dài hơn hay
 * xuống dòng thì ô chữ lên hàng riêng. Đo bề rộng chữ chứ không đo chiều cao ô chữ: ô chữ ở hàng riêng rộng hơn, đo chiều
 * cao thì chữ dài đúng cỡ một hàng sẽ làm ô nhảy qua nhảy lại.
 */
export function useOneLine(box: RefObject<HTMLElement | null>, text: string, enabled: boolean, busy: boolean) {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const element = box.current;
    if (!enabled || !element) return;
    const measure = () => {
      if (text.includes('\n')) return setFits(false);
      const width = (selector: string) => element.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0;
      const area = element.querySelector('textarea');
      const room = element.clientWidth - width('.composer-tools') - width('.composer-send') - AROUND_TEXT;
      setFits(!text || !area || element.clientWidth === 0 || textWidth(text, getComputedStyle(area).font) <= room);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, text, enabled, busy]);
  return enabled && fits;
}
