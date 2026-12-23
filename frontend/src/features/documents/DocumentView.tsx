import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { Dropdown } from '../../shared/ui/Dropdown';
import Markdown from 'react-markdown';
import { gfm } from '../../shared/markdown/gfm';
import { UnauthorizedError } from '../../shared/api/api';
import LazyBoundary from '../../shared/ui/LazyBoundary';
import { DocumentIcon } from './DocumentWorkspace';
import { DownloadIcon, PageImage, SlidesIcon } from './DocumentArtifactCard';
import { getDocument, slideNotes, type DocumentSummary, type SavedDocument } from './documentApi';
import { SheetIcon } from './SheetPreview';
import { sheetView } from './sheetViewLazy';
import { wordView } from './wordViewLazy';
import { PanelMenu } from '../panel/PanelMenu';
import './documentPanel.css';

type Format = DocumentSummary['format'];
type Download = 'docx' | 'pdf' | 'pptx' | 'xlsx';
export const documentFilename = (item: Pick<DocumentSummary, 'title' | 'format'>) => `${item.title}.${item.format || 'docx'}`;
export const DocumentFormatIcon = ({ format }: { format?: Format }) => format === 'pptx' ? <SlidesIcon /> : format === 'xlsx' ? <SheetIcon /> : <DocumentIcon />;
export const unitOf = (format?: Format) => format === 'pptx' ? 'slide' : format === 'xlsx' ? 'trang tính' : 'trang';
const downloadUrl = (item: DocumentSummary, format: string) => `/api/documents/${encodeURIComponent(item.id)}/export/${format}?version=${item.version}`;
const FORMATS: Record<Download, [string, string]> = {
  docx: ['Word (.docx)', 'Mở và sửa bằng Word'], pdf: ['PDF', 'In hoặc nộp bài'],
  pptx: ['PowerPoint (.pptx)', 'Mở và sửa bằng PowerPoint'], xlsx: ['Excel (.xlsx)', 'Có sẵn công thức'],
};
/** Tệp nào tải được những kiểu gì, kiểu gốc đứng trước. Khớp với ``export`` ở backend. */
function downloads(item: SavedDocument): Download[] {
  if (item.format === 'xlsx') return ['xlsx'];
  if (item.format === 'pptx') return ['pptx', 'pdf'];
  if (item.style === 'wordedit') return ['docx'];
  return item.format === 'pdf' ? ['pdf', 'docx'] : ['docx', 'pdf'];
}

function DownloadMenu({ item }: { item: SavedDocument }) {
  const formats = downloads(item);
  const name = (format: Download) => `${item.title}.${format}`;
  if (formats.length === 1) return <a className="panel-button" href={downloadUrl(item, formats[0])} download={name(formats[0])} aria-label={`Tải ${name(formats[0])}`}>
    <DownloadIcon /><span className="panel-button-label">Tải xuống</span></a>;
  return <PanelMenu label="Tải xuống" menuLabel="Tải tài liệu" icon={<DownloadIcon />}>{close => formats.map(format =>
    <a key={format} role="menuitem" href={downloadUrl(item, format)} download={name(format)} aria-label={`Tải ${name(format)}`} onClick={close}>
      <strong>{FORMATS[format][0]}</strong><small>{FORMATS[format][1]}</small></a>)}</PanelMenu>;
}

function note(current: SavedDocument, preview: boolean) {
  if (current.style === 'wordedit') return 'Bản xem dựng lại từ nội dung tệp, không phải bố cục thật của Word. Phần Peto viết là Theo dõi thay đổi: mở bằng Word, chọn Review → Accept All Changes để giữ, hoặc Reject từng chỗ.';
  if (current.style === 'workbook') return 'Bản Peto sửa thẳng trên tệp bạn gửi: định dạng, công thức khác, biểu đồ và macro giữ như tệp gốc. Số liệu do Peto tính sẵn; Excel tính lại khi mở tệp.';
  if (current.format === 'xlsx') return 'Bấm một ô để xem công thức. Số liệu do Peto tính sẵn; Excel tính lại khi mở tệp. Biểu đồ trong Excel do Excel tự vẽ nên có thể khác chút.';
  if (current.format === 'pptx') return 'Bản xem vẽ lại cùng bố cục với tệp PPTX. Biểu đồ trong PowerPoint do PowerPoint tự vẽ nên có thể khác chút. Muốn sửa slide, nhắn Peto.';
  if (!preview) return 'Bản xem nội dung đã sửa. Tệp tải xuống có thể ngắt trang khác.';
  return current.format === 'docx' ? 'Bản xem PDF cùng nội dung. Font và ngắt trang có thể khác khi mở bằng Word.' : 'Bản xem từ tệp PDF đã lưu.';
}

/** Nội dung một thẻ tài liệu của khung bên phải: lật trang, chọn phiên bản, sửa, tải xuống và bản xem. */
export default function DocumentView({ id, version, conversationId, visible, refreshKey, onVersion, onInfo, onEdit, onUnauthorized }: {
  id: string; version?: number; conversationId: string | null;
  /** Thẻ đang được xem. Thẻ nằm sau không tải lại; quay lại mới tải nếu tài liệu vừa đổi. */
  visible: boolean; refreshKey: number;
  onVersion: (version: number) => void; onInfo: (item: SavedDocument) => void;
  onEdit: (item: { id: string; version: number }) => void; onUnauthorized: () => void;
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
  useEffect(() => { setCurrent(null); setPage(1); }, [id, version]);
  useEffect(() => {
    if (loadKey === null || !conversationId) return;
    const controller = new AbortController();
    setBusy(true); setError('');
    void getDocument(id, version, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.conversation_id !== conversationId) throw new Error('Tài liệu không thuộc hội thoại này.');
      setCurrent(value); info.current(value);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof UnauthorizedError) onUnauthorized();
      else { setCurrent(null); setError(reason instanceof Error ? reason.message : 'Chưa mở được tài liệu.'); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [id, version, conversationId, loadKey, retry, onUnauthorized]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [page, current?.id, current?.version]);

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
      {current && !slides && !sheet && !word && <button type="button" className="panel-button" onClick={() => onEdit(current)}>Sửa nội dung</button>}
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
        {current && (preview ? <PageImage key={preview} src={preview} page={page} title={current.title} />
          : <article className="document-paper" aria-label="Nội dung tài liệu"><Markdown remarkPlugins={[gfm]} components={{
            img: ({ alt }) => <span>[Ảnh: {alt || 'không có mô tả'}]</span>,
            a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
          }}>{current.content}</Markdown></article>)}
        {current && preview && slides && <section className="slide-notes" aria-label="Ghi chú cho người thuyết trình">
          <h3>Ghi chú cho người thuyết trình</h3>
          <p>{notes[page - 1] || 'Slide này không có ghi chú.'}</p>
        </section>}
      </div>}
      {current && <p className="document-panel-note">{note(current, Boolean(preview))}</p>}
    </div>
  </>;
}
