import { useEffect, useMemo, useState } from 'react';
import { UnauthorizedError } from '../../shared/api/api';
import { DocumentFormatIcon, documentFilename, unitOf } from '../documents/DocumentView';
import { DocumentIcon } from '../documents/DocumentIcon';
import { SlidesIcon } from '../documents/DocumentArtifactCard';
import { SheetIcon } from '../documents/SheetPreview';
import { DiagramIcon } from '../diagrams/DiagramCard';
import { describe, kindNote } from '../diagrams/diagrams';
import { listDocuments, type DocumentSummary } from '../documents/documentApi';

/** Câu mở đầu của "Nhờ Peto viết giúp" trên trang trống. */
export const WRITE_FOR_ME = 'Viết tài liệu về ';
/** Bấm một ô là ô nhắn có sẵn câu mở đầu để người dùng viết tiếp rồi nhờ Peto làm. Riêng Tài liệu mở trang trống. */
export const STARTERS = [
  { key: 'slides', name: 'Slide', note: 'PowerPoint', text: 'Làm slide về ', icon: <SlidesIcon /> },
  { key: 'sheet', name: 'Bảng tính', note: 'Excel', text: 'Làm bảng tính ', icon: <SheetIcon /> },
  { key: 'diagram', name: 'Sơ đồ', note: 'Lưu đồ, sơ đồ lớp…', text: 'Vẽ sơ đồ ', icon: <DiagramIcon size={18} /> },
] as const;
/** Mọi câu mở đầu mà khung bên phải có thể đặt vào ô nhắn. */
export const OPENINGS = [WRITE_FOR_ME, ...STARTERS.map(item => item.text)];

/** Thẻ mới: các ô tạo mới, rồi tới tệp và sơ đồ đã có trong cuộc trò chuyện. */
export default function NewTabView({ conversationId, visible, refreshKey, diagrams, onStart, onNewPage, onOpenDocument, onOpenDiagram, onUnauthorized }: {
  conversationId: string | null; visible: boolean; refreshKey: number; diagrams: string[];
  /** Không có thì ẩn các ô tạo mới (hội thoại chỉ còn để xem). */
  onStart?: (text: string) => void; onNewPage: () => void;
  onOpenDocument: (item: DocumentSummary) => void; onOpenDiagram: (code: string) => void; onUnauthorized: () => void;
}) {
  const [files, setFiles] = useState<DocumentSummary[]>([]);
  const [busy, setBusy] = useState(Boolean(conversationId));
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!visible) return;
    if (!conversationId) { setFiles([]); setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true); setError('');
    void listDocuments(conversationId, controller.signal).then(result => {
      if (!controller.signal.aborted) setFiles(result.documents);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof UnauthorizedError) onUnauthorized();
      else setError('Chưa tải được danh sách tệp.');
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [conversationId, visible, refreshKey, retry, onUnauthorized]);

  const drawings = useMemo(() => [...new Set(diagrams)].map(code => ({ code, ...describe(code) })), [diagrams]);
  const has = (name: string) => name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'));
  const shownFiles = files.filter(item => has(item.title)), shownDrawings = drawings.filter(item => has(item.title));
  const total = files.length + drawings.length;
  return <div className="panel-new">
    {onStart && <section aria-labelledby="panel-new-title">
      <h3 id="panel-new-title">Tạo mới</h3>
      <div className="panel-new-grid">
        <button type="button" onClick={onNewPage}><span className="panel-new-icon document"><DocumentIcon /></span><span><strong>Tài liệu</strong><small>Mở trang trống để viết</small></span></button>
        {STARTERS.map(item => <button key={item.key} type="button" onClick={() => onStart(item.text)}>
          <span className={`panel-new-icon ${item.key}`}>{item.icon}</span>
          <span><strong>{item.name}</strong><small>{item.note}</small></span>
        </button>)}
      </div>
    </section>}
    <section aria-labelledby="panel-files-title">
      <h3 id="panel-files-title">Trong cuộc trò chuyện này</h3>
      {total > 6 && <input type="search" className="text-field" aria-label="Tìm tệp" placeholder="Tìm tệp…" value={query} onChange={event => setQuery(event.target.value)} />}
      {error && <div className="panel-new-note" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
      {busy && !files.length && <p className="panel-new-note" role="status">Đang tải danh sách…</p>}
      <div className="panel-new-files">
        {shownFiles.map(item => <button key={item.id} type="button" aria-label={`Mở ${documentFilename(item)}`} title={documentFilename(item)} onClick={() => onOpenDocument(item)}>
          <DocumentFormatIcon format={item.format} /><strong>{documentFilename(item)}</strong>
          <small>{[item.version > 1 && `Phiên bản ${item.version}`, item.pages && `${item.pages} ${unitOf(item.format)}`].filter(Boolean).join(' · ')}</small>
        </button>)}
        {shownDrawings.map(item => <button key={item.code} type="button" aria-label={/^sơ đồ/i.test(item.title) ? `Mở ${item.title}` : `Mở sơ đồ ${item.title}`} title={item.title} onClick={() => onOpenDiagram(item.code)}>
          <DiagramIcon size={18} /><strong>{item.title}</strong><small>{kindNote(item.kind, item.title)}</small>
        </button>)}
      </div>
      {!busy && !error && !shownFiles.length && !shownDrawings.length && <p className="panel-new-note">
        {query ? 'Không có tệp nào khớp.' : 'Chưa có tệp nào. Tài liệu, slide, bảng tính và sơ đồ Peto làm sẽ nằm ở đây.'}
      </p>}
    </section>
  </div>;
}
