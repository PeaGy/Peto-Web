import { useEffect, useMemo, useState } from 'react';
import type { WorkLog, WorkStep } from '../../shared/api/api';
import { normalizeWeb } from './sourceActivity';
import WorkIndicator, { tetrisMode } from './indicator/WorkIndicator';
import { Chevron, WorkRow } from './WorkRows';
import { assignCalls, duration, failedLabel, isTask, QUIET, thoughts } from './workText';

// Khối suy nghĩ + làm việc, dáng của Grok (chủ dự án chọn ngày 24/12/2026 sau khi quay thử grok.com; trước đó cùng ngày là
// một dòng kiểu Claude, dòng đầu hay dài vì mang ý suy nghĩ của Grok):
// - Mới nghĩ: một hàng ngắn có chỉ báo.
// - Bắt đầu làm việc: "Đang làm · 5 giây", vạch ngang, các việc xếp dần ở dưới, mở sẵn.
// - Xong: gập lại còn "Đã suy nghĩ 7 giây", bấm để mở. Không có gì để xem thì không hiện gì.
// Lượt dừng mà chưa có chữ thì các hàng và lý do lỗi mở sẵn.

/** "Đang tìm trên web…" → "Đã tìm trên web", như máy chủ làm khi một bước xong. */
const pastLabel = (label: string) => label.replace(/…$/, '').replace(/^Đang /, 'Đã ');

/** Không nhận được bản chốt từ máy chủ (mất kết nối, bấm Dừng): tự đóng các bước còn dở theo đồng hồ trình duyệt. */
export function closeWork(work: WorkLog | undefined, complete: boolean, ms: number): WorkLog | undefined {
  if (!work) return work;
  const steps = work.steps.filter(step => step.kind !== 'wait').map(step => step.state !== 'live' ? step : complete
    ? { ...step, state: 'done' as const, end: Math.max(step.start, ms), label: pastLabel(step.label) }
    : { ...step, state: 'stopped' as const, end: Math.max(step.start, ms) });
  const { web: rawWeb, ...rest } = work;
  const activity = normalizeWeb(rawWeb);
  const web = activity ? { ...activity, calls: activity.calls.map(call => call.state !== 'live' ? call
    : { ...call, state: complete ? 'done' as const : 'stopped' as const }) } : undefined;
  return { ...rest, ms, steps, complete, ...(web ? { web } : {}) };
}

/** Mili giây từ lúc gửi, cập nhật mỗi giây khi lượt còn chạy. */
function useElapsed(live: boolean, startedAt?: number) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!live) return;
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);
  return live && startedAt != null ? Math.max(0, now - startedAt) : 0;
}

/** Grok tìm nhiều lần liền nhau, giữa hai lần chỉ 0,1–0,4 giây: chờ chừng này rồi mới hiện hàng đang nghĩ, để hàng khỏi chớp. */
const SETTLE_MS = 700;

/** ``true`` khi ``key`` đứng yên đủ ``SETTLE_MS``. */
function useSettled(key: string) {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(key), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
  return settled === key;
}

/** Chữ khi Peto đang nghĩ mà chưa có ý nào ngắn: ngay sau lần tìm web thì là đang đọc nguồn. */
function thinkingLabel(steps: WorkStep[], step: WorkStep) {
  const at = steps.indexOf(step);
  const before = (at < 0 ? steps : steps.slice(0, at)).filter(item => item.kind !== 'note').at(-1);
  return before?.kind === 'search' && before.state === 'done' && before.detail ? `Đang đọc ${before.detail}` : 'Đang suy nghĩ';
}

/** Thời gian tới khi xong việc cuối, không tính lúc viết câu trả lời (như "Thought for 9s" của Grok). */
function doneLabel(work: WorkLog, stopped: boolean) {
  if (stopped) return `Đã dừng sau ${duration(work.ms)}`;
  const ms = Math.max(0, ...work.steps.map(step => step.end ?? step.start));
  return `${work.steps.some(step => step.kind === 'think') ? 'Đã suy nghĩ' : 'Đã làm trong'} ${duration(ms)}`;
}

export default function WorkTimeline({ work, live, startedAt, answering }: {
  work: WorkLog; live: boolean; startedAt?: number; answering: boolean;
}) {
  const elapsed = useElapsed(live, startedAt);
  const [choice, setChoice] = useState<boolean | null>(null);
  const web = useMemo(() => normalizeWeb(work.web), [work.web]);
  const lookups = useMemo(() => assignCalls(work.steps, web), [work.steps, web]);
  const { steps } = work;
  const busy = steps.filter(step => step.state === 'live' && step.kind !== 'note').at(-1);
  const tasks = steps.some(isTask);
  const settled = useSettled(steps.map(step => `${step.id}:${step.state}:${step.end ?? ''}`).join());

  // Còn chạy và còn gì để theo dõi: chỉ nghĩ mà đã bắt đầu trả lời thì coi như xong phần này.
  if (live && (tasks || busy || !answering)) {
    const last = steps.filter(step => step.kind !== 'note').at(-1);
    const justDone = last !== undefined && isTask(last);
    // Giữa hai bước chưa có bước nào chạy: Peto vẫn đang nghĩ. Vừa xong một việc thì việc đó giữ chỉ báo thêm một nhịp.
    const waiting: WorkStep | null = busy || answering || (justDone && !settled) ? null
      : { id: 'idle', kind: 'think', label: 'Đang suy nghĩ…', state: 'live', start: Math.max(0, ...steps.map(step => step.end ?? step.start)) };
    // Lần nghĩ đã xong tạm ẩn cho gọn; xong lượt mở khối ra thì có đủ.
    const shown = [...steps.filter(step => step.kind === 'note' || step.state === 'live' || isTask(step)), ...(waiting ? [waiting] : [])];
    const current = busy ?? waiting ?? (answering ? undefined : shown.filter(isTask).at(-1));
    return <div className="work-log">
      {tasks && <div className="work-head static">Đang làm · <span className="work-clock">{duration(elapsed)}</span></div>}
      <ol className={`work-timeline${tasks ? ' work-lined' : ''}`}>{shown.map(step => <WorkRow key={step.id} step={step} elapsed={elapsed}
        lookup={lookups.get(step.id)} showProblems={false} thinking={step === current ? thinkingLabel(steps, step) : undefined}
        indicator={step === current ? <WorkIndicator mode={tetrisMode(step.kind)} /> : undefined} />)}</ol>
    </div>;
  }

  if (steps.every(step => QUIET.has(step.kind) && step.state !== 'stopped' && !thoughts(step.summary).length)) return null;
  const stopped = !live && work.complete === false;
  const open = choice ?? (stopped && !answering);
  const failed = stopped ? '' : failedLabel(steps);
  return <div className="work-log">
    <button type="button" className="work-head" aria-expanded={open} onClick={() => setChoice(!open)}>
      <span className={stopped ? 'work-stopped' : undefined}>{doneLabel(work, stopped)}</span>
      {failed && <> <span className="work-tag">{failed}</span></>}
      <Chevron open={open} />
    </button>
    {open ? <ol className="work-timeline work-lined">{steps.map(step => <WorkRow key={step.id} step={step} elapsed={elapsed}
      lookup={lookups.get(step.id)} showProblems={stopped && !answering} />)}</ol> : <div className="work-lined" />}
  </div>;
}
