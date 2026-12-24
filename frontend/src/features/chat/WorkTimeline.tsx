import { useEffect, useMemo, useState } from 'react';
import type { WorkLog, WorkStep } from '../../shared/api/api';
import { normalizeWeb, type WebActivity } from './sourceActivity';
import WorkIndicator, { tetrisMode } from './indicator/WorkIndicator';
import { Chevron, WorkRow } from './WorkRows';
import { assignCalls, clock, duration, headline, QUIET, thoughts, toolSummary } from './workText';

// Khối suy nghĩ + làm việc kiểu Claude (chủ dự án chọn ngày 24/12/2026 từ ba mẫu chạy được; trước đó là Dòng thời gian mở
// sẵn, 5/10/2026). Đang chạy: một dòng nói Peto đang nghĩ hay làm gì, có đồng hồ và chỉ báo. Xong: dòng đó giữ ý cuối. Bấm
// một lần là thấy cả khung, mỗi việc một hàng (WorkRows.tsx). Lượt có dùng công cụ thì dòng đầu kể các việc đã làm. Lượt hỏng
// mà chưa có chữ thì khung và lý do lỗi mở sẵn.

/** "Đang tìm trên web…" → "Đã tìm trên web", như máy chủ làm khi một bước xong. */
const doneLabel = (label: string) => label.replace(/…$/, '').replace(/^Đang /, 'Đã ');

/** Không nhận được bản chốt từ máy chủ (mất kết nối, bấm Dừng): tự đóng các bước còn dở theo đồng hồ trình duyệt. */
export function closeWork(work: WorkLog | undefined, complete: boolean, ms: number): WorkLog | undefined {
  if (!work) return work;
  const steps = work.steps.filter(step => step.kind !== 'wait').map(step => step.state !== 'live' ? step : complete
    ? { ...step, state: 'done' as const, end: Math.max(step.start, ms), label: doneLabel(step.label) }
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

/** Dòng đầu lúc đang chạy: ý đang nghĩ, hoặc việc đang làm kèm từ khóa đang tìm. */
function liveTitle(steps: WorkStep[], web: WebActivity | undefined) {
  const step = steps.filter(item => item.state === 'live' && item.kind !== 'note').at(-1);
  if (!step) return doneTitle(steps) ?? (steps.length ? 'Đang trả lời' : 'Đang làm');
  if (step.kind === 'think') {
    const thought = thoughts(step.summary, true).at(-1);
    if (thought) return headline(thought.title, true);
    const before = steps.slice(0, steps.indexOf(step)).filter(item => item.kind !== 'think' && item.kind !== 'note').at(-1);
    return before?.kind === 'search' && before.state === 'done' && before.detail ? `Đang đọc ${before.detail}` : 'Đang suy nghĩ';
  }
  const query = step.kind === 'search' ? web?.calls.filter(call => call.state === 'live' && call.queries.length).at(-1)?.queries[0] : '';
  return step.label.replace(/…$/, '') + (query ? `: ${query}` : '');
}

/** Dòng đầu khi đã nghĩ và làm xong (kể cả lúc đang viết câu trả lời): các việc đã làm; không dùng công cụ thì ý cuối. */
function doneTitle(steps: WorkStep[]) {
  const tools = toolSummary(steps);
  if (tools) return tools;
  // Có thử mà không việc nào xong: nói thẳng là hỏng, đừng để ý suy nghĩ che mất.
  const failed = steps.filter(step => step.state === 'failed').at(-1);
  if (failed) return failed.label;
  const thought = steps.flatMap(step => step.kind === 'think' ? thoughts(step.summary) : []).at(-1);
  if (thought) return headline(thought.title, false);
  return steps.filter(step => !QUIET.has(step.kind) && step.kind !== 'note').at(-1)?.label;
}

/** "Đã suy nghĩ 5 giây, làm trong 7 giây": dòng cuối trong khung, khi đã xong. */
function summaryLine(work: WorkLog) {
  const thinking = work.steps.reduce((sum, step) => step.kind === 'think' ? sum + (step.end ?? step.start) - step.start : sum, 0);
  const total = `${work.complete === false ? 'dừng sau' : 'làm trong'} ${duration(work.ms)}`;
  return thinking >= 1000 ? `Đã suy nghĩ ${duration(thinking)}, ${total}` : `Đã ${total}`;
}

function WorkBox({ work, live, elapsed, showProblems }: { work: WorkLog; live: boolean; elapsed: number; showProblems: boolean }) {
  const web = useMemo(() => normalizeWeb(work.web), [work.web]);
  const lookups = useMemo(() => assignCalls(work.steps, web), [work.steps, web]);
  return <div className="work-box"><ol className="work-timeline">
    {work.steps.map(step => <WorkRow key={step.id} step={step} elapsed={elapsed} lookup={lookups.get(step.id)} showProblems={showProblems} />)}
    {!live && <li className="work-total">{summaryLine(work)}</li>}
  </ol></div>;
}

export default function WorkTimeline({ work, live, startedAt, answering }: {
  work: WorkLog; live: boolean; startedAt?: number; answering: boolean;
}) {
  const elapsed = useElapsed(live, startedAt);
  const stopped = !live && work.complete === false;
  const [choice, setChoice] = useState<boolean | null>(null);
  // Xong lượt thì thu lại như mặc định, kể cả khi người dùng đã mở khối lúc đang chạy.
  useEffect(() => { if (!live) setChoice(null); }, [live]);
  const open = choice ?? (stopped && !answering);
  const steps = work.steps;
  const label = live ? liveTitle(steps, work.web) : stopped ? `Đã dừng sau ${duration(work.ms)}` : doneTitle(steps) ?? `Đã làm trong ${duration(work.ms)}`;
  const title = <>
    {/* key: chữ đổi thì dòng mới hiện dần vào, thay vì đổi cái rụp. */}
    <span key={label} className={`work-title${live && !answering ? ' work-shimmer' : ''}${stopped ? ' work-stopped' : ''}`}>{label}</span>
    {live && <span className="work-clock" aria-hidden="true">{clock(elapsed)}</span>}
  </>;
  // Lượt còn chạy: hình động theo Cài đặt → Giao diện đứng đầu dòng (27/11/2026).
  const current = steps.filter(step => step.state === 'live' && step.kind !== 'note').at(-1);
  const indicator = live ? <WorkIndicator mode={tetrisMode(current?.kind, answering)} /> : null;
  // Không có gì để xem thêm (model không gửi chữ suy nghĩ và không dùng công cụ): dòng chữ thường, không bấm được.
  const empty = steps.every(step => QUIET.has(step.kind) && step.state !== 'stopped' && !thoughts(step.summary, live).length);
  if (empty) return <div className="work-log"><div className="work-head static">{indicator}{title}</div></div>;
  return <div className="work-log">
    <button type="button" className="work-head" aria-expanded={open} onClick={() => setChoice(!open)}>
      {indicator}{title}<Chevron open={open} />
    </button>
    {open && <WorkBox work={work} live={live} elapsed={elapsed} showProblems={stopped && !answering} />}
  </div>;
}
