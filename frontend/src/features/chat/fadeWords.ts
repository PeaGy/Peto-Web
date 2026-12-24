/**
 * Chữ của câu trả lời đang chạy hiện dần từng từ (24/12/2026, theo grok.com): mỗi từ nằm trong một `span`, CSS cho `span`
 * mới hiện từ mờ tới rõ. React giữ nguyên `span` của các từ đã có (khóa theo thứ tự trong cùng một thẻ), nên mảnh chữ mới
 * chỉ làm từ mới hiện dần. Chạy cuối cùng, sau KaTeX và tô màu code; không đụng vào code, công thức và dấu nguồn. Chỉ dùng
 * cho các khối cuối của câu trả lời đang chạy: chữ đã xong không có `span` thừa.
 */
/** Khối dài hơn chừng này thì thôi: mỗi từ một thẻ làm danh sách 200 mục vẽ nặng gấp 5 (đo 24/12/2026). */
export const FADE_LIMIT = 4000;

type Node = { type: string; tagName?: string; value?: string; properties?: { className?: unknown }; children?: Node[] };

const SKIP = new Set(['pre', 'code', 'cite', 'svg', 'math']);

function skipped(node: Node) {
  const names = node.properties?.className;
  return SKIP.has(node.tagName ?? '') || (Array.isArray(names) && names.some(name => String(name).startsWith('katex')));
}

export function rehypeFadeWords() {
  const walk = (node: Node) => {
    if (!node.children || skipped(node)) return;
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text') { walk(child); return [child]; }
      // Khoảng trắng đi theo từ trước nó, để chữ xuống dòng như bình thường.
      const words = child.value?.match(/\s*\S+\s*/g);
      return words ? words.map(value => ({ type: 'element', tagName: 'span', properties: { className: ['fade-word'] }, children: [{ type: 'text', value }] })) : [child];
    });
  };
  return walk;
}
