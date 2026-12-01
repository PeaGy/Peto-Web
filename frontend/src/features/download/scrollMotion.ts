import { useEffect, type RefObject } from 'react';

/**
 * Chuyển động khi cuộn của trang tải (từ 1/12/2026 theo hướng "Như Terax" chủ dự án chọn):
 * - khối có data-reveal hiện dần và trồi lên một lần khi vào khung nhìn (data-reveal là quãng trồi, px; data-blur thêm
 *   độ nhòe), các ô cùng hàng của một lưới lệch nhau 90 ms;
 * - khung ứng dụng có data-lean ngả ra sau 4° khi vừa vào màn hình, thẳng lại ở giữa, ngả về trước 2° khi sắp ra, và hiện
 *   dần trong 18% quãng đầu (số đo theo ScreenshotFrame của Terax).
 * Tắt hiệu ứng động (enabled = false) thì mọi khối hiện sẵn và không có gì nghiêng: CSS chỉ ẩn khối dưới .docs-motion.
 */
export function useScrollMotion(root: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const page = root.current;
    if (!page) return;
    const items = [...page.querySelectorAll<HTMLElement>('[data-reveal]')];
    const frames = [...page.querySelectorAll<HTMLElement>('[data-lean]')];
    const show = (item: HTMLElement) => { item.dataset.shown = ''; };
    if (!enabled || typeof IntersectionObserver === 'undefined') {
      items.forEach(show);
      return;
    }

    for (const item of items) {
      item.style.setProperty('--dl-rise', `${item.dataset.reveal || 24}px`);
      if (item.dataset.blur) item.style.setProperty('--dl-blur', `${item.dataset.blur}px`);
      const parent = item.parentElement;
      const style = parent ? getComputedStyle(parent) : null;
      const columns = style?.display === 'grid' ? style.gridTemplateColumns.split(' ').filter(Boolean).length : 1;
      const index = parent ? [...parent.children].indexOf(item) : 0;
      item.style.setProperty('--dl-delay', `${columns > 1 ? (index % columns) * 90 : Number(item.dataset.delay || 0)}ms`);
    }
    // Khối đã nằm phía trên khung nhìn (mở trang ở giữa, bật lại hiệu ứng) cũng hiện luôn, không chờ cuộn ngược lên.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting || entry.boundingClientRect.bottom < 0) {
          show(entry.target as HTMLElement);
          observer.unobserve(entry.target);
        }
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.1 });
    items.filter(item => !('shown' in item.dataset)).forEach(item => observer.observe(item));

    let frame = 0;
    const lean = () => {
      frame = 0;
      const height = window.innerHeight;
      for (const item of frames) {
        const box = item.getBoundingClientRect();
        if (box.bottom < -200 || box.top > height + 200) continue;
        const seen = Math.min(1, Math.max(0, (height - box.top) / (height + box.height)));
        const tilt = seen < 0.5 ? 4 * (1 - seen / 0.5) : -2 * ((seen - 0.5) / 0.5);
        const fade = seen < 0.18 ? seen / 0.18 : seen > 0.9 ? 1 - ((seen - 0.9) / 0.1) * 0.3 : 1;
        item.style.transform = `perspective(1400px) rotateX(${tilt.toFixed(2)}deg)`;
        item.style.opacity = fade.toFixed(3);
      }
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(lean); };
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('resize', scroll, { passive: true });
    lean();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', scroll);
      window.removeEventListener('resize', scroll);
      cancelAnimationFrame(frame);
      for (const item of frames) { item.style.transform = ''; item.style.opacity = ''; }
    };
  }, [root, enabled]);
}
