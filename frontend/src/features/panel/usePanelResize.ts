import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export const MIN_PANEL_WIDTH = 380;
export const MIN_CHAT_WIDTH = 360;
const STORAGE = { files: 'peto-panel-width', sources: 'peto-sources-width' };
/** Nguồn một mình thì khung hẹp để đọc cạnh câu trả lời; có tài liệu hay sơ đồ thì khung rộng. Mỗi loại nhớ một độ rộng. */
export type PanelWidthKind = keyof typeof STORAGE;

function read(kind: PanelWidthKind): number | null {
  try {
    const value = Number(localStorage.getItem(STORAGE[kind]));
    return Number.isFinite(value) && value >= MIN_PANEL_WIDTH ? value : null;
  } catch { return null; }
}

/** Kéo mép trái của khung bên phải. Trong lúc kéo chỉ đổi biến CSS nên khung bám sát tay, không vẽ lại nội dung; thả ra
 * mới ghi nhớ. CSS tự kẹp theo cửa sổ, nên thu nhỏ cửa sổ không làm mất độ rộng đã chọn. */
export function usePanelResize(kind: PanelWidthKind) {
  const [widths, setWidths] = useState(() => ({ files: read('files'), sources: read('sources') }));
  const [now, setNow] = useState<{ value: number; max: number } | null>(null);
  const drag = useRef<{ id: number; x: number; start: number; next: number; panel: HTMLElement } | null>(null);
  const width = widths[kind];

  function bounds(panel: HTMLElement) {
    return Math.max(MIN_PANEL_WIDTH, (panel.parentElement?.getBoundingClientRect().width ?? window.innerWidth) - MIN_CHAT_WIDTH);
  }
  function commit(value: number | null, panel: HTMLElement) {
    setWidths(old => ({ ...old, [kind]: value }));
    if (value === null) panel.style.removeProperty('--panel-width');
    setNow(value === null ? null : { value, max: bounds(panel) });
    try { if (value === null) localStorage.removeItem(STORAGE[kind]); else localStorage.setItem(STORAGE[kind], String(value)); } catch {}
  }
  function end(save: boolean) {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    document.documentElement.classList.remove('panel-resizing');
    active.panel.classList.remove('resizing');
    if (save && active.next !== active.start) commit(active.next, active.panel);
    else if (width === null) active.panel.style.removeProperty('--panel-width');
    else active.panel.style.setProperty('--panel-width', `${width}px`);
  }
  useEffect(() => () => document.documentElement.classList.remove('panel-resizing'), []);

  const panelOf = (event: { currentTarget: HTMLElement }) => event.currentTarget.parentElement!;
  const handleProps = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (drag.current || event.button !== 0) return;
      event.preventDefault();
      const panel = panelOf(event);
      const start = Math.round(panel.getBoundingClientRect().width);
      drag.current = { id: event.pointerId, x: event.clientX, start, next: start, panel };
      document.documentElement.classList.add('panel-resizing');
      panel.classList.add('resizing');
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const active = drag.current;
      if (!active || active.id !== event.pointerId) return;
      active.next = Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(bounds(active.panel), active.start + active.x - event.clientX)));
      active.panel.style.setProperty('--panel-width', `${active.next}px`);
    },
    onPointerUp: () => end(true),
    onLostPointerCapture: () => end(true),
    onPointerCancel: () => end(false),
    onDoubleClick: (event: { currentTarget: HTMLElement }) => commit(null, panelOf(event)),
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const panel = panelOf(event);
      const at = Math.round(panel.getBoundingClientRect().width), max = bounds(panel), step = event.shiftKey ? 60 : 20;
      // Mũi tên trái đẩy đường chia sang trái, tức khung rộng ra.
      const next = event.key === 'ArrowLeft' ? at + step : event.key === 'ArrowRight' ? at - step
        : event.key === 'Home' ? max : event.key === 'End' ? MIN_PANEL_WIDTH : null;
      if (next === null) return;
      event.preventDefault();
      commit(Math.max(MIN_PANEL_WIDTH, Math.min(max, next)), panel);
    },
    onFocus: (event: { currentTarget: HTMLElement }) => {
      const panel = panelOf(event);
      setNow({ value: Math.round(panel.getBoundingClientRect().width), max: bounds(panel) });
    },
  };
  return { width, now, handleProps };
}
