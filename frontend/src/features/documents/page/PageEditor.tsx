import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Node } from 'prosemirror-model';
import { redo, redoDepth, undo, undoDepth } from 'prosemirror-history';
import { EditorState, NodeSelection, TextSelection, type Command } from 'prosemirror-state';
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, isInTable } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { EMPTY_COVER, CoverCard } from './CoverCard';
import { Floating, FloatingMenu } from './Floating';
import {
  HEADINGS, blockName, cellsSelected, countWords, dropSlash, insertBlock, insertInlineMath, listType, markActive, matches, newTable, pagePlugins, quote,
  OPEN_NODE, opensBox, setAlign, setHeading, setParagraph, slashKey, toggle, toggleList, type Slash,
} from './pageCommands';
import { PageIcon, type PageIconName } from './pageIcons';
import { closePage, openPage, readBody } from './pageMarkdown';
import { nodeViews, type ChatImages } from './pageNodeViews';
import { safeLink, schema } from './pageSchema';
import type { PageDraft } from './pageSaver';
import { askedPart, change, decide, reveal, suggestKey, suggestPlugin, type PagePart, type Suggestion } from './pageSuggest';
import { useKeyboardLift } from '../../panel/useKeyboardLift';
import { isReducedMotion } from '../../../shared/motion';
import './pageEditor.css';

const { nodes: N, marks: M } = schema;
export const UNTITLED = 'Chưa đặt tên';
export interface PageEditorHandle {
  read: () => PageDraft; rename: (title: string) => void;
  /** Đoạn đang chọn, hoặc null khi không chọn gì. Trang nhớ chỗ đó để đặt gợi ý vào đúng nơi. */
  ask: () => PagePart | null;
}
interface Item { key: string; name: string; hint?: string; words?: string; icon: PageIconName; run: () => void }
type Menu = { kind: 'insert' | 'list' | 'style' | 'table' | 'count'; anchor: HTMLElement; side: 'up' | 'down'; focus: boolean } | null;
/** Chữ dán vào trông như Markdown thì dựng lại định dạng; chữ thường thì mỗi dòng một đoạn như mọi trình soạn thảo. */
const MARKDOWN = /^(#{1,6} |[-*+] |\d+[.)] |> |```|\|.*\|)|\*\*[^*\n]+\*\*|\$[^$\n]+\$/m;

/** Trang soạn thẳng: ô tên, trang bìa, nội dung và thanh công cụ nổi dưới đáy. Trang không tự biết cách lưu: báo onChange
 * rồi nơi dùng gọi ``read`` để lấy tên và nội dung Markdown. */
export default function PageEditor({ content, title, editable, focusTitle, images, onChange, onTitle, footer, suggestions = NONE, deciding = false, glow = false, onDecide, onAsk, ref }: {
  content: string; title: string; editable: boolean; focusTitle?: boolean; images: ChatImages;
  onChange: () => void; onTitle?: (title: string) => void;
  /** Hiện dưới trang khi trang còn trống. */
  footer?: ReactNode;
  /** Gợi ý của Peto còn chờ; ``deciding``: người dùng được bấm Nhận, Bỏ (kể cả khi trang đang ở chế độ Chỉ xem). */
  suggestions?: Suggestion[]; deciding?: boolean; onDecide?: (ids: string[], accept: boolean) => void;
  /** Đoạn vừa hỏi đang nằm trong ô nhắn: tô nhẹ để biết Peto sẽ đọc chỗ nào. */
  glow?: boolean;
  onAsk?: () => void; ref?: Ref<PageEditorHandle>;
}) {
  const page = useState(() => openPage(content, title))[0];
  const [cover, setCover] = useState(page.cover);
  const [name, setName] = useState(page.heading?.text ?? (title === UNTITLED ? '' : title));
  const [coverOpen, setCoverOpen] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [linking, setLinking] = useState(false);
  /** Hộp sửa của công thức hay ảnh đang chọn. */
  const [box, setBox] = useState(false);
  const [slashAt, setSlashAt] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [focused, setFocused] = useState(false);
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleField = useRef<HTMLTextAreaElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef({ name, cover, editable, onChange, deciding, onDecide });
  live.current = { name, cover, editable, onChange, deciding, onDecide };
  /** Nội dung lúc trang bị gỡ, để bộ tự lưu còn gửi nốt được. */
  const closed = useRef<Node | null>(null);
  const slashEvents = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const cache = useState(() => new WeakMap<Node, string>())[0];
  const written = useRef<{ doc: Node; name: string; cover: string | null; draft: PageDraft } | null>(null);

  const read = useCallback((): PageDraft => {
    const doc = view.current?.state.doc ?? closed.current ?? page.doc, now = live.current, old = written.current;
    if (old && old.doc === doc && old.name === now.name && old.cover === now.cover) return old.draft;
    const draft = { title: page.ownTitle && !now.name.trim() ? title : now.name.replace(/\s+/g, ' ').trim().slice(0, 120), content: closePage({ ...page, cover: now.cover }, now.name, doc, cache) };
    written.current = { doc, name: now.name, cover: now.cover, draft };
    return draft;
  }, [page, cache, title]);
  const rename = useCallback((next: string) => {
    live.current.name = next; setName(next); onTitle?.(next.trim() || UNTITLED); live.current.onChange();
  }, [onTitle]);
  const ask = useCallback(() => {
    const editor = view.current, part = editor && askedPart(editor.state);
    if (!editor) return null;
    editor.dispatch(change(editor.state, { asked: part && { from: part.from, to: part.to, text: part.text } }));
    if (!part) return null;
    const { from: _from, to: _to, ...rest } = part;
    return rest;
  }, []);
  useImperativeHandle(ref, () => ({ read, rename, ask }), [read, rename, ask]);
  const settle = useCallback((ids: string[], accept: boolean) => {
    const editor = view.current, done = editor ? decide(editor, ids, accept) : [];
    // Nút vừa bấm đã mất: đưa con trỏ về trang để Ctrl+Z dùng được ngay. Màn cảm ứng thì thôi, kẻo bật bàn phím.
    if (editor?.editable && !window.matchMedia?.('(pointer: coarse)')?.matches) editor.focus();
    if (done.length) live.current.onDecide?.(done, accept);
  }, []);

  useLayoutEffect(() => {
    const editor = new EditorView(host.current!, {
      state: EditorState.create({ doc: page.doc, plugins: [suggestPlugin({ images, deciding: () => live.current.deciding, onDecide: (id, accept) => settle([id], accept) }), ...pagePlugins({
        onSlashKey: event => slashEvents.current(event),
        onLeaveTop: () => { titleField.current?.focus(); titleField.current?.setSelectionRange(9999, 9999); },
      })] }),
      nodeViews: nodeViews(images),
      editable: () => live.current.editable,
      attributes: { class: 'page-doc', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Nội dung tài liệu', spellcheck: 'false' },
      dispatchTransaction(transaction) {
        const { state, transactions } = editor.state.applyTransaction(transaction);
        editor.updateState(state);
        if (transactions.some(item => item.docChanged)) live.current.onChange();
        if (transactions.some(item => item.docChanged || item.selectionSet)) setBox(Boolean(transaction.getMeta(OPEN_NODE)));
        setLinking(false); setSlashAt(0);
        redraw();
      },
      handleClickOn(view, _pos, node, nodePos) {
        if (!view.editable || !opensBox(node)) return false;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)).setMeta(OPEN_NODE, true));
        return true;
      },
      handleDOMEvents: {
        focus: () => { setFocused(true); return false; },
        blur: () => { setFocused(false); return false; },
        pointerdown: () => { setSelecting(true); return false; },
      },
      clipboardTextParser: (text, _context, plain) => {
        const doc = !plain && MARKDOWN.test(text) ? readBody(text.replace(/\r\n?/g, '\n')).doc
          : N.doc.create(null, text.replace(/\r\n?/g, '\n').split(/\n+/).map(line => N.paragraph.create(null, line ? schema.text(line) : null)));
        return doc.slice(TextSelection.atStart(doc).from, TextSelection.atEnd(doc).to);
      },
    });
    view.current = editor;
    return () => { closed.current = editor.state.doc; view.current = null; editor.destroy(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { view.current?.setProps({ editable: () => live.current.editable }); }, [editable, deciding]);
  // Gợi ý mới tới thì cuộn tới nó; lần đầu mở trang thì để người dùng ở đầu trang.
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(change(editor.state, { items: suggestions }));
    const fresh = known.current && suggestions.find(item => !known.current!.has(item.id));
    if (suggestions !== NONE) known.current = new Set(suggestions.map(item => item.id));
    if (fresh) requestAnimationFrame(() => { if (view.current) reveal(view.current, fresh.id, !isReducedMotion()); });
  }, [suggestions]);
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(change(editor.state, { glow }));
    if (!glow) return;
    // Ô hỏi và bàn phím điện thoại trồi lên có thể che mất đoạn đang hỏi.
    const show = () => editor.dom.querySelector('.page-asked')?.scrollIntoView?.({ block: 'nearest', behavior: isReducedMotion() ? 'instant' : 'smooth' });
    const timers = [80, 450].map(delay => window.setTimeout(show, delay));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [glow]);
  useEffect(() => { if (focusTitle) titleField.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const done = () => setSelecting(false);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    return () => { window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done); };
  }, []);
  // Hộp công thức, ảnh: Escape hay bấm ra ngoài trang (thanh trên, ô nhắn) cũng đóng. Bấm trong trang thì đổi vùng chọn là đóng.
  useEffect(() => {
    if (!box) return;
    const outside = (event: PointerEvent) => { const target = event.target as HTMLElement; if (!target.closest?.('.page-float') && !host.current?.contains(target)) setBox(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && view.current) { event.preventDefault(); leaveNode(view.current); } };
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape); };
  }, [box]);
  // Ô tên cao theo chữ; đổi độ rộng khung thì tính lại.
  useLayoutEffect(() => {
    const field = titleField.current;
    if (!field) return;
    const fit = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px`; };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let width = field.offsetWidth, frame = 0;
    const observer = new ResizeObserver(() => { if (field.offsetWidth !== width) { width = field.offsetWidth; cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); } });
    observer.observe(field);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [name]);
  useKeyboardLift(root);

  const state = view.current?.state ?? null;
  const run = (command: Command) => { const editor = view.current; if (!editor) return; command(editor.state, editor.dispatch, editor); editor.focus(); };
  /** Mục của menu gõ /: xóa dấu / và chữ đã gõ trước, rồi mới làm. */
  const place = (command: Command) => () => {
    const editor = view.current!;
    dropSlash(editor.state, editor.dispatch);
    setMenu(null); run(command);
  };
  const items: Item[] = [
    ...HEADINGS.map((item, index) => ({ key: `h${index}`, name: item.name, words: 'tieu de heading', icon: 'heading' as const, run: place(setHeading(item.level)) })),
    { key: 'ul', name: 'Danh sách dấu chấm', words: 'gach dau dong bullet list', icon: 'bullets', run: place(toggleList(N.bullet_list)) },
    { key: 'ol', name: 'Danh sách đánh số', words: 'so thu tu number list', icon: 'numbers', run: place(toggleList(N.ordered_list)) },
    { key: 'table', name: 'Bảng', words: 'table', icon: 'table', run: place(insertBlock(newTable())) },
    { key: 'image', name: 'Ảnh', words: 'hinh image picture', icon: 'image', run: place(insertBlock(N.figure.create())) },
    { key: 'math', name: 'Công thức riêng dòng', words: 'toan math latex', icon: 'math', run: place(insertBlock(N.math_block.create())) },
    { key: 'inline-math', name: 'Công thức trong câu', words: 'toan math latex', icon: 'math', run: place(insertInlineMath) },
    { key: 'quote', name: 'Trích dẫn', words: 'quote', icon: 'quote', run: place(quote) },
    { key: 'code', name: 'Khối code', words: 'ma nguon', icon: 'code', run: place(insertBlock(N.code_block.create())) },
    { key: 'rule', name: 'Đường kẻ', words: 'ngang line', icon: 'rule', run: place(insertBlock(N.horizontal_rule.create())) },
    { key: 'toc', name: 'Mục lục', words: 'toc contents', icon: 'toc', run: place(insertBlock(N.toc.create())) },
    ...(cover ? [] : [{ key: 'cover', name: 'Trang bìa', words: 'bia cover', icon: 'cover' as const, run: () => { place(() => true)(); changeCover(EMPTY_COVER); setCoverOpen(true); } }]),
  ];
  function changeCover(raw: string | null) { live.current.cover = raw; setCover(raw); live.current.onChange(); }

  const slash: Slash | null = editable && state ? slashKey.getState(state) ?? null : null;
  const found = slash ? items.filter(item => matches(slash.query, item.name, item.words)) : [];
  slashEvents.current = event => {
    if (!found.length) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { setSlashAt((slashAt + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length); return true; }
    if (event.key === 'Enter' || event.key === 'Tab') { found[slashAt]?.run(); return true; }
    if (event.key === 'Escape') { view.current?.dispatch(view.current.state.tr.setMeta(slashKey, 'close')); return true; }
    return false;
  };

  const selection = state?.selection, chosen = selection instanceof NodeSelection ? selection.node : null;
  const inTable = Boolean(state && isInTable(state)), list = state ? listType(state) : null;
  const coarse = useMemo(() => window.matchMedia?.('(pointer: coarse)')?.matches ?? false, []);
  const bubble = editable && !coarse && focused && !selecting && !linking && !slash && selection && !selection.empty && !chosen && !cellsSelected(state!)
    && selection.$from.parent.type !== N.code_block && state!.doc.textBetween(selection.from, selection.to, ' ').trim();
  /** Khung của vùng chọn hay khối đang chọn, để hộp nổi bám theo. Cuộn khuất khỏi trang thì ẩn. */
  const around = () => {
    const editor = view.current;
    if (!editor) return null;
    const { from, to } = editor.state.selection, node = editor.state.selection instanceof NodeSelection ? editor.nodeDOM(from) as HTMLElement | null : null;
    let rect: { left: number; right: number; top: number; bottom: number };
    try {
      if (node) rect = node.getBoundingClientRect();
      else { const start = editor.coordsAtPos(from), end = editor.coordsAtPos(to, -1); rect = { left: Math.min(start.left, end.left), right: Math.max(start.right, end.right), top: start.top, bottom: end.bottom }; }
    } catch { return null; }
    const box = root.current?.querySelector('.page-scroll')?.getBoundingClientRect();
    return box && box.height && (rect.bottom < box.top || rect.top > box.bottom) ? null : rect;
  };

  const button = (label: string, icon: PageIconName, action: (anchor: HTMLElement, keyboard: boolean) => void, options: { active?: boolean; menu?: NonNullable<Menu>['kind']; disabled?: boolean; tip?: string } = {}) =>
    <button type="button" aria-label={label} data-tip={options.tip ?? ''} aria-pressed={options.menu || options.active === undefined ? undefined : options.active} disabled={options.disabled}
      aria-haspopup={options.menu ? 'menu' : undefined} aria-expanded={options.menu ? menu?.kind === options.menu : undefined}
      onMouseDown={event => event.preventDefault()} onClick={event => action(event.currentTarget, event.detail === 0)}><PageIcon name={icon} />{options.menu && <PageIcon name="chevron" size={12} />}</button>;
  const opener = (kind: NonNullable<Menu>['kind'], side: 'up' | 'down' = 'up') => (anchor: HTMLElement, focus: boolean) => setMenu(menu?.kind === kind ? null : { kind, anchor, side, focus });
  const entry = (name: string, icon: PageIconName, action: () => void, checked = false, danger = false) =>
    <button key={name} type="button" role="menuitem" className={danger ? 'danger-button' : undefined} onClick={() => { setMenu(null); action(); }}><PageIcon name={icon} /><span>{name}</span>{checked && <span className="page-check"><PageIcon name="check" size={16} /></span>}</button>;
  const format = (side: 'up' | 'down') => state && <>
    <button type="button" className="page-style" aria-label={`Kiểu chữ: ${blockName(state)}`} aria-haspopup="menu" aria-expanded={menu?.kind === 'style'} disabled={inTable}
      onMouseDown={event => event.preventDefault()} onClick={event => opener('style', side)(event.currentTarget, event.detail === 0)}>{blockName(state)}<PageIcon name="chevron" size={12} /></button>
    <i />
    {button('Đậm', 'bold', () => run(toggle('strong')), { active: markActive(state, M.strong), tip: 'Đậm (Ctrl+B)' })}
    {button('Nghiêng', 'italic', () => run(toggle('em')), { active: markActive(state, M.em), tip: 'Nghiêng (Ctrl+I)' })}
    {button('Gạch ngang', 'strike', () => run(toggle('strike')), { active: markActive(state, M.strike) })}
    {button('Code', 'code', () => run(toggle('code')), { active: markActive(state, M.code) })}
    {button('Liên kết', 'link', () => setLinking(true), { active: markActive(state, M.link), disabled: state.selection.empty && !markActive(state, M.link) })}
  </>;
  const askButton = onAsk && <button type="button" className="page-ask-peto" onMouseDown={event => event.preventDefault()} onClick={onAsk}><PageIcon name="ask" size={17} />Hỏi Peto</button>;
  const waiting = state ? suggestKey.getState(state)?.placed ?? [] : [];
  const words = menu?.kind === 'count' && state ? countWords(state.doc) : null;
  const empty = Boolean(state && !name && !cover && state.doc.childCount === 1 && !state.doc.firstChild!.content.size && state.doc.firstChild!.type === N.paragraph);

  return <div className={`page-editor${editable ? '' : ' locked'}`} ref={root}>
    {waiting.length > 0 && <SuggestionBar waiting={waiting} deciding={deciding} onDecide={settle} onReveal={id => { if (view.current) reveal(view.current, id, !isReducedMotion()); }} />}
    <div className="page-scroll" onClick={event => {
      // Bấm vào khoảng trống dưới trang: viết tiếp ở cuối, kể cả khi khối cuối là bảng hay ảnh.
      const editor = view.current;
      if (!editable || !editor || event.target !== event.currentTarget && !(event.target as HTMLElement).classList.contains('page-sheet')) return;
      if (event.clientY < editor.dom.getBoundingClientRect().bottom - 40) return;
      const last = editor.state.doc.lastChild!, tr = editor.state.tr;
      if (last.type !== N.paragraph) tr.insert(tr.doc.content.size, N.paragraph.create());
      editor.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)).scrollIntoView()); editor.focus();
    }}>
      <article className="page-sheet">
        {cover !== null && <CoverCard raw={cover} editable={editable} images={images} open={coverOpen} onOpen={setCoverOpen} onChange={changeCover} />}
        {!page.ownTitle && <textarea ref={titleField} className="page-title" rows={1} aria-label="Tên tài liệu" placeholder="Tên tài liệu" maxLength={page.heading ? 400 : 120} readOnly={!editable} spellCheck={false} value={name}
          onChange={event => rename(event.target.value.replace(/\n/g, ' '))}
          onKeyDown={event => {
            const field = event.currentTarget;
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') event.preventDefault();
            else if (event.key === 'Enter' || event.key === 'ArrowDown' && field.selectionStart === field.value.length) {
              event.preventDefault();
              const editor = view.current;
              if (!editor) return;
              editor.dispatch(editor.state.tr.setSelection(TextSelection.atStart(editor.state.doc))); editor.focus();
            }
          }} />}
        <div ref={host} />
        {empty && footer}
      </article>
    </div>

    {editable && state && <div className="page-bar" role="toolbar" aria-label="Công cụ soạn thảo">
      <div className="page-bar-format">
        {button('Hoàn tác', 'undo', () => run(undo), { disabled: !undoDepth(state) })}
        {button('Làm lại', 'redo', () => run(redo), { disabled: !redoDepth(state) })}
        <i />{format('up')}<i />
      </div>
      {inTable ? button('Sửa bảng', 'table', opener('table'), { menu: 'table' }) : button('Bảng', 'table', () => run(insertBlock(newTable())))}
      {button('Ảnh', 'image', () => run(insertBlock(N.figure.create())))}
      {button('Danh sách', 'bullets', opener('list'), { menu: 'list', disabled: inTable })}
      {button('Công thức', 'math', () => run(state.selection.$from.parent.content.size || inTable ? insertInlineMath : insertBlock(N.math_block.create())))}
      {button('Chèn', 'plus', opener('insert'), { menu: 'insert', tip: 'Chèn, hoặc gõ / trên trang' })}
      {button('Số từ', 'dots', opener('count'))}
      {askButton && <><i />{askButton}</>}
    </div>}
    {menu && state && <FloatingMenu key={menu.kind} anchor={menu.anchor} side={menu.side} focus={menu.focus} onClose={() => setMenu(null)}
      label={{ insert: 'Chèn', list: 'Danh sách', style: 'Kiểu chữ', table: 'Bảng', count: 'Số từ' }[menu.kind]}>
      {menu.kind === 'insert' && items.map(item => entry(item.name, item.icon, item.run))}
      {menu.kind === 'list' && <>{entry('Dấu chấm', 'bullets', () => run(toggleList(N.bullet_list)), list === N.bullet_list)}{entry('Đánh số', 'numbers', () => run(toggleList(N.ordered_list)), list === N.ordered_list)}</>}
      {menu.kind === 'style' && <>{entry('Đoạn văn', 'text', () => run(setParagraph), blockName(state) === 'Đoạn văn')}{HEADINGS.map(item => entry(item.name, 'heading', () => run(setHeading(item.level)), blockName(state) === item.name))}</>}
      {menu.kind === 'table' && <>
        {entry('Thêm hàng trên', 'plus', () => run(addRowBefore))}{entry('Thêm hàng dưới', 'plus', () => run(addRowAfter))}
        {entry('Thêm cột trái', 'plus', () => run(addColumnBefore))}{entry('Thêm cột phải', 'plus', () => run(addColumnAfter))}<div className="popup-menu-sep" />
        {entry('Căn cột sang trái', 'left', () => run(setAlign('left')))}{entry('Căn cột vào giữa', 'center', () => run(setAlign('center')))}{entry('Căn cột sang phải', 'right', () => run(setAlign('right')))}<div className="popup-menu-sep" />
        {entry('Xóa hàng', 'trash', () => run(deleteRow))}{entry('Xóa cột', 'trash', () => run(deleteColumn))}{entry('Xóa bảng', 'trash', () => run(deleteTable), false, true)}
      </>}
      {words && <p className="page-count">{words.words.toLocaleString('vi-VN')} từ<br />{words.characters.toLocaleString('vi-VN')} ký tự</p>}
    </FloatingMenu>}

    {slash && found.length > 0 && <Floating anchor={around} keep className="page-menu popup-menu page-slash" role="listbox" label="Chèn">
      {found.map((item, index) => <button key={item.key} type="button" role="option" aria-selected={index === slashAt} tabIndex={-1}
        ref={index === slashAt ? element => element?.scrollIntoView?.({ block: 'nearest' }) : undefined} onMouseMove={() => { if (index !== slashAt) setSlashAt(index); }} onClick={item.run}><PageIcon name={item.icon} /><span>{item.name}</span></button>)}
    </Floating>}
    {bubble && <Floating anchor={around} side="up" keep className="page-bubble" role="toolbar" label="Định dạng chữ đang chọn">{format('down')}{askButton && <><i />{askButton}</>}</Floating>}
    {editable && linking && state && <LinkBox anchor={around} href={currentLink(state)} onClose={() => { setLinking(false); view.current?.focus(); }} onSave={href => run(setLink(href))} />}
    {editable && box && chosen && (chosen.type === N.math_block || chosen.type === N.math_inline) && <MathBox key={selection!.from} anchor={around} latex={chosen.attrs.latex}
      onChange={latex => { const editor = view.current!, at = editor.state.selection.from; const tr = editor.state.tr.setNodeAttribute(at, 'latex', latex); editor.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta(OPEN_NODE, true)); }}
      onDone={() => leaveNode(view.current!)} onRemove={() => run(removeNode)} />}
    {editable && box && chosen?.type === N.figure && <FigureBox key={selection!.from} anchor={around} node={chosen} images={images}
      onChange={attrs => { const editor = view.current!, at = editor.state.selection.from; const tr = editor.state.tr.setNodeMarkup(at, null, { ...editor.state.doc.nodeAt(at)!.attrs, ...attrs }); editor.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta(OPEN_NODE, true)); }}
      onDone={() => leaveNode(view.current!)} onRemove={() => run(removeNode)} />}
  </div>;
}

const NONE: Suggestion[] = [];
type Waiting = NonNullable<ReturnType<typeof suggestKey.getState>>['placed'];
/** Dòng trên trang khi Peto để gợi ý: đi tới từng gợi ý, và Nhận hay Bỏ một lượt khi có nhiều. */
function SuggestionBar({ waiting, deciding, onDecide, onReveal }: { waiting: Waiting; deciding: boolean; onDecide: (ids: string[], accept: boolean) => void; onReveal: (id: string) => void }) {
  const [at, setAt] = useState(-1), [copied, setCopied] = useState('');
  const here = waiting.filter(entry => !entry.lost), lost = waiting.find(entry => entry.lost);
  const next = () => { const index = (at + 1) % here.length; setAt(index); onReveal(here[index].item.id); };
  return <>
    {here.length > 0 && <div className="page-notice page-suggest-bar"><p role="status">{here.length > 1 ? `Peto để ${here.length} gợi ý trên trang` : 'Peto để một gợi ý trên trang'}</p>
      <button type="button" onClick={next}>{here.length > 1 ? 'Xem lần lượt' : 'Xem'}</button>
      {deciding && here.length > 1 && <><button type="button" onClick={() => onDecide(here.map(entry => entry.item.id), true)}>Nhận hết</button><button type="button" onClick={() => onDecide(here.map(entry => entry.item.id), false)}>Bỏ hết</button></>}</div>}
    {lost && <div className="page-notice"><p>Đoạn Peto viết lại đã đổi hoặc không còn trên trang, nên gợi ý chưa đặt vào được.</p>
      <button type="button" onClick={() => void navigator.clipboard?.writeText(lost.item.replacement).then(() => setCopied(lost.item.id), () => {})}>{copied === lost.item.id ? 'Đã chép' : 'Chép bản viết lại'}</button>
      {deciding && <button type="button" onClick={() => onDecide([lost.item.id], false)}>Bỏ</button>}</div>}
  </>;
}

const removeNode: Command = (state, dispatch) => { dispatch?.(state.tr.deleteSelection().scrollIntoView()); return true; };
/** Xong với khối công thức hay ảnh: con trỏ ra ngay sau nó. Công thức để trống thì bỏ luôn. */
function leaveNode(editor: EditorView) {
  const { selection, tr } = editor.state;
  if (selection instanceof NodeSelection) {
    if (selection.node.attrs.latex === '' || selection.node.attrs.latex?.trim() === '') tr.deleteSelection();
    else {
      if (selection.node.isBlock && !tr.doc.resolve(selection.to).nodeAfter) tr.insert(selection.to, N.paragraph.create());
      tr.setSelection(TextSelection.near(tr.doc.resolve(selection.to), 1));
    }
    editor.dispatch(tr);
  }
  editor.focus();
}
function linkRange(state: EditorState): { from: number; to: number } {
  const { from, to, empty, $from } = state.selection;
  if (!empty) return { from, to };
  const mark = M.link.isInSet($from.marks());
  if (!mark) return { from, to };
  let start = from, end = to;
  $from.parent.forEach((node, offset) => { const at = $from.start() + offset; if (mark.isInSet(node.marks) && at <= from && at + node.nodeSize >= from) { start = at; end = at + node.nodeSize; } });
  return { from: start, to: end };
}
function currentLink(state: EditorState): string {
  const { from, to } = linkRange(state);
  let href = '';
  state.doc.nodesBetween(from, to, node => { href ||= M.link.isInSet(node.marks)?.attrs.href ?? ''; });
  return href;
}
const setLink = (href: string): Command => (state, dispatch) => {
  const { from, to } = linkRange(state), tr = state.tr.removeMark(from, to, M.link);
  if (href) tr.addMark(from, to, M.link.create({ href }));
  dispatch?.(tr);
  return true;
};

type Anchor = Parameters<typeof Floating>[0]['anchor'];
function LinkBox({ anchor, href, onClose, onSave }: { anchor: Anchor; href: string; onClose: () => void; onSave: (href: string) => void }) {
  const [value, setValue] = useState(href), [wrong, setWrong] = useState(false);
  const save = () => {
    const text = value.trim();
    const next = !text || safeLink(text) ? text : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? `mailto:${text}` : `https://${text}`;
    if (next && (!URL.canParse(next) || /\s/.test(text))) { setWrong(true); return; }
    onSave(next); onClose();
  };
  return <Floating anchor={anchor} side="up" className="page-box" role="dialog" label="Liên kết">
    <form onSubmit={event => { event.preventDefault(); save(); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
      <input className="text-field" autoFocus onFocus={event => event.target.select()} aria-label="Địa chỉ liên kết" aria-invalid={wrong || undefined} placeholder="Dán địa chỉ vào đây" value={value} onChange={event => { setValue(event.target.value); setWrong(false); }} />
      <button type="submit">Xong</button>
      {href && <button type="button" onClick={() => { onSave(''); onClose(); }}>Gỡ liên kết</button>}
      {wrong && <p role="alert">Địa chỉ này chưa đúng.</p>}
    </form>
  </Floating>;
}
function MathBox({ anchor, latex, onChange, onDone, onRemove }: { anchor: Anchor; latex: string; onChange: (latex: string) => void; onDone: () => void; onRemove: () => void }) {
  return <Floating anchor={anchor} className="page-box" role="dialog" label="Sửa công thức">
    <form onSubmit={event => { event.preventDefault(); onDone(); }}>
      <textarea className="text-field" autoFocus rows={2} aria-label="Công thức LaTeX" placeholder="Ví dụ: \frac{a}{b}" spellCheck={false} value={latex} onFocus={event => event.target.setSelectionRange(latex.length, latex.length)}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape' || event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); onDone(); } }} />
      <button type="submit">Xong</button><button type="button" onClick={onRemove}>Xóa</button>
    </form>
  </Floating>;
}
function FigureBox({ anchor, node, images, onChange, onDone, onRemove }: { anchor: Anchor; node: Node; images: ChatImages; onChange: (attrs: { number?: number; caption?: string }) => void; onDone: () => void; onRemove: () => void }) {
  return <Floating anchor={anchor} className="page-box figure" role="dialog" label="Sửa ảnh">
    <form onSubmit={event => { event.preventDefault(); onDone(); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); } }}>
      {images.list.length ? <div className="page-pictures">
        {images.list.map(item => <button key={item.number} type="button" aria-pressed={node.attrs.number === item.number} aria-label={`Dùng ảnh ${item.number}: ${item.filename}`} onClick={() => onChange({ number: node.attrs.number === item.number ? 0 : item.number })}><img src={images.url(item.number)!} alt="" loading="lazy" /></button>)}
      </div> : <p>Cuộc trò chuyện chưa có ảnh nào. Gửi ảnh vào chat rồi quay lại chọn, hoặc để khung trống và dán ảnh trong Word.</p>}
      <input className="text-field" aria-label="Chú thích ảnh" placeholder="Chú thích ảnh" maxLength={200} value={node.attrs.caption} onChange={event => onChange({ caption: event.target.value })} />
      <button type="submit">Xong</button><button type="button" onClick={onRemove}>Xóa</button>
    </form>
  </Floating>;
}
