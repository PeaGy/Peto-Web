import { SettingsIcon } from '../features/settings/settingsUi';
import './chatHeader.css';

/**
 * Thanh trên của hội thoại đang mở, kiểu Claude (chủ web chọn mẫu "Như Claude" ngày 4/12/2026): tên hội thoại bên trái
 * bấm được để mở menu hội thoại, nút Chia sẻ bên phải mở bảng chia sẻ thả xuống ngay dưới nút.
 */
export function ConversationTitleButton({ title, open, onOpen }: {
  title: string; open: boolean; onOpen: (rect: DOMRect) => void;
}) {
  const label = title || 'Chưa có tiêu đề';
  // Tên dài bị cắt "…": rê chuột thì tooltip hiện đủ tên (data-tip-overflow chỉ hiện khi chữ bị cắt).
  // Tên đọc được: "Hội thoại: …" (vẫn chứa đúng chữ đang hiện), để không trùng tên với dòng của nó ở thanh bên.
  return <button type="button" className="chat-title-button" aria-label={`Hội thoại: ${label}`} aria-haspopup="dialog"
    aria-expanded={open} data-tip={label}
    onClick={event => onOpen(event.currentTarget.getBoundingClientRect())}>
    <span data-tip-overflow>{label}</span>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>;
}

export function ShareButton({ open, onOpen }: { open: boolean; onOpen: (rect: DOMRect) => void }) {
  // Trên điện thoại chữ "Chia sẻ" ẩn đi, nên tên của nút nằm ở aria-label.
  return <button type="button" className="chat-share-button" aria-label="Chia sẻ" aria-haspopup="dialog" aria-expanded={open}
    onClick={event => onOpen(event.currentTarget.getBoundingClientRect())}>
    <SettingsIcon name="share" /><span aria-hidden="true">Chia sẻ</span>
  </button>;
}
