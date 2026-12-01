import './loading.css';

/**
 * Logo dùng chung cho màn hình mở trang và những vùng đang chờ dữ liệu.
 *
 * Bản "screen" (1/12/2026) giống màn khởi động của Companion (AIRI): logo và chữ "Peto" đứng đúng chỗ #boot-splash trong
 * index.html, rồi "Đang tải" và thanh chờ hiện ra ở dưới. Trang chưa biết tiến độ thật nên thanh chạy qua lại, không
 * hiện phần trăm. Khung đặt ở index.html, chuyển động ở loading.css.
 */
export function LoadingIndicator({ label, variant = 'panel' }: {
  label: string;
  variant?: 'screen' | 'panel' | 'icon';
}) {
  if (variant === 'screen') {
    return <div className="brand-loading--screen startup-screen" role="status" aria-label={label}>
      <div className="startup-brand" aria-hidden="true">
        <img className="startup-logo" src="/docs-assets/logo.webp" width="144" height="100" alt="" draggable={false} />
        <strong className="startup-name">Peto</strong>
      </div>
      <div className="startup-status" aria-hidden="true">
        <span className="startup-label">Đang tải</span>
        <span className="startup-track"><span className="startup-fill"><span className="startup-shine" /></span></span>
      </div>
    </div>;
  }
  return <div className={`brand-loading brand-loading--${variant}`} role="status" aria-label={label}>
    <div className="brand-loading-identity" aria-hidden="true">
      <div className="brand-loading-mark">
        <img src="/docs-assets/logo.webp" width="144" height="100" alt="" draggable={false} />
      </div>
    </div>
    {variant !== 'icon' && <div className="brand-loading-wait" aria-hidden="true">
      <span className="brand-loading-label">{label}<span className="brand-loading-dots">…</span></span>
      <span className="brand-loading-track"><span /></span>
    </div>}
  </div>;
}
