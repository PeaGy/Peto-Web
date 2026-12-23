import { describe, expect, it } from 'vitest';
import { EditorState } from 'prosemirror-state';
import type { Mark, Node } from 'prosemirror-model';
import { closePage, openPage, readBody, rewrite, sameContent, writeBody } from '../src/features/documents/page/pageMarkdown';
import { readCover, splitCover, writeCover } from '../src/features/documents/page/pageCover';
import { schema } from '../src/features/documents/page/pageSchema';

const REPORT = `---
trường: Trường Đại học Công nghệ
Thành viên:
- Nguyễn Văn B | 124 | Nhóm trưởng
- Trần C
logo: anh-2
---

# Báo cáo *đám mây*

[TOC]

##   Khái niệm  ##

Giá $5 và $10, còn $E = mc^2$ và \\(a+b\\) là công thức, xem [trang này][nguon] và \`mã $x$\`.
Dòng hai  
dòng ba\\
dòng bốn

$$
\\begin{aligned}
a &= b \\\\
+ c &= d
\\end{aligned}
$$

[nguon]: https://example.com/a_b "Nguồn"

* gạch sao

  đoạn hai của mục
* mục nữa
    1) con một
    2) con hai

+ danh sách khác

Bảng: Chi phí

| Dịch vụ | Giá |  Ghi chú |
|:--|--:|:-:|
| Máy \\| chủ | **500** | $|x|$ |
| Lưu trữ || trống |

![Sơ đồ](anh-1)
![Màn hình](khung-anh)

![Kết quả](khung-anh)

> Trích *dẫn*
> > lồng nhau

\`\`\`python
print("$5")

# không phải tiêu đề
\`\`\`

    mã thụt lề

***
Hết ~~bỏ~~ ~a~ &copy; \\*sao\\*
`;

describe('đọc và ghi lại trang', () => {
  it('không sửa gì thì ra đúng nguyên văn, kể cả bìa, định nghĩa liên kết và cách viết lạ', () => {
    const { rest } = splitCover(REPORT), { doc, sources } = readBody(rest);
    expect(writeBody(doc, sources)).toBe(rest.trim());
    const page = openPage(REPORT, 'Báo cáo');
    expect(closePage(page, 'Báo cáo', page.doc)).toBe(REPORT.trim());
  });
  it('nhận đúng các khối riêng', () => {
    const { doc } = readBody(splitCover(REPORT).rest), kinds: string[] = [];
    doc.forEach(node => { kinds.push(node.type.name); });
    expect(kinds).toEqual(['heading', 'toc', 'heading', 'paragraph', 'math_block', 'bullet_list', 'bullet_list', 'paragraph', 'table', 'paragraph', 'figure', 'blockquote', 'code_block', 'code_block', 'horizontal_rule', 'paragraph']);
    const math: string[] = [];
    doc.descendants(node => { if (node.type.name === 'math_inline') math.push(node.attrs.latex); });
    expect(math).toEqual(['E = mc^2', 'a+b', '|x|']);
    expect(doc.textContent).toContain('Giá $5 và $10');
  });
  it('sửa một đoạn thì chỉ đoạn đó được viết lại', () => {
    const { doc, sources } = readBody(REPORT.slice(REPORT.indexOf('## ')));
    let at = 0;
    doc.descendants((node, pos) => { if (node.isText && node.text!.startsWith('Hết ')) at = pos; });
    const state = EditorState.create({ doc }), next = state.apply(state.tr.insertText('Đã sửa. ', at));
    const before = writeBody(doc, sources).split('\n'), after = writeBody(next.doc, sources).split('\n');
    expect(after.slice(0, -2)).toEqual(before.slice(0, -1)); // thêm đúng một dòng trống trước đoạn vừa sửa
    expect(after.at(-1)).toBe('Đã sửa. Hết ~~bỏ~~ ~a~ © \\*sao\\*');
  });
  it('xóa đoạn nằm giữa hai danh sách thì hai danh sách không dính làm một', () => {
    const { doc, sources } = readBody('- một\n\nđoạn giữa\n\n- hai\n\nx\n\n    mã');
    const without = schema.nodes.doc.create(null, [doc.child(0), doc.child(2), doc.child(4)]);
    expect(sameContent(readBody(writeBody(without, sources)).doc, without)).toBe(true);
  });
  it('viết lại mọi khối của báo cáo vẫn ra cùng nội dung', () => {
    const { doc } = readBody(splitCover(REPORT).rest);
    doc.forEach(node => { expect(sameContent(readBody(rewrite(node)).doc, schema.nodes.doc.create(null, node)), rewrite(node)).toBe(true); });
  });
});

describe('tên tài liệu', () => {
  it('tiêu đề trùng tên hay đứng một mình thì ra ô tên; đổi tên là đổi tiêu đề, giữ nguyên phần còn lại', () => {
    const page = openPage('# Kế hoạch\n\n## Một\n\nChữ', 'Kế hoạch');
    expect(page.heading?.text).toBe('Kế hoạch');
    expect(page.doc.firstChild!.textContent).toBe('Một');
    expect(closePage(page, 'Kế hoạch #2', page.doc)).toBe('# Kế hoạch #2\n\n## Một\n\nChữ');
    expect(openPage('## Một\n\n## Hai', 'Kế hoạch').heading).toBeNull();
    expect(openPage('# **Đậm**\n\nx', 'Đậm')).toMatchObject({ heading: null, ownTitle: true });
  });
  it('trang trống', () => {
    const page = openPage('', 'Chưa đặt tên');
    expect(page.doc.childCount).toBe(1);
    expect(closePage(page, 'Tên', page.doc)).toBe('');
  });
});

describe('trang bìa', () => {
  it('đọc khóa không dấu, thành viên và ghi lại được', () => {
    const cover = readCover(splitCover(REPORT).raw!);
    expect(cover).toEqual({ fields: { school: 'Trường Đại học Công nghệ' }, members: [{ name: 'Nguyễn Văn B', code: '124', note: 'Nhóm trưởng' }, { name: 'Trần C', code: '', note: '' }], logo: 'anh-2' });
    expect(readCover(writeCover(cover))).toEqual(cover);
    expect(splitCover('--- x').raw).toBeNull();
  });
  it('đường kẻ ở đầu trang không biến thành bìa', () => {
    const doc = schema.nodes.doc.create(null, [schema.nodes.horizontal_rule.create(), schema.nodes.paragraph.create(null, schema.text('a')), schema.nodes.horizontal_rule.create()]);
    expect(splitCover(writeBody(doc, new Map())).raw).toBeNull();
  });
});

/** Sinh khối ngẫu nhiên có hạt giống cố định: chữ có đủ ký tự Markdown hay hiểu nhầm, dấu chồng nhau, danh sách và bảng lồng. */
function generator(seed: number) {
  let state = seed;
  const random = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const words = ['chữ', 'đậm:', 'a_b', '*', '**', '_', '~~', '~', '$5', '$', '\\', '\\(', '\\[x\\]', '[x](y)', '[TOC]', '#', '# a', '-', '- b', '+', '1. c', '1)', '>', '|', '| - |', '---', '===', '`', '``', '<b>', '&amp;', '&', '!', '![a](b)', '(x)', 'https://a.vn', '…', '“q”', 'x.', ' ', '  ', 'Đ', '9', ':--', '$$', 'x$y$z', 'kết#'];
  const marks = (): Mark[] => [...(random() < .25 ? [schema.marks.strong.create()] : []), ...(random() < .25 ? [schema.marks.em.create()] : []), ...(random() < .15 ? [schema.marks.strike.create()] : []), ...(random() < .1 ? [schema.marks.link.create({ href: pick(['https://a.vn/x_(1)', 'https://b.vn/a b', 'mailto:c@d.vn']) })] : [])];
  const inline = (table: boolean): Node[] => Array.from({ length: 1 + Math.floor(random() * 6) }, () => {
    const roll = random();
    if (roll < .08 && !table) return schema.nodes.hard_break.create({ soft: random() < .5 });
    if (roll < .16) return schema.nodes.math_inline.create({ latex: pick(['x^2', 'a|b', '\\frac{1}{2}']) }, null, []);
    if (roll < .22) return schema.text(pick(['mã', 'a`b', '``', 'x|y', '$1']), [schema.marks.code.create()]);
    return schema.text(Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(words)).join(random() < .6 ? ' ' : ''), marks().sort((a, b) => a.type.rank - b.type.rank));
  });
  const paragraph = (table = false) => schema.nodes.paragraph.create(null, inline(table));
  const block = (depth: number): Node => {
    const roll = random();
    if (depth && roll < .2) return pick([schema.nodes.bullet_list, schema.nodes.ordered_list]).create({ tight: random() < .7 }, Array.from({ length: 1 + Math.floor(random() * 3) }, () => schema.nodes.list_item.create(null, [paragraph(), ...(random() < .4 ? [block(depth - 1)] : [])])));
    if (depth && roll < .28) return schema.nodes.blockquote.create(null, [paragraph(), block(depth - 1)]);
    if (roll < .36) return schema.nodes.heading.create({ level: pick([1, 2, 3]) }, inline(true));
    if (roll < .42) return schema.nodes.code_block.create({ info: 'py' }, schema.text(pick(['a\n\nb', '```\nx', '$y$ | z'])));
    if (roll < .5 && depth === 2) return schema.nodes.table.create(null, [0, 1, 2].map(row => schema.nodes.table_row.create(null, [0, 1].map(() => (row ? schema.nodes.table_cell : schema.nodes.table_header).create({ align: null }, paragraph(true))))));
    if (roll < .54) return schema.nodes.math_block.create({ latex: 'a + b' });
    return paragraph();
  };
  return () => block(2);
}
it('khối bất kỳ viết ra rồi đọc lại vẫn đúng nội dung', () => {
  const failures: string[] = [];
  for (let seed = 1; seed <= 1500; seed++) {
    const node = generator(seed * 7919)(), text = rewrite(node);
    if (text && !sameContent(readBody(text).doc, schema.nodes.doc.create(null, node))) failures.push(`${seed}: ${JSON.stringify(text)}\n   ${node.toString().slice(0, 300)}`);
  }
  expect(failures.length, failures.slice(0, 6).join('\n')).toBe(0);
});

it('sửa rồi trả về như cũ thì vẫn ra nguyên văn, kể cả khi khối đã được dựng lại', () => {
  const text = '* một\n* hai\n\nĐoạn __đậm__.\n\nCuối.';
  const { doc, sources } = readBody(text);
  const copy = schema.nodeFromJSON(doc.toJSON());
  expect(writeBody(copy, sources)).toBe(text);
  const less = schema.node('doc', null, [copy.child(1), copy.child(0)]);
  expect(writeBody(less, sources)).toBe('Đoạn __đậm__.\n\n* một\n* hai');
});
