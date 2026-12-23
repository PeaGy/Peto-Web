import { useState } from 'react';
import { PanelMenu } from '../panel/PanelMenu';
import { DownloadIcon } from './DocumentArtifactCard';
import { downloadDocument, type SavedDocument } from './documentApi';

type Download = 'docx' | 'pdf' | 'pptx' | 'xlsx';
const FORMATS: Record<Download, [string, string]> = {
  docx: ['Word (.docx)', 'Mở và sửa bằng Word'], pdf: ['PDF', 'In hoặc nộp bài'],
  pptx: ['PowerPoint (.pptx)', 'Mở và sửa bằng PowerPoint'], xlsx: ['Excel (.xlsx)', 'Có sẵn công thức'],
};
const downloadUrl = (item: Pick<SavedDocument, 'id' | 'version'>, format: string) => `/api/documents/${encodeURIComponent(item.id)}/export/${format}?version=${item.version}`;
/** Tệp nào tải được những kiểu gì, kiểu gốc đứng trước. Khớp với ``export`` ở backend. */
function downloads(item: Pick<SavedDocument, 'format' | 'style'>): Download[] {
  if (item.format === 'xlsx') return ['xlsx'];
  if (item.format === 'pptx') return ['pptx', 'pdf'];
  if (item.style === 'wordedit') return ['docx'];
  return item.format === 'pdf' ? ['pdf', 'docx'] : ['docx', 'pdf'];
}
const saveAs = (url: string, name: string) => { const link = document.createElement('a'); link.href = url; link.download = name; link.click(); };

/** Nút Tải xuống. ``ready`` (trang soạn) lưu nốt phần đang gõ rồi trả về bản cần tải; bản tự sửa phải dựng tệp nên tải qua
 * trang để báo được lỗi. */
export function DownloadMenu({ item, ready, onError }: { item: SavedDocument; ready?: () => Promise<SavedDocument | null>; onError?: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const formats = downloads(item);
  const name = (format: Download) => `${item.title}.${format}`;
  async function fetchFile(format: Download) {
    setBusy(true); onError?.('');
    try {
      const target = await ready!();
      if (!target) throw new Error('Chưa lưu được phần vừa viết nên chưa tải được. Bạn thử lại sau ít giây nhé.');
      if (target.format) { saveAs(downloadUrl(target, format), `${target.title}.${format}`); return; }
      const url = URL.createObjectURL(await downloadDocument(target, format as 'docx' | 'pdf'));
      saveAs(url, `${target.title}.${format}`);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { onError?.(error instanceof Error ? error.message : 'Chưa tải được tài liệu.'); }
    finally { setBusy(false); }
  }
  if (formats.length === 1) return <a className="panel-button" href={downloadUrl(item, formats[0])} download={name(formats[0])} aria-label={`Tải ${name(formats[0])}`}>
    <DownloadIcon /><span className="panel-button-label">Tải xuống</span></a>;
  return <PanelMenu label="Tải xuống" text={busy ? 'Đang tạo tệp…' : 'Tải xuống'} disabled={busy} menuLabel="Tải tài liệu" icon={<DownloadIcon />}>{close => formats.map(format => {
    const body = <><strong>{FORMATS[format][0]}</strong><small>{FORMATS[format][1]}</small></>;
    return ready ? <button key={format} type="button" role="menuitem" aria-label={`Tải ${name(format)}`} onClick={() => { close(); void fetchFile(format); }}>{body}</button>
      : <a key={format} role="menuitem" href={downloadUrl(item, format)} download={name(format)} aria-label={`Tải ${name(format)}`} onClick={close}>{body}</a>;
  })}</PanelMenu>;
}
