import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import type { Mark, Node } from 'prosemirror-model';
import { extractMath, PLACEHOLDER, restoreMath, stripMarks, type Formula } from './mathText';
import { splitCover } from './pageCover';
import { schema } from './pageSchema';

/* Markdown ⇄ trang soạn. Đọc bằng markdown-it cấu hình như máy chủ. Ghi lại thì khối nào người dùng không đụng tới được
   chép đúng nguyên văn: ProseMirror giữ nguyên đối tượng của khối không đổi, nên chỉ cần nhớ nguyên văn theo đối tượng. Khối
   có sửa mới được viết lại, rồi đọc thử để chắc là ra đúng nội dung đang thấy trên trang. */
const parser = new MarkdownIt('commonmark', { html: false, maxNesting: 20 } as object).enable(['table', 'strikethrough']);
// Giữ địa chỉ đúng như đã viết; máy chủ tự mã hóa lúc xuất tệp.
parser.normalizeLink = url => url;
const IMAGE = /^#?(?:anh|ảnh)[-_: ]?(\d{1,3})$/i, SLOT = /^#?(?:khung[-_ ]?(?:anh|ảnh)|slot|placeholder|cho[-_ ]?anh|chỗ[-_ ]?ảnh)$/i;
const TOC = /^\[(?:toc|mục lục)\]$/i;
const { nodes: N, marks: M } = schema;
/** Ký tự không bề ngang, viết cạnh dấu đậm hay nghiêng khi Markdown không nhận dấu dính liền chữ. Đọc lại thì bỏ. */
const GLUE = '\u200b', GLUE_CODE = '&#8203;';
const MARKS: Record<string, string> = { strong: 'strong', em: 'em', s: 'strike' };
const link = (value: string) => { try { return decodeURI(value).normalize('NFC').trim(); } catch { return value; } };

function inline(tokens: Token[], formulas: Formula[]): Node[] {
  const out: Node[] = [];
  let marks: readonly Mark[] = [];
  for (const token of tokens) {
    if (token.type === 'text' || token.type === 'text_special') {
      const parts = token.content.replaceAll(GLUE, '').split(new RegExp(PLACEHOLDER, 'g'));
      parts.forEach((part, index) => {
        if (index % 2) {
          const formula = formulas[Number(part)];
          if (formula) out.push(N.math_inline.create({ latex: formula.latex, display: formula.display }, null, marks));
        } else if (part) out.push(schema.text(part, marks));
      });
    } else if (token.type === 'code_inline') {
      const text = restoreMath(token.content, formulas);
      if (text) out.push(schema.text(text, M.code.create().addToSet(marks)));
    } else if (token.type === 'softbreak' || token.type === 'hardbreak') out.push(N.hard_break.create({ soft: token.type === 'softbreak' }));
    else if (token.type === 'image') out.push(N.image_inline.create({ src: restoreMath(token.attrGet('src') ?? '', formulas), alt: restoreMath(token.content, formulas) }, null, marks));
    else if (token.type === 'link_open') marks = M.link.create({ href: restoreMath(token.attrGet('href') ?? '', formulas), title: token.attrGet('title') ?? '' }).addToSet(marks);
    else if (token.type === 'link_close') marks = M.link.removeFromSet(marks);
    else {
      const [, name, side] = /^(.*)_(open|close)$/.exec(token.type) ?? [], mark = name && M[MARKS[name]];
      if (mark) marks = side === 'open' ? mark.create().addToSet(marks) : mark.removeFromSet(marks);
    }
  }
  return out;
}
/** Đoạn chỉ có một ảnh, một công thức dòng riêng hay dòng [TOC] là khối riêng. */
function paragraph(content: Node[], top: boolean): Node {
  const only = content.length === 1 ? content[0] : null;
  if (only?.type === N.math_inline && only.attrs.display) return N.math_block.create({ latex: only.attrs.latex });
  if (only?.type === N.image_inline && !only.marks.length) {
    const src = link(only.attrs.src), number = Number(IMAGE.exec(src)?.[1] ?? 0);
    if (number || SLOT.test(src)) return N.figure.create({ number, caption: only.attrs.alt });
  }
  if (top && TOC.test(content.map(node => node.text ?? ' ').join('').trim())) return N.toc.create();
  return N.paragraph.create(null, content);
}

function blocks(tokens: Token[], start: number, close: string | null, formulas: Formula[], top: boolean): { nodes: Node[]; maps: [number, number][]; end: number } {
  const out: Node[] = [], maps: [number, number][] = [];
  let at = start;
  const nested = (type: string) => blocks(tokens, at + 1, type, formulas, false);
  for (; at < tokens.length; at++) {
    const token = tokens[at], from = token.map ?? [0, 0];
    if (token.type === close) break;
    let node: Node | null = null;
    if (token.type === 'paragraph_open' || token.type === 'heading_open') {
      const content = inline(tokens[at + 1].children ?? [], formulas);
      node = token.type === 'heading_open' ? N.heading.create({ level: Number(token.tag[1]) }, content) : paragraph(content, top);
      at += 2;
    } else if (token.type === 'fence' || token.type === 'code_block') {
      const text = restoreMath(token.content, formulas).replace(/\n$/, '');
      node = N.code_block.create({ info: token.info.trim() }, text ? schema.text(text) : null);
    } else if (token.type === 'hr') node = N.horizontal_rule.create();
    else if (token.type === 'blockquote_open') { const inner = nested('blockquote_close'); at = inner.end; node = N.blockquote.create(null, inner.nodes.length ? inner.nodes : N.paragraph.create()); }
    else if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
      const type = token.type === 'bullet_list_open' ? N.bullet_list : N.ordered_list, items: Node[] = [];
      let tight = true;
      for (at++; tokens[at].type === 'list_item_open'; at++) {
        const inner = nested('list_item_close');
        if (tokens.slice(at, inner.end).some(item => item.type === 'paragraph_open' && item.level === token.level + 2 && !item.hidden)) tight = false;
        at = inner.end;
        items.push(N.list_item.create(null, inner.nodes.length ? inner.nodes : N.paragraph.create()));
      }
      node = type.create(type === N.ordered_list ? { order: Number(token.attrGet('start') ?? 1), tight } : { tight }, items);
    } else if (token.type === 'table_open') {
      const rows: Node[] = [];
      let cells: Node[] = [];
      for (at++; tokens[at].type !== 'table_close'; at++) {
        const cell = tokens[at];
        if (cell.type === 'tr_open') cells = [];
        else if (cell.type === 'tr_close') rows.push(N.table_row.create(null, cells));
        else if (cell.type === 'th_open' || cell.type === 'td_open') {
          const align = /text-align:\s*(\w+)/.exec(String(cell.attrGet('style') ?? ''))?.[1] ?? null;
          cells.push((cell.type === 'th_open' ? N.table_header : N.table_cell).create({ align }, N.paragraph.create(null, inline(tokens[at + 1].children ?? [], formulas))));
        }
      }
      node = N.table.create(null, rows);
    }
    if (node) { out.push(node); maps.push(from); }
  }
  return { nodes: out, maps, end: at };
}

interface Source { text: string; gap: string; previous: Node | null; next: Node | null }
export type Sources = Map<Node, Source>;
/** Đọc phần thân (không có bìa). ``sources`` nhớ nguyên văn từng khối ngoài cùng. */
export function readBody(content: string): { doc: Node; sources: Sources } {
  const clean = stripMarks(content), { text, formulas, lines } = extractMath(clean);
  const { nodes, maps } = blocks(parser.parse(text, {}), 0, null, formulas, true);
  const sources: Sources = new Map();
  nodes.forEach((node, index) => {
    const raw = clean.slice(lines[maps[index][0]], index + 1 < maps.length ? lines[maps[index + 1][0]] : undefined);
    // Phần đuôi là dòng trống, hoặc định nghĩa liên kết [tên]: địa chỉ mà các đoạn khác đang dùng: giữ cả.
    const own = clean.slice(lines[maps[index][0]], lines[maps[index][1]] ?? undefined).replace(/\s+$/, '');
    sources.set(node, { text: own, gap: raw.slice(own.length), previous: nodes[index - 1] ?? null, next: nodes[index + 1] ?? null });
  });
  return { doc: N.doc.create(null, nodes.length ? nodes : N.paragraph.create()), sources };
}

/* ---------- Ghi ra Markdown ---------- */
interface Style { table?: boolean; nested?: boolean }
/** Mức chặt khi viết dấu đậm và nghiêng: 0 viết thường, 1 dùng _ cho chữ nghiêng, 2 chèn GLUE bên ngoài dấu, 3 cả hai bên. */
type Level = 0 | 1 | 2 | 3;
interface Piece { text: string; raw: boolean; code: boolean; brk: boolean; marks: readonly Mark[] }

function escapeText(text: string, lineStart: boolean, table: boolean, link = false): string {
  let out = text.replace(/[\\`*]/g, '\\$&').replace(/_/g, (char, at: number) =>
    /[\p{L}\p{N}]/u.test(text[at - 1] ?? '') && /[\p{L}\p{N}]/u.test(text[at + 1] ?? '') ? char : '\\_')
    .replace(/~(?=~)|(?<=~)~/g, '\\~').replace(/\$/g, '\\$$').replace(/<(?=[a-z/!?])/gi, '\\<').replace(/&(?=#?\w+;)/g, '\\&')
    // Không dùng \[ hay \( vì đó là dấu mở công thức.
    .replace(/\[/g, '&#91;').replace(/!$/, '\\!');
  if (link) out = out.replace(/\]/g, '\\]');
  if (table) out = out.replace(/\|/g, '\\|');
  if (lineStart) out = out.replace(/^[#>+=|:~-]/, char => '-+=:|~'.includes(char) && !/^([-+]\s|[-+]$|[-=:|~]{2,}|[|:]|--)/.test(text) ? char : `\\${char}`).replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
  return out;
}

function pieces(node: Node): Piece[] {
  const out: Piece[] = [];
  node.forEach(child => {
    const base = { raw: false, code: false, brk: false, marks: child.marks };
    if (child.type === N.hard_break) out.push({ ...base, text: child.attrs.soft ? '\n' : '\\\n', brk: true, marks: [] });
    else if (child.type === N.math_inline) { if (child.attrs.latex.trim()) out.push({ ...base, raw: true, text: child.attrs.display ? `$$${child.attrs.latex.replace(/\s+/g, ' ')}$$` : child.attrs.latex }); }
    else if (child.type === N.image_inline) out.push({ ...base, raw: true, text: `![${escapeText(child.attrs.alt, false, false, true)}](${address(child.attrs.src)})` });
    else if (child.isText) {
      if (M.code.isInSet(child.marks)) out.push({ ...base, text: child.text!, code: true });
      // Khoảng trắng ở mép chữ đậm, nghiêng phải nằm ngoài dấu, nếu không Markdown không nhận.
      else for (const part of child.text!.split(/(\s+)/)) if (part) out.push({ ...base, text: part });
    }
  });
  const soft = (mark: Mark) => mark.type !== M.link && mark.type !== M.code;
  const has = (at: number, mark: Mark) => Boolean(out[at] && !out[at].brk && mark.isInSet(out[at].marks));
  for (let i = 0; i < out.length; i++) if (!out[i].raw && !out[i].code && !out[i].text.trim())
    out[i].marks = out[i].marks.filter(mark => (soft(mark) || mark.type === M.link) ? has(i - 1, mark) && has(i + 1, mark) : true);
  return out;
}
const address = (link: string, table = false) => { const href = table ? link.replaceAll('|', '%7C') : link; return /[\s()<>\\]/.test(href) || !href ? `<${href.replace(/[\n<>\\]/g, char => encodeURIComponent(char))}>` : href; };

function writeInline(node: Node, style: Style): string {
  const list = pieces(node), level = ([0, 1, 2, 3] as const).find(item => sameText(list, item)) ?? 3;
  return inlineText(list, style, level);
}
/** Đọc thử đoạn vừa viết: dấu có ra đúng chỗ không. */
function sameText(list: Piece[], level: Level): boolean {
  if (list.every(piece => piece.raw || piece.code || !piece.marks.length)) return true;
  const { text, formulas } = extractMath(inlineText(list, {}, level));
  const nodes = inline(parser.parseInline(text, {})[0]?.children ?? [], formulas);
  return flatten(pieces(N.paragraph.create(null, nodes))) === flatten(list);
}
function inlineText(list: Piece[], style: Style, level: Level): string {
  const open: Mark[] = [], table = Boolean(style.table);
  const outer = level >= 2 ? GLUE_CODE : '', inner = level >= 3 ? GLUE_CODE : '';
  const sign = (mark: Mark) => mark.type === M.strong ? '**' : mark.type === M.strike ? '~~' : level === 1 ? '_' : '*';
  const reach = (mark: Mark, from: number) => { let end = from; while (list[end] && !list[end].brk && mark.isInSet(list[end].marks)) end++; return end; };
  let out = '', lineStart = true;
  const closeTo = (keep: number, last: boolean) => {
    while (open.length > keep) {
      const mark = open.pop()!;
      out += mark.type !== M.link ? inner + sign(mark) + (last && !open.length ? '' : outer)
        : `](${address(mark.attrs.href, table)}${mark.attrs.title ? ` "${mark.attrs.title.replace(/["\\]/g, '\\$&')}"` : ''})`;
    }
  };
  list.forEach((piece, index) => {
    const wanted = piece.marks.filter(mark => mark.type !== M.code);
    let keep = 0;
    while (keep < open.length && open[keep].isInSet(wanted)) keep++;
    closeTo(keep, piece.brk || !piece.text.trim());
    // Dấu nào kéo dài hơn thì mở trước (nằm ngoài), để các dấu lồng nhau chứ không cắt nhau.
    const fresh = wanted.filter(mark => !mark.isInSet(open)).sort((a, b) => reach(b, index) - reach(a, index));
    for (const mark of fresh) { out += mark.type === M.link ? '[' : (/(^|\s)$/.test(out) ? '' : outer) + sign(mark) + inner; open.push(mark); }
    if (piece.brk) {
      out = out.replace(/[ \t]+$/, '');
      // Hai lần xuống dòng liền nhau: dòng giữa phải có gì đó, nếu không Markdown tách thành hai đoạn.
      if (out) out += table ? ' ' : out.endsWith('\n') ? `${GLUE_CODE}\\\n` : piece.text;
      lineStart = true; return;
    }
    let text: string;
    if (piece.code) {
      const run = Math.max(0, ...(piece.text.match(/`+/g) ?? []).map(item => item.length)), ticks = '`'.repeat(run + 1);
      const body = piece.text.replace(/\n/g, ' '), pad = body.trim() && /^`|`$|^\s.*\s$/.test(body) ? ' ' : '';
      // Từ ba dấu ` ở đầu dòng trông như mở khối code.
      text = (lineStart && ticks.length > 2 ? GLUE_CODE : '') + ticks + pad + (table ? body.replace(/\|/g, '\\|') : body) + pad + ticks;
    } else if (piece.raw) {
      const next = list[index + 1];
      text = piece.text.startsWith('$$') || piece.text.startsWith('![') ? piece.text
        : /^\s|\s$|\$/.test(piece.text) || (next && !next.raw && /^\d/.test(next.text)) ? `\\(${piece.text}\\)` : `$${piece.text.replace(/\s+/g, ' ')}$`;
    } else text = escapeText(lineStart ? piece.text.replace(/^\s+/, '') : piece.text, lineStart && !fresh.length, table, open.some(mark => mark.type === M.link));
    if (text) lineStart = false;
    out += text;
  });
  closeTo(0, true);
  return out.replace(/(\s|\\\n)+$/, '').trim();
}

const indent = (text: string, first: string, rest: string) => text.split('\n').map((line, index) => index ? (line || rest.trim() ? rest + line : line) : first + line).join('\n');
const marker = (text: string) => /^\s*(?:([-*+])|\d{1,9}([.)]))(?:\s|$)/.exec(text)?.slice(1).find(Boolean) ?? '';
const isList = (node: Node) => node.type === N.bullet_list || node.type === N.ordered_list;
function writeBlock(node: Node, style: Style, before = '', after = ''): string {
  const { type } = node;
  if (type === N.paragraph) {
    return !style.nested && TOC.test(node.textContent.trim()) ? '[TOC]' : writeInline(node, style);
  }
  if (type === N.heading) {
    const text = writeInline(node, {}).replace(/\\?\n/g, ' ').replace(/(\\?#)+$/, item => '\\#'.repeat(item.replaceAll('\\', '').length));
    return text && `${'#'.repeat(node.attrs.level)} ${text}`;
  }
  if (type === N.code_block) {
    const fence = '`'.repeat(Math.max(3, ...(node.textContent.match(/`+/g) ?? []).map(run => run.length + 1)));
    return `${fence}${node.attrs.info.replace(/[`\n]/g, '')}\n${node.textContent}\n${fence}`;
  }
  if (type === N.horizontal_rule) return '***'; // "---" ở đầu tài liệu là trang bìa
  if (type === N.toc) return '[TOC]';
  if (type === N.math_block) {
    const latex = node.attrs.latex.trim();
    // Trong trích dẫn, dấu > đầu dòng sẽ lẫn vào công thức nhiều dòng, nên viết liền một dòng.
    return latex && (latex.includes('\n') && !style.nested ? `$$\n${latex}\n$$` : `$$${latex.replace(/\s*\n\s*/g, ' ')}$$`);
  }
  if (type === N.figure) return `![${escapeText(node.attrs.caption.replace(/\s+/g, ' ').trim(), false, false, true)}](${node.attrs.number ? `anh-${node.attrs.number}` : 'khung-anh'})`;
  if (type === N.blockquote) return indent(join(node, { ...style, nested: true }) || '', '> ', '> ').replace(/> $/gm, '>');
  if (type === N.bullet_list || type === N.ordered_list) {
    const ordered = type === N.ordered_list, taken = [marker(before), marker(after)];
    // Hai danh sách cạnh nhau phải khác dấu, nếu không Markdown nối chúng làm một.
    const sign = (ordered ? ['.', ')'] : ['-', '*', '+']).find(item => !taken.includes(item)) ?? (taken[0] === '.' ? ')' : '.');
    const items: string[] = [];
    let loose = !node.attrs.tight;
    node.forEach((item, _offset, index) => {
      const lead = ordered ? `${node.attrs.order + index}${sign} ` : `${sign} `;
      let body = '', previous = '';
      item.forEach(child => {
        const text = writeBlock(child, { ...style, nested: true }, previous);
        if (!text) return;
        const close = !loose && (child.type === N.code_block || isList(child) && /^([-*+]|1[.)]) *\S/.test(text));
        if (body && !close) loose = true;
        body += body ? (close ? '\n' : '\n\n') + text : text;
        previous = text;
      });
      items.push(indent(body, lead, ' '.repeat(lead.length)).trimEnd());
    });
    return items.join(loose ? '\n\n' : '\n');
  }
  if (type === N.table) {
    const rows: string[][] = [], aligns: string[] = [];
    node.forEach((row, _offset, index) => {
      const cells: string[] = [];
      row.forEach(cell => {
        const texts: string[] = [];
        cell.forEach(child => texts.push(writeInline(child, { ...style, table: true })));
        cells.push(texts.filter(Boolean).join(' '), ...Array.from({ length: cell.attrs.colspan - 1 }, () => ''));
        if (!index) aligns.push(...Array.from({ length: cell.attrs.colspan }, () => ({ left: ':---', center: ':---:', right: '---:' })[cell.attrs.align as 'left'] ?? '---'));
      });
      rows.push(cells);
    });
    const width = Math.max(...rows.map(row => row.length)), line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    return [line(rows[0]), `|${Array.from({ length: width }, (_, i) => aligns[i] ?? '---').join('|')}|`, ...rows.slice(1).map(line)].join('\n');
  }
  return '';
}
function join(node: Node, style: Style): string {
  const out: string[] = [];
  node.forEach(child => { const text = writeBlock(child, style, out.at(-1) ?? ''); if (text) out.push(text); });
  return out.join('\n\n');
}

/** Chữ và dấu của một đoạn ở dạng so được: bỏ khoảng trắng ở mép và quanh chỗ xuống dòng. */
function flatten(list: Piece[]): string {
  const parts: [string, string][] = [];
  for (const piece of list) {
    const marks = piece.marks.map(mark => mark.type.name + (mark.attrs.href ?? '')).sort().join();
    const text = piece.brk ? '\n' : piece.raw ? `\u0001${piece.text.replace(/\s+/g, ' ')}\u0001` : piece.text.replaceAll(GLUE, '');
    const last = parts.at(-1);
    if (last && last[1] === marks) last[0] += text; else parts.push([text, marks]);
  }
  while (parts.length && !(parts[0][0] = parts[0][0].trimStart())) parts.shift();
  while (parts.length && !(parts.at(-1)![0] = parts.at(-1)![0].trimEnd())) parts.pop();
  return parts.map(([text, marks]) => `${marks}\u0002${text}`).join('\u0003').replace(/[ \t\u00a0]*\n[ \t\u00a0]*/g, '\n');
}
const blank = (node: Node) => node.type === N.paragraph && !flatten(pieces(node));
/** Dạng rút gọn để so hai khối: bỏ những khác biệt không ai thấy (đoạn trống, danh sách thưa hay khít, bề ngang cột). */
function shape(node: Node, top = false): unknown {
  if (node.type === N.code_block) return ['code', node.textContent];
  if (top && node.type === N.paragraph && TOC.test(node.textContent.trim())) return ['toc', {}, []];
  if (node.isTextblock) return [node.type.name, node.attrs.level ?? 0, flatten(pieces(node))];
  const children: unknown[] = [], cell = node.type === N.table_header || node.type === N.table_cell;
  node.forEach(child => { if (cell || !blank(child)) children.push(shape(child, node.type === N.doc)); });
  if (cell) return ['cell', node.attrs.align, children];
  if (node.type === N.math_block) return ['math', node.attrs.latex.replace(/\s+/g, ' ').trim()];
  const { tight: _tight, ...attrs } = node.attrs;
  return [node.type.name, attrs, children];
}
export const sameContent = (a: Node, b: Node) => JSON.stringify(shape(a)) === JSON.stringify(shape(b));

export const rewrite = (node: Node, before = '', after = '') => writeBlock(node, {}, before, after);
export function writeBody(doc: Node, sources: Sources, cache?: WeakMap<Node, string>): string {
  let out = '', previous = '', last: Node | null = null, glued = false;
  // Sửa rồi hoàn tác, hay thêm rồi bỏ một gạch đầu dòng: khối đã là khối mới nhưng y như lúc đầu, nên vẫn lấy nguyên văn.
  const blocks = doc.children.map(node => sources.has(node) ? node : [...sources.keys()].find(own => own.nodeSize === node.nodeSize && own.eq(node)) ?? node);
  blocks.forEach((node, index) => {
    const source = sources.get(node), next = blocks[index + 1] ?? null, after = next && sources.get(next)?.text || '';
    let text = source?.text;
    // Khối nguyên văn đứng cạnh hàng xóm mới: danh sách cùng dấu hay mã thụt lề sẽ dính vào danh sách ngay trên.
    if (source && last && isList(last) && source.previous !== last && (isList(node) && marker(source.text) === marker(previous) || /^(\t| {4})/.test(source.text))) text = undefined;
    if (text === undefined) {
      const alone = !isList(node) || !marker(previous) && !marker(after);
      text = (alone ? cache?.get(node) : undefined) ?? rewrite(node, previous, after);
      if (alone) cache?.set(node, text);
    }
    if (!text) return;
    if (out && !glued) out = `${out.replace(/\s+$/, '')}\n\n`;
    glued = Boolean(source && next && source.next === next);
    out += text + (source && (glued || source.gap.trim()) ? source.gap : '');
    previous = text; last = node;
  });
  return out.replace(/\s+$/, '');
}

/* ---------- Cả tài liệu ---------- */
export interface OpenedPage {
  cover: string | null;
  /** Tiêu đề ở đầu nội dung được in làm tên bài: hiện ở ô tên trên trang, không hiện lần hai trong thân. */
  heading: { level: number; text: string; source: string } | null;
  /** Đề mục đầu là tên bài nhưng có công thức hay chữ đậm: để nguyên trong thân và không hiện ô tên. */
  ownTitle: boolean;
  doc: Node; sources: Sources;
}
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
/** Đề mục đầu không có đề mục nào khác cùng cấp hay cao hơn thì bản xuất in nó làm tên bài (body_blocks ở export.py). */
function standsAsTitle(doc: Node) {
  const first = doc.firstChild!;
  let alone = true;
  doc.descendants(node => { if (node.type === N.heading && node !== first && node.attrs.level <= first.attrs.level) alone = false; return !node.isTextblock; });
  return alone;
}
export function openPage(content: string, title: string): OpenedPage {
  const { raw, rest } = splitCover(content), { doc, sources } = readBody(rest);
  const first = doc.firstChild, page: OpenedPage = { cover: raw, heading: null, ownTitle: false, doc, sources };
  if (first?.type !== N.heading) return page;
  if (!standsAsTitle(doc) && flat(first.textContent).toLowerCase() !== flat(title).toLowerCase()) return page;
  if (first.childCount !== 1 || !first.firstChild!.isText || first.firstChild!.marks.length) return { ...page, ownTitle: true };
  const others = doc.content.cut(first.nodeSize);
  return { ...page, heading: { level: first.attrs.level, text: first.textContent, source: sources.get(first)!.text }, doc: N.doc.create(null, others.childCount ? others : N.paragraph.create()) };
}
export function closePage(page: Pick<OpenedPage, 'cover' | 'heading' | 'ownTitle' | 'sources'>, name: string, doc: Node, cache?: WeakMap<Node, string>): string {
  // Tên bài không nằm trong nội dung mà đề mục đầu lại đứng một mình: ghi hẳn tên ra, kẻo đề mục đó chiếm chỗ của tên.
  const lost = !page.heading && !page.ownTitle && flat(name) && doc.firstChild!.type === N.heading && standsAsTitle(doc)
    && flat(doc.firstChild!.textContent).toLowerCase() !== flat(name).toLowerCase();
  const heading = lost ? rewrite(N.heading.create({ level: 1 }, schema.text(flat(name)))) : page.heading && (flat(name) === flat(page.heading.text) ? page.heading.source
    : flat(name) && rewrite(N.heading.create({ level: page.heading.level }, schema.text(flat(name)))));
  return [page.cover, heading, writeBody(doc, page.sources, cache)].filter(Boolean).join('\n\n');
}
