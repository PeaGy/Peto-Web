import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { WorkStep } from '../../shared/api/api';
import { NEW_TAB } from '../../shared/ui/newTab';
import { SourceIcon, sourceHost } from './SourceIcon';
import type { DisplaySource } from './sourceActivity';
import { chatDate, clock, duration, headline, rowText, stoppedLabel, thoughts, type StepLookup, type Thought } from './workText';

// Từng hàng trong khung của khối "Đang làm", theo hai ảnh Claude chủ dự án gửi ngày 24/12/2026: việc chữ mờ, đối tượng chữ
// sáng, có vạch ngăn; hàng nào có chi tiết thì có mũi tên, bấm cả hàng để mở.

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
      <a href={source.url} {...NEW_TAB} title={source.title}>
        <span className="work-result-icon" aria-hidden="true"><SourceIcon url={source.url} /></span>
        <span className="work-result-title">{source.title}</span>{' '}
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

function Thinking({ list, live }: { list: Thought[]; live: boolean }) {
  const last = list[list.length - 1];
  const single = list.length === 1;
  return <Row head={<span className={`work-label${live ? ' work-shimmer' : ''}`}>{single ? last.title : headline(last.title, true)}</span>}>
    {single && !last.detail ? undefined : <div className="work-thoughts">{list.map((thought, index) => <div key={index}>
      {!single && <p>{thought.title}</p>}
      {thought.detail && <p className="work-thought">{thought.detail}</p>}
    </div>)}</div>}
  </Row>;
}

export function WorkRow({ step, elapsed, lookup, showProblems }: {
  step: WorkStep; elapsed: number; lookup?: StepLookup; showProblems: boolean;
}) {
  const live = step.state === 'live';
  if (step.kind === 'note') return <li className="work-item work-note">{step.label}</li>;
  if (step.kind === 'think') {
    const list = thoughts(step.summary, live);
    return <>
      {list.length > 0 && <Thinking list={list} live={live} />}
      {step.state === 'stopped' && <Row className="stopped" head={<span className="work-label">{stoppedLabel(step.label)}</span>} />}
    </>;
  }
  const { verb, subject, meta, tag } = rowText(step, lookup);
  const ms = live ? elapsed - step.start : (step.end ?? step.start) - step.start;
  // Đồng hồ chung đã ở dòng đầu: bước nào lâu mới ghi thời gian riêng.
  const time = ms < LONG_STEP_MS ? '' : live ? clock(ms) : duration(ms);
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
    {/* Phần thêm không vừa thì xuống dòng dưới, việc và đối tượng luôn chung một dòng. Dấu cách ở giữa để trình đọc màn
        hình không đọc dính. */}
    <span className="work-main">
      <span className="work-what">
        <span className={`work-label${live ? ' work-shimmer' : ''}`}>{verb}</span>
        {subject && <> <span className="work-subject">{subject}</span></>}
        {tag && <> <span className="work-tag">{tag}</span></>}
      </span>
      {meta && <> <span className="work-meta">{meta}</span></>}
    </span>
    {time && <> <span className="work-time">{time}</span></>}
  </>}>{body.length ? body : undefined}</Row>;
}
