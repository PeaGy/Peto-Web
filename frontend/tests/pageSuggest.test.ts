import { history, undo } from 'prosemirror-history';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBody, writeBody } from '../src/features/documents/page/pageMarkdown';
import { ChatImages } from '../src/features/documents/page/pageNodeViews';
import { askedPart, change, decide, suggestKey, suggestPlugin, type Suggestion } from '../src/features/documents/page/pageSuggest';

const BODY = 'Mở đầu của bài.\n\n## Phần một\n\nCâu một nói về nắng. Câu hai nói về mưa và $x^2$.\n\n- Mục một\n- Mục hai\n- Mục ba\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nKết bài.';
let view: EditorView | undefined;
const decided = vi.fn();
function open(body = BODY) {
  const { doc, sources } = readBody(body);
  view = new EditorView(document.body.appendChild(document.createElement('div')), { state: EditorState.create({ doc, plugins: [history(), suggestPlugin({ images: new ChatImages(), deciding: () => true, onDecide: decided })] }) });
  const editor = view;
  return { editor, text: () => writeBody(editor.state.doc, sources), at: (words: string) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => { const index = node.isText ? node.text!.indexOf(words) : -1; if (found < 0 && index >= 0) found = pos + index; });
    return found;
  } };
}
function select(editor: EditorView, from: number, to: number) { editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to))); return askedPart(editor.state)!; }
const suggestion = (value: Partial<Suggestion>, id = 's1'): Suggestion => ({ id, original: '', quote: null, replacement: '', ...value });
const show = (editor: EditorView, ...items: Suggestion[]) => editor.dispatch(change(editor.state, { items }));
const placed = (editor: EditorView) => suggestKey.getState(editor.state)!.placed;
afterEach(() => { view?.destroy(); view = undefined; document.body.replaceChildren(); decided.mockReset(); });

describe('đoạn đang chọn', () => {
  it('một phần câu, cả đoạn, nhiều khối, vài mục danh sách và bảng', () => {
    const { editor, at } = open();
    expect(select(editor, at('Câu hai'), at('Câu hai') + 'Câu hai nói về mưa và '.length + 1)).toMatchObject({ inline: true, text: 'Câu hai nói về mưa và $x^2$', markdown: 'Câu hai nói về mưa và $x^2$', after: '.\nMục một\nMục hai\nMục ba\nA\nB\n1\n2\nKết bài' });
    expect(select(editor, at('Phần một'), at('Phần một') + 8)).toMatchObject({ inline: false, text: 'Phần một', markdown: '## Phần một' });
    expect(select(editor, at('Phần'), at('nắng'))).toMatchObject({ inline: false, markdown: '## Phần một\n\nCâu một nói về nắng. Câu hai nói về mưa và $x^2$.' });
    expect(select(editor, at('Mục hai'), at('Mục ba') + 3)).toMatchObject({ inline: false, markdown: '- Mục hai\n- Mục ba' });
    expect(select(editor, at('Mục một'), at('Mục ba') + 3).markdown).toBe('- Mục một\n- Mục hai\n- Mục ba');
    expect(select(editor, at('1'), at('1') + 1)).toMatchObject({ inline: false, markdown: '| A | B |\n|---|---|\n| 1 | 2 |' });
    expect(select(editor, at('Mục hai'), at('Mục hai') + 7)).toMatchObject({ inline: true, markdown: 'Mục hai' });
    // Bấm ba lần: vùng chọn chạm đầu đoạn sau.
    expect(select(editor, at('Mở đầu'), at('Phần một')).markdown).toBe('Mở đầu của bài.');
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    expect(askedPart(editor.state)).toBeNull();
  });
  it('khối công thức được chọn nguyên', () => {
    const { editor } = open('A\n\n$$a+b$$\n\nB');
    editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 3)));
    expect(askedPart(editor.state)).toMatchObject({ inline: false, markdown: '$$a+b$$', text: '$$a+b$$' });
  });
});

describe('gợi ý', () => {
  it('giữa câu: gạch chữ cũ, hiện chữ mới, Nhận là một bước hoàn tác được', () => {
    const { editor, text, at } = open();
    const quote = select(editor, at('Câu một'), at('Câu một') + 20);
    show(editor, suggestion({ quote, replacement: 'Trời **đẹp** với $y$.' }));
    expect(editor.dom.querySelector('.page-old')!.textContent).toBe('Câu một nói về nắng.');
    expect(editor.dom.querySelector('.page-suggest ins strong')!.textContent).toBe('đẹp');
    expect(editor.dom.querySelector('.page-suggest .katex')).toBeTruthy();
    expect(text()).toBe(BODY);
    editor.dom.querySelector<HTMLButtonElement>('.page-suggest .accept')!.click();
    expect(decided).toHaveBeenCalledWith('s1', true);
    // Chèn thêm chữ phía trên thì chỗ của gợi ý đi theo.
    editor.dispatch(editor.state.tr.insertText('Xin chào. ', 1));
    expect(decide(editor, ['s1'], true)).toEqual(['s1']);
    expect(text()).toBe(BODY.replace('Mở', 'Xin chào. Mở').replace('Câu một nói về nắng.', 'Trời **đẹp** với $y$.'));
    expect(editor.dom.querySelector('.page-suggest')).toBeNull();
    undo(editor.state, editor.dispatch);
    expect(text()).toContain('Xin chào. Mở'); expect(text()).toContain('Câu một nói về nắng.');
  });
  it('Bỏ thì trang giữ nguyên từng chữ', () => {
    const { editor, text, at } = open();
    show(editor, suggestion({ quote: select(editor, at('Kết bài'), at('Kết bài') + 3), replacement: 'Hết' }));
    expect(decide(editor, ['s1'], false)).toEqual(['s1']);
    expect(text()).toBe(BODY); expect(placed(editor)).toEqual([]);
  });
  it('sau khi tải lại trang vẫn tìm đúng chỗ giữa hai đoạn giống nhau', () => {
    const body = 'Đầu.\n\nLặp lại.\n\nGiữa.\n\nLặp lại.\n\nCuối.', first = open(body);
    let second = 0;
    first.editor.state.doc.forEach((node, pos) => { if (node.textContent === 'Lặp lại.') second = pos; });
    const quote = select(first.editor, second + 1, second + 9);
    first.editor.destroy();
    const { editor, text } = open(body);
    show(editor, suggestion({ quote, replacement: 'Đã khác.' }));
    decide(editor, ['s1'], true);
    expect(text()).toBe('Đầu.\n\nLặp lại.\n\nGiữa.\n\nĐã khác.\n\nCuối.');
  });
  it('Peto tự chọn khối, vài mục danh sách và viết thêm cuối trang; Nhận hết một lần', () => {
    const { editor, text } = open();
    show(editor, suggestion({ original: '## Phần một', replacement: '## Phần 1' }, 'a'), suggestion({ original: '- Mục hai\n- Mục ba', replacement: '- Hai\n- Ba\n- Bốn' }, 'b'),
      suggestion({ replacement: 'Thêm một.' }, 'c'), suggestion({ replacement: 'Thêm hai.' }, 'd'));
    expect(placed(editor).every(entry => !entry.lost)).toBe(true);
    expect(editor.dom.querySelectorAll('.page-suggest')).toHaveLength(4);
    decide(editor, ['a', 'b', 'c', 'd'], true);
    expect(text()).toBe(BODY.replace('Phần một', 'Phần 1').replace('- Mục hai\n- Mục ba', '- Hai\n- Ba\n- Bốn') + '\n\nThêm một.\n\nThêm hai.');
  });
  it('mục danh sách thành đoạn văn thì tách danh sách; bản trống thì xóa phần đó', () => {
    const { editor, text } = open('1. Một\n2. Hai\n3. Ba\n\nHết.');
    show(editor, suggestion({ original: '2. Hai', replacement: 'Đoạn chen giữa.' }), suggestion({ original: 'Hết.', replacement: '' }, 's2'));
    expect(editor.dom.querySelector('.page-gone')).toBeTruthy();
    decide(editor, ['s1', 's2'], true);
    expect(text()).toBe('1. Một\n\nĐoạn chen giữa.\n\n2. Ba');
  });
  it('xóa đúng một phần câu và chia đoạn khi bản mới có nhiều khối', () => {
    const { editor, text, at } = open('Một hai ba.');
    show(editor, suggestion({ quote: select(editor, at('hai'), at('hai') + 4), replacement: '' }));
    decide(editor, ['s1'], true);
    expect(text()).toBe('Một ba.');
    show(editor, suggestion({ quote: select(editor, at('ba'), at('ba') + 2), replacement: 'x\n\n- y' }, 's2'));
    decide(editor, ['s2'], true);
    expect(text()).toContain('- y');
  });
  it('đoạn đã đổi thì báo mất chỗ, có lại thì đặt lại; không Nhận được khi mất chỗ', () => {
    const { editor, text } = open('Một.\n\nHai.');
    show(editor, suggestion({ original: 'Không còn', replacement: 'x' }), suggestion({ original: 'Hai.', replacement: 'y' }, 's2'));
    expect(placed(editor).map(entry => entry.lost)).toEqual([true, false]);
    expect(decide(editor, ['s1'], true)).toEqual([]);
    editor.dispatch(editor.state.tr.delete(5, editor.state.doc.content.size));
    expect(placed(editor)[1].lost).toBe(true);
    undo(editor.state, editor.dispatch);
    expect(placed(editor)[1].lost).toBe(false);
    expect(text()).toBe('Một.\n\nHai.');
  });
  it('sửa đoạn trong lúc chờ Peto thì gợi ý vẫn vào đúng đoạn đó', () => {
    const { editor, text, at } = open();
    const part = select(editor, at('Kết bài'), at('Kết bài') + 8);
    editor.dispatch(change(editor.state, { asked: part, glow: true }));
    expect(editor.dom.querySelector('.page-asked')!.textContent).toBe('Kết bài.');
    editor.dispatch(editor.state.tr.insertText(' thật', part.from + 4));
    editor.dispatch(change(editor.state, { glow: false }));
    show(editor, suggestion({ quote: part, replacement: 'Hết.' }));
    decide(editor, ['s1'], true);
    expect(text().endsWith('Hết.')).toBe(true); expect(text()).not.toContain('thật');
  });
  it('viết lại cả bài kèm dòng tên: bỏ dòng tên ở cả hai bản', () => {
    const { editor, text } = open('Đoạn một.\n\nĐoạn hai.');
    show(editor, suggestion({ original: '# Tên bài\n\nĐoạn một.\n\nĐoạn hai.', replacement: '# Tên bài\n\nMới.' }));
    decide(editor, ['s1'], true);
    expect(text()).toBe('Mới.');
  });
});
