import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { UnauthorizedError } from '../../shared/api/api';
import { CloseIcon, PlusIcon } from '../../app/navigationIcons';
import { DocumentIcon } from '../documents/DocumentIcon';
import { kindLabel, thumbUrl } from '../library/libraryApi';
import { FolderIcon } from '../projects/FolderIcon';
import { dayLabel } from '../settings/settingsDates';
import { searchEverything, type SearchItem, type SearchKind, type SearchPage } from './searchApi';
import { markParts } from './searchText';
import './search.css';

const KINDS: { kind: SearchKind; label: string }[] = [{ kind: 'all', label: 'Tất cả' }, { kind: 'chats', label: 'Trò chuyện' },
  { kind: 'documents', label: 'Tài liệu' }, { kind: 'images', label: 'Ảnh' }, { kind: 'projects', label: 'Dự án' }];
const EMPTY: Record<SearchKind, string> = { all: 'Chưa có gì để tìm.', chats: 'Chưa có cuộc trò chuyện nào.', documents: 'Chưa có tài liệu nào.',
  images: 'Chưa có ảnh nào.', projects: 'Chưa có dự án nào.' };
const PAGE = 20, RECENT = 8, TYPING_MS = 160;
const LINE = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

type Results = SearchPage & { key: string; query: string; kind: SearchKind };
type Row = { type: 'item'; item: SearchItem } | { type: 'more' | 'new' | 'ask' };

/**
 * Ô Tìm kiếm (Ctrl+K), một cột như Claude (chủ web chọn từ mẫu, 25/12/2026): mọi cuộc trò chuyện, tài liệu, ảnh và dự án. Chữ
 * khớp tô đậm, kèm câu trích và ngày; mở kết quả là tới đúng tin nhắn. Mở rất thường xuyên nên cố ý không có hiệu ứng.
 *
 * Con trỏ luôn ở ô nhập (mẫu combobox): ↑ ↓ chọn, Enter mở, Tab đổi loại, Esc đóng.
 */
export default function SearchDialog({ onClose, onOpen, onNewChat, onAsk, onUnauthorized }: {
  onClose: () => void; onOpen: (item: SearchItem, query: string) => void; onNewChat: () => void; onAsk: (text: string) => void; onUnauthorized: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const callbacks = useRef({ onClose, onOpen, onUnauthorized });
  callbacks.current = { onClose, onOpen, onUnauthorized };
  const [text, setText] = useState(''), [kind, setKind] = useState<SearchKind>('all');
  const [results, setResults] = useState<Results | null>(null);
  const [failed, setFailed] = useState(false), [loadingMore, setLoadingMore] = useState(false), [retries, setRetries] = useState(0);
  const [active, setActive] = useState(0);
  const request = useRef<AbortController | null>(null), typed = useRef(''), pointer = useRef<{ x: number; y: number } | null>(null);
  // Bấm Enter khi kết quả của chữ vừa gõ chưa về: đợi rồi mở kết quả đầu, không mở nhầm kết quả của chữ cũ.
  const enterWaiting = useRef(false);
  const id = useId();
  const query = text.trim(), key = `${kind}\n${query}`, settled = results?.key === key;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus({ preventScroll: true });
    return () => {
      request.current?.abort();
      element?.close();
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    };
  }, []);

  const load = useCallback(async (from: SearchItem[]) => {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setFailed(false);
    setLoadingMore(from.length > 0);
    try {
      const page = await searchEverything(kind, query, from.length, kind === 'all' && !query ? RECENT : PAGE, controller.signal);
      if (controller.signal.aborted) return;
      const seen = new Set(from.map(item => `${item.kind}:${item.id}`));
      setResults({ key, query, kind, more: page.more, items: [...from, ...page.items.filter(item => !seen.has(`${item.kind}:${item.id}`))] });
      if (from.length) return;
      setActive(0);
      pointer.current = null;
      if (enterWaiting.current && page.items.length) callbacks.current.onOpen(page.items[0], query);
      enterWaiting.current = false;
    } catch (error) {
      if (controller.signal.aborted) return;
      enterWaiting.current = false;
      if (error instanceof UnauthorizedError) { setResults(null); callbacks.current.onUnauthorized(); } else setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }, [kind, query, key]);

  useEffect(() => {
    // Đang gõ thì đợi một nhịp; xóa hết chữ hay đổi loại thì tìm ngay.
    const wait = query && typed.current !== query ? TYPING_MS : 0;
    typed.current = query;
    const timer = window.setTimeout(() => void load([]), wait);
    return () => { window.clearTimeout(timer); request.current?.abort(); };
  }, [load, retries, query]);

  const recent = results?.kind === 'all' && !results.query;
  const rows: Row[] = [...(results?.items ?? []).map(item => ({ type: 'item' as const, item })),
    ...(results?.more && !recent ? [{ type: 'more' as const }] : []),
    ...(kind === 'all' && results ? [{ type: query ? 'ask' as const : 'new' as const }] : [])];
  const current = Math.min(active, rows.length - 1);
  useLayoutEffect(() => { list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);
  // Kết quả mới thì về đầu danh sách.
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0; }, [results?.key]);

  function run(row: Row | undefined) {
    if (!row) return;
    if (row.type === 'item') onOpen(row.item, results?.query ?? '');
    else if (row.type === 'more') { if (results && settled && !loadingMore) void load(results.items); }
    else if (row.type === 'new') onNewChat();
    else onAsk(query);
  }
  function pickKind(next: SearchKind) { setKind(next); setActive(0); enterWaiting.current = false; }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length) {
      event.preventDefault();
      pointer.current = null;
      setActive((current + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // Phím "Tìm" của bàn phím điện thoại chỉ cất bàn phím đi: người dùng chọn kết quả bằng tay.
      if (window.matchMedia?.('(pointer: coarse)').matches) event.currentTarget.blur();
      else if (failed) setRetries(value => value + 1);
      else if (settled) run(rows[current]);
      else enterWaiting.current = true;
    } else if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      const at = KINDS.findIndex(item => item.kind === kind);
      pickKind(KINDS[(at + (event.shiftKey ? -1 : 1) + KINDS.length) % KINDS.length].kind);
    }
  }

  const option = (row: Row, index: number) => {
    const shared = { id: `${id}-${index}`, role: 'option', 'aria-selected': index === current, 'data-row': index,
      onPointerMove: (event: React.PointerEvent) => {
        if (event.pointerType !== 'mouse') return;
        // Danh sách tự cuộn dưới con trỏ đứng yên thì không đổi lựa chọn của bàn phím.
        const before = pointer.current;
        pointer.current = { x: event.clientX, y: event.clientY };
        if (before && Math.abs(before.x - event.clientX) + Math.abs(before.y - event.clientY) > 1) setActive(index);
      },
      onClick: () => run(row) } as const;
    if (row.type === 'item') return <Result key={`${row.item.kind}:${row.item.id}`} item={row.item} query={results!.query} shared={shared} />;
    return <div key={row.type} className={`search-row${row.type === 'more' ? ' search-more' : ''}`} {...shared}>
      {row.type === 'new' ? <PlusIcon /> : row.type === 'ask' ? <svg {...LINE}><path d="M4 20h4L19 9l-4-4L4 16z" /></svg> : null}
      <span className="search-text"><span className="search-title">{row.type === 'new' ? 'Cuộc trò chuyện mới' : row.type === 'ask' ? `Hỏi Peto “${query}”` : loadingMore ? 'Đang tải…' : 'Xem thêm'}</span></span>
    </div>;
  };

  return <dialog ref={dialog} className="search-dialog" aria-label="Tìm kiếm"
    onCancel={event => { event.preventDefault(); callbacks.current.onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); callbacks.current.onClose(); } }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    }}>
    <div className="search-head">
      <input ref={input} type="text" role="combobox" inputMode="search" enterKeyHint="search" aria-label="Tìm kiếm" aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`}
        aria-activedescendant={rows.length ? `${id}-${current}` : undefined} placeholder="Tìm cuộc trò chuyện, tài liệu, ảnh…" maxLength={200} autoComplete="off" spellCheck={false}
        value={text} onChange={event => { setText(event.target.value); enterWaiting.current = false; }} onKeyDown={onKeyDown} />
      {text && <button type="button" className="search-clear" onClick={() => { setText(''); input.current?.focus({ preventScroll: true }); }}>Xóa</button>}
      <button type="button" className="search-close" aria-label="Đóng tìm kiếm" onClick={onClose}><CloseIcon /></button>
    </div>
    <div className="search-kinds" role="group" aria-label="Loại kết quả">{KINDS.map(item => <button key={item.kind} type="button" aria-pressed={item.kind === kind}
      onClick={() => { pickKind(item.kind); input.current?.focus({ preventScroll: true }); }}>{item.label}</button>)}</div>
    <div ref={list} className="search-list" aria-busy={!settled && !failed}>
      {failed && <p className="search-note" role="alert">Chưa tìm được. <button type="button" onClick={() => setRetries(value => value + 1)}>Thử lại</button></p>}
      {!results && !failed && <Waiting />}
      {recent && results.items.length > 0 && <p className="search-label" aria-hidden="true">Gần đây</p>}
      {settled && !results.items.length && <p className="search-note" role="status">{query ? 'Không tìm thấy gì khớp.' : EMPTY[kind]}</p>}
      <div id={`${id}-list`} role="listbox" aria-label="Kết quả">{rows.map(option)}</div>
    </div>
    <div className="search-keys" aria-hidden="true"><span>Chọn<kbd>↑</kbd><kbd>↓</kbd></span><span>Mở<kbd>Enter</kbd></span><span>Đổi loại<kbd>Tab</kbd></span><span>Đóng<kbd>Esc</kbd></span></div>
  </dialog>;
}

function Marked({ text, query }: { text: string; query: string }): ReactNode {
  return markParts(text, query).map((part, index) => part.match ? <mark key={index}>{part.text}</mark> : part.text);
}

function Result({ item, query, shared }: { item: SearchItem; query: string; shared: object }) {
  const note = item.kind === 'project' ? item.count ? `Dự án · ${item.count} cuộc trò chuyện` : 'Dự án'
    : item.kind === 'chat' ? '' : [kindLabel(item), item.place !== item.title && item.place].filter(Boolean).join(' · ');
  return <div className="search-row" {...shared}>
    {item.kind === 'image' || item.kind === 'imagine' ? <span className="search-thumb"><img src={thumbUrl(item)} alt="" decoding="async" draggable={false}
      onError={event => { event.currentTarget.hidden = true; }} /></span>
      : item.kind === 'project' ? <FolderIcon /> : item.kind === 'chat' ? <svg {...LINE}><path d="M21 11a9 9 0 0 1-13 8l-5 2 1-6A9 9 0 1 1 21 11Z" /></svg> : <DocumentIcon />}
    <span className="search-text">
      <span className="search-title"><Marked text={item.title || 'Chưa có tiêu đề'} query={query} /></span>
      {(item.snippet || note) && <span className="search-snippet">{item.snippet ? <Marked text={item.snippet} query={query} /> : note}</span>}
    </span>
    <time dateTime={new Date(item.at * 1000).toISOString()}>{dayLabel(item.at)}</time>
  </div>;
}

/** Chỗ chờ lần mở đầu, cao bằng danh sách thật để hộp không đổi cỡ. */
function Waiting() {
  return <div className="search-waiting" role="status" aria-label="Đang tải">{Array.from({ length: RECENT }, (_, index) => <span key={index} style={{ width: `${62 - index % 4 * 9}%` }} />)}</div>;
}
