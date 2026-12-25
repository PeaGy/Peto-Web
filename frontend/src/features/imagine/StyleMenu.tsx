import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { IMAGINE_STYLES, imagineStyle, type ImagineStyle } from "./imagineStyles";

const COLUMNS = 4;

function StyleIcon() {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M14.5 4.5 19.5 9.5 11 18a3 3 0 0 1-2.1.9H5.1V15a3 3 0 0 1 .9-2.1Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    <path d="m12.5 6.5 5 5" stroke="currentColor" strokeWidth="1.8" />
  </svg>;
}
function NoneIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.6" /><path d="m6.5 17.5 11-11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>;
}

/**
 * Chip "Phong cách" cạnh Số ảnh/Tỉ lệ: mở lưới 4 cột, mỗi phong cách là một ảnh mẫu thật. Phím như StudioMenu: mở ra thì
 * con trỏ ở mục đang chọn, mũi tên lên/xuống nhảy cả hàng, Escape trả về chip. Menu canh theo hàng chip (không theo chip)
 * để lưới không tràn mép trên điện thoại.
 */
export default function StyleMenu({ value, disabled, iconOnly = false, onChange }: {
  value: ImagineStyle | null;
  disabled: boolean;
  /** Điện thoại: chỉ hiện biểu tượng hoặc ảnh mẫu, tên phong cách nằm trong nhãn nút. */
  iconOnly?: boolean;
  onChange: (value: ImagineStyle | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const current = imagineStyle(value);
  const options = [null, ...IMAGINE_STYLES.map(item => item.value)];

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    items.current[Math.max(0, options.indexOf(current?.value ?? null))]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function close() { setOpen(false); trigger.current?.focus({ preventScroll: true }); }
  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const list = items.current.filter((item): item is HTMLButtonElement => item !== null);
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => { event.preventDefault(); list[(to + list.length) % list.length]?.focus(); };
    if (event.key === "ArrowDown") move(at + COLUMNS);
    else if (event.key === "ArrowUp") move(at - COLUMNS);
    else if (event.key === "ArrowRight") move(at + 1);
    else if (event.key === "ArrowLeft") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(list.length - 1);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "Tab") setOpen(false);
  }

  return <div ref={root} className="studio-style" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className={"studio-chip" + (current ? " studio-chip-style" : "")} disabled={disabled}
      aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} aria-label={`Phong cách: ${current?.label ?? "Không"}`}
      onClick={() => setOpen(value => !value)}
      onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); } }}>
      {current ? <img className="studio-chip-thumb" src={current.image} alt="" /> : <StyleIcon />}
      {!iconOnly && <span>{current?.label ?? "Phong cách"}</span>}
    </button>
    {open && <div id={menuId} role="menu" aria-label="Phong cách" onKeyDown={onMenuKey} className="effort-options studio-style-grid">
      {options.map((option, index) => {
        const item = imagineStyle(option);
        const on = option === (current?.value ?? null);
        return <button key={option ?? "none"} ref={(element) => { items.current[index] = element; }} type="button" role="menuitemradio"
          aria-checked={on} aria-label={item?.label ?? "Không dùng phong cách"} className="studio-style-card"
          onClick={() => { onChange(option); close(); }}>
          <span className="studio-style-art">{item ? <img src={item.image} alt="" width="80" height="80" /> : <NoneIcon />}</span>
          <span aria-hidden="true">{item?.label ?? "Không"}</span>
        </button>;
      })}
    </div>}
  </div>;
}
