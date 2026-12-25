import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { WorkStep } from '../../shared/api/api';
import { NEW_TAB } from '../../shared/ui/newTab';
import { GitHubIcon } from '../../shared/ui/GitHubIcon';
import { GlobeIcon, SourceIcon, sourceHost, sourceName } from './SourceIcon';
import type { DisplaySource } from './sourceActivity';
import { chatDate, clock, duration, rowText, shortThought, stoppedLabel, thoughts, type StepLookup, type Thought } from './workText';

// Từng hàng của khối "Đang làm" (24/12/2026): dáng của Grok (biểu tượng đầu hàng, không khung), chữ của Claude (việc chữ mờ,
// đối tượng chữ sáng); hàng nào có chi tiết thì có mũi tên, bấm cả hàng để mở.

const svg = (path: ReactNode) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
  strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
const ICONS: Partial<Record<WorkStep['kind'], ReactNode>> = {
  think: svg(<><path d="M9 18h6M10 21h4" /><path d="M8.5 15a6 6 0 1 1 7 0c-.6.5-.9 1.1-1 2h-5c-.1-.9-.4-1.5-1-2z" /></>),
  read: svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>),
  compose: svg(<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m14 6 4 4" /></>),
  tool: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16" /></>),
  lookup: svg(<><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></>),
  page: svg(<><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>),
  code: svg(<path d="m8 7-5 5 5 5M16 7l5 5-5 5" />),
  chats: svg(<><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" /><path d="M4 4v4.5h4.5M12 8v4l2.5 2" /></>),
  search: <GlobeIcon />,
  github: <GitHubIcon size={16} />,
};

export function Chevron({ open }: { open: boolean }) {
  return <svg className={`work-chevron${open ? ' open' : ''}`} viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
    <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

const LONG_STEP_MS = 5000;
const FIRST_RESULTS = 10;

function Row({ head, className = '', startOpen = false, children }: { head: ReactNode; className?: string; startOpen?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  if (!children) return <li className={`work-item ${className}`}><div className="work-row">{head}</div></li>;
  return <li className={`work-item ${className}`}>
    <button type="button" className="work-row work-row-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {head}<Chevron open={open} />
    </button>
    {open && <div className="work-body">{children}</div>}
  </li>;
}

function Results({ title, sources }: { title: string; sources: DisplaySource[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? sources : sources.slice(0, FIRST_RESULTS);
  return <section className="work-results">
    <p>{title}</p>
    <ul>{shown.map(source => <li key={source.url}>
      <a href={source.url} {...NEW_TAB} title={source.url}>
        <span className="work-result-icon" aria-hidden="true"><SourceIcon url={source.url} /></span>
        <span className="work-result-title">{sourceName(source)}</span>{' '}
        <span className="work-result-site">{sourceHost(source.url)}</span>
      </a>
    </li>)}</ul>
    {shown.length < sources.length && <button type="button" className="work-results-more" onClick={() => setAll(true)}>
      Xem thêm {sources.length - shown.length} nguồn</button>}
  </section>;
}

function lookupBody({ groups, others }: StepLookup) {
  const found = groups.filter(group => group.sources.length);
  const single = found.length === 1 && !others.length;
  return [
    ...found.map(({ call, sources }) => <Results key={call.id} sources={sources} title={single ? 'Kết quả'
      : call.queries[0] ?? (call.kind === 'page' ? 'Trang đã mở' : 'Kết quả')} />),
    ...(others.length ? [<Results key="others" sources={others} title={found.length ? 'Nguồn khác' : 'Kết quả'} />] : []),
  ];
}

/** Một ý trong hàng suy nghĩ: chỉ hiện câu đầu, bấm mới thấy đoạn giải thích (chủ web chọn "Gộp từng ý", 25/12/2026). */
function Idea({ thought }: { thought: Thought }) {
  const [open, setOpen] = useState(false);
  if (!thought.detail) return <p>{thought.title}</p>;
  return <div>
    <button type="button" className="work-idea" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span>{thought.title}</span><Chevron open={open} />
    </button>
    {open && <p className="work-thought">{thought.detail}</p>}
  </div>;
}

/** Suy nghĩ: ý ngắn mới nhất làm chữ của hàng, không có thì ``fallback``. Mở ra thấy tên các ý; chỉ có một ý thì hiện luôn. */
function Thinking({ list, live, fallback, icon, time }: {
  list: Thought[]; live: boolean; fallback: string; icon: ReactNode; time: string;
}) {
  const label = shortThought(list) || fallback;
  const single = list.length === 1 && label !== fallback;
  return <Row head={<>{icon}<Label live={live}>{label}</Label>{time && <> <span className="work-time">{time}</span></>}</>}>
    {!list.length || (single && !list[0].detail) ? undefined : <div className="work-thoughts">{list.length > 1 ? list.map((thought, index) => <Idea key={index} thought={thought} />) : <div>
      {!single && <p>{list[0].title}</p>}
      {list[0].detail && <p className="work-thought">{list[0].detail}</p>}
    </div>}</div>}
  </Row>;
}

/** key: chữ đang chạy đổi thì chữ mới hiện dần vào, thay vì đổi cái rụp. */
function Label({ live, children }: { live: boolean; children: string }) {
  return <span key={live ? children : 'xong'} className={`work-label${live ? ' work-title work-shimmer' : ''}`}>{children}</span>;
}

/** ``indicator``: hình động thay biểu tượng ở hàng đang chạy cuối cùng. ``thinking``: chữ khi chưa có ý nào ngắn. */
export function WorkRow({ step, elapsed, lookup, showProblems, indicator, thinking = 'Đang suy nghĩ' }: {
  step: WorkStep; elapsed: number; lookup?: StepLookup; showProblems: boolean; indicator?: ReactNode; thinking?: string;
}) {
  const live = step.state === 'live';
  const icon = <span className="work-icon" aria-hidden="true">{indicator ?? ICONS[step.kind]}</span>;
  const ms = live ? elapsed - step.start : (step.end ?? step.start) - step.start;
  // Đồng hồ chung đã ở dòng đầu: bước nào lâu mới ghi thời gian riêng.
  const time = ms < LONG_STEP_MS ? '' : live ? clock(ms) : duration(ms);
  if (step.kind === 'note') return <li className="work-item work-note">{step.label}</li>;
  if (step.kind === 'think') {
    const list = thoughts(step.summary, live);
    return <>
      {(live || list.length > 0) && <Thinking list={list} live={live} fallback={live ? thinking : 'Đã suy nghĩ'} icon={icon} time={time} />}
      {step.state === 'stopped' && <Row className="stopped" head={<>{icon}<span className="work-label">{stoppedLabel(step.label)}</span></>} />}
    </>;
  }
  const { verb, subject, meta, tag } = rowText(step, lookup);
  const body: ReactNode[] = lookup ? lookupBody(lookup) : [];
  if (step.chats?.length) body.push(<ul key="chats" className="work-chats" aria-label="Cuộc trò chuyện cũ đã tìm thấy">
    {step.chats.map(chat => <li key={chat.id}>
      <Link to={`/chat/${encodeURIComponent(chat.id)}`}><span className="work-chat-title">{chat.title}</span>
        {chat.at ? <span className="work-chat-date">{chatDate(chat.at)}</span> : null}</Link>
    </li>)}
  </ul>);
  if (step.kind === 'code' && (step.code || step.output)) body.push(<div key="code" className="work-code">
    {/* Vùng cuộn được nên nhận Tab, như khối code và bảng trong câu trả lời. */}
    {step.code && <><p>Mã</p><pre tabIndex={0} aria-label="Mã đã chạy"><code>{step.code}</code></pre></>}
    <p>Kết quả</p>
    <pre tabIndex={0} aria-label="Kết quả in ra"><code>{step.output || '(không in gì)'}</code></pre>
  </div>);
  if (step.problems?.length) body.push(<ul key="problems" className="work-problems">{step.problems.map(item => <li key={item}>{item}</li>)}</ul>);
  return <Row className={step.state} startOpen={showProblems && Boolean(step.problems?.length)} head={<>
    {icon}
    {/* Phần thêm không vừa thì xuống dòng dưới, việc và đối tượng luôn chung một dòng. Dấu cách ở giữa để trình đọc màn
        hình không đọc dính. */}
    <span className="work-main">
      <span className="work-what">
        <Label live={live}>{verb}</Label>
        {subject && <> <span className="work-subject">{subject}</span></>}
        {tag && <> <span className="work-tag">{tag}</span></>}
      </span>
      {meta && <> <span className="work-meta">{meta}</span></>}
    </span>
    {time && <> <span className="work-time">{time}</span></>}
  </>}>{body.length ? body : undefined}</Row>;
}
