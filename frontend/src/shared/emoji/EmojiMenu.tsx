import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { closedEmojiToken, emojiNamed, emojiToken, loadEmoji, searchEmoji, type Emoji, type EmojiMatch } from './emojiSearch';
import './emojiMenu.css';

const GAP = 8;
/** Bộ gõ tiếng Việt xóa vài chữ rồi gõ lại: đợi một chút mới đóng bảng để nó không chớp. */
const CLOSE_DELAY = 60;

/** Thay một đoạn chữ như người dùng tự gõ: Ctrl+Z lùi lại được, và React nhận sự kiện input như thường. */
function replaceText(area: HTMLTextAreaElement, start: number, end: number, text: string) {
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, end);
  let done = false;
  try { done = document.execCommand('insertText', false, text); } catch { /* trình duyệt không có lệnh này */ }
  if (done) return;
  const value = area.value.slice(0, start) + text + area.value.slice(end);
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.setSelectionRange(start + text.length, start + text.length);
  area.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

/** Khoảng cách từ mép trái ô chữ tới chữ ở vị trí `at`. */
function caretLeft(area: HTMLTextAreaElement, at: number): number {
  const mirror = document.createElement('div'), mark = document.createElement('span'), style = getComputedStyle(area);
  for (const name of ['font', 'letterSpacing', 'padding', 'border', 'boxSizing', 'tabSize', 'textIndent'] as const) mirror.style[name] = style[name];
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '0', width: `${area.clientWidth}px`,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  // Cả mã chứ không riêng dấu ":": hết chỗ thì cả mã cùng xuống dòng.
  mark.textContent = /^\S+/.exec(area.value.slice(at))?.[0] ?? ':';
  mirror.append(area.value.slice(0, at), mark);
  document.body.append(mirror);
  const left = mark.offsetLeft;
  mirror.remove();
  return left;
}

/**
 * Bảng gợi ý emoji khi gõ `:` và hai chữ, như claude.ai (chủ web chọn 31/12/2026). Đặt cạnh ô chữ nào thì ô đó có bảng: nó
 * tự nghe phím của ô, nên phím ↑ ↓ Enter Tab Esc lúc bảng mở không lọt tới chỗ gửi tin hay hủy sửa.
 */
export default function EmojiMenu({ area }: { area: RefObject<HTMLTextAreaElement | null> }) {
  const [open, setOpen] = useState<{ start: number; end: number; rows: EmojiMatch[]; active: number } | null>(null);
  const shown = useRef(open);
  shown.current = open;
  const pick = useRef<(at: number) => void>(() => {});
  const menu = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    const box = area.current;
    if (!box) return;
    let list: Emoji[] | null = null, dismissed: number | null = null, closing = 0, alive = true;
    const show = (next: typeof open) => { window.clearTimeout(closing); shown.current = next; setOpen(next); };
    const closeSoon = () => { window.clearTimeout(closing); if (shown.current) closing = window.setTimeout(() => show(null), CLOSE_DELAY); };
    const before = () => box.selectionStart === box.selectionEnd ? box.value.slice(0, box.selectionStart) : '';

    function refresh() {
      const text = before(), token = emojiToken(text);
      if (dismissed !== null && box!.value[dismissed] !== ':') dismissed = null;
      if (!token || !list) return closeSoon();
      // Đã đóng bằng Esc thì gõ tiếp mã đó cũng không mở lại.
      if (token.start === dismissed) return show(null);
      const rows = searchEmoji(list, token.query);
      if (rows.length) show({ start: token.start, end: text.length, rows, active: 0 }); else closeSoon();
    }
    function onInput(event: Event) {
      const text = before(), kind = (event as InputEvent).inputType ?? '';
      if (!list) {
        if (/(?:^|\s):[^\s:]*$/.test(text)) void loadEmoji().then(loaded => { if (alive) { list = loaded; refresh(); } }, () => {});
        return;
      }
      // Gõ đủ ":sob:" thì đổi luôn; dán hay Ctrl+Z ra chữ đó thì để yên.
      const closed = kind === 'insertText' || kind === 'insertCompositionText' ? closedEmojiToken(text) : null;
      const char = closed && closed.start !== dismissed ? emojiNamed(list, closed.query) : undefined;
      if (closed && char) { show(null); replaceText(box!, closed.start, text.length, char); return; }
      refresh();
    }
    pick.current = at => {
      const now = shown.current, row = now?.rows[at];
      show(null);
      if (now && row) replaceText(box, now.start, now.end, row.char);
    };
    function onKey(event: KeyboardEvent) {
      const now = shown.current;
      if (!now || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        show({ ...now, active: (now.active + (event.key === 'ArrowDown' ? 1 : -1) + now.rows.length) % now.rows.length });
      } else if (event.key === 'Enter' || event.key === 'Tab') pick.current(now.active);
      else if (event.key === 'Escape') { dismissed = now.start; show(null); }
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    // Con trỏ rời khỏi mã (bấm chuột, phím ← →) thì đóng; mở chỉ khi gõ.
    const onSelection = () => {
      const now = shown.current;
      if (now && document.activeElement === box && box.selectionStart !== now.end) closeSoon();
    };
    const onBlur = () => show(null);
    box.addEventListener('input', onInput);
    box.addEventListener('keydown', onKey);
    box.addEventListener('blur', onBlur);
    document.addEventListener('selectionchange', onSelection);
    return () => {
      alive = false;
      window.clearTimeout(closing);
      box.removeEventListener('input', onInput);
      box.removeEventListener('keydown', onKey);
      box.removeEventListener('blur', onBlur);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, [area]);

  // Bảng nằm ngay trên ô (cả khung .composer, để không đè lên chữ), canh theo dấu ":"; ô sát mép trên thì mở xuống dưới.
  useLayoutEffect(() => {
    const box = area.current, element = menu.current, parent = element?.offsetParent;
    if (!open || !box || !element || !parent) return;
    const anchor = box.closest('.composer') ?? box, edge = box.closest('.messages');
    const outer = parent.getBoundingClientRect(), frame = anchor.getBoundingClientRect(), text = box.getBoundingClientRect();
    const below = Boolean(edge) && frame.top - edge!.getBoundingClientRect().top < element.offsetHeight + GAP + 64;
    const left = text.left + caretLeft(box, open.start);
    element.classList.toggle('below', below);
    element.style.left = `${Math.max(frame.left, Math.min(left, frame.right - element.offsetWidth)) - outer.left}px`;
    element.style.top = below ? `${frame.bottom - outer.top + GAP}px` : 'auto';
    element.style.bottom = below ? 'auto' : `${outer.bottom - frame.top + GAP}px`;
  });

  // Trình đọc màn hình đọc hàng đang chọn trong lúc con trỏ vẫn ở ô chữ.
  const active = open ? `${id}-${open.active}` : undefined;
  useEffect(() => {
    const box = area.current;
    if (!box || !active) return;
    box.setAttribute('aria-autocomplete', 'list');
    box.setAttribute('aria-controls', id);
    box.setAttribute('aria-activedescendant', active);
    return () => { for (const name of ['aria-autocomplete', 'aria-controls', 'aria-activedescendant']) box.removeAttribute(name); };
  }, [area, id, active]);

  return open && <ul ref={menu} id={id} role="listbox" aria-label="Emoji" className="effort-options emoji-options" onMouseDown={event => event.preventDefault()}>
    {open.rows.map((row, at) => <li key={row.name} id={`${id}-${at}`} role="option" aria-selected={at === open.active} className="effort-option emoji-option"
      onMouseMove={() => { if (at !== open.active) setOpen({ ...open, active: at }); }} onClick={() => pick.current(at)}>
      <span className="emoji-char">{row.char}</span><span className="emoji-name">:{row.name}:</span>
    </li>)}
  </ul>;
}
