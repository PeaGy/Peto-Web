import { useEffect, useId, useRef, useState } from 'react';
import type { ImagineImage } from '../../shared/api/api';
import { readSourceFile, sourceFileProblem, type DraftSource } from './draftSource';
import { IMAGINE_STYLES, type ImagineStyle } from './imagineStyles';
import type { ImagineTemplate, TemplateDraft } from './imagineTemplates';
import SourceMenu from './SourceMenu';
import StudioIcon from './studioIcons';

const SHEET_RATIOS = ['auto', '1:1', '2:3', '3:2', '3:4', '9:16', '16:9'];
export type SheetDraft = TemplateDraft & { photo: DraftSource | null; style: ImagineStyle | null; aspect: string; count: number };
export const emptySheet = (template: ImagineTemplate, count: number): SheetDraft => ({ what: '', text: '', color: '', photo: null, style: template.style ?? null, aspect: template.aspect, count });

/** Phiếu của một mẫu: ảnh mẫu bên trái, các ô để điền bên phải. Chỉ gửi khi người dùng bấm "Tạo … ảnh". */
export default function TemplateSheet({ template, draft, recent, blocked, blockedReason, summary, onChange, onClose, onCreate }: {
  template: ImagineTemplate;
  draft: SheetDraft;
  recent: ImagineImage[];
  blocked: boolean;
  blockedReason?: string;
  /** Chất lượng và cỡ ảnh đang chọn ở ô nhập, ví dụ "Nhanh · 1K". */
  summary: string;
  onChange: (draft: SheetDraft) => void;
  onClose: () => void;
  onCreate: (draft: SheetDraft) => void;
}) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const live = useRef(draft); live.current = draft;
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  const set = (change: Partial<SheetDraft>) => onChange({ ...live.current, ...change });
  async function upload(files: File[]) {
    if (!files.length) return;
    const reason = files.length > 1 ? 'Mẫu này dùng một ảnh.' : sourceFileProblem(files);
    if (reason) { setProblem(reason); return; }
    setProblem(null);
    try { const photo = await readSourceFile(files[0]); set({ photo }); }
    catch (error) { setProblem(error instanceof Error ? error.message : 'Không đọc được ảnh. Bạn thử chọn lại nhé.'); }
  }
  const whatOptional = template.photo === 'required';
  const missing = template.photo === 'required' && !draft.photo ? 'Thêm ảnh của bạn để dùng mẫu này.' : !whatOptional && !draft.what.trim() ? `Điền ô “${template.whatLabel}” để bắt đầu.` : null;
  return <section className="sheet" aria-labelledby={`${id}-title`} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); }
  }}>
    <div className="sheet-picture">
      <button ref={back} type="button" className="library-round sheet-back" aria-label="Quay lại Tạo ảnh" onClick={onClose}><StudioIcon name="back" /></button>
      <img src={template.image} alt="" />
    </div>
    <form className="sheet-form" onSubmit={event => { event.preventDefault(); if (!missing && !blocked) onCreate(draft); }}>
      <div className="sheet-fields">
        <h1 id={`${id}-title`}>{template.label}</h1>
        <p className="sheet-hint">{template.hint}</p>
        {template.photo && <div className="sheet-field"><span className="sheet-label">Ảnh của bạn{template.photo === 'optional' && <small>Tùy chọn</small>}</span>
          <input ref={file} className="source-file-input" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Chọn ảnh cho mẫu"
            onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files); }} />
          <div className="sheet-photo">
            {draft.photo && <img src={draft.photo.preview} alt="Ảnh bạn đã chọn" />}
            <SourceMenu className="library-pill" label={draft.photo ? 'Đổi ảnh' : 'Thêm ảnh'} disabled={blocked} recent={recent} onUpload={() => file.current?.click()}
              onPick={image => { setProblem(null); set({ photo: { name: 'Ảnh đã tạo', preview: image.url, imageId: image.id } }); }}>
              <StudioIcon name="plus" />{draft.photo ? 'Đổi ảnh' : 'Thêm ảnh'}</SourceMenu>
            {draft.photo && <button type="button" className="library-round" aria-label="Bỏ ảnh" data-tip onClick={() => set({ photo: null })}><StudioIcon name="close" /></button>}
          </div>
          {problem && <p className="sheet-problem" role="alert">{problem}</p>}
        </div>}
        <label className="sheet-label" htmlFor={`${id}-what`}>{template.whatLabel}{whatOptional && <small>Tùy chọn</small>}</label>
        <textarea id={`${id}-what`} rows={3} maxLength={1500} value={draft.what} placeholder={`Ví dụ: ${template.example}`} onChange={event => set({ what: event.target.value })} />
        {template.text && <><label className="sheet-label" htmlFor={`${id}-text`}>Chữ trên ảnh<small>Tùy chọn</small></label>
          <input id={`${id}-text`} maxLength={120} value={draft.text} placeholder="Viết đúng chữ bạn muốn hiện" onChange={event => set({ text: event.target.value })} /></>}
        <span className="sheet-label" id={`${id}-style`}>Phong cách<small>Tùy chọn</small></span>
        <div className="sheet-styles" role="group" aria-labelledby={`${id}-style`}>{IMAGINE_STYLES.map(item => <button key={item.value} type="button" aria-pressed={draft.style === item.value}
          onClick={() => set({ style: draft.style === item.value ? null : item.value })}><img src={item.image} alt="" width="96" height="96" /><span>{item.label}</span></button>)}</div>
        <span className="sheet-label" id={`${id}-ratio`}>Tỉ lệ</span>
        <div className="sheet-choices" role="group" aria-labelledby={`${id}-ratio`}>{SHEET_RATIOS.map(ratio => <button key={ratio} type="button" aria-pressed={draft.aspect === ratio}
          onClick={() => set({ aspect: ratio })}>{ratio === 'auto' ? 'Tự động' : ratio}</button>)}</div>
        <span className="sheet-label" id={`${id}-count`}>Số ảnh</span>
        <div className="sheet-choices" role="group" aria-labelledby={`${id}-count`}>{[1, 2, 3, 4].map(value => <button key={value} type="button" aria-label={`${value} ảnh`} aria-pressed={draft.count === value}
          onClick={() => set({ count: value })}>{value}</button>)}</div>
        <label className="sheet-label" htmlFor={`${id}-color`}>Màu chủ đạo<small>Tùy chọn</small></label>
        <input id={`${id}-color`} maxLength={120} value={draft.color} placeholder="Ví dụ: xanh ngọc và kem" onChange={event => set({ color: event.target.value })} />
      </div>
      <div className="sheet-send"><p role="status">{missing ?? blockedReason ?? summary}</p><button type="submit" disabled={!!missing || blocked}>Tạo {draft.count} ảnh</button></div>
    </form>
  </section>;
}
