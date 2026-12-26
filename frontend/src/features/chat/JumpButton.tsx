import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../../shared/motion';
import { DOTS_LOOP, dotFrames } from './jumpDots';

/** Nút ẩn thì còn trong trang chừng này để mờ đi (jumpButton.css: 140ms). */
const LEAVE_MS = 160;
/** Đường kính chấm trong jumpButton.css. */
const DOT_PX = 4;

/**
 * Nút tròn đưa về tin mới nhất, hiện khi đang ở xa đáy (26/12/2026, chủ web chọn "Ba chấm" theo video claude.ai). Bình
 * thường là mũi tên; Peto còn đang trả lời (`busy`) thì là ba chấm hồng để biết bên dưới vẫn chạy, rê chuột hay đưa bàn
 * phím tới lại thành mũi tên. `onJump` nhận `byKeyboard` để App đặt lại điểm focus.
 */
export default function JumpButton({ show, busy, onJump }: { show: boolean; busy: boolean; onJump: (byKeyboard: boolean) => void }) {
  const [mounted, setMounted] = useState(show);
  const [pressed, setPressed] = useState(false);
  const dots = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const spinning = busy && show && mounted && !reduced;
  useEffect(() => {
    if (!spinning) return;
    const running = [...dots.current?.children ?? []].map((dot, index) =>
      dot.animate?.(dotFrames(index, DOT_PX), { duration: DOTS_LOOP, iterations: Infinity }));
    return () => running.forEach(motion => motion?.cancel());
  }, [spinning]);
  if (show && !mounted) setMounted(true);
  useEffect(() => {
    if (show) return;
    // Hẹn giờ thay vì chờ animationend: cửa sổ đang ẩn không phát sự kiện đó.
    const timer = window.setTimeout(() => { setMounted(false); setPressed(false); }, LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [show]);
  if (!show && !mounted) return null;
  return (
    <button type="button" className="jump-latest" aria-label="Tin mới nhất" data-tip data-busy={busy || undefined}
      data-leaving={!show || undefined} data-pressed={(!show && pressed) || undefined} inert={!show} aria-hidden={!show || undefined}
      onClick={event => { setPressed(true); onJump(event.detail === 0); }}>
      <span className="jump-arrow" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v16m-7-7 7 7 7-7" /></svg>
      </span>
      <span ref={dots} className="jump-dots" aria-hidden="true"><i /><i /><i /></span>
    </button>
  );
}
