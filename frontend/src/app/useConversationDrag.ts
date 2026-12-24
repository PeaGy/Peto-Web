import { useEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react';
import type { Conversation } from '../shared/api/api';

export type DropZone = 'pinned' | 'recent';
export interface ConversationDrag { item: Conversation; title: string; left: number; top: number; width: number; over: boolean; target: DropZone }

/** Chuột đi quá chừng này mới tính là kéo, để cú bấm hơi run vẫn mở cuộc trò chuyện. */
const SLOP = 6;
/** Đưa hàng tới sát mép trên hay dưới của danh sách thì danh sách tự cuộn. */
const EDGE = 36;

/**
 * Kéo một cuộc trò chuyện bằng chuột sang nhóm Đã ghim để ghim, hay kéo ngược về Gần đây để bỏ ghim, như Claude (chủ web
 * gửi video ngày 25/12/2026). Màn hình cảm ứng không kéo: ở đó nhấn giữ mở menu, trong menu cũng có Ghim.
 */
export function useConversationDrag(find: (id: string) => Conversation | undefined, onDrop: (item: Conversation, pinned: boolean) => void) {
  const [drag, setDrag] = useState<ConversationDrag | null>(null);
  const stop = useRef<(() => void) | null>(null);
  /** Vừa kéo xong: cú nhả chuột không được mở cuộc trò chuyện. */
  const dragged = useRef(false);
  const latest = useRef({ find, onDrop });
  latest.current = { find, onDrop };
  useEffect(() => () => stop.current?.(), []);

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    dragged.current = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || stop.current) return;
    const row = (event.target as Element).closest<HTMLElement>('[data-conv]');
    if (!row || (event.target as Element).closest('.conv-hover-actions')) return;
    const item = latest.current.find(row.dataset.conv!);
    if (!item) return;
    const root = event.currentTarget, scroller = root.closest<HTMLElement>('.sidebar-scroll');
    const box = row.getBoundingClientRect(), grab = { x: event.clientX - box.left, y: event.clientY - box.top };
    const origin = { x: event.clientX, y: event.clientY };
    const target: DropZone = item.pinned ? 'recent' : 'pinned';
    let point = origin, active = false, over = false, frame = 0;

    const inZone = () => {
      const zone = root.querySelector(`[data-drop="${target}"]`)?.getBoundingClientRect();
      const frameBox = scroller?.getBoundingClientRect();
      return Boolean(zone && point.y >= zone.top - 4 && point.y <= zone.bottom + 4 && (!frameBox || point.x <= frameBox.right + 40));
    };
    const paint = () => {
      over = inZone();
      setDrag({ item, title: item.title || 'Chưa có tiêu đề', left: point.x - grab.x, top: point.y - grab.y, width: box.width, over, target });
    };
    const scroll = () => {
      if (scroller) {
        const edge = scroller.getBoundingClientRect();
        const step = point.y < edge.top + EDGE ? -8 : point.y > edge.bottom - EDGE ? 8 : 0;
        if (step) scroller.scrollTop += step;
      }
      // Danh sách vừa cuộn, hay nhóm Đã ghim vừa hiện ra dưới con trỏ đang đứng yên.
      if (inZone() !== over) paint();
      frame = requestAnimationFrame(scroll);
    };
    const move = (next: globalThis.PointerEvent) => {
      point = { x: next.clientX, y: next.clientY };
      if (!active) {
        if (Math.hypot(point.x - origin.x, point.y - origin.y) < SLOP) return;
        active = dragged.current = true;
        document.documentElement.classList.add('conversation-dragging');
        frame = requestAnimationFrame(scroll);
      }
      paint();
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', key, true);
      cancelAnimationFrame(frame);
      document.documentElement.classList.remove('conversation-dragging');
      stop.current = null;
      setDrag(null);
    };
    const up = () => { const drop = active && over; finish(); if (drop) latest.current.onDrop(item, target === 'pinned'); };
    const key = (next: KeyboardEvent) => { if (active && next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); finish(); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
    window.addEventListener('keydown', key, true);
    stop.current = finish;
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    // Bấm bằng bàn phím có detail = 0, không phải cú nhả chuột.
    if (!dragged.current || !event.detail) return;
    dragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  }
  return { drag, handlers: { onPointerDown, onClickCapture } };
}
