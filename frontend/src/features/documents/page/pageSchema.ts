import { Schema, type NodeSpec, type MarkSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

/** Lược đồ của trang soạn: đúng những gì bản xuất Word và PDF của Peto hiểu (backend/features/documents/export.py), không
 * hơn, để thứ người dùng thấy trên trang luôn ra được tệp. Công thức, ảnh và mục lục là khối riêng, không gõ lẫn vào được. */
const tex = (dom: HTMLElement) => dom.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || false;
const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
  heading: {
    group: 'block', content: 'inline*', defining: true, attrs: { level: { default: 2 } },
    parseDOM: [1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: node => [`h${node.attrs.level}`, 0],
  },
  blockquote: { group: 'block', content: 'block+', defining: true, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
  code_block: {
    group: 'block', content: 'text*', marks: '', code: true, defining: true, attrs: { info: { default: '' } },
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }], toDOM: () => ['pre', ['code', { spellcheck: 'false' }, 0]],
  },
  horizontal_rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
  bullet_list: { group: 'block', content: 'list_item+', attrs: { tight: { default: true } }, parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
  ordered_list: {
    group: 'block', content: 'list_item+', attrs: { order: { default: 1 }, tight: { default: true } },
    parseDOM: [{ tag: 'ol', getAttrs: dom => ({ order: Number((dom as HTMLElement).getAttribute('start')) || 1 }) }],
    toDOM: node => node.attrs.order === 1 ? ['ol', 0] : ['ol', { start: node.attrs.order }, 0],
  },
  list_item: { content: 'block+', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
  /** Ảnh N đã gửi trong cuộc trò chuyện; số 0 là chỗ chừa để dán ảnh trong Word. */
  figure: {
    group: 'block', atom: true, draggable: true, attrs: { number: { default: 0 }, caption: { default: '' } },
    parseDOM: [{ tag: 'figure[data-number]', getAttrs: dom => ({ number: Number((dom as HTMLElement).dataset.number), caption: (dom as HTMLElement).dataset.caption ?? '' }) }],
    toDOM: node => ['figure', { 'data-number': node.attrs.number, 'data-caption': node.attrs.caption }],
  },
  toc: { group: 'block', atom: true, parseDOM: [{ tag: 'div[data-toc]' }], toDOM: () => ['div', { 'data-toc': '' }] },
  math_block: {
    group: 'block', atom: true, attrs: { latex: { default: '' } }, leafText: node => `$$${node.attrs.latex}$$`,
    parseDOM: [{ tag: 'div[data-math]', getAttrs: dom => ({ latex: (dom as HTMLElement).dataset.math }) },
      { tag: 'span.katex-display', priority: 60, getAttrs: dom => { const latex = tex(dom as HTMLElement); return latex ? { latex } : false; } }],
    toDOM: node => ['div', { 'data-math': node.attrs.latex }],
  },
  ...tableNodes({
    tableGroup: 'block', cellContent: 'paragraph',
    cellAttributes: { align: {
      default: null, getFromDOM: dom => (dom as HTMLElement).style.textAlign || null,
      setDOMAttr: (value, attrs) => { if (value) attrs.style = `text-align:${value}`; },
    } },
  }),
  text: { group: 'inline' },
  /** ``soft``: xuống dòng thường trong Markdown. Bản xuất Word coi nó là xuống dòng thật, nên trang cũng vẽ như vậy. */
  hard_break: { group: 'inline', inline: true, selectable: false, attrs: { soft: { default: false } }, leafText: () => '\n', parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  math_inline: {
    group: 'inline', inline: true, atom: true, attrs: { latex: { default: '' }, display: { default: false } }, leafText: node => `$${node.attrs.latex}$`,
    parseDOM: [{ tag: 'span[data-math]', getAttrs: dom => ({ latex: (dom as HTMLElement).dataset.math }) },
      { tag: 'span.katex', getAttrs: dom => { const latex = tex(dom as HTMLElement); return latex ? { latex } : false; } }],
    toDOM: node => ['span', { 'data-math': node.attrs.latex }],
  },
  /** Ảnh nằm giữa câu: hiện một nhãn nhỏ, giữ nguyên địa chỉ. Peto không tải ảnh từ địa chỉ ngoài. */
  image_inline: {
    group: 'inline', inline: true, atom: true, attrs: { src: { default: '' }, alt: { default: '' } },
    toDOM: node => ['span', { class: 'page-image-chip' }, `Ảnh: ${node.attrs.alt || 'không có mô tả'}`],
  },
};
const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {}, title: { default: '' } }, inclusive: false,
    parseDOM: [{ tag: 'a[href]', getAttrs: dom => { const href = (dom as HTMLElement).getAttribute('href') ?? ''; return safeLink(href) ? { href } : false; } }],
    toDOM: mark => ['a', { href: safeLink(mark.attrs.href) ? mark.attrs.href : undefined, rel: 'noopener noreferrer', target: '_blank' }, 0],
  },
  strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }, { style: 'font-weight', getAttrs: value => /^(bold(er)?|[6-9]\d\d)$/.test(value as string) && null }], toDOM: () => ['strong', 0] },
  em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }], toDOM: () => ['em', 0] },
  strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }], toDOM: () => ['s', 0] },
  code: { parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
};
export const safeLink = (href: string) => /^(https?:\/\/|mailto:)/i.test(href.trim());
export const schema = new Schema({ nodes, marks });
