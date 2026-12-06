import { useEffect, useState } from 'react';
import { researchAction, type ResearchAction, type ResearchState, type ResearchStep } from '../../shared/api/api';
import './researchCard.css';

/** Giây còn lại tới ``deadline`` và giây đã chạy, theo đồng hồ trình duyệt; chỉ chạy khi thẻ còn sống. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now() / 1000);
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export function researchDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  return minutes ? `${minutes} phút ${total % 60} giây` : `${total} giây`;
}

function Countdown({ left, total }: { left: number; total: number }) {
  const length = 2 * Math.PI * 8.5;
  return <span className="research-ring" aria-hidden="true">
    <svg width="20" height="20" viewBox="0 0 20 20">
      <circle cx="10" cy="10" r="8.5" className="research-ring-track" />
      <circle cx="10" cy="10" r="8.5" className="research-ring-left" strokeDasharray={length}
        strokeDashoffset={length * (1 - Math.min(1, left / Math.max(1, total)))} />
    </svg>{left}
  </span>;
}

function Steps({ steps }: { steps: ResearchStep[] }) {
  return <ol className="research-steps">{steps.map((step, index) => (
    <li key={index} className={`${step.status}${step.added ? ' added' : ''}`}>
      <span className="research-dot" aria-hidden="true">{step.status === 'done' ? '✓' : step.status === 'failed' ? '!' : ''}</span>
      <span>
        {step.deep && <span className="research-deep">Đào sâu: </span>}{step.text}
        {step.status === 'done' && step.sources ? <small> · {step.sources} nguồn</small> : null}
        {step.status === 'failed' ? <small> · chưa tra được</small> : null}
        <span className="research-sr">{step.status === 'done' ? ' (xong)' : step.status === 'live' ? ' (đang làm)' : ''}</span>
      </span>
    </li>
  ))}</ol>;
}

/**
 * Thẻ Nghiên cứu sâu trong câu trả lời (5/12/2026, chủ web chọn mẫu "Duyệt kế hoạch" giống Deep research của ChatGPT).
 * Lập kế hoạch → chờ duyệt (Sửa / Hủy / Bắt đầu, tự bắt đầu khi hết giờ) → tiến độ trong thẻ (Dừng để viết bản ngắn)
 * → xong thì gọn lại một dòng, bấm mở lại kế hoạch. Báo cáo là chữ của câu trả lời ngay dưới thẻ.
 */
export default function ResearchCard({ research, live }: { research: ResearchState; live: boolean }) {
  const { phase } = research;
  const running = live && phase !== 'done' && phase !== 'cancelled';
  const now = useNow(running);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // Kế hoạch mới (sau khi sửa) hay lượt đã sang giai đoạn khác: đóng ô sửa.
  useEffect(() => { if (phase !== 'awaiting') setEditing(false); }, [phase]);

  async function send(action: ResearchAction, text = '') {
    if (!research.request_id || busy) return;
    setBusy(true);
    setError(null);
    try {
      await researchAction(research.request_id, action, text);
      if (action === 'revise') { setEditing(false); setFeedback(''); }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Chưa gửi được lệnh cho lượt nghiên cứu.');
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'cancelled') return null;
  if (phase === 'planning') {
    return <p className="research-status" aria-live="polite"><span className="research-shimmer">Đang tìm hiểu câu hỏi và lập kế hoạch nghiên cứu…</span></p>;
  }
  const elapsed = research.started_at ? (research.finished_at ?? now) - research.started_at : 0;
  if (phase === 'done' || !live) {
    // Xong, hay lượt bị ngắt giữa chừng (tải lại trang khi máy chủ đã khởi động lại): gọn một dòng, mở lại được kế hoạch.
    const summary = phase === 'done'
      ? `Đã nghiên cứu xong trong ${researchDuration(elapsed)} · ${research.sources} nguồn · ${research.searches} lần tìm${research.partial ? ' · đã dừng giữa chừng' : ''}`
      : 'Lượt nghiên cứu đã dừng giữa chừng';
    return <div className="research-done">
      <button type="button" className="research-summary" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {summary}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      </button>
      {open && <div className="research-card"><h3>{research.title}</h3><Steps steps={research.steps} /></div>}
    </div>;
  }

  // Giờ lúc vẽ chứ không lấy mốc của đồng hồ: thẻ có từ lúc lập kế hoạch, mốc đó có thể cũ tới một giây (hiện "61").
  const left = research.deadline ? Math.min(60, Math.max(0, Math.ceil(research.deadline - Date.now() / 1000))) : 0;
  const searched = research.steps.filter(step => step.status === 'done' || step.status === 'failed').length;
  const progress = phase === 'writing' ? 0.9 : Math.min(0.85, searched / Math.max(1, research.steps.length));
  return <div className="research-card" role="group" aria-label="Kế hoạch nghiên cứu">
    <h3>{research.title}</h3>
    <Steps steps={research.steps} />
    {phase === 'awaiting' && (editing ? <form className="research-edit" onSubmit={(event) => { event.preventDefault(); void send('revise', feedback); }}>
      <textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} maxLength={500} autoFocus
        aria-label="Bạn muốn đổi gì trong kế hoạch?" placeholder="Bạn muốn đổi gì trong kế hoạch? Ví dụ: so với Honda City" />
      <div className="research-actions">
        <span className="research-spacer" />
        <button type="button" className="research-button" onClick={() => setEditing(false)}>Thôi</button>
        <button type="submit" className="research-button primary" disabled={busy || !feedback.trim()}>Cập nhật kế hoạch</button>
      </div>
    </form> : <div className="research-actions">
      {research.can_revise && <button type="button" className="research-button" disabled={busy} onClick={() => setEditing(true)}>Sửa</button>}
      <span className="research-spacer" />
      <button type="button" className="research-button" disabled={busy} onClick={() => void send('cancel')}>Hủy</button>
      <button type="button" className="research-button primary" disabled={busy} onClick={() => void send('start')}
        aria-label={`Bắt đầu nghiên cứu, tự bắt đầu sau ${left} giây`}>
        Bắt đầu <Countdown left={left} total={60} />
      </button>
    </div>)}
    {phase === 'revising' && <p className="research-status" aria-live="polite"><span className="research-shimmer">Đang sửa kế hoạch…</span></p>}
    {(phase === 'searching' || phase === 'writing') && <div className="research-progress">
      <div className="research-progress-top" aria-live="polite">
        <span className="research-shimmer">{phase === 'writing' ? 'Đang viết báo cáo…' : 'Đang nghiên cứu…'}</span>
        <span>{research.sources} nguồn · {researchDuration(elapsed)}</span>
      </div>
      <div className="research-progress-row">
        <div className="research-track" role="progressbar" aria-label="Tiến độ nghiên cứu" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${Math.max(3, progress * 100)}%` }} /></div>
        {phase === 'searching' && <button type="button" className="research-stop" aria-label="Dừng nghiên cứu và viết bản ngắn"
          disabled={busy} onClick={() => void send('stop')}><i /></button>}
      </div>
    </div>}
    {error && <p className="research-error" role="alert">{error}</p>}
  </div>;
}
