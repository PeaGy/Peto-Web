import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Node } from 'prosemirror-model';
import { TableMap, addColumn, addRow } from 'prosemirror-tables';
import type { EditorView, NodeView, NodeViewConstructor, ViewMutationRecord } from 'prosemirror-view';
import { schema } from './pageSchema';

/** Ảnh đã gửi trong cuộc trò chuyện, theo số "Ảnh N". */
export class ChatImages {
  list: { number: number; id: number | string; filename: string }[] = [];
  private listeners = new Set<() => void>();
  set(list: ChatImages['list']) { this.list = list; this.listeners.forEach(run => run()); }
  url(number: number) { const image = this.list.find(item => item.number === number); return image ? `/api/attachments/${encodeURIComponent(image.id)}` : null; }
  watch(run: () => void) { this.listeners.add(run); return () => { this.listeners.delete(run); }; }
}
export function drawMath(target: HTMLElement, latex: string, display: boolean) {
  target.classList.toggle('blank', !latex.trim());
  if (!latex.trim()) { target.textContent = display ? 'Công thức trống' : 'công thức'; return; }
  try { katex.render(latex, target, { displayMode: display, throwOnError: true }); target.classList.remove('broken'); }
  catch { target.textContent = latex; target.classList.add('broken'); }
}
const plus = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

export class MathView implements NodeView {
  dom: HTMLElement;
  constructor(private node: Node) {
    this.dom = document.createElement(node.isInline ? 'span' : 'div');
    this.dom.className = `page-math ${node.isInline ? 'inline' : 'block'}`;
    this.draw();
  }
  private draw() { drawMath(this.dom, this.node.attrs.latex, !this.node.isInline || this.node.attrs.display); }
  update(node: Node) { if (node.type !== this.node.type) return false; if (node.attrs.latex !== this.node.attrs.latex) { this.node = node; this.draw(); } this.node = node; return true; }
  ignoreMutation() { return true; }
}
export class FigureView implements NodeView {
  dom = document.createElement('figure');
  private stop: () => void;
  constructor(private node: Node, private images: ChatImages) { this.dom.className = 'page-figure'; this.stop = images.watch(() => this.draw()); this.draw(); }
  private draw() {
    const { number, caption } = this.node.attrs, url = number ? this.images.url(number) : null;
    this.dom.replaceChildren();
    if (url) { const image = document.createElement('img'); image.src = url; image.alt = caption || `Ảnh ${number}`; image.draggable = false; this.dom.append(image); }
    else {
      const slot = document.createElement('div');
      slot.className = 'page-figure-slot';
      slot.textContent = number ? `Ảnh ${number} không còn trong cuộc trò chuyện` : 'Khung chờ ảnh. Bấm để chọn ảnh, hoặc để trống rồi dán ảnh trong Word.';
      this.dom.append(slot);
    }
    if (caption) { const text = document.createElement('figcaption'); text.textContent = caption; this.dom.append(text); }
  }
  update(node: Node) { if (node.type !== this.node.type) return false; this.node = node; this.draw(); return true; }
  ignoreMutation() { return true; }
  destroy() { this.stop(); }
}
export class TocView implements NodeView {
  dom = document.createElement('div');
  constructor() { this.dom.className = 'page-toc'; this.dom.textContent = 'Mục lục. Peto tự điền các đề mục và số trang khi tải Word hoặc PDF.'; }
  ignoreMutation() { return true; }
}
class TableView implements NodeView {
  dom = document.createElement('div');
  contentDOM = document.createElement('tbody');
  constructor(private node: Node, private view: EditorView, private getPos: () => number | undefined) {
    const scroll = document.createElement('div'), table = document.createElement('table');
    this.dom.className = 'page-table'; scroll.className = 'page-table-scroll';
    table.append(this.contentDOM); scroll.append(table);
    this.dom.append(scroll, this.button('row', 'Thêm hàng'), this.button('column', 'Thêm cột'));
  }
  private button(kind: 'row' | 'column', label: string) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = `page-table-add ${kind}`; button.innerHTML = plus; button.contentEditable = 'false'; button.tabIndex = -1;
    button.setAttribute('aria-label', label); button.dataset.tip = '';
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => {
      const at = this.getPos();
      if (at === undefined || !this.view.editable) return;
      const map = TableMap.get(this.node), tr = this.view.state.tr;
      const rect = { map, table: this.node, tableStart: at + 1, left: 0, top: 0, right: map.width, bottom: map.height };
      if (kind === 'row') addRow(tr, rect, map.height); else addColumn(tr, rect, map.width);
      this.view.dispatch(tr); this.view.focus();
    });
    return button;
  }
  update(node: Node) { if (node.type !== schema.nodes.table) return false; this.node = node; return true; }
  stopEvent(event: Event) { return (event.target as HTMLElement).closest?.('.page-table-add') !== null; }
  ignoreMutation(record: ViewMutationRecord) { return record.type !== 'selection' && !this.contentDOM.contains(record.target); }
}
export const nodeViews = (images: ChatImages): Record<string, NodeViewConstructor> => ({
  math_block: node => new MathView(node), math_inline: node => new MathView(node),
  figure: node => new FigureView(node, images), toc: () => new TocView(),
  table: (node, view, getPos) => new TableView(node, view, getPos),
});
