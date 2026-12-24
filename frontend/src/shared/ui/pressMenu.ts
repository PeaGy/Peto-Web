import type { MouseEvent, PointerEvent } from 'react';

/**
 * Nhấn giữ một hàng trên màn hình cảm ứng, hay bấm chuột phải trên máy tính, để mở menu của hàng đó (chủ web hỏi ngày
 * 25/12/2026). Nút ⋯ vẫn còn cho bàn phím và cho ai không biết cách nhấn giữ. Hẹn giờ thay vì chờ sự kiện `contextmenu`
 * vì Safari trên iPhone không gửi nó. Mỗi lúc chỉ một ngón tay được tính, nên trạng thái để chung ở đây.
 */
const HOLD_MS = 450;
/** Ngón tay xê dịch quá chừng này là đang cuộn, không phải nhấn giữ. */
const SLOP = 10;
let timer = 0;
let start = { x: 0, y: 0 };
/** Cú chạm này đã mở menu rồi: không mở lần nữa. */
let held = false;

const cancel = () => window.clearTimeout(timer);

/**
 * Nhấc ngón tay sau khi nhấn giữ, trình duyệt vẫn gửi một cú bấm vào thứ đang nằm dưới ngón tay: hàng vừa giữ, nền tối của
 * menu (menu tắt ngay), hoặc một mục trong menu (Xóa chẳng hạn). Nên chặn cú bấm đó ở mọi nơi, tới lần chạm kế tiếp. Bấm bằng
 * bàn phím có detail = 0 thì vẫn cho qua.
 */
function ignoreNextClick() {
  const done = () => {
    window.removeEventListener('click', stop, true);
    window.removeEventListener('pointerdown', done, true);
  };
  const stop = (event: globalThis.MouseEvent) => {
    if (!event.detail) return;
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('pointerdown', done, true);
}

export function pressMenu(open: (rect: DOMRect) => void) {
  const show = (row: Element, x: number) => {
    const box = row.getBoundingClientRect();
    open(new DOMRect(x, box.top, 0, box.height));
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      cancel();
      held = false;
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      const row = event.currentTarget;
      start = { x: event.clientX, y: event.clientY };
      timer = window.setTimeout(() => {
        if (!row.isConnected) return;
        held = true;
        ignoreNextClick();
        navigator.vibrate?.(10);
        show(row, start.x);
      }, HOLD_MS);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP) cancel();
    },
    onPointerUp: cancel,
    // Danh sách bắt đầu cuộn thì trình duyệt tự gửi pointercancel.
    onPointerCancel: cancel,
    onContextMenu(event: MouseEvent<HTMLElement>) {
      event.preventDefault();
      cancel();
      if (held) return;
      // Android gửi contextmenu trước khi hết giờ hẹn thì mở luôn, và nhớ để không mở hai lần.
      held = (event.nativeEvent as globalThis.PointerEvent).pointerType === 'touch';
      if (held) ignoreNextClick();
      show(event.currentTarget, event.clientX);
    },
  };
}
