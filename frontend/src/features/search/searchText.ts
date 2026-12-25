/**
 * Tìm chữ theo đúng luật của máy chủ (`Query` trong storage/search.py): đúng cả cụm, không thì đủ mọi từ đứng gần nhau; không
 * phân biệt dấu và chữ hoa. Từ rời phải khớp trọn từ, riêng từ cuối từ ba chữ cái được gõ chưa hết.
 */
export type Span = [start: number, end: number];

const NEAR = 80;
const known = new Map<string, string>();
function foldLetter(letter: string) {
  let folded = known.get(letter);
  if (folded === undefined) {
    folded = /\s/.test(letter) ? ' ' : letter.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
    known.set(letter, folded);
  }
  return folded;
}
const inWord = (letter: string | undefined) => letter !== undefined && /[\p{L}\p{N}_]/u.test(letter);

/** Các đoạn khớp trong `text`, theo thứ tự và không chồng nhau. */
export function findSpans(text: string, query: string): Span[] {
  const phrase = [...query].map(foldLetter).join('').split(' ').filter(Boolean).join(' ');
  if (!phrase) return [];
  let line = '';
  // Chữ gốc ứng với từng chữ đã bỏ dấu; dấu viết rời dính theo chữ đứng trước nó.
  const starts: number[] = [];
  let at = 0;
  for (const letter of text) {
    const folded = foldLetter(letter);
    line += folded;
    // Theo từng đơn vị UTF-16 như `line.indexOf`: emoji dài hai đơn vị.
    for (let index = 0; index < folded.length; index++) starts.push(at);
    at += letter.length;
  }
  starts.push(text.length);
  // Vị trí tính trên `line`; đổi sang chữ gốc ở bước cuối.
  const all = (wanted: string, whole: boolean, unfinished = false) => {
    const spans: Span[] = [];
    for (let from = line.indexOf(wanted); from >= 0; from = line.indexOf(wanted, from + wanted.length)) {
      const end = from + wanted.length;
      if (!whole || !inWord(line[from - 1]) && (unfinished || !inWord(line[end]))) spans.push([from, end]);
    }
    return spans;
  };
  const original = (spans: Span[]) => spans.map(([from, end]): Span => [starts[from], starts[end]]);
  const whole = all(phrase, true);
  if (whole.length) return original(whole);
  const partial = all(phrase, false);
  const typed = phrase.split(' '), words = [...new Set(typed)];
  if (partial.length || words.length === 1) return original(partial);
  const hits = words.flatMap((word, index) => all(word, true, word === typed.at(-1) && word.length >= 3).map(([from, end]) => ({ from, end, index })))
    .sort((a, b) => a.from - b.from || b.end - a.end);
  const kept = new Set<number>();
  hits.forEach((first, start) => {
    const seen = new Set<number>();
    for (let index = start; index < hits.length && hits[index].end - first.from <= NEAR; index++) {
      seen.add(hits[index].index);
      if (seen.size < words.length) continue;
      for (let inside = start; inside <= index; inside++) kept.add(inside);
      break;
    }
  });
  const found = hits.filter((_, index) => kept.has(index)).map(({ from, end }): Span => [from, end]);
  return original(found.filter((item, index) => !found.slice(0, index).some(before => before[1] > item[0])));
}

/** Chia chữ thành các mảnh để tô đậm chỗ khớp. */
export function markParts(text: string, query: string): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (const [start, end] of findSpans(text, query)) {
    if (start > from) parts.push({ text: text.slice(from, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    from = end;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}

const BLOCK = 'p, li, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6, div';

/** Các đoạn khớp trong một tin nhắn đang hiện, kể cả khi chỗ khớp nằm vắt qua chữ đậm hay liên kết. */
export function findRanges(root: HTMLElement, query: string): Range[] {
  const nodes: { node: Text; at: number }[] = [];
  let text = '', block: Element | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const own = node.parentElement?.closest(BLOCK) ?? null;
    if (own !== block && text) text += '\n';
    block = own;
    nodes.push({ node, at: text.length });
    text += node.data;
  }
  const place = (offset: number, end: boolean) => {
    for (let index = nodes.length - 1; index >= 0; index--) {
      const { node, at } = nodes[index];
      if (end ? at < offset : at <= offset) return { node, offset: Math.min(offset - at, node.data.length) };
    }
    return { node: nodes[0].node, offset: 0 };
  };
  return findSpans(text, query).map(([start, end]) => {
    const range = document.createRange(), from = place(start, false), to = place(end, true);
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range;
  });
}

const MARK = 'search-hit';
let clearing: ReturnType<typeof setTimeout> | undefined;
/** Tô chỗ khớp trong vài giây bằng CSS Highlight, không chạm vào DOM của React. Trình duyệt cũ thì bỏ qua. */
function markRanges(ranges: Range[]) {
  if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return;
  CSS.highlights.set(MARK, new Highlight(...ranges));
  clearTimeout(clearing);
  clearing = setTimeout(() => CSS.highlights.delete(MARK), 4000);
}

/** Đưa chỗ khớp đầu tiên của một tin nhắn ra giữa màn hình; tin dài đang gập mà che mất nó thì mở ra. Không thấy thì trả false. */
export function showMatch(message: HTMLElement, query: string): boolean {
  const content = message.querySelector<HTMLElement>('[data-message-content]');
  const ranges = content ? findRanges(content, query) : [];
  if (!ranges.length) return false;
  const holder = ranges[0].startContainer.parentElement!;
  const fold = holder.closest<HTMLElement>('.user-fold.folded');
  if (fold && ranges[0].getBoundingClientRect().bottom > fold.getBoundingClientRect().bottom - 48) {
    fold.parentElement?.querySelector<HTMLButtonElement>('.user-fold-toggle')?.click();
  }
  // Chỗ khớp nằm trong phần đang đóng (báo cáo nghiên cứu): để trang tới tin nhắn như thường.
  if (!holder.getClientRects().length) return false;
  markRanges(ranges);
  requestAnimationFrame(() => {
    holder.scrollIntoView({ block: 'center', behavior: 'instant' });
    // Đoạn chứa chữ khớp có thể cao hơn màn hình (tin dài của người dùng là một đoạn): canh theo chính chữ đó.
    const scroller = message.closest<HTMLElement>('.messages'), hit = ranges[0].getBoundingClientRect();
    if (!scroller || !hit.height) return;
    const view = scroller.getBoundingClientRect();
    scroller.scrollBy({ top: hit.top + hit.height / 2 - view.top - view.height / 2, behavior: 'instant' });
  });
  return true;
}
