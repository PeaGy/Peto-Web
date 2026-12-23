import { useEffect, useRef, useState } from 'react';
import { COVER_FIELDS, readCover, writeCover, type Cover, type Member } from './pageCover';
import { PageIcon } from './pageIcons';
import type { ChatImages } from './pageNodeViews';

const HINTS: Partial<Record<typeof COVER_FIELDS[number][0], string>> = {
  school: 'Trường Đại học…', kind: 'Báo cáo, Tiểu luận…', topic: 'Tên đề tài', instructor: 'ThS. …', place: 'TP. Hồ Chí Minh', date: 'tháng 12 năm 2026',
};
const logoNumber = (logo: string) => Number(/(\d+)\s*$/.exec(logo)?.[1] ?? 0);
export const EMPTY_COVER = '---\nloại: Báo cáo\n---';

/** Trang bìa rút gọn ở đầu trang soạn. Bấm vào để sửa từng ô; bìa thật dựng khi xem Bản Word và khi tải. */
export function CoverCard({ raw, editable, images, open, onOpen, onChange }: {
  raw: string; editable: boolean; images: ChatImages; open: boolean; onOpen: (open: boolean) => void; onChange: (raw: string | null) => void;
}) {
  const cover = readCover(raw), { fields } = cover, logo = images.url(logoNumber(cover.logo));
  const body = <>
    {logo && <img src={logo} alt="Logo trên bìa" />}
    {[fields.authority, fields.school, fields.faculty].filter(Boolean).map(text => <span key={text}>{text}</span>)}
    {fields.kind && <strong>{fields.kind}</strong>}
    {fields.topic && <b>{fields.topic}</b>}
    {fields.subtitle && <span>{fields.subtitle}</span>}
    {cover.members.length > 0 && <small>{cover.members.map(item => item.name).join(', ')}</small>}
    {(fields.place || fields.date) && <small>{[fields.place, fields.date].filter(Boolean).join(', ')}</small>}
  </>;
  return <>
    {editable ? <button type="button" className="page-cover" onClick={() => onOpen(true)} aria-label="Sửa trang bìa"><em>Trang bìa</em>{body}</button>
      : <div className="page-cover" role="group" aria-label="Trang bìa"><em>Trang bìa</em>{body}</div>}
    {open && <CoverDialog cover={cover} images={images} onClose={() => onOpen(false)} onSave={next => { onChange(next); onOpen(false); }} />}
  </>;
}

function CoverDialog({ cover, images, onClose, onSave }: { cover: Cover; images: ChatImages; onClose: () => void; onSave: (raw: string | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState(cover.fields);
  const [members, setMembers] = useState<Member[]>(cover.members.length ? cover.members : [{ name: '', code: '', note: '' }]);
  const [logo, setLogo] = useState(cover.logo);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const change = (index: number, part: Partial<Member>) => setMembers(list => list.map((item, at) => at === index ? { ...item, ...part } : item));
  return <dialog ref={dialog} className="text-edit-dialog page-cover-dialog" aria-labelledby="page-cover-title" onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); onSave(writeCover({ fields, members, logo })); }}>
      <h2 id="page-cover-title">Trang bìa</h2>
      <p>Trường, khoa, giảng viên và người thực hiện để trống thì bìa chừa dòng chấm để bạn điền tay.</p>
      <div className="page-cover-fields">
        {COVER_FIELDS.map(([key, , label]) => <label key={key}><span>{label}</span>
          <input className="text-field" maxLength={200} placeholder={HINTS[key]} value={fields[key] ?? ''} onChange={event => setFields(old => ({ ...old, [key]: event.target.value }))} /></label>)}
        <label><span>Logo</span><select className="text-field" value={logoNumber(logo) || ''} onChange={event => setLogo(event.target.value ? `anh-${event.target.value}` : '')}>
          <option value="">Không có logo</option>
          {logoNumber(logo) > 0 && !images.url(logoNumber(logo)) && <option value={logoNumber(logo)}>Ảnh {logoNumber(logo)}</option>}
          {images.list.map(item => <option key={item.number} value={item.number}>Ảnh {item.number}: {item.filename}</option>)}
        </select></label>
      </div>
      <fieldset className="page-cover-members"><legend>Người thực hiện</legend>
        {members.map((item, index) => <div key={index}>
          <input className="text-field" aria-label={`Họ tên người ${index + 1}`} placeholder="Họ tên" maxLength={80} value={item.name} onChange={event => change(index, { name: event.target.value })} />
          <input className="text-field" aria-label={`Mã số người ${index + 1}`} placeholder="Mã số" maxLength={30} value={item.code} onChange={event => change(index, { code: event.target.value })} />
          <button type="button" aria-label={`Bỏ người ${index + 1}`} onClick={() => setMembers(list => list.length > 1 ? list.filter((_, at) => at !== index) : [{ name: '', code: '', note: '' }])}><PageIcon name="trash" size={16} /></button>
        </div>)}
        {members.length < 15 && <button type="button" className="page-cover-add" onClick={() => setMembers(list => [...list, { name: '', code: '', note: '' }])}><PageIcon name="plus" size={16} />Thêm người</button>}
      </fieldset>
      <div><button type="button" className="danger-button page-cover-remove" onClick={() => onSave(null)}>Bỏ trang bìa</button><button type="button" onClick={onClose}>Hủy</button><button type="submit">Xong</button></div>
    </form>
  </dialog>;
}
