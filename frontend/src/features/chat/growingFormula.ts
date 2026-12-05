import { isWithinCodeBlock } from 'remend';

/**
 * Công thức đang viết dở ở cuối câu trả lời đang chạy: vẽ dần (chủ web chọn mẫu "Vẽ dần" ngày 5/12/2026).
 *
 * Trước đây `$$x^{2}+\frac{b}{` chưa đóng hiện chữ thô cho tới khi `$$` đóng tới (một bài chứng minh trên Grok thật lộ
 * chữ thô ở 190 trong 415 lần vẽ). Giờ phần đã viết được đóng ngoặc cho tạm, thử bằng chính KaTeX, bớt dần ký tự cuối tới
 * khi dựng được, rồi hiện mờ (`math-growing`) tới khi công thức xong. Việc này chạy trên chữ gốc, trước `normalizeMath`:
 * bước đó coi một `$` chưa đóng là dấu tiền tệ.
 */
export type MathCheck = (tex: string, display: boolean) => boolean;

export interface PendingFormula {
  /** Vị trí dấu mở (`$$` hay `$`). */
  start: number;
  /** `$$` (công thức riêng dòng hay `$$x` giữa câu) hay `$`. */
  double: boolean;
  /** Chưa biết là công thức hay giá tiền (`$` hay `$3` ở cuối): tạm ẩn, không vẽ. */
  undecided?: boolean;
}

function escaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

/**
 * Chữ sau `$` giống công thức chứ không phải giá tiền hay văn xuôi: `$a`, `$\frac`, `$x^2`, `$2x^2`, `$4a^` có; `$5`,
 * `$2.50`, `$5 mỗi tháng`, `$ ` thì không. Bắt đầu bằng số thì phải có chữ biến hay ký hiệu toán ngay sau số (sửa
 * 5/12/2026: trên Grok thật `$2x^2-7x+` và `$4a^` từng hiện thô vì luật cũ loại mọi công thức bắt đầu bằng số).
 */
function looksLikeMath(body: string): boolean {
  if (body.length > 300 || /^\s/.test(body) || /\*\*|__/.test(body)) return false;
  if (!/^\d/.test(body)) return true;
  return /^\d+(?:[.,]\d+)*\s*[a-zA-Z\\^_{(=+\-*/]/.test(body) && !/^\d+(?:[.,]\d+)*\s+\p{L}{2,}/u.test(body);
}

/** Công thức chưa đóng ở cuối chữ (ngoài code), hoặc null. */
export function findPendingFormula(text: string): PendingFormula | null {
  const doubles: number[] = [];
  for (const match of text.matchAll(/\$\$/g)) {
    if (!escaped(text, match.index) && !isWithinCodeBlock(text, match.index)) doubles.push(match.index);
  }
  if (doubles.length % 2 === 1) return { start: doubles[doubles.length - 1], double: true };
  // Công thức trong câu chỉ nằm trên một dòng: xét dòng cuối, bỏ phần code một dòng.
  const lineStart = text.lastIndexOf('\n') + 1;
  const line = text.slice(lineStart);
  let ticks = 0;
  const singles: number[] = [];
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '`') ticks++;
    if (char !== '$' || ticks % 2 === 1 || escaped(line, i)) continue;
    if (line[i + 1] === '$') { i++; continue; }
    singles.push(i);
  }
  if (singles.length % 2 === 0) return null;
  const start = singles[singles.length - 1];
  // Một `$` vừa mở chưa có chữ: tạm ẩn (công thức hay giá tiền đều hiện ra ở mảnh sau).
  const body = line.slice(start + 1);
  // Chỉ có số ở cuối (`$3`): mảnh sau mới cho biết là `$3x^2` hay `$3 mỗi tháng`, nên tạm ẩn chứ không vẽ. Trên Grok thật
  // (5/12/2026) `$3`, `$8`, `$0` chớp thô một lần vẽ rồi mới thành công thức.
  if (body === '' || /^\d+(?:[.,]\d+)*$/.test(body)) return { start: lineStart + start, double: false, undecided: true };
  return looksLikeMath(body) ? { start: lineStart + start, double: false } : null;
}

/** Đóng tạm ngoặc nhọn, `\left` và `\begin{…}` còn mở, theo đúng thứ tự lồng nhau. */
export function balanceTex(tex: string): string {
  const open: string[] = [];
  for (let i = 0; i < tex.length; i++) {
    const char = tex[i];
    if (char === '{') open.push('}');
    else if (char === '}') {
      const at = open.lastIndexOf('}');
      if (at >= 0) open.splice(at, 1);
    } else if (char === '\\') {
      const env = /^\\(begin|end)\{([^}]*)\}/.exec(tex.slice(i));
      if (env) {
        const closing = `\\end{${env[2]}}`;
        if (env[1] === 'begin') open.push(closing);
        else {
          const at = open.lastIndexOf(closing);
          if (at >= 0) open.splice(at, 1);
        }
        i += env[0].length - 1;
        continue;
      }
      const name = /^\\([a-zA-Z]+|.)/.exec(tex.slice(i));
      if (!name) continue;
      if (name[1] === 'left') open.push('\\right.');
      else if (name[1] === 'right') {
        const at = open.lastIndexOf('\\right.');
        if (at >= 0) open.splice(at, 1);
      }
      i += name[0].length - 1;
    }
  }
  return tex + open.reverse().join('');
}

/** Phần dài nhất của công thức đang viết mà KaTeX dựng được (đã đóng tạm), hoặc chuỗi rỗng. */
export function partialFormula(body: string, display: boolean, renders: MathCheck): string {
  // Lệnh đang gõ dở (`\fr`), dấu mũ, chỉ số hay xuống dòng ở cuối chưa có gì để dựng.
  let tex = body.replace(/(?:\\[a-zA-Z]*|[\\^_&])+\s*$/, '');
  for (let tries = 0; tries < 60 && tex.trim(); tries++) {
    const candidate = balanceTex(tex);
    if (renders(candidate, display)) return candidate;
    tex = tex.slice(0, -1).replace(/(?:\\[a-zA-Z]*|[\\^_&])+\s*$/, '');
  }
  return '';
}

/**
 * Đóng công thức đang viết ở cuối chữ gốc để Markdown vẽ được nó. Chưa có KaTeX (`renders` undefined) hay chưa dựng
 * được gì thì công thức tạm ẩn. `growing` báo đã thêm một công thức tạm, để khối cuối đánh dấu nó mờ.
 */
export function closePendingFormula(text: string, pending: PendingFormula | null, renders: MathCheck | undefined):
  { text: string; growing: boolean } {
  if (!pending) return { text, growing: false };
  const before = text.slice(0, pending.start);
  if (pending.undecided) return { text: before, growing: false };
  const body = text.slice(pending.start + (pending.double ? 2 : 1));
  // `$$` đứng đầu dòng là công thức riêng dòng; `$$x` giữa câu remark-math coi như công thức trong dòng.
  const display = pending.double && /(^|\n) {0,3}$/.test(before);
  const tex = renders ? partialFormula(body, display, renders) : '';
  if (!tex.trim()) return { text: before, growing: false };
  const mark = pending.double ? '$$' : '$';
  return { text: `${before}${mark}${display ? '\n' : ''}${tex.trim()}${display ? '\n' : ''}${mark}`, growing: true };
}

/** Plugin rehype chạy sau KaTeX: công thức cuối của khối (công thức đang viết) mang lớp `math-growing`, hiện mờ. */
export function rehypeGrowingFormula() {
  type Node = { type: string; tagName?: string; properties?: { className?: unknown }; children?: Node[] };
  return (tree: Node) => {
    let last: Node | undefined;
    const walk = (node: Node) => {
      const names = node.properties?.className;
      if (node.type === 'element' && Array.isArray(names) && names.includes('katex')) {
        last = node;
        return;
      }
      node.children?.forEach(walk);
    };
    walk(tree);
    if (last?.properties && Array.isArray(last.properties.className)) {
      last.properties.className = [...last.properties.className, 'math-growing'];
    }
  };
}
