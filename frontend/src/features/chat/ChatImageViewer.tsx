import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ChatAttachment } from '../../shared/api/api';
import { boundImageView, fitImageScale, INITIAL_IMAGE_VIEW, transformImageView, type ImagePoint, type ImageSize, type ImageView } from './imageView';
import ImageZoomMenu from './ImageZoomMenu';
import { NEW_TAB } from '../../shared/ui/newTab';
import { isReducedMotion } from '../../shared/motion';
import './chatImageViewer.css';

const EMPTY_SIZE: ImageSize = { width: 0, height: 0 };
const midpoint = (a: ImagePoint, b: ImagePoint): ImagePoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: ImagePoint, b: ImagePoint) => Math.hypot(a.x - b.x, a.y - b.y);
/** Khe giữa hai ảnh khi vuốt. */
const GAP = 16;
const PHONE = '(max-width: 720px)', TOUCH = `(pointer: coarse), ${PHONE}`;

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

function ViewerIcon({ name }: { name: 'image' | 'download' | 'close' | 'previous' | 'next' | 'open' }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'image' ? <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></>
      : name === 'download' ? <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></>
      : name === 'open' ? <path d="M8 16 17 7M9 7h8v8" />
      : name === 'close' ? <path d="m6 6 12 12M18 6 6 18" />
      : <path d={name === 'previous' ? 'm14 5-7 7 7 7' : 'm10 5 7 7-7 7'} />}
  </svg>;
}

export default function ChatImageViewer({ images, index, onIndexChange, onClose, action, origin, label = 'Xem ảnh đính kèm' }: {
  images: ChatAttachment[]; index: number; onIndexChange: (index: number) => void; onClose: () => void;
  /** Nút thêm của nơi mở ảnh, như "Mở cuộc trò chuyện" ở Thư viện. */
  action?: { label: string; run: () => void };
  /** Ảnh lấy từ web: tên trang và địa chỉ gốc của ảnh đang xem. */
  origin?: { label: string; href: string };
  label?: string;
}) {
  const file = images[index];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageSize = useRef(EMPTY_SIZE);
  const viewportSize = useRef(EMPTY_SIZE);
  const viewRef = useRef(INITIAL_IMAGE_VIEW);
  const pointers = useRef(new Map<number, ImagePoint>());
  const press = useRef<{ point: ImagePoint; background: boolean; moved: boolean } | null>(null);
  const [view, setView] = useState(INITIAL_IMAGE_VIEW);
  /** Cỡ của từng ảnh đã tải, `null` là ảnh hỏng. Ảnh kế bên tải trước để vuốt tới là có ngay. */
  const [loaded, setLoaded] = useState<ReadonlyMap<number, ImageSize | null>>(new Map());
  const [retry, setRetry] = useState(0);
  const ready = Boolean(loaded.get(index)), failed = loaded.get(index) === null;
  const phone = useMedia(PHONE), touch = useMedia(TOUCH);
  // Ảnh từ web trên điện thoại (27/12/2026, theo Claude): thanh trên chỉ còn nút đóng, tên trang và tên bài nằm dưới ảnh.
  const caption = phone ? origin : undefined;
  const stripRef = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const settling = useRef<Animation | null>(null);
  const arriving = useRef<number | null>(null);
  const swipe = useRef<{ id: number; from: number; start: number | null; trail: { x: number; time: number }[] } | null>(null);

  function applyView(next: ImageView) {
    viewRef.current = next;
    setView(next);
  }
  function fit() {
    applyView(boundImageView(INITIAL_IMAGE_VIEW, imageSize.current, viewportSize.current));
  }
  function zoom(scale: number, point: ImagePoint = { x: 0, y: 0 }) {
    applyView(transformImageView(viewRef.current, scale, point, point, imageSize.current, viewportSize.current));
  }
  /** Dời cả dải ảnh theo ngón tay. */
  function place(x: number) {
    offset.current = x;
    if (stripRef.current) stripRef.current.style.transform = x ? `translate3d(${x}px, 0, 0)` : '';
  }
  /** Giữ dải ảnh lại đúng chỗ nó đang trượt tới, để ngón tay bắt được giữa chừng. */
  function hold() {
    if (!settling.current) return;
    const x = new DOMMatrixReadOnly(getComputedStyle(stripRef.current!).transform).m41;
    settling.current.cancel();
    settling.current = null;
    place(x);
  }
  /** Trượt dải ảnh từ chỗ đang đứng về đúng khung. */
  function settle(from: number) {
    place(0);
    const strip = stripRef.current;
    if (!from || !strip?.animate || isReducedMotion()) return;
    const animation = strip.animate([{ transform: `translate3d(${from}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    settling.current = animation;
    animation.onfinish = () => { if (settling.current === animation) settling.current = null; };
  }
  const atFit = () => viewRef.current.scale <= fitImageScale(imageSize.current, viewportSize.current) + 0.01;
  function pointAt(clientX: number, clientY: number): ImagePoint {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
  }

  useEffect(() => {
    const trigger = document.activeElement;
    const dialog = dialogRef.current!;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[aria-label="Đóng ảnh"]')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    imageSize.current = loaded.get(index) ?? EMPTY_SIZE;
    pointers.current.clear(); press.current = null; swipe.current = null;
    applyView(boundImageView(INITIAL_IMAGE_VIEW, imageSize.current, viewportSize.current));
    const from = arriving.current;
    arriving.current = null;
    if (from !== null) settle(from);
    // Chỉ khi đổi ảnh hay thử lại: ảnh tải xong tự đặt cỡ trong onLoad.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [index, retry]);

  useEffect(() => {
    const stage = stageRef.current!;
    const measure = () => {
      viewportSize.current = { width: stage.clientWidth, height: stage.clientHeight };
      applyView(boundImageView(viewRef.current, imageSize.current, viewportSize.current));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(stage);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  useEffect(() => {
    const stage = stageRef.current!;
    const wheel = (event: WheelEvent) => {
      if (!imageSize.current.width || event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
      const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
      zoom(viewRef.current.scale * Math.exp(-delta * 0.002), pointAt(event.clientX, event.clientY));
    };
    // Chỉ bề mặt xem ảnh bắt cuộn để zoom; phím zoom trình duyệt vẫn hoạt động.
    stage.addEventListener('wheel', wheel, { passive: false });
    // Sau một cú vẩy, Chrome tưởng trang còn đang trôi và nuốt lần chạm kế tiếp (bấm mũi tên hay nút đóng không ăn).
    const noFling = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };
    stage.addEventListener('touchmove', noFling, { passive: false });
    return () => { stage.removeEventListener('wheel', wheel); stage.removeEventListener('touchmove', noFling); };
  }, []);

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // Lần chạm ngoài menu chỉ đóng menu, không đồng thời đóng hoặc kéo ảnh.
    if (dialogRef.current?.querySelector('[role="menu"]')) { press.current = null; return; }
    const swipes = event.pointerType !== 'mouse' && images.length > 1;
    if ((!ready && !swipes) || (event.pointerType !== 'touch' && event.button !== 0)) return;
    event.preventDefault();
    const point = pointAt(event.clientX, event.clientY);
    if (!pointers.current.size) press.current = { point, background: event.target === event.currentTarget, moved: false };
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size > 1) {
      if (press.current) press.current.moved = true;
      // Ngón thứ hai đặt xuống: thôi vuốt, chuyển sang phóng to.
      if (swipe.current) { swipe.current = null; settle(offset.current); }
    } else if (swipes) {
      hold();
      swipe.current = { id: event.pointerId, from: offset.current, start: offset.current ? point.x : null, trail: [{ x: point.x, time: event.timeStamp }] };
      if (offset.current) press.current!.moved = true;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    const before = [...pointers.current.values()];
    const previous = pointers.current.get(event.pointerId)!;
    const next = pointAt(event.clientX, event.clientY);
    pointers.current.set(event.pointerId, next);
    if (press.current && distance(press.current.point, next) > 4) press.current.moved = true;
    const after = [...pointers.current.values()];
    const slide = swipe.current;
    if (slide && before.length === 1 && (slide.start !== null || !ready || atFit())) {
      const across = Math.abs(next.x - press.current!.point.x), down = Math.abs(next.y - press.current!.point.y);
      if (slide.start === null && across > 8 && across > down) slide.start = next.x;
      slide.trail = [...slide.trail.filter(item => event.timeStamp - item.time < 100), { x: next.x, time: event.timeStamp }];
      if (slide.start === null) return;
      const x = slide.from + next.x - slide.start;
      // Hết ảnh thì vẫn kéo được một chút rồi bật về.
      place((x > 0 && index === 0) || (x < 0 && index === images.length - 1) ? x * 0.3 : x);
      return;
    }
    if (!ready) return;
    if (before.length >= 2) {
      const from = midpoint(before[0], before[1]), to = midpoint(after[0], after[1]);
      const factor = distance(after[0], after[1]) / Math.max(1, distance(before[0], before[1]));
      applyView(transformImageView(viewRef.current, viewRef.current.scale * factor, from, to, imageSize.current, viewportSize.current));
    } else {
      applyView(boundImageView({ ...viewRef.current, x: viewRef.current.x + next.x - previous.x,
        y: viewRef.current.y + next.y - previous.y, fit: false }, imageSize.current, viewportSize.current));
    }
  }
  function pointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    const slide = swipe.current;
    if (slide?.id === event.pointerId) {
      swipe.current = null;
      const x = offset.current, width = viewportSize.current.width;
      const recent = slide.trail.filter(item => event.timeStamp - item.time < 100);
      const speed = recent.length > 1 ? (recent.at(-1)!.x - recent[0].x) / Math.max(1, recent.at(-1)!.time - recent[0].time) : 0;
      const flick = Math.abs(x) > 16 && Math.abs(speed) > 0.35 && Math.sign(speed) === Math.sign(x);
      const next = index - Math.sign(x);
      // Chạm nhẹ lúc ảnh đang trượt tới thì để nó trượt tiếp; chỉ đổi ảnh khi ngón tay kéo đúng về phía đó.
      const pulled = Math.sign(x - slide.from) === Math.sign(x);
      if (x && pulled && event.type === 'pointerup' && (flick || Math.abs(x) > width * 0.3) && next >= 0 && next < images.length) go(next, x);
      else if (x) settle(x);
    }
    // Chụm nhỏ hơn cỡ vừa khung thì trả về vừa khung: trên điện thoại không có nút nào khác để làm việc đó.
    if (event.pointerType === 'touch' && !pointers.current.size && ready && press.current?.moved && atFit() && !viewRef.current.fit) fit();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  /** Sang ảnh khác, trượt tiếp từ chỗ ngón tay vừa thả. */
  function go(next: number, from: number) {
    arriving.current = from + (next > index ? 1 : -1) * (viewportSize.current.width + GAP);
    onIndexChange(next);
  }
  function select(next: number) {
    if (next < 0 || next >= images.length) return;
    if (!phone) { onIndexChange(next); return; }
    hold();
    go(next, offset.current);
  }
  const pager = images.length > 1 && <>
    <button type="button" className="chat-image-control chat-image-previous" aria-label="Ảnh trước" disabled={index === 0} onClick={() => select(index - 1)}><ViewerIcon name="previous" /></button>
    {caption && <span>{index + 1}/{images.length}</span>}
    <button type="button" className="chat-image-control chat-image-next" aria-label="Ảnh tiếp theo" disabled={index === images.length - 1} onClick={() => select(index + 1)}><ViewerIcon name="next" /></button>
  </>;
  // Ảnh kế bên chỉ dựng ở máy cảm ứng, nơi vuốt được.
  const shown = touch ? [index - 1, index, index + 1].filter(at => images[at]) : [index];
  return <dialog ref={dialogRef} className={`chat-image-viewer${caption ? ' captioned' : ''}`} aria-label={label} onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.key === 'Tab') {
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), a[href]')];
        const first = controls[0], last = controls[controls.length - 1];
        // Chromium có thể chuyển Tab từ nút cuối sang thanh trình duyệt; giữ vòng focus trong modal.
        if (first && last && ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last))) {
          event.preventDefault(); (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
        return;
      }
      if (event.key === 'ArrowLeft') { event.preventDefault(); select(index - 1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); select(index + 1); }
    }}>
    <header className="chat-image-toolbar">
      {!caption && <div className="chat-image-title"><ViewerIcon name="image" /><span title={file.name}>{file.name}</span>
        {images.length > 1 && <small>{index + 1}/{images.length}</small>}
      </div>}
      <div className="chat-image-controls">
        {origin && !caption && <a className="chat-image-origin" href={origin.href} {...NEW_TAB} title="Mở ảnh gốc">{origin.label}</a>}
        {action && <button type="button" className="chat-image-action" onClick={action.run}>{action.label}</button>}
        {!caption && <ImageZoomMenu scale={view.scale} fit={view.fit} disabled={!ready} onZoom={zoom} onFit={fit} />}
        {!caption && <a className="chat-image-control" href={file.url} download={origin ? `${file.name.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.webp` : file.name} data-tip aria-label="Tải ảnh xuống"><ViewerIcon name="download" /></a>}
        <button type="button" className="chat-image-control" data-tip aria-label="Đóng ảnh" onClick={onClose}><ViewerIcon name="close" /></button>
      </div>
    </header>
    <div ref={stageRef} className={`chat-image-stage${ready ? ' ready' : ''}`} onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={event => { pointers.current.delete(event.pointerId); }}
      onClick={event => { if (event.target === event.currentTarget && press.current?.background && !press.current.moved) onClose(); }}
      onDoubleClick={event => { event.preventDefault(); if (!ready) return; if (view.scale > fitImageScale(imageSize.current, viewportSize.current) + 0.01) fit(); else zoom(1, pointAt(event.clientX, event.clientY)); }}>
      <div ref={stripRef} className="chat-image-strip">
        {shown.map(at => {
          const size = loaded.get(at), current = at === index;
          const fitted = current ? view : boundImageView(INITIAL_IMAGE_VIEW, size ?? EMPTY_SIZE, viewportSize.current);
          return <div key={`${at}-${retry}`} className="chat-image-slide" aria-hidden={current ? undefined : true}
            style={current ? undefined : { transform: `translateX(calc(${(at - index) * 100}% + ${(at - index) * GAP}px))` }}>
            <img src={images[at].url} alt={current ? images[at].name : ''} draggable={false} className="chat-image-original"
              style={{ visibility: size ? 'visible' : 'hidden', width: size?.width || undefined, height: size?.height || undefined,
                borderRadius: caption ? 6 / fitted.scale : undefined,
                transform: `translate3d(calc(-50% + ${fitted.x}px), calc(-50% + ${fitted.y}px), 0) scale(${fitted.scale})` }}
              onLoad={event => {
                const natural = { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight };
                setLoaded(old => new Map(old).set(at, natural));
                if (!current) return;
                imageSize.current = natural;
                applyView(boundImageView(viewRef.current, imageSize.current, viewportSize.current));
              }} onError={() => { if (current) imageSize.current = EMPTY_SIZE; setLoaded(old => new Map(old).set(at, null)); }} />
          </div>;
        })}
      </div>
      {!ready && <div className="chat-image-status" role="status">{failed ? <>Không tải được ảnh.<button type="button" onClick={() => { setLoaded(new Map()); setRetry(value => value + 1); }}>Thử lại</button></> : 'Đang tải ảnh…'}</div>}
    </div>
    {caption ? <footer className="chat-image-caption">
      <a href={caption.href} {...NEW_TAB} title="Mở ảnh gốc">{caption.label}<ViewerIcon name="open" /></a>
      <p>{file.name === caption.label ? '' : file.name}</p>
      {pager && <div className="chat-image-pager">{pager}</div>}
    </footer> : pager}
  </dialog>;
}
