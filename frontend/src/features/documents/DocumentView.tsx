import { Suspense, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Dropdown } from '../../shared/ui/Dropdown';
import { UnauthorizedError } from '../../shared/api/api';
import LazyBoundary from '../../shared/ui/LazyBoundary';
import type { PageQuote } from '../chat/chatDrafts';
import { DocumentIcon } from './DocumentIcon';
import { PageImage, SlidesIcon } from './DocumentArtifactCard';
import { DownloadMenu } from './DownloadMenu';
import type { DocumentHandle } from './page/PageTab';
import { pageTab } from './page/pageTabLazy';
import { getDocument, isPage, renameDocument, slideNotes, type DocumentSummary, type SavedDocument } from './documentApi';
import { SheetIcon } from './SheetPreview';
import { sheetView } from './sheetViewLazy';
import { wordView } from './wordViewLazy';
import './documentPanel.css';

type Format = DocumentSummary['format'];
export const documentFilename = (item: Pick<DocumentSummary, 'title' | 'format'>) => `${item.title}.${item.format || 'docx'}`;
export const DocumentFormatIcon = ({ format }: { format?: Format }) => format === 'pptx' ? <SlidesIcon /> : format === 'xlsx' ? <SheetIcon /> : <DocumentIcon />;
export const unitOf = (format?: Format) => format === 'pptx' ? 'slide' : format === 'xlsx' ? 'trang tính' : 'trang';

function note(current: SavedDocument) {
  if (current.style === 'wordedit') return 'Bản xem dựng lại từ nội dung tệp, không phải bố cục thật của Word. Phần Peto viết là Theo dõi thay đổi: mở bằng Word, chọn Review → Accept All Changes để giữ, hoặc Reject từng chỗ.';
  if (current.style === 'workbook') return 'Bản Peto sửa thẳng trên tệp bạn gửi: định dạng, công thức khác, biểu đồ và macro giữ như tệp gốc. Số liệu do Peto tính sẵn; Excel tính lại khi mở tệp.';
  if (current.format === 'xlsx') return 'Bấm một ô để xem công thức. Số liệu do Peto tính sẵn; Excel tính lại khi mở tệp. Biểu đồ trong Excel do Excel tự vẽ nên có thể khác chút.';
  if (current.format === 'pptx') return 'Bản xem vẽ lại cùng bố cục với tệp PPTX. Biểu đồ trong PowerPoint do PowerPoint tự vẽ nên có thể khác chút. Muốn sửa slide, nhắn Peto.';
  return '';
}

/** Nội dung một thẻ tài liệu của khung bên phải. Tài liệu bằng chữ là trang soạn (PageTab); slide, bảng tính và tệp Word đã
 * sửa thì xem, chọn phiên bản và tải xuống ở đây. ``id`` là null khi đây là trang trống chưa lưu lần nào. */
export default function DocumentView({ id, version, conversationId, projectId, visible, refreshKey, editable, onVersion, onInfo, onCreated, onTitled, onAskPeto, onAsk, askingId, onUnauthorized, ref }: {
  id: string | null; version?: number; conversationId: string | null; projectId: string | null;
  /** Thẻ đang được xem. Thẻ nằm sau không tải lại; quay lại mới tải nếu tài liệu vừa đổi. */
  visible: boolean; refreshKey: number;
  editable: boolean;
  onVersion: (version: number | undefined) => void; onInfo: (item: Pick<SavedDocument, 'title' | 'format' | 'style'>) => void;
  onCreated: (item: SavedDocument) => void; onTitled?: () => void; onAskPeto?: () => void;
  onAsk?: (quote: PageQuote) => void; askingId?: string | null; onUnauthorized: () => void; ref?: Ref<DocumentHandle>;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const versionId = useId();
  const [current, setCurrent] = useState<SavedDocument | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(1);
  const [loadKey, setLoadKey] = useState<number | null>(null);
  const info = useRef(onInfo);
  info.current = onInfo;

  useEffect(() => { if (visible) setLoadKey(refreshKey); }, [visible, refreshKey]);
  // Đã là trang soạn thì PageTab tự lo tải lại và phiên bản; ở đây chỉ tải lần đầu để biết là loại nào.
  const [pageId, setPageId] = useState<string | null>(null);
  const written = id === null || id === pageId;
  useEffect(() => { if (!written) { setCurrent(null); setPage(1); } }, [id, version, written]);
  useEffect(() => {
    if (loadKey === null || !conversationId || id === null || written) return;
    const controller = new AbortController();
    setBusy(true); setError('');
    void getDocument(id, version, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.conversation_id !== conversationId) throw new Error('Tài liệu không thuộc hội thoại này.');
      setCurrent(value); info.current(value);
      if (isPage(value)) setPageId(id);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof UnauthorizedError) onUnauthorized();
      else { setCurrent(null); setError(reason instanceof Error ? reason.message : 'Chưa mở được tài liệu.'); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [id, version, conversationId, loadKey, retry, written, onUnauthorized]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [page, current?.id, current?.version]);

  useImperativeHandle(ref, () => ({
    flush: async () => await pages.current?.flush() ?? true,
    showHistory: () => pages.current?.showHistory(),
    rename: async title => {
      if (pages.current) return pages.current.rename(title);
      if (!id) return;
      const item = await renameDocument(id, title);
      setCurrent(old => old && old.version === item.version ? item : old); info.current(item);
    },
  }), [id]);
  const pages = useRef<DocumentHandle>(null);
  if (written) return <LazyBoundary><Suspense fallback={<div className="document-panel-empty" role="status">Đang mở trang soạn…</div>}>
    <pageTab.View ref={pages} initial={current} version={version} conversationId={conversationId} projectId={projectId} visible={visible} refreshKey={refreshKey} editable={editable}
      onVersion={onVersion} onInfo={onInfo} onCreated={item => { setPageId(item.id); onCreated(item); }} onTitled={onTitled} onAskPeto={onAskPeto} onAsk={onAsk} askingId={askingId} onUnauthorized={onUnauthorized} />
  </Suspense></LazyBoundary>;

  const slides = current?.format === 'pptx', sheet = current?.format === 'xlsx';
  // Tệp Word người dùng Peto đã sửa: bản xem dựng lại (WordView) thay cho ảnh trang, chỉ tải được DOCX.
  const word = current?.style === 'wordedit';
  const paged = Boolean(current?.pages && current.format && !sheet && !word);
  const preview = current && paged ? `/api/documents/${encodeURIComponent(current.id)}/preview?version=${current.version}&page=${page}` : null;
  const notes = current ? slideNotes(current) : [];
  const unit = slides ? 'Slide' : 'Trang';
  return <>
    <div className="panel-toolbar">
      {current && preview && <span className="panel-pager">
        <button type="button" aria-label={`${unit} trước`} data-tip disabled={page <= 1} onClick={() => setPage(value => value - 1)}>‹</button>
        <span aria-live="polite">{unit} {page} / {current.pages}</span>
        <button type="button" aria-label={`${unit} sau`} data-tip disabled={page >= (current.pages || 1)} onClick={() => setPage(value => value + 1)}>›</button>
      </span>}
      <span className="panel-toolbar-space" />
      {current && current.versions.length > 1 && <Dropdown id={versionId} className="compact document-panel-version" ariaLabel="Phiên bản xem trước" value={String(current.version)}
        options={current.versions.map(item => ({ value: String(item.version), label: `Phiên bản ${item.version}` }))} onChange={next => onVersion(Number(next))} />}
      {current && <DownloadMenu item={current} />}
    </div>
    <div className="document-panel-preview">
      {current && sheet && <LazyBoundary><Suspense fallback={<div className="document-panel-empty" role="status">Đang mở bảng tính…</div>}>
        <sheetView.View key={`${current.id}-${current.version}`} id={current.id} version={current.version} onUnauthorized={onUnauthorized} />
      </Suspense></LazyBoundary>}
      {current && word && <LazyBoundary><Suspense fallback={<div className="document-panel-empty" role="status">Đang mở tệp Word…</div>}>
        <wordView.View key={`${current.id}-${current.version}`} id={current.id} version={current.version} onUnauthorized={onUnauthorized} />
      </Suspense></LazyBoundary>}
      {!sheet && !word && <div className="document-panel-pages" ref={scroll}>
        {busy && !current && <div className="document-panel-empty" role="status">Đang mở tài liệu…</div>}
        {error && <div className="document-panel-empty" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
        {current && preview && <PageImage key={preview} src={preview} page={page} title={current.title} />}
        {current && preview && slides && <section className="slide-notes" aria-label="Ghi chú cho người thuyết trình">
          <h3>Ghi chú cho người thuyết trình</h3>
          <p>{notes[page - 1] || 'Slide này không có ghi chú.'}</p>
        </section>}
      </div>}
      {current && <p className="document-panel-note">{note(current)}</p>}
    </div>
  </>;
}
