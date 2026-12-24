import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { UnauthorizedError } from '../../../shared/api/api';
import { PanelMenu } from '../../panel/PanelMenu';
import { PageImage } from '../DocumentArtifactCard';
import { DownloadMenu } from '../DownloadMenu';
import { decideSuggestions, getChatImages, getDocument, getPages, getSuggestions, newPage, savePage, type PageSuggestion, type SavedDocument } from '../documentApi';
import { MAX_PAGE_QUOTE as MAX_PART, type PageQuote } from '../../chat/chatDrafts';
import PageEditor, { UNTITLED, type PageEditorHandle } from './PageEditor';
import { PageIcon, type PageIconName } from './pageIcons';
import { ChatImages } from './pageNodeViews';
import { PageSaver, type SaveState } from './pageSaver';

/** Việc mà menu ··· trên thẻ nhờ tới nội dung thẻ. */
export interface DocumentHandle { rename: (title: string) => Promise<void>; showHistory: () => void; flush: () => Promise<boolean> }
type Mode = 'edit' | 'read' | 'word';
const MODES: Record<Mode, [string, string, PageIconName]> = {
  edit: ['Sửa', 'Gõ thẳng lên trang', 'pen'], read: ['Chỉ xem', 'Không sửa nhầm lúc đọc', 'eye'], word: ['Bản Word', 'Xem đúng trang sẽ tải về', 'page'],
};
const reason = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
export function when(seconds: number, now = new Date()) {
  const date = new Date(seconds * 1000), time = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86_400_000);
  return days === 0 ? `${time} hôm nay` : days === 1 ? `${time} hôm qua` : `${time} ngày ${date.toLocaleDateString('vi-VN')}`;
}

/** Thẻ của một tài liệu viết bằng chữ (Peto viết hoặc người dùng tự viết): gõ thẳng lên trang, tự lưu, xem bản Word, lịch sử
 * phiên bản. ``initial`` là null khi đây là trang trống chưa có trên máy chủ; trang chỉ được tạo khi có chữ đầu tiên. */
export default function PageTab({ initial, version, conversationId, projectId, visible, refreshKey, editable, onVersion, onInfo, onCreated, onTitled, onAskPeto, onAsk, askingId, onUnauthorized, ref }: {
  initial: SavedDocument | null; version?: number; conversationId: string | null; projectId: string | null;
  visible: boolean; refreshKey: number;
  /** false: hội thoại chỉ còn để xem. */
  editable: boolean;
  onVersion: (version: number | undefined) => void; onInfo: (item: Pick<SavedDocument, 'title' | 'format' | 'style'>) => void;
  onCreated: (item: SavedDocument) => void;
  /** Tên mới đã lưu xong trên máy chủ. */
  onTitled?: () => void; onAskPeto?: () => void;
  /** "Hỏi Peto": đưa đoạn đang chọn (hay cả tài liệu) vào ô nhắn. ``askingId`` là trang đang nằm trong ô nhắn. */
  onAsk?: (quote: PageQuote) => void; askingId?: string | null; onUnauthorized: () => void; ref?: Ref<DocumentHandle>;
}) {
  const [live, setLive] = useState(initial);
  /** Nội dung đưa vào trang soạn. Chỉ đổi khi phải thay cả trang (Peto vừa viết bản mới, khôi phục bản cũ), không đổi khi tự lưu. */
  const [seed, setSeed] = useState({ key: 0, title: initial?.title ?? UNTITLED, content: initial?.content ?? '' });
  const [mode, setMode] = useState<Mode>(editable ? 'edit' : 'read');
  const [save, setSave] = useState<{ state: SaveState; message?: string }>({ state: 'saved' });
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);
  const [old, setOld] = useState<SavedDocument | null>(null);
  const [images] = useState(() => new ChatImages());
  const editor = useRef<PageEditorHandle>(null);
  const saver = useRef<PageSaver | null>(null);
  const now = useRef({ conversationId, projectId, live, onInfo, onCreated, onTitled, onAsk, onUnauthorized });
  now.current = { conversationId, projectId, live, onInfo, onCreated, onTitled, onAsk, onUnauthorized };

  const fail = useCallback((problem: unknown, fallback: string) => {
    if (problem instanceof UnauthorizedError) now.current.onUnauthorized(); else setError(reason(problem, fallback));
  }, []);
  // Một trang, một bộ tự lưu. Trang được thay (seed đổi) thì bộ cũ gửi nốt phần của nó rồi nghỉ.
  useEffect(() => {
    const from = now.current.live, { read } = editor.current!; // đọc được cả sau khi trang này đã bị thay
    const keeper = new PageSaver(from && { id: from.id, version: from.version, revision: from.revision ?? 0 }, {
      read,
      send: async (draft, base, options) => {
        const page = { ...draft, title: draft.title || UNTITLED, style: now.current.live?.style ?? 'classic' as const };
        try {
          return base ? await savePage(base.id, page, base, options) : await newPage(page, now.current.conversationId, now.current.projectId, options.keepalive);
        } catch (problem) {
          if (problem instanceof UnauthorizedError) { now.current.onUnauthorized(); throw Object.assign(new Error('Phiên đăng nhập đã hết hạn.'), { status: 401 }); }
          throw problem;
        }
      },
      latest: id => getDocument(id),
      onState: (state, message) => setSave({ state, message }),
      onSaved: document => {
        const created = !now.current.live, titled = now.current.live?.title !== document.title;
        now.current.live = document;
        setLive(document);
        if (created) now.current.onCreated(document);
        if (titled) now.current.onTitled?.();
        now.current.onInfo(document);
      },
    });
    saver.current = keeper;
    setSave({ state: 'saved' });
    const online = () => keeper.online();
    const hidden = () => { if (document.visibilityState === 'hidden') void keeper.flush(true); };
    const leave = (event: BeforeUnloadEvent) => { if (keeper.dirty) { void keeper.flush(true); event.preventDefault(); } };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('beforeunload', leave);
      keeper.close();
    };
  }, [seed.key]);

  const replace = useCallback((item: SavedDocument) => {
    now.current.live = item;
    setLive(item);
    setSeed(value => ({ key: value.key + 1, title: item.title, content: item.content }));
    now.current.onInfo(item);
  }, []);
  // Peto vừa trả lời xong, hoặc quay lại thẻ: tài liệu có bản mới thì thay trang; đang viết dở thì hỏi trước.
  const seen = useRef(refreshKey);
  useEffect(() => {
    if (!visible || seen.current === refreshKey) return;
    seen.current = refreshKey;
    const id = now.current.live?.id;
    if (!id) return;
    const controller = new AbortController();
    void getDocument(id, undefined, controller.signal).then(item => {
      const keeper = saver.current, base = keeper?.base;
      if (controller.signal.aborted || !keeper || !base || base.version === item.version && base.revision === (item.revision ?? 0)) return;
      if (item.version < base.version) return; // câu trả lời cũ về sau lần tự lưu vừa rồi
      if (keeper.dirty) keeper.conflict(); else replace(item);
    }).catch(problem => { if (!controller.signal.aborted && problem instanceof UnauthorizedError) now.current.onUnauthorized(); });
    return () => controller.abort();
  }, [visible, refreshKey, replace]);
  useEffect(() => {
    if (!visible || !conversationId) return;
    const controller = new AbortController();
    void getChatImages(conversationId, controller.signal).then(result => images.set(result.images)).catch(() => {});
    return () => controller.abort();
  }, [visible, conversationId, refreshKey, images]);

  // Phiên bản cũ chọn từ lịch sử: chỉ xem, trang đang soạn vẫn nằm nguyên phía sau.
  const pinned = version !== undefined && live !== null && version !== live.version ? version : null;
  const liveId = live?.id;
  useEffect(() => {
    setOld(null);
    if (pinned === null || !liveId) return;
    const controller = new AbortController();
    setError('');
    void getDocument(liveId, pinned, controller.signal).then(setOld).catch(problem => { if (!controller.signal.aborted) fail(problem, 'Chưa mở được phiên bản này.'); });
    return () => controller.abort();
  }, [pinned, liveId, fail]);

  // Gợi ý Peto để trên trang. Tải khi mở và mỗi lần Peto trả lời xong; đã bấm mà chưa báo được máy chủ thì báo lại lần sau.
  const [suggestions, setSuggestions] = useState<PageSuggestion[]>();
  const settled = useRef(new Map<string, boolean>());
  const settle = useCallback(async () => {
    const id = now.current.live?.id;
    for (const accept of [true, false]) {
      const ids = [...settled.current].filter(entry => entry[1] === accept).map(entry => entry[0]);
      if (!id || !ids.length) continue;
      await decideSuggestions(id, ids, accept ? 'accepted' : 'dropped');
      ids.forEach(item => settled.current.delete(item));
    }
  }, []);
  useEffect(() => {
    if (!visible || !liveId) return;
    const controller = new AbortController();
    void settle().catch(() => {}).then(() => getSuggestions(liveId, controller.signal)).then(result => {
      if (!controller.signal.aborted) setSuggestions(result.suggestions.filter(item => !settled.current.has(item.id)));
    }).catch(problem => { if (!controller.signal.aborted && problem instanceof UnauthorizedError) now.current.onUnauthorized(); });
    return () => controller.abort();
  }, [visible, liveId, refreshKey, settle]);
  const onDecide = useCallback((ids: string[], accept: boolean) => {
    ids.forEach(id => settled.current.set(id, accept));
    setSuggestions(list => list?.filter(item => !ids.includes(item.id)));
    void settle().catch(problem => { if (problem instanceof UnauthorizedError) now.current.onUnauthorized(); });
  }, [settle]);

  const flush = useCallback(async () => await saver.current?.flush() ?? true, []);
  const ready = useCallback(async () => await flush() ? now.current.live : null, [flush]);
  useImperativeHandle(ref, () => ({
    flush,
    showHistory: () => setHistory(true),
    rename: async title => { editor.current?.rename(title); await flush(); },
  }), [flush]);
  async function restore() {
    if (!old || !live) return;
    setError('');
    try {
      if (!await flush()) { setError('Còn phần chưa lưu nên chưa khôi phục được. Bạn thử lại sau ít giây nhé.'); return; }
      const base = saver.current!.base!;
      replace(await savePage(base.id, { title: old.title, content: old.content, style: old.style }, base, { newVersion: true }));
      onVersion(undefined);
    } catch (problem) { fail(problem, 'Chưa khôi phục được phiên bản này.'); }
  }
  async function takeTheirs() {
    try { replace(await getDocument(saver.current!.base!.id)); } catch (problem) { fail(problem, 'Chưa mở được bản mới.'); }
  }

  const asking = useRef(false);
  async function ask() {
    if (asking.current) return;
    const part = editor.current!.ask();
    setError('');
    if (part && (part.text.length > MAX_PART || part.markdown.length > MAX_PART * 2)) { setError(`Đoạn chọn dài quá ${MAX_PART.toLocaleString('vi-VN')} ký tự. Chọn ngắn hơn, hoặc bỏ chọn để hỏi về cả tài liệu.`); return; }
    asking.current = true;
    // Peto đọc trang từ máy chủ, nên lưu phần vừa gõ trước.
    const document = await ready();
    asking.current = false;
    if (!document) { if (!now.current.live) onAskPeto?.(); else setError('Còn phần chưa lưu nên Peto chưa đọc được trang. Bạn thử lại sau ít giây nhé.'); return; }
    now.current.onAsk?.({ message_id: null, text: part?.text ?? '', page: { id: document.id, title: document.title, markdown: part?.markdown ?? '', before: part?.before ?? '', after: part?.after ?? '', inline: part?.inline ?? false } });
  }

  const shown = pinned === null ? live : old;
  const modes: Mode[] = editable && pinned === null ? ['edit', 'read', 'word'] : ['read', 'word'];
  const current: Mode = modes.includes(mode) ? mode : 'read';
  const status = pinned !== null ? '' : !editable ? 'Chỉ xem' : !live && save.state === 'saved' ? 'Chưa có gì để lưu'
    : { saved: 'Đã lưu', waiting: 'Đang lưu…', saving: 'Đang lưu…', retry: 'Mất kết nối, sẽ tự lưu lại', blocked: 'Chưa lưu được', conflict: 'Tạm dừng lưu' }[save.state];
  const trouble = save.state === 'blocked' ? save.message : save.state === 'saved' && pinned === null && live?.problem ? `Đã lưu, nhưng chưa tải tệp được: ${live.problem}` : '';
  return <>
    <div className="panel-toolbar">
      <span className="page-status" role="status">{status}</span>
      <span className="panel-toolbar-space" />
      <PanelMenu label={`Chế độ: ${MODES[current][0]}`} text={MODES[current][0]} menuLabel="Chế độ" icon={<PageIcon name={MODES[current][2]} />}>{close => modes.map(item =>
        <button key={item} type="button" role="menuitemradio" aria-checked={item === current} onClick={() => { close(); setMode(item); setHistory(false); }}>
          <strong>{MODES[item][0]}{item === current && <PageIcon name="check" size={15} />}</strong><small>{MODES[item][1]}</small></button>)}</PanelMenu>
      {shown && <DownloadMenu item={shown} ready={pinned === null ? ready : async () => shown} onError={setError} />}
    </div>
    {pinned !== null && <div className="page-notice"><p>Đang xem phiên bản {pinned}{old ? `, ${when(old.updated_at ?? old.created_at)}` : ''}</p>
      {editable && <button type="button" disabled={!old} onClick={() => void restore()}>Khôi phục bản này</button>}
      <button type="button" onClick={() => onVersion(undefined)}>Về bản mới nhất</button></div>}
    {pinned === null && save.state === 'conflict' && <div className="page-notice" role="alert"><p>Tài liệu vừa có bản mới ở nơi khác. Phần bạn đang viết vẫn ở đây nhưng chưa lưu.</p>
      <button type="button" onClick={() => void saver.current?.keepMine()}>Lưu phần của mình thành phiên bản mới</button>
      <button type="button" onClick={() => void takeTheirs()}>Bỏ phần của mình, xem bản mới</button></div>}
    {(error || trouble) && <div className="page-notice" role="alert"><p>{error || trouble}</p>{error && <button type="button" onClick={() => setError('')}>Đóng</button>}</div>}
    <div className="page-body">
      <div className="page-layer" hidden={history || pinned !== null || current === 'word'}>
        <PageEditor key={seed.key} ref={editor} content={seed.content} title={seed.title} editable={editable && current === 'edit'} focusTitle={!initial && !live} images={images}
          onChange={() => saver.current?.change()} onTitle={title => onInfo({ title, format: live?.format, style: live?.style })}
          suggestions={suggestions} deciding={editable} onDecide={onDecide} glow={Boolean(live && askingId === live.id)} onAsk={onAsk ? () => void ask() : undefined}
          footer={onAskPeto && !live && <button type="button" className="page-ask" onClick={onAskPeto}>Nhờ Peto viết giúp trong chat</button>} />
      </div>
      {!history && pinned !== null && current !== 'word' && (old ? <PageEditor key={`old-${old.version}`} content={old.content} title={old.title} editable={false} images={images} onChange={() => {}} />
        : !error && <div className="document-panel-empty" role="status">Đang mở phiên bản {pinned}…</div>)}
      {!history && current === 'word' && (shown || live === null) && <WordPages key={shown?.id ?? 'blank'} item={shown} prepare={pinned === null ? ready : undefined} onUnauthorized={onUnauthorized} />}
      {history && <History item={live} shown={version ?? live?.version} onPick={next => { setHistory(false); setMode(value => value === 'edit' ? 'edit' : value); onVersion(next === live?.version ? undefined : next); }} onClose={() => setHistory(false)} />}
    </div>
  </>;
}

function History({ item, shown, onPick, onClose }: { item: SavedDocument | null; shown?: number; onPick: (version: number) => void; onClose: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  return <section className="page-history" aria-labelledby="page-history-title" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}>
    <header><h3 id="page-history-title">Lịch sử phiên bản</h3><button type="button" onClick={onClose}>Đóng</button></header>
    {!item ? <p>Trang này chưa có phiên bản nào.</p> : <ol>{item.versions.map((entry, index) => <li key={entry.version}>
      <button ref={index ? undefined : first} type="button" aria-current={entry.version === shown || undefined} onClick={() => onPick(entry.version)}>
        <strong>Phiên bản {entry.version}{index ? '' : ', mới nhất'}</strong><small>{entry.hand ? 'Bạn sửa' : 'Peto viết'}, {when(entry.updated_at ?? entry.created_at)}</small></button></li>)}</ol>}
    <p>Các lần sửa gần nhau nằm chung một phiên bản. Giữ tối đa 20 phiên bản, bản đầu tiên luôn còn.</p>
  </section>;
}

/** Đúng các trang sẽ tải về. Bản Peto viết có sẵn ảnh trang; bản tự sửa thì máy chủ dựng lúc mở. */
function WordPages({ item, prepare, onUnauthorized }: { item: SavedDocument | null; prepare?: () => Promise<SavedDocument | null>; onUnauthorized: () => void }) {
  const [target, setTarget] = useState<{ item: SavedDocument; pages: number } | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const version = item?.version, revision = item?.revision;
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void (async () => {
      const ready = prepare ? await prepare() : item;
      if (controller.signal.aborted) return;
      if (!ready) throw new Error(item ? 'Chưa lưu được phần vừa viết nên chưa dựng được bản Word.' : 'Trang còn trống. Viết vài dòng rồi xem lại nhé.');
      const pages = ready.pages || (await getPages(ready.id, ready.version, controller.signal)).pages;
      if (!controller.signal.aborted) setTarget({ item: ready, pages });
    })().catch(problem => {
      if (controller.signal.aborted) return;
      if (problem instanceof UnauthorizedError) onUnauthorized(); else setError(reason(problem, 'Chưa dựng được bản Word.'));
    });
    return () => controller.abort();
  }, [version, revision, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className="document-panel-empty" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>;
  if (!target) return <div className="document-panel-empty" role="status">Đang dựng bản Word…</div>;
  const base = `/api/documents/${encodeURIComponent(target.item.id)}/preview?version=${target.item.version}&r=${target.item.revision ?? 0}`;
  return <div className="document-panel-pages page-word">
    {Array.from({ length: target.pages }, (_, index) => <PageImage key={`${base}-${index}`} src={`${base}&page=${index + 1}`} page={index + 1} title={target.item.title} />)}
    <p>{target.pages} trang. Phông chữ và chỗ ngắt trang có thể lệch chút khi mở bằng Word.</p>
  </div>;
}
