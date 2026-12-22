/**
 * Vài thứ nhỏ dùng chung khi hiện tệp đính kèm.
 *
 * Ô nhắn và bóng chat đều cần, mà `Composer.tsx` không được import ngược từ
 * `App.tsx` (vòng import), nên chúng nằm riêng ở đây.
 */

export interface DraftFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileGlyph({ name, kind }: { name: string; kind: "image" | "file" }) {
  if (kind === "image") return null;
  const ext = name.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE";
  return <span className="file-ext">{ext}</span>;
}

/** Loại tệp để chọn biểu tượng và tên loại, dùng chung cho ô nhắn và tin đã gửi. */
export function filePresentation(file: { name: string; mime: string; kind: 'image' | 'file' }) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (file.kind === 'image') return { kind: 'image', label: 'Ảnh' };
  if (extension === 'pdf' || file.mime === 'application/pdf') return { kind: 'pdf', label: 'PDF' };
  if (['xls', 'xlsx', 'xlsm', 'csv', 'tsv', 'ods'].includes(extension ?? '')) return { kind: 'sheet', label: 'Bảng tính' };
  if (['ppt', 'pptx', 'odp'].includes(extension ?? '')) return { kind: 'slides', label: 'Bài trình chiếu' };
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'html', 'css', 'json', 'yml', 'yaml', 'sh', 'sql', 'java', 'c', 'cpp', 'rs', 'go'].includes(extension ?? '')) return { kind: 'code', label: 'Mã nguồn' };
  if (['doc', 'docx', 'md', 'markdown', 'rtf', 'odt'].includes(extension ?? '')) return { kind: 'document', label: 'Tài liệu' };
  if (['txt', 'log'].includes(extension ?? '') || file.mime.startsWith('text/')) return { kind: 'text', label: 'Văn bản' };
  return { kind: 'file', label: 'Tệp' };
}

export function AttachmentIcon({ kind }: { kind: string }) {
  return <span className={`message-file-icon ${kind}`} aria-hidden="true">
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {kind === 'code' ? <><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14" /></>
        : kind === 'sheet' ? <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 9h16M4 15h16M10 9v12" /></>
        : kind === 'image' ? <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></>
        : <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8m-8 4h5" /></>}
    </svg>
  </span>;
}
