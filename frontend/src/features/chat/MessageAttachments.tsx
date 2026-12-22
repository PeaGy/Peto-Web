import { useState } from 'react';
import type { ChatAttachment } from '../../shared/api/api';
import { AttachmentIcon, FileGlyph, filePresentation, formatSize } from './files';
import { knownImage, rememberImage, singleImageFit } from './sentImageSize';
import ChatImageViewer from './ChatImageViewer';

function DocumentReading({ document }: { document: NonNullable<ChatAttachment['document']> }) {
  // Tệp đã đọc đủ không cần thêm dòng xác nhận dưới thẻ; OCR vẫn có lưu ý về độ chính xác.
  if (document.status === 'ready' && !document.ocr_pages) return null;
  return <details className={`document-details ${document.status === 'ready' ? 'ready' : 'limited'}`}>
    <summary>
      {document.status === 'ready' ? 'Đã đọc bằng OCR' : document.status === 'partial' ? 'Đọc được một phần' : 'Chưa đọc được'}
      {document.pages != null && ` · ${document.pages_read != null ? `${document.pages_read}/` : ''}${document.pages} trang`}
      {document.sheets != null && ` · ${document.sheets_read != null && document.sheets_read !== document.sheets ? `${document.sheets_read}/` : ''}${document.sheets} trang tính`}
      {document.status === 'partial' && !!document.ocr_pages && ' · có OCR'}
      {!!document.formulas && ` · ${document.formulas} công thức`}
      {!!document.formulas_unread && ` · ${document.formulas_unread} công thức MathType chưa đọc`}
      {!!document.images_unread && ` · ${document.images_unread} hình chưa xem được`}
    </summary>
    <p>{document.notice}</p>
  </details>;
}

function FileAttachment({ file, sent }: { file: ChatAttachment; sent: boolean }) {
  const presentation = filePresentation(file);
  const description = `${presentation.label} · ${formatSize(file.size)}`;
  return <div className={sent ? 'message-file-entry' : 'document-card'}>
    <a href={file.url || undefined} className={`file-chip${sent ? ' message-file-card' : ''}`} download={file.name}
      title={sent ? `${file.name} · ${description}` : undefined} aria-label={sent ? `${file.name}, ${description}` : undefined}>
      {sent ? <AttachmentIcon kind={presentation.kind} /> : <FileGlyph name={file.name} kind="file" />}
      <span className={sent ? 'message-file-copy' : undefined}>
        <strong>{file.name}</strong>
        <em>{sent ? description : formatSize(file.size)}</em>
      </span>
    </a>
    {file.document && <DocumentReading document={file.document} />}
  </div>;
}

/** `single`: ảnh duy nhất của tin đã gửi, hiện to và giữ tỉ lệ; ảnh trong nhóm là ô vuông theo chat.css. */
function ImageAttachment({ file, sent, single = false, onOpen }: { file: ChatAttachment; sent: boolean; single?: boolean; onOpen: () => void }) {
  const [dimensions, setDimensions] = useState(() => knownImage(file));
  const fit = single ? singleImageFit(dimensions) : null;
  return <a href={file.url} target="_blank" rel="noopener noreferrer" title={file.name}
    aria-haspopup="dialog" onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); onOpen();
    }}
    className={sent ? `message-image-link${single ? ' single' : ''}` : 'bubble-image-link'}
    style={fit ? { width: fit.width, height: fit.height } : undefined}>
    {/* Khung giữ chỗ trước khi ảnh tải, kể cả khi URL tạm được thay bằng URL máy chủ (sentImageSize.ts). */}
    <img src={file.url} alt={file.name} className={sent ? 'message-image' : 'bubble-image'}
      style={fit ? { objectPosition: fit.objectPosition } : undefined}
      onLoad={event => {
        const loaded = rememberImage(file, event.currentTarget);
        if (loaded) setDimensions(loaded);
      }} />
  </a>;
}

export default function MessageAttachments({ attachments, sent }: { attachments: ChatAttachment[]; sent: boolean }) {
  const [selectedImage, setSelectedImage] = useState<number | null>(null);
  const images = attachments.filter(file => file.kind === 'image' && file.url);
  const files = attachments.filter(file => file.kind !== 'image' || !file.url);
  return <>{!sent ? <div className="bubble-files">
    {attachments.map(file => file.kind === 'image' && file.url
      ? <ImageAttachment key={file.id} file={file} sent={false} onOpen={() => setSelectedImage(images.indexOf(file))} />
      : <FileAttachment key={file.id} file={file} sent={false} />)}
  </div> : <div className="message-attachments" role="group" aria-label="Đính kèm trong tin nhắn">
    {images.length > 0 && <div className="message-image-grid">
      {images.map((file, index) => <ImageAttachment key={file.id} file={file} sent single={images.length === 1} onOpen={() => setSelectedImage(index)} />)}
    </div>}
    {files.length > 0 && <div className="message-file-list">
      {files.map(file => <FileAttachment key={file.id} file={file} sent />)}
    </div>}
  </div>}
    {selectedImage !== null && images[selectedImage] && <ChatImageViewer images={images} index={selectedImage}
      onIndexChange={setSelectedImage} onClose={() => setSelectedImage(null)} />}
  </>;
}
