import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { GitHubIcon } from '../../shared/ui/GitHubIcon';
import { GlobeIcon } from './WebSources';
import type { WorkLog, WorkStep } from '../../shared/api/api';
import { normalizeWeb, type WebActivity } from './sourceActivity';
import WorkIndicator, { tetrisMode } from './indicator/WorkIndicator';

// Khối suy nghĩ + làm việc kiểu Claude (chủ dự án chọn ngày 24/12/2026 từ ba mẫu chạy được; trước đó là Dòng thời gian mở
// sẵn, 5/10/2026). Đang chạy: một dòng nói Peto đang nghĩ hay làm gì, có đồng hồ và chỉ báo. Xong: dòng đó giữ ý cuối. Bấm
// một lần là thấy cả khung: các ý suy nghĩ, từng việc đã làm, kết quả và lỗi. Lượt hỏng mà chưa có chữ thì khung mở sẵn.

/** "2:41": đồng hồ khi đang chạy. */
export const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** "3 phút 18 giây": thời gian đã xong. */
export function duration(ms: number) {
  const whole = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(whole / 60), rest = whole % 60;
  return minutes ? (rest ? `${minutes} phút ${rest} giây` : `${minutes} phút`) : `${rest} giây`;
}

/** Ngày của cuộc trò chuyện cũ trong bước tìm: "12/10", thêm năm nếu khác năm nay. */
export function chatDate(seconds: number, now = new Date()) {
  const date = new Date(seconds * 1000);
  const day = `${date.getDate()}/${date.getMonth() + 1}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day}/${date.getFullYear()}`;
}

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

const svg = (path: ReactNode) => <svg className="work-glyph" viewBox="0 0 24 24" width="14" height="14" fill="none"
  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
const ICONS = {
  read: svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>),
  compose: svg(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m14 6 4 4" /></>),
  tool: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16" /></>),
  lookup: svg(<><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></>),
  // Đọc trang từ link người dùng gửi (Claude web_fetch): biểu tượng mắt xích, khác quả cầu của tra web.
  page: svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  // Peto chạy mã trong sandbox của dịch vụ AI (xAI): dấu nhắc dòng lệnh.
  code: svg(<><path d="m5 7 5 5-5 5" /><path d="M12 18h7" /></>),
  // Tìm trong cuộc trò chuyện cũ: đồng hồ có mũi tên quay lại.
  chats: svg(<><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" /><path d="M4 4v4.5h4.5M12 8v4l2.5 2" /></>),
  done: svg(<path d="m5 12 4.5 4.5L19 7" />),
  failed: svg(<path d="M6 6l12 12M18 6 6 18" />),
  wait: svg(<><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></>),
};

function icon(step: WorkStep) {
  if (step.kind === 'github') return <GitHubIcon size={14} />;
  if (step.kind === 'search') return <GlobeIcon />;
  if (step.kind === 'tool' && (step.state === 'done' || step.state === 'failed')) return ICONS[step.state];
  if (step.kind === 'code' && step.state === 'failed') return ICONS.failed;
  return ICONS[step.kind as keyof typeof ICONS] ?? ICONS.wait;
}

export interface Thought { title: string; detail: string }

/**
 * Chữ suy nghĩ → từng ý một dòng. Ba dịch vụ gửi ba kiểu: Claude gửi sẵn mỗi dòng một câu ngắn; GPT gửi đề mục "**…**" rồi
 * đoạn giải thích; Grok gửi các đoạn, câu đầu nói đang làm gì (đo 30 ngày: câu đầu khoảng 60 chữ cái). Phần còn lại của đoạn
 * nằm ở ``detail``, bấm vào ý mới hiện. ``writing``: ý cuối chưa viết xong câu đầu thì chưa tính, để dòng chữ không nhảy.
 */
export function thoughts(summary: string | undefined, writing = false): Thought[] {
  const list: Thought[] = [];
  const text = summary ?? '';
  const headed = /\*\*[^*\n]+\*\*/.test(text);
  const lines = text.split('\n');
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const open = writing && index === lines.length - 1;
    const heading = /^\*\*([^*\n]+)\*\*\s*(.*)$/.exec(line);
    if (heading) { list.push({ title: heading[1].trim(), detail: heading[2] }); return; }
    if (headed && list.length) {
      const last = list[list.length - 1];
      last.detail += (last.detail ? '\n' : '') + line.replace(/\*\*/g, '');
      return;
    }
    const plain = line.replace(/\*\*/g, '').replace(/^[-•]\s+/, '');
    const found = /^(.*?[.!?…])\s+(.*)$/.exec(plain);
    const sentence = found && !/\b(?:vs|e\.g|i\.e|tp|v\.v)\.$/i.test(found[1]) ? found : null;
    if (!sentence && open && !/[.!?…]$/.test(plain)) return;
    list.push(sentence ? { title: sentence[1], detail: sentence[2] } : { title: plain, detail: '' });
  });
  return list;
}

/** Một ý làm dòng đầu của khối: bỏ dấu chấm cuối; lượt đã xong thì bỏ cả "Đang" ("Đang so bảng." → "So bảng"). */
export function headline(title: string, live: boolean) {
  const text = title.replace(/[.:…]+$/, '').trim();
  if (live) return text;
  const rest = text.replace(/^Đang\s+/i, '');
  return rest === text || !rest ? text : rest.charAt(0).toLocaleUpperCase('vi') + rest.slice(1);
}

const stoppedLabel = (label: string) => `Đã dừng khi ${label.replace(/^Đang /, 'đang ').replace(/…$/, '')}`;

/** Bước không có gì để xem khi thiếu chữ suy nghĩ. */
const QUIET = new Set<WorkStep['kind']>(['think', 'wait']);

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

/** Dòng đầu khi đã nghĩ và làm xong (kể cả lúc đang viết câu trả lời): ý cuối, không có chữ suy nghĩ thì việc cuối. */
function doneTitle(steps: WorkStep[]) {
  const thought = steps.flatMap(step => step.kind === 'think' ? thoughts(step.summary) : []).at(-1);
  if (thought) return headline(thought.title, false);
  return steps.filter(step => !QUIET.has(step.kind) && step.kind !== 'note' && step.state !== 'failed').at(-1)?.label;
}

/** "Đã suy nghĩ 5 giây, làm trong 7 giây": dòng đầu trong khung. */
function summaryLine(work: WorkLog, live: boolean, elapsed: number) {
  if (live) return 'Đang làm';
  const thinking = work.steps.reduce((sum, step) => step.kind === 'think' ? sum + (step.end ?? step.start) - step.start : sum, 0);
  const total = `${work.complete === false ? 'dừng sau' : 'làm trong'} ${duration(work.ms || elapsed)}`;
  return thinking >= 1000 ? `Đã suy nghĩ ${duration(thinking)}, ${total}` : `Đã ${total}`;
}

/** Một ý suy nghĩ: một câu; còn chữ giải thích thì bấm vào câu để xem. */
function ThoughtLine({ thought }: { thought: Thought }) {
  const [open, setOpen] = useState(false);
  if (!thought.detail) return <li className="work-line">{thought.title}</li>;
  return <li className="work-line">
    <button type="button" className="work-line-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {thought.title}<Chevron open={open} />
    </button>
    {open && <p className="work-thought">{thought.detail}</p>}
  </li>;
}

const LONG_STEP_MS = 5000;

function Step({ step, elapsed }: { step: WorkStep; elapsed: number }) {
  if (step.kind === 'note') return <li className="work-note">{step.label}</li>;
  const live = step.state === 'live';
  if (step.kind === 'think') return <>
    {thoughts(step.summary, live).map((thought, index) => <ThoughtLine key={index} thought={thought} />)}
    {step.state === 'stopped' && <li className="work-line stopped">{stoppedLabel(step.label)}</li>}
  </>;
  const ms = live ? elapsed - step.start : (step.end ?? step.start) - step.start;
  // Đồng hồ chung đã ở dòng đầu: bước nào lâu mới ghi thời gian riêng.
  const time = ms < LONG_STEP_MS ? '' : live ? clock(ms) : duration(ms);
  const sources = step.kind === 'search' && step.detail && !live;
  const label = step.state === 'stopped' ? stoppedLabel(step.label) : sources ? `${step.label} · ${step.detail}` : step.label;
  const head = <>
    <span className="work-icon">{icon(step)}</span>
    <span className={live ? 'work-label work-shimmer' : 'work-label'}>{label}</span>
    {time && <span className="work-time">{time}</span>}
  </>;
  return <li className={`work-item ${step.state}`}>
    <div className="work-row">{head}</div>
    {step.detail && !sources && <p className="work-sub">{step.detail}</p>}
    {step.kind === 'chats' && step.chats?.length ? <ul className="work-chats" aria-label="Cuộc trò chuyện cũ đã tìm thấy">
      {step.chats.map(chat => <li key={chat.id}>
        <Link to={`/chat/${encodeURIComponent(chat.id)}`}><span className="work-chat-title">{chat.title}</span>
          {chat.at ? <span className="work-chat-date">{chatDate(chat.at)}</span> : null}</Link>
      </li>)}
    </ul> : null}
    {step.problems?.length ? (step.kind === 'github'
      ? <details className="work-more"><summary>Xem mục chưa đọc được</summary><ul>{step.problems.map(item => <li key={item}>{item}</li>)}</ul></details>
      : <ul className="work-problems">{step.problems.map(item => <li key={item}>{item}</li>)}</ul>) : null}
    {step.kind === 'code' && (step.code || step.output) ? <details className="work-more work-code">
      <summary>Xem mã và kết quả</summary>
      {/* Vùng cuộn được nên nhận Tab, như khối code và bảng trong câu trả lời. */}
      {step.code && <pre tabIndex={0} aria-label="Mã đã chạy"><code>{step.code}</code></pre>}
      <p className="work-code-label">Kết quả</p>
      <pre tabIndex={0} aria-label="Kết quả in ra"><code>{step.output || '(không in gì)'}</code></pre>
    </details> : null}
  </li>;
}

function Chevron({ open }: { open: boolean }) {
  return <svg className={`work-chevron${open ? ' open' : ''}`} viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
    <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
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
    {open && <div className="work-box"><ol className="work-timeline">
      <li className="work-line work-total">{summaryLine(work, live, elapsed)}</li>
      {steps.map(step => <Step key={step.id} step={step} elapsed={elapsed} />)}
    </ol></div>}
  </div>;
}
