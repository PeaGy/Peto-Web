import { baseKeymap, chainCommands, exitCode, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history, redo, undo } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { MarkType, Node, NodeType } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { NodeSelection, Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state';
import { CellSelection, TableMap, addRow, goToNextCell, isInTable, selectedRect, tableEditing } from 'prosemirror-tables';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { schema } from './pageSchema';

const { nodes: N, marks: M } = schema;

/* ---------- Trạng thái cho thanh công cụ ---------- */
export function markActive(state: EditorState, type: MarkType) {
  const { from, to, empty, $from } = state.selection;
  return empty ? Boolean(type.isInSet(state.storedMarks ?? $from.marks())) : state.doc.rangeHasMark(from, to, type);
}
export function listType(state: EditorState): NodeType | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const { type } = $from.node(depth);
    if (type === N.bullet_list || type === N.ordered_list) return type;
  }
  return null;
}
export const blockName = (state: EditorState) => {
  const { parent } = state.selection.$from;
  return parent.type === N.heading ? HEADINGS.find(item => item.level === parent.attrs.level)?.name ?? 'Đề mục' : parent.type === N.code_block ? 'Khối code' : 'Đoạn văn';
};
/** "Tên tài liệu" là cấp 1 của Markdown, nên đề mục lớn nhất trong thân là cấp 2, khớp với Heading 1 của tệp Word xuất ra. */
export const HEADINGS = [{ name: 'Đề mục 1', level: 2 }, { name: 'Đề mục 2', level: 3 }, { name: 'Đề mục 3', level: 4 }] as const;
export function countWords(doc: Node) {
  const text = doc.textBetween(0, doc.content.size, '\n', ' ').trim();
  return { words: text ? text.split(/\s+/).length : 0, characters: [...text.replace(/\n/g, '')].length };
}

/* ---------- Lệnh ---------- */
/** Đánh dấu lượt mở hộp sửa công thức hay ảnh: bấm vào, vừa chèn, hoặc Enter. Đi ngang bằng mũi tên thì không mở. */
export const OPEN_NODE = 'open-node';
export const opensBox = (node: Node) => node.type === N.math_block || node.type === N.math_inline || node.type === N.figure;
const enterNode: Command = (state, dispatch) => {
  if (!(state.selection instanceof NodeSelection) || !opensBox(state.selection.node)) return false;
  dispatch?.(state.tr.setSelection(state.selection).setMeta(OPEN_NODE, true));
  return true;
};
export const setParagraph = setBlockType(N.paragraph);
export const setHeading = (level: number) => setBlockType(N.heading, { level });
export const toggle = (name: 'strong' | 'em' | 'strike' | 'code') => toggleMark(M[name]);
export function toggleList(type: NodeType): Command {
  return (state, dispatch) => {
    const current = listType(state);
    if (current === type) return liftListItem(N.list_item)(state, dispatch);
    if (!current) return wrapInList(type)(state, dispatch);
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type === current) {
      dispatch?.(state.tr.setNodeMarkup($from.before(depth), type, { tight: $from.node(depth).attrs.tight }));
      return true;
    }
    return false;
  };
}
export const quote = wrapIn(N.blockquote);
export const newTable = (rows = 3, columns = 3) => N.table.create(null, Array.from({ length: rows }, (_, row) => N.table_row.create(null,
  Array.from({ length: columns }, () => (row ? N.table_cell : N.table_header).createAndFill()!))));

/** Chèn một khối: thay đoạn trống đang đứng, hoặc nằm ngay sau khối đang đứng. Khối cần điền tiếp thì được chọn luôn. */
export function insertBlock(node: Node): Command {
  return (state, dispatch) => {
    const { selection } = state, { $from } = selection, table = isInTable(state);
    const top = table || node.type === N.toc || node.type === N.table;
    const empty = !table && $from.parent.type === N.paragraph && !$from.parent.content.size && (!top || $from.depth === 1);
    const tr = state.tr;
    const at = empty ? $from.before() : $from.depth ? $from.after(top ? 1 : $from.depth) : selection.to;
    if (empty) tr.replaceWith(at, $from.after(), node); else tr.insert(at, node);
    const end = at + node.nodeSize;
    if ((node.isAtom || node.type === N.table) && !tr.doc.nodeAt(end)) tr.insert(end, N.paragraph.create());
    if (node.type === N.figure || node.type === N.math_block) tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta(OPEN_NODE, true);
    else tr.setSelection(TextSelection.near(tr.doc.resolve(node.isAtom ? end : at + 1), 1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}
export const insertInlineMath: Command = (state, dispatch) => {
  const { from, to } = state.selection, text = state.doc.textBetween(from, to, ' ').trim();
  const tr = state.tr.replaceSelectionWith(N.math_inline.create({ latex: text }), false);
  dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, tr.mapping.map(from, -1))).setMeta(OPEN_NODE, true).scrollIntoView());
  return true;
};

/* ---------- Bảng ---------- */
export function setAlign(align: 'left' | 'center' | 'right'): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const rect = selectedRect(state), tr = state.tr;
    // Căn lề trong Markdown là của cả cột.
    for (const at of new Set(rect.map.cellsInRect({ left: rect.left, right: rect.right, top: 0, bottom: rect.map.height })))
      tr.setNodeAttribute(rect.tableStart + at, 'align', align === 'left' ? null : align);
    dispatch?.(tr);
    return true;
  };
}
/** Enter trong bảng: xuống ô dưới; ở hàng cuối thì thêm hàng. */
const enterInTable: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state), tr = state.tr;
  if (rect.bottom >= rect.map.height) addRow(tr, rect, rect.map.height);
  const table = tr.doc.nodeAt(rect.tableStart - 1)!, at = TableMap.get(table).map[rect.bottom * rect.map.width + rect.left];
  dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(rect.tableStart + at + 1), 1)).scrollIntoView());
  return true;
};
const tabInTable: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (goToNextCell(1)(state, dispatch)) return true;
  const rect = selectedRect(state), tr = state.tr;
  addRow(tr, rect, rect.map.height);
  const table = tr.doc.nodeAt(rect.tableStart - 1)!, at = TableMap.get(table).map[(rect.map.height) * rect.map.width];
  dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(rect.tableStart + at + 1), 1)).scrollIntoView());
  view?.focus();
  return true;
};
/** Bảng Markdown luôn có đúng một hàng tên cột ở đầu. */
function fixTables(state: EditorState): Transaction | null {
  let tr: Transaction | null = null;
  state.doc.descendants((node, pos) => {
    if (node.type !== N.table) return !node.isTextblock;
    let at = pos + 1;
    node.forEach((row, _offset, index) => {
      let cellAt = at + 1;
      const wanted = index ? N.table_cell : N.table_header;
      row.forEach(cell => { if (cell.type !== wanted) (tr ??= state.tr).setNodeMarkup(cellAt, wanted, cell.attrs); cellAt += cell.nodeSize; });
      at += row.nodeSize;
    });
    return false;
  });
  return tr;
}

/* ---------- Gõ tắt kiểu Markdown ---------- */
function markRule(sign: string, type: MarkType, pattern: RegExp) {
  return new InputRule(pattern, (state, match, start, end) => {
    const from = start + match[0].indexOf(sign), inner = match[1], first = from + sign.length;
    const tr = state.tr.delete(first + inner.length, end).delete(from, first);
    return tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type);
  }, { inCodeMark: false });
}
const rules = inputRules({ rules: [
  textblockTypeInputRule(/^(#{1,3})\s$/, N.heading, match => ({ level: match[1].length + 1 })),
  textblockTypeInputRule(/^```(\w*)\s$/, N.code_block, match => ({ info: match[1] })),
  wrappingInputRule(/^\s*[-*+]\s$/, N.bullet_list),
  wrappingInputRule(/^\s*(\d{1,9})[.)]\s$/, N.ordered_list, match => ({ order: Number(match[1]) }), (match, node) => node.childCount + node.attrs.order === Number(match[1])),
  wrappingInputRule(/^\s*>\s$/, N.blockquote),
  new InputRule(/^(?:---|\*\*\*)$/, (state, _match, start) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.type !== N.paragraph || $start.depth !== 1) return null;
    const at = $start.before(), tr = state.tr.replaceWith(at, $start.after(), [N.horizontal_rule.create(), N.paragraph.create()]);
    return tr.setSelection(TextSelection.create(tr.doc, at + 2));
  }),
  markRule('**', M.strong, /(?:^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/),
  markRule('*', M.em, /(?:^|[^*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u),
  markRule('~~', M.strike, /(?:^|[^~])~~([^~\s](?:[^~]*[^~\s])?)~~$/),
  markRule('`', M.code, /(?:^|[^`])`([^`]+)`$/),
  new InputRule(/(?:^|[^\\$\p{L}\p{N}])\$([^\s$](?:[^$]*[^\s$\\])?)\$$/u, (state, match, start, end) =>
    state.tr.replaceWith(start + match[0].indexOf('$'), end, N.math_inline.create({ latex: match[1] })), { inCodeMark: false }),
] });

/* ---------- Menu gõ / ---------- */
export interface Slash { from: number; to: number; query: string }
export const slashKey = new PluginKey<Slash | null>('slash');
function slashPlugin(onKey: (event: KeyboardEvent) => boolean) {
  return new Plugin<Slash | null>({
    key: slashKey,
    state: {
      init: () => null,
      apply(tr, previous, _old, state) {
        const { $from, empty } = state.selection;
        if (tr.getMeta(slashKey) === 'close' || !empty || $from.parent.type !== N.paragraph || isInTable(state)) return null;
        const text = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'), match = /(?:^|\s)\/((?:[\p{L}\p{N}]+ ?)*)$/u.exec(text);
        if (!match || match[1].length > 24) return null;
        const from = $from.pos - match[1].length - 1;
        // Chỉ mở khi vừa gõ dấu /, không mở khi con trỏ đi ngang một dấu / có sẵn.
        const kept = previous && tr.mapping.map(previous.from) === from;
        return kept || (tr.docChanged && !match[1] && !tr.getMeta('history$')) ? { from, to: $from.pos, query: match[1] } : null;
      },
    },
    props: { handleKeyDown: (view, event) => Boolean(slashKey.getState(view.state)) && !event.isComposing && onKey(event) },
  });
}
export const dropSlash: Command = (state, dispatch) => {
  const slash = slashKey.getState(state);
  if (!slash) return false;
  dispatch?.(state.tr.delete(slash.from, slash.to));
  return true;
};
const fold = (text: string) => text.toLowerCase().replaceAll('đ', 'd').normalize('NFD').replace(/\p{M}/gu, '');
export const matches = (query: string, name: string, words = '') => {
  // Tên có dấu cách ("/đề mục 1"): mỗi chữ đã gõ phải là phần đầu của một chữ trong tên. Gõ liền ("/demuc") cũng được.
  const typed = fold(query).split(/\s+/).filter(Boolean), all = fold(`${name} ${words}`).split(/\s+/);
  return typed.every(part => all.some(word => word.startsWith(part))) || fold(name).replace(/\s+/g, '').includes(typed.join(''));
};

const placeholder = new Plugin({
  props: {
    decorations(state) {
      const first = state.doc.firstChild!;
      return state.doc.childCount === 1 && first.type === N.paragraph && !first.content.size
        ? DecorationSet.create(state.doc, [Decoration.node(0, first.nodeSize, { class: 'page-empty', 'data-placeholder': 'Bắt đầu viết, hoặc gõ / để chèn' })]) : null;
    },
  },
});

export function pagePlugins({ onSlashKey, onLeaveTop }: { onSlashKey: (event: KeyboardEvent) => boolean; onLeaveTop: () => void }) {
  const lineBreak = chainCommands(exitCode, (state, dispatch) => {
    if (isInTable(state)) return true;
    dispatch?.(state.tr.replaceSelectionWith(N.hard_break.create()).scrollIntoView());
    return true;
  });
  const top: Command = state => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset || $from.pos !== TextSelection.atStart(state.doc).from) return false;
    onLeaveTop();
    return true;
  };
  return [
    slashPlugin(onSlashKey),
    rules,
    keymap({
      'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo,
      'Mod-b': toggle('strong'), 'Mod-i': toggle('em'), 'Mod-Shift-x': toggle('strike'), 'Mod-e': toggle('code'),
      'Mod-Alt-0': setParagraph, 'Mod-Alt-1': setHeading(2), 'Mod-Alt-2': setHeading(3), 'Mod-Alt-3': setHeading(4),
      Enter: chainCommands(enterNode, enterInTable, splitListItem(N.list_item)),
      Tab: chainCommands(tabInTable, sinkListItem(N.list_item), state => Boolean(listType(state))),
      'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(N.list_item)),
      'Shift-Enter': lineBreak, 'Mod-Enter': lineBreak,
      Backspace: undoInputRule, ArrowUp: top,
      // Escape đóng cả khung bên phải; đang gõ trên trang thì đừng.
      Escape: () => true,
    }),
    keymap(baseKeymap),
    history(), dropCursor({ color: 'var(--accent)', width: 2 }), gapCursor(), tableEditing(), placeholder,
    new Plugin({ appendTransaction: (transactions, _old, state) => transactions.some(tr => tr.docChanged) ? fixTables(state) : null }),
  ];
}
export const cellsSelected = (state: EditorState) => state.selection instanceof CellSelection;
