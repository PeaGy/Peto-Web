import type { ReactNode } from 'react';
import './notice.css';

/** warning: mất mạng, sắp hết mức; danger: việc vừa làm bị hỏng; info: Peto đang tự lo, bạn không cần làm gì. */
export type NoticeTone = 'warning' | 'danger' | 'info';

/**
 * Khung báo trên ô nhắn (mẫu C chủ web chọn 27/12/2026, theo Claude): bo tròn, rộng đúng bằng ô nhắn, biểu tượng nói mức
 * độ còn chữ giữ màu thường. Trò chuyện, Companion và Tạo ảnh dùng chung.
 */
export function Notice({ tone, children, actions, onClose, closeLabel = 'Đóng thông báo', className = '' }: {
  tone: NoticeTone; children: ReactNode; actions?: ReactNode; onClose?: () => void; closeLabel?: string; className?: string;
}) {
  return <div className={`notice-box ${className}`.trim()} data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
    <svg className="notice-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tone === 'info' ? <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>
        : <><path d="M10.4 4.2 2.9 17.3A1.9 1.9 0 0 0 4.5 20h15a1.9 1.9 0 0 0 1.6-2.7L13.6 4.2a1.9 1.9 0 0 0-3.2 0Z" /><path d="M12 9.5v4M12 16.7h.01" /></>}
    </svg>
    <span className="notice-text">{children}</span>
    {actions}
    {onClose && <button type="button" className="notice-close" aria-label={closeLabel} onClick={onClose}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
    </button>}
  </div>;
}
