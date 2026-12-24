import { useId, useRef, type CSSProperties, type ReactNode } from "react";
import './settingsChoice.css';

/*
 * Mảnh ghép chung của Cài đặt, theo Cài đặt của Claude: mỗi hàng có nhãn và lời giải thích bên trái, nút điều khiển bên
 * phải. Hộp Cài đặt chung dùng kiểu "Kẻ thoáng" (24/12/2026): không vạch ngăn, các nhóm cách nhau bằng khoảng trống;
 * trang Cài đặt Companion vẽ mỗi nhóm thành một thẻ.
 */

/** Biểu tượng nét 1.7px cùng họ với thanh bên, cho danh sách mục của Cài đặt và menu tài khoản. */
const ICONS = {
  pencil: <><path d="m14.5 5 4.5 4.5M4 20l4.5-1 11-11a3.2 3.2 0 0 0-4.5-4.5L4 14.5Z" /></>,
  data: <><ellipse cx="12" cy="6" rx="7" ry="2.7" /><path d="M5 6v12c0 1.5 3.1 2.7 7 2.7s7-1.2 7-2.7V6M5 12c0 1.5 3.1 2.7 7 2.7s7-1.2 7-2.7" /></>,
  photo: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m4 17 5-5 4 4 3-3 4 4" /></>,
  reset: <><path d="M4 10a8 8 0 1 1 1 7M4 4v6h6" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  connectors: <><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.5" /><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.5" /><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.5" /><path d="M17.25 14v6.5M14 17.25h6.5" /></>,
  archive: <><rect x="3.5" y="4" width="17" height="4" rx="1" /><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" /><path d="m6.5 7 .9 11.6A1.5 1.5 0 0 0 8.9 20h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10 11v5.5M14 11v5.5" /></>,
  palette: <>
    <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1 0 1.7-.7 1.7-1.6 0-.5-.2-.9-.5-1.2a1.7 1.7 0 0 1 1.2-2.9h2A4.6 4.6 0 0 0 21 10.2C21 6.5 17 3.5 12 3.5Z" />
    <circle cx="7.7" cy="11.2" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="7.6" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="15" cy="7.9" r="1.05" fill="currentColor" stroke="none" />
  </>,
  user: <><circle cx="12" cy="8.4" r="3.7" /><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" /></>,
  character: <><circle cx="12" cy="12" r="8.5" /><path d="M8 14.5a4.5 4.5 0 0 0 8 0M8.5 9.5v1M15.5 9.5v1" /></>,
  idcard: <>
    <rect x="3.5" y="5.5" width="17" height="13" rx="3" />
    <circle cx="9" cy="10.8" r="2" />
    <path d="M5.9 15.8c.6-1.3 1.7-2 3.1-2s2.5.7 3.1 2M14.5 10h3.5M14.5 13.5h2.5" />
  </>,
  terminal: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="m7.5 9.5 3 2.5-3 2.5M12.5 15h4" /></>,
  wave: <path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 8v8M20 10.5v3" />,
  chart: <><path d="M4.5 19.5h15" /><path d="M7.5 16v-4M12 16V8M16.5 16v-6" /></>,
  bookmark: <path d="M7.5 4h9a1 1 0 0 1 1 1v15l-5.5-3.6L6.5 20V5a1 1 0 0 1 1-1Z" />,
  globe: <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.2 2.4 3.3 5.2 3.3 8.5s-1.1 6.1-3.3 8.5c-2.2-2.4-3.3-5.2-3.3-8.5s1.1-6.1 3.3-8.5Z" />
  </>,
  gear: <>
    <circle cx="12" cy="12" r="3.1" />
    <path strokeWidth="1.5" d="M19.4 14.2a1.6 1.6 0 0 0 .32 1.77l.06.06a1.9 1.9 0 1 1-2.7 2.7l-.05-.06a1.6 1.6 0 0 0-1.78-.32 1.6 1.6 0 0 0-.96 1.46v.17a1.9 1.9 0 1 1-3.8 0v-.09a1.6 1.6 0 0 0-1.05-1.46 1.6 1.6 0 0 0-1.77.32l-.06.06a1.9 1.9 0 1 1-2.7-2.7l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.46-.96h-.17a1.9 1.9 0 0 1 0-3.8h.09a1.6 1.6 0 0 0 1.46-1.05 1.6 1.6 0 0 0-.32-1.78l-.06-.05a1.9 1.9 0 1 1 2.7-2.7l.06.06a1.6 1.6 0 0 0 1.77.32h.08a1.6 1.6 0 0 0 .96-1.46v-.17a1.9 1.9 0 1 1 3.8 0v.09a1.6 1.6 0 0 0 .96 1.46 1.6 1.6 0 0 0 1.78-.32l.05-.06a1.9 1.9 0 1 1 2.7 2.7l-.06.06a1.6 1.6 0 0 0-.32 1.77v.08a1.6 1.6 0 0 0 1.46.96h.17a1.9 1.9 0 0 1 0 3.8h-.09a1.6 1.6 0 0 0-1.46.96Z" />
  </>,
  help: <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.7" />
    <circle cx="12" cy="16.9" r=".95" fill="currentColor" stroke="none" />
  </>,
  logout: <><path d="M14 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h7" /><path d="M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5" /></>,
  more: <>{[6, 12, 18].map((x) => <circle key={x} cx={x} cy="12" r="1.3" fill="currentColor" stroke="none" />)}</>,
  chevronRight: <path d="m9.5 6 6 6-6 6" />,
  chevronLeft: <path d="m14.5 6-6 6 6 6" />,
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  external: <path d="M10 5.5H7A2.5 2.5 0 0 0 4.5 8v9A2.5 2.5 0 0 0 7 19.5h9a2.5 2.5 0 0 0 2.5-2.5v-3M14 4.5h5.5V10M19.5 4.5 11.5 12.5" />,
  share: <><path d="M12 3.5v11M7.5 8 12 3.5 16.5 8" /><path d="M5 12.5V18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.5" /></>,
  monitor: <><rect x="3.5" y="4.5" width="17" height="11.5" rx="2.5" /><path d="M9 20h6M12 16v4" /></>,
  sun: <>
    <circle cx="12" cy="12" r="3.8" />
    <path d="M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M5.6 18.4l1.3-1.3M17.1 6.9l1.3-1.3" />
  </>,
  moon: <path d="M19.5 14.3A7.8 7.8 0 0 1 9.7 4.5a7.8 7.8 0 1 0 9.8 9.8Z" />,
} satisfies Record<string, ReactNode>;

export type SettingsIconName = keyof typeof ICONS;

export function SettingsIcon({ name, size = 18 }: { name: SettingsIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/**
 * Một hàng. `htmlFor` nối nhãn với ô nhập (không bọc ô nhập trong <label>: iOS Safari có khi không cho sửa ô nằm trong
 * phần tử user-select: none, xem ProfileSettings). `labelId` là mã nhãn mà Dropdown mượn làm tên bảng lựa chọn.
 */
export function SettingsRow({ label, desc, descId, htmlFor, labelId, stack, className, children }: {
  label: ReactNode;
  desc?: ReactNode;
  descId?: string;
  htmlFor?: string;
  labelId?: string;
  /** Nút điều khiển nằm dưới nhãn, rộng hết hàng (ô nhập dài). */
  stack?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={["settings-row", stack && "stack", className].filter(Boolean).join(" ")}>
      <div className="settings-row-text">
        {htmlFor
          ? <label className="settings-row-label" htmlFor={htmlFor} id={labelId}>{label}</label>
          : <span className="settings-row-label" id={labelId}>{label}</span>}
        {desc && <p className="settings-row-desc" id={descId}>{desc}</p>}
      </div>
      {children && <div className="settings-row-control">{children}</div>}
    </div>
  );
}

/** Một nhóm hàng, có hoặc không có tiêu đề nhỏ. `action`: nút của cả nhóm, đứng ngang tiêu đề; `null` là chưa có
 * nút nhưng giữ sẵn chỗ, để tiêu đề không xê dịch khi nút hiện ra. */
export function SettingsGroup({ title, titleId, desc, descId, action, className, children }: {
  title?: ReactNode;
  titleId?: string;
  desc?: ReactNode;
  descId?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const heading = title && <h3 className="settings-group-title" id={titleId}>{title}</h3>;
  return (
    <div className={className ? `settings-group ${className}` : "settings-group"}>
      {desc !== undefined || action !== undefined ? <div className="settings-group-head">
        <div>{heading}{desc && <p className="settings-group-desc" id={descId}>{desc}</p>}</div>
        {action}
      </div> : heading}
      <div className="settings-group-body">{children}</div>
    </div>
  );
}

/**
 * Chỗ của một dữ liệu đang tải (24/12/2026, theo Cài đặt của Claude): nội dung giữ chỗ vẫn nằm đó nhưng ẩn đi, khối xám
 * phủ đúng bằng chỗ ấy, nên khi dữ liệu tới không hàng nào nhảy. Chữ đã biết trước (nhãn, tiêu đề, nút) thì để ngoài,
 * hiện ngay. Khối xám chỉ hiện sau 250 ms: mạng nhanh thì không thấy gì chớp.
 *
 * `width`: bề ngang vạch xám của một dòng chữ. `solid`: phủ kín cả khối (nút, công tắc, ô nhập).
 */
export function Pending({ on, width, solid, block, className, children }: {
  on: boolean;
  width?: string;
  solid?: boolean;
  /** Chiếm cả dòng thay vì nằm trong dòng chữ. */
  block?: boolean;
  className?: string;
  children: ReactNode;
}) {
  // Chỉ mờ hiện khi dữ liệu vừa tới; có sẵn từ đầu thì vẽ thẳng.
  const waited = useRef(on);
  if (on) waited.current = true;
  return (
    <span
      className={["settings-pending", solid && "solid", block && "block", className].filter(Boolean).join(" ")}
      data-state={on ? "waiting" : waited.current ? "arrived" : undefined}
      style={on && width ? { "--pending-width": width } as CSSProperties : undefined}
      aria-hidden={on || undefined}
      inert={on}
    >
      {children}
    </span>
  );
}

/** Câu báo đang tải chỉ cho trình đọc màn hình: mắt đã thấy các khối xám. */
export function LoadingNote({ on, label }: { on: boolean; label: string }) {
  return on ? <span className="sr-only" role="status" aria-label={label}>{label}</span> : null;
}

/** Vài hàng giữ chỗ cho một danh sách chưa biết có gì: tên, dòng phụ và (nếu có) nút ở cuối hàng. */
export function PendingRows({ rows = 3, action = true }: { rows?: number; action?: boolean }) {
  return <>{Array.from({ length: rows }, (_, index) => (
    <div key={index} className="settings-row" aria-hidden="true">
      <div className="settings-row-text">
        <Pending on block width={`${46 - index * 6}%`}><span className="settings-row-label">Đang tải</span></Pending>
        <Pending on block width={`${64 - index * 7}%`}><span className="settings-row-desc">Đang tải</span></Pending>
      </div>
      {action && <div className="settings-row-control"><Pending on solid><span className="settings-button">Mở</span></Pending></div>}
    </div>
  ))}</>;
}

/** Không tải được một danh sách: câu báo và nút thử lại. */
export function LoadFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="settings-row settings-failed">
      <span role="alert">{text}</span>
      <button type="button" className="settings-button" onClick={onRetry}>Thử lại</button>
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Có biểu tượng thì nút chỉ hiện biểu tượng; nhãn thành tên đọc và chú thích khi rê chuột. */
  icon?: ReactNode;
  hint?: string;
}

/**
 * Nút chọn liền khối như "Theme" trong Cài đặt của Claude. Bên trong là nhóm radio thật, nên mũi tên trái phải đổi lựa
 * chọn và trình đọc màn hình đọc đúng "đang chọn".
 */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <div className={options.some((item) => item.icon) ? "settings-seg icons" : "settings-seg"} role="radiogroup" aria-label={label}>
      {options.map((item) => (
        <label key={item.value} data-tip={item.hint ?? (item.icon ? item.label : undefined)}>
          <input
            type="radio"
            name={name}
            value={item.value}
            checked={item.value === value}
            aria-label={item.icon ? item.label : undefined}
            onChange={() => onChange(item.value)}
          />
          <span>{item.icon ?? item.label}</span>
        </label>
      ))}
    </div>
  );
}

/** Công tắc bật tắt ở bên phải một hàng. */
export function SettingsSwitch({ id, label, checked, disabled, onChange }: {
  id?: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <span className="settings-switch">
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </span>
  );
}
