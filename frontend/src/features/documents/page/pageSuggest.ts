import { closeHistory } from 'prosemirror-history';
import { DOMSerializer, Fragment, type Node } from 'prosemirror-model';
import { NodeSelection, Plugin, PluginKey, Selection, type EditorState, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import type { PageSuggestion } from '../documentApi';
import { readBody, rewrite, sameContent } from './pageMarkdown';
import { FigureView, MathView, TocView, type ChatImages } from './pageNodeViews';
import { schema } from './pageSchema';

/** "Hỏi Peto" trên trang (24/12/2026): đọc đoạn đang chọn thành trích dẫn, và vẽ gợi ý của Peto ngay tại chỗ (chữ cũ gạch đi, chữ
 * mới ngay sau) cho tới khi người dùng bấm Nhận hoặc Bỏ. Gợi ý không nằm trong nội dung trang nên không bao giờ bị lưu lẫn vào tệp. */
const { nodes: N } = schema;
const AROUND = 40;

/** Đoạn đang chọn. ``inline``: một phần của một đoạn văn, thay vào giữa câu; không thì là các khối trọn vẹn. */
export interface PagePart { text: string; markdown: string; before: string; after: string; inline: boolean }
/** ``original``: các khối được thay khi Peto tự chọn chỗ; trống và không có quote là viết thêm vào cuối trang. */
export type Suggestion = PageSuggestion;

const isList = (node: Node) => node.type === N.bullet_list || node.type === N.ordered_list;
const leaf = (node: Node) => node.type.spec.leafText?.(node) ?? (node.type === N.figure ? `[Ảnh] ${node.attrs.caption}` : node.type === N.toc ? '[TOC]' : node.type === N.horizontal_rule ? '***' : node.type === N.image_inline ? node.attrs.alt : '');
const plain = (doc: Node, from: number, to: number) => doc.textBetween(from, to, '\n', leaf);
// Cắt giữa một emoji thì nửa còn lại không gửi đi được, nên bỏ luôn.
const context = (doc: Node, from: number, to: number) => ({
  before: plain(doc, 0, from).slice(-AROUND).replace(/^[\uDC00-\uDFFF]/, ''), after: plain(doc, to, doc.content.size).slice(0, AROUND).replace(/[\uD800-\uDBFF]$/, ''),
});

/** Các con [first, last) của ``parent`` thành Markdown; mục của danh sách thì vẫn là danh sách. */
function markdownOf(parent: Node, first: number, last: number): string {
  const children = parent.children.slice(first, last);
  if (isList(parent)) return rewrite(parent.type.create(parent.type === N.ordered_list ? { ...parent.attrs, order: parent.attrs.order + first } : parent.attrs, children));
  const out: string[] = [];
  for (const child of children) { const text = rewrite(child, out.at(-1) ?? ''); if (text) out.push(text); }
  return out.join('\n\n');
}

export function askedPart(state: EditorState): (PagePart & { from: number; to: number }) | null {
  const { doc, selection } = state;
  let { from, to } = selection;
  if (selection.empty) return null;
  const { $from, $to } = selection;
  let table = 0;
  for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type === N.table) table = depth;
  const block = $from.parent;
  if (!table && $from.sameParent($to) && block.isTextblock && block.type !== N.code_block) {
    // Bỏ khoảng trắng ở hai mép, kẻo thay xong câu dính vào nhau.
    while (from < to && /^\s$/.test(plain(doc, from, from + 1))) from++;
    while (to > from && /^\s$/.test(plain(doc, to - 1, to))) to--;
    if (from === to) return null;
    const whole = $from.depth === 1 && from === $from.start() && to === $from.end();
    if (!whole) return { from, to, inline: true, text: plain(doc, from, to), markdown: rewrite(N.paragraph.create(null, doc.slice(from, to).content)), ...context(doc, from, to) };
  }
  // Chọn nhiều khối, một phần của bảng hay của khối code: lấy trọn các khối đó.
  let depth: number, first: number, last: number;
  if (table && $to.depth >= table && $to.node(table) === $from.node(table)) { depth = table - 1; first = $from.index(depth); last = first + 1; }
  else if (selection instanceof NodeSelection) { depth = $from.depth; first = $from.index(); last = first + 1; }
  else {
    // Bấm ba lần thì vùng chọn chạm đầu đoạn sau: đoạn đó chưa được chọn chữ nào.
    const $end = !$to.parentOffset && $to.parent.isTextblock ? Selection.near(doc.resolve($to.before()), -1).$to : $to;
    const range = $from.blockRange($end.pos > from ? $end : $to, node => node.type !== N.table && node.type !== N.table_row);
    if (!range) return null;
    ({ depth, startIndex: first, endIndex: last } = range);
  }
  while (depth > 0 && first === 0 && last === $from.node(depth).childCount) { depth--; first = $from.index(depth); last = first + 1; }
  const parent = $from.node(depth);
  from = $from.posAtIndex(first, depth); to = $from.posAtIndex(last, depth);
  const text = plain(doc, from, to), markdown = markdownOf(parent, first, last);
  return text.trim() && markdown.trim() ? { from, to, inline: false, text, markdown, ...context(doc, from, to) } : null;
}

/* ---------- Tìm lại chỗ của gợi ý ---------- */
interface Range { from: number; to: number }
function shared(a: string, b: string, fromEnd: boolean) {
  let count = 0;
  while (count < a.length && count < b.length && (fromEnd ? a.at(-1 - count) === b.at(-1 - count) : a[count] === b[count])) count++;
  return count;
}
function findQuote(doc: Node, quote: NonNullable<Suggestion['quote']>): Range | null {
  const found: Range[] = [];
  const blocks = (parent: Node, start: number) => {
    const at: number[] = [start];
    parent.forEach(child => at.push(at.at(-1)! + child.nodeSize));
    for (let first = 0; first < parent.childCount; first++) for (let last = first + 1; last <= parent.childCount; last++) {
      const text = plain(doc, at[first], at[last]);
      if (text === quote.text) { found.push({ from: at[first], to: at[last] }); break; }
      if (text.length > quote.text.length) break;
    }
  };
  if (!quote.inline) blocks(doc, 0);
  doc.descendants((node, pos) => {
    if (!quote.inline) { if (!node.isTextblock && !node.isAtom) blocks(node, pos + 1); return !node.isTextblock; }
    if (!node.isTextblock) return true;
    const at: number[] = [];
    let text = '';
    node.forEach((child, offset) => {
      const part = child.isText ? child.text! : leaf(child);
      for (let index = 0; index < part.length; index++) at.push(pos + 1 + offset + (child.isText ? index : 0));
      text += part;
    });
    at.push(pos + 1 + node.content.size);
    for (let index = text.indexOf(quote.text); index >= 0; index = text.indexOf(quote.text, index + 1)) found.push({ from: at[index], to: at[index + quote.text.length] });
    return false;
  });
  const scored = found.map(range => { const near = context(doc, range.from, range.to); return { range, score: shared(near.before, quote.before, true) + shared(near.after, quote.after, false) }; });
  const best = scored.reduce<(typeof scored)[number] | null>((old, item) => !old || item.score > old.score ? item : old, null);
  // Đoạn quá ngắn mà chữ hai bên đã khác hẳn thì có thể là chỗ khác: thà báo không tìm thấy.
  return best && (best.score >= 4 || found.length === 1 && quote.text.length >= 12 || !quote.before && !quote.after) ? best.range : null;
}
function findBlocks(doc: Node, original: string): Range | null {
  const wanted = readBody(original).doc, size = wanted.childCount;
  const run = (parent: Node, start: number, matches: (children: Node[]) => boolean, count: number): Range | null => {
    let from = start;
    for (let first = 0; first + count <= parent.childCount; first++) {
      const children = parent.children.slice(first, first + count);
      if (matches(children)) return { from, to: from + children.reduce((sum, child) => sum + child.nodeSize, 0) };
      from += parent.child(first).nodeSize;
    }
    return null;
  };
  const whole = run(doc, 0, children => sameContent(N.doc.create(null, children), wanted), size);
  if (whole || size !== 1 || !isList(wanted.firstChild!)) return whole;
  const list = wanted.firstChild!;
  let found: Range | null = null;
  doc.forEach((node, pos) => {
    if (found || node.type !== list.type) return;
    found = run(node, pos + 1, children => sameContent(N.doc.create(null, list.copy(Fragment.from(children))), wanted), list.childCount);
  });
  return found;
}
/** Tên bài ở đầu nội dung hiện ở ô tên chứ không nằm trong thân: Peto viết lại cả bài thì bỏ dòng tên ở cả hai bản. */
function withoutTitle(markdown: string) {
  const first = /^#{1,6} [^\n]*\n+/.exec(markdown);
  return first ? markdown.slice(first[0].length) : null;
}
export function findPlace(doc: Node, item: Suggestion): (Range & { replacement: string }) | null {
  const range = item.quote ? findQuote(doc, item.quote) : item.original.trim() ? findBlocks(doc, item.original) : endOf(doc);
  if (range) return { ...range, replacement: item.replacement };
  const rest = !item.quote && withoutTitle(item.original), untitled = rest && findBlocks(doc, rest);
  return untitled ? { ...untitled, replacement: withoutTitle(item.replacement) ?? item.replacement } : null;
}
/** Cuối trang, trước đoạn trống đang chờ gõ tiếp. */
function endOf(doc: Node): Range {
  const last = doc.lastChild!, at = doc.content.size - (last.type === N.paragraph && !last.content.size ? last.nodeSize : 0);
  return { from: at, to: at };
}

/* ---------- Nhận một gợi ý ---------- */
const newBlocks = (replacement: string): readonly Node[] => replacement.trim() ? readBody(replacement).doc.children : [];
/** Bản mới là chữ trong một đoạn, thay vào giữa câu được. */
const inlineOf = (item: Suggestion, blocks: readonly Node[]) => item.quote?.inline && blocks.length === 1 && blocks[0].isTextblock && blocks[0].type !== N.code_block ? blocks[0].content : null;

function put(tr: Transaction, { item, from, to, replacement }: Placed) {
  const blocks = newBlocks(replacement), inline = inlineOf(item, blocks);
  if (inline) { tr.replaceWith(from, to, inline); return; }
  if (item.quote?.inline) {
    if (blocks.length) tr.replaceRange(from, to, N.doc.create(null, blocks).slice(0));
    else {
      // Bỏ một phần câu: hai dấu cách ở hai bên chỉ còn một.
      const $at = tr.doc.resolve(from), after = $at.parent.textBetween(tr.doc.resolve(to).parentOffset, $at.parent.content.size, undefined, leaf);
      tr.delete(from, after.startsWith(' ') && ($at.parent.textBetween(0, $at.parentOffset, undefined, leaf).endsWith(' ') || !$at.parentOffset) ? to + 1 : to);
    }
    return;
  }
  const $from = tr.doc.resolve(from), parent = $from.parent;
  if (!isList(parent)) { if (blocks.length) tr.replaceWith(from, to, blocks); else tr.deleteRange(from, to); return; }
  const first = $from.index(), last = tr.doc.resolve(to).index();
  if (blocks.length === 1 && blocks[0].type === parent.type) { tr.replaceWith(from, to, blocks[0].content); return; }
  // Chỗ thay không còn là mục danh sách: tách danh sách làm đôi, phần sau của danh sách đánh số đếm tiếp.
  const head = parent.children.slice(0, first), tail = parent.children.slice(last);
  const pieces = [...(head.length ? [parent.copy(Fragment.from(head))] : []), ...blocks,
    ...(tail.length ? [parent.type.create(parent.type === N.ordered_list ? { ...parent.attrs, order: parent.attrs.order + first } : parent.attrs, tail)] : [])];
  if (pieces.length) tr.replaceWith($from.before(), $from.after(), pieces); else tr.deleteRange($from.before(), $from.after());
}

/* ---------- Trạng thái và cách vẽ ---------- */
interface Placed extends Range { item: Suggestion; replacement: string; lost: boolean }
interface Suggesting { placed: Placed[]; asked: (Range & { text: string }) | null; glow: boolean }
interface Change { items?: Suggestion[]; drop?: string[]; asked?: Suggesting['asked']; glow?: boolean }
export const suggestKey = new PluginKey<Suggesting>('suggest');
export const change = (state: EditorState, value: Change) => state.tr.setMeta(suggestKey, value).setMeta('addToHistory', false);

function place(doc: Node, item: Suggestion, asked: Suggesting['asked']): Placed {
  // Vừa hỏi ở ngay trang này: đã theo dõi đoạn đó từ lúc hỏi, kể cả khi người dùng sửa thêm trong lúc chờ.
  if (item.quote && asked && asked.from < asked.to && asked.text === item.quote.text) return { item, from: asked.from, to: asked.to, replacement: item.replacement, lost: false };
  const found = findPlace(doc, item);
  return found ? { item, ...found, lost: false } : { item, from: 0, to: 0, replacement: item.replacement, lost: true };
}
const track = (tr: Transaction, range: Range) => ({ from: tr.mapping.map(range.from, 1), to: tr.mapping.map(range.to, -1) });

export function suggestPlugin({ images, deciding, onDecide }: {
  images: ChatImages; deciding: () => boolean; onDecide: (id: string, accept: boolean) => void;
}) {
  return new Plugin<Suggesting>({
    key: suggestKey,
    state: {
      init: () => ({ placed: [], asked: null, glow: false }),
      apply(tr, old) {
        const { items, drop, asked, glow } = (tr.getMeta(suggestKey) ?? {}) as Change;
        let next = old;
        if (tr.docChanged && (old.placed.length || old.asked)) next = {
          ...old, asked: old.asked && { ...old.asked, ...track(tr, old.asked) },
          placed: old.placed.map(entry => {
            if (drop?.includes(entry.item.id)) return entry;
            if (entry.lost) return place(tr.doc, entry.item, null);
            if (entry.from === entry.to) return { ...entry, ...endOf(tr.doc) };
            const range = track(tr, entry);
            return range.from < range.to ? { ...entry, ...range } : { ...entry, from: 0, to: 0, lost: true };
          }),
        };
        if (asked !== undefined) next = { ...next, asked };
        if (glow !== undefined) next = { ...next, glow };
        if (drop) next = { ...next, placed: next.placed.filter(entry => !drop.includes(entry.item.id)) };
        if (items) next = { ...next, placed: items.map(item => next.placed.find(entry => entry.item.id === item.id) ?? place(tr.doc, item, next.asked)) };
        return next;
      },
    },
    props: {
      decorations(state) {
        const { placed, asked, glow } = suggestKey.getState(state)!;
        const list: Decoration[] = [];
        if (glow && asked && asked.from < asked.to) list.push(...cover(state.doc, asked, 'page-asked'));
        for (const entry of placed) if (!entry.lost) list.push(...cover(state.doc, entry, 'page-old'), widget(state.doc, entry, images, deciding, onDecide));
        return list.length ? DecorationSet.create(state.doc, list) : null;
      },
    },
  });
}
function cover(doc: Node, { from, to }: Range, name: string): Decoration[] {
  if (from >= to) return [];
  const $from = doc.resolve(from);
  if ($from.parent.isTextblock) return [Decoration.inline(from, to, { class: name })];
  const list: Decoration[] = [];
  let at = from;
  while (at < to) { const node = doc.nodeAt(at); if (!node) break; list.push(Decoration.node(at, at + node.nodeSize, { class: name })); at += node.nodeSize; }
  return list;
}

function widget(doc: Node, { item, to, replacement }: Placed, images: ChatImages, deciding: () => boolean, onDecide: (id: string, accept: boolean) => void) {
  let stop: (() => void)[] = [];
  return Decoration.widget(to, () => {
    const blocks = newBlocks(replacement), inline = inlineOf(item, blocks), inside = doc.resolve(to).parent;
    const box = document.createElement(inside.isTextblock ? 'span' : isList(inside) ? 'li' : 'div');
    box.className = `page-suggest${inside.isTextblock && inline ? ' inline' : ''}`;
    box.contentEditable = 'false'; box.dataset.suggestion = item.id;
    box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Gợi ý của Peto');
    if (inline || blocks.length) {
      const text = document.createElement(inline ? 'ins' : 'div');
      text.className = 'page-new';
      stop = [];
      text.append(serializer(images, stop).serializeFragment(inline ?? Fragment.from(blocks)));
      box.append(text);
    } else {
      const gone = document.createElement('span');
      gone.className = 'page-gone'; gone.textContent = 'Peto gợi ý bỏ phần này.';
      box.append(gone);
    }
    const actions = document.createElement('span');
    actions.className = 'page-suggest-actions';
    for (const [name, accept] of [['Nhận', true], ['Bỏ', false]] as const) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = name; button.className = accept ? 'accept' : '';
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => onDecide(item.id, accept));
      actions.append(button);
    }
    actions.hidden = !deciding();
    box.append(actions);
    return box;
  }, { side: 1, key: `${item.id}:${deciding()}`, ignoreSelection: true, stopEvent: () => true, destroy: () => stop.forEach(run => run()) });
}
/** Vẽ bản mới như phần thân trang: công thức, ảnh, mục lục dùng chung cách vẽ với trang soạn. */
function serializer(images: ChatImages, stop: (() => void)[]) {
  return new DOMSerializer({
    ...DOMSerializer.nodesFromSchema(schema),
    math_block: node => new MathView(node).dom, math_inline: node => new MathView(node).dom, toc: () => new TocView().dom,
    figure: node => { const view = new FigureView(node, images); stop.push(() => view.destroy()); return view.dom; },
    table: () => {
      const dom = document.createElement('div'), table = document.createElement('table'), contentDOM = document.createElement('tbody');
      dom.className = 'page-table'; table.append(contentDOM); dom.append(table);
      return { dom, contentDOM };
    },
  }, DOMSerializer.marksFromSchema(schema));
}

/** Ghép các gợi ý vào trang trong một bước, để một lần Hoàn tác là về như cũ. Bỏ thì chỉ xóa khỏi trang. */
export function decide(view: EditorView, ids: string[], accept: boolean): string[] {
  const { state } = view, placed = suggestKey.getState(state)!.placed.filter(entry => ids.includes(entry.item.id) && !(accept && entry.lost));
  if (!placed.length) return [];
  const done = placed.map(entry => entry.item.id);
  if (!accept) { view.dispatch(change(state, { drop: done })); return done; }
  const tr = closeHistory(state.tr);
  // Từ cuối lên đầu thì chỗ của các gợi ý phía trên không xê dịch.
  for (const entry of placed.map((entry, index) => ({ entry, index })).sort((a, b) => b.entry.from - a.entry.from || b.index - a.index)) put(tr, entry.entry);
  view.dispatch(tr.setMeta(suggestKey, { drop: done }));
  return done;
}
/** Cuộn tới gợi ý; trả về false khi trang không còn chỗ đó. */
export function reveal(view: EditorView, id: string, smooth: boolean) {
  const box = [...view.dom.querySelectorAll<HTMLElement>('[data-suggestion]')].find(item => item.dataset.suggestion === id);
  box?.scrollIntoView?.({ block: 'center', behavior: smooth ? 'smooth' : 'instant' });
  return Boolean(box);
}
