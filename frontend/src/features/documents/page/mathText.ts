/** Tách công thức khỏi Markdown, cùng quy tắc với backend/features/documents/math/markdown.py để trang soạn và tệp xuất ra
 * hiểu một nội dung như nhau. Sửa bên này thì sửa cả bên kia. */
export interface Formula { latex: string; display: boolean; raw: string }
const OPEN = '\uE000', CLOSE = '\uE001';
export const PLACEHOLDER = /\uE000(\d+)\uE001/;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;

function displayEnd(text: string, start: number) {
  for (let at = text.indexOf('$$', start); at >= 0; at = text.indexOf('$$', at + 1)) if (text[at - 1] !== '\\') return at;
  return -1;
}
function inlineEnd(text: string, start: number) {
  const next = text[start + 1];
  if (!next || /\s/.test(next) || next === '$') return -1;
  for (let at = start + 1; at < text.length; at++) {
    if (text[at] === '\\') { at++; continue; }
    if (text[at] === '\n' && text[at + 1] === '\n') return -1;
    if (text[at] === '$') return !/\s/.test(text[at - 1]) && !/\d/.test(text[at + 1] ?? '') ? at : -1;
  }
  return -1;
}

/** Văn bản đã thay công thức bằng dấu giữ chỗ, các công thức, và vị trí trong bản gốc của đầu mỗi dòng mới. */
export function extractMath(source: string): { text: string; formulas: Formula[]; lines: number[] } {
  const formulas: Formula[] = [], lines = [0];
  let text = '', at = 0, fence: string | null = null;
  const copy = (end: number) => {
    for (let i = at; i < end; i++) if (source[i] === '\n') lines.push(i + 1);
    text += source.slice(at, end); at = end;
  };
  const keep = (latex: string, display: boolean, end: number) => {
    formulas.push({ latex: latex.trim(), display, raw: source.slice(at, end) });
    text += `${OPEN}${formulas.length - 1}${CLOSE}`; at = end;
  };
  while (at < source.length) {
    if (at === 0 || source[at - 1] === '\n') {
      const eol = source.indexOf('\n', at), end = eol < 0 ? source.length : eol + 1, line = source.slice(at, eol < 0 ? undefined : eol);
      const mark = FENCE.exec(line);
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) fence = null;
        copy(end); continue;
      }
      if (mark) { fence = mark[1]; copy(end); continue; }
    }
    const char = source[at];
    if (char === '`') {
      const ticks = /^`+/.exec(source.slice(at))![0], run = ticks.length;
      let end = source.indexOf(ticks, at + run);
      while (end >= 0 && source[end + run] === '`') end = source.indexOf(ticks, end + run + 1);
      copy(end < 0 ? at + run : end + run); continue;
    }
    if (char === '\\' && at + 1 < source.length) {
      const next = source[at + 1];
      if (next === '(' || next === '[') {
        const end = source.indexOf(next === '(' ? '\\)' : '\\]', at + 2);
        if (end >= 0 && (next === '[' || !source.slice(at, end).includes('\n\n'))) { keep(source.slice(at + 2, end), next === '[', end + 2); continue; }
      }
      copy(at + 2); continue;
    }
    if (char === '$') {
      if (source.startsWith('$$', at)) {
        const end = displayEnd(source, at + 2);
        if (end >= 0 && source.slice(at + 2, end).trim()) keep(source.slice(at + 2, end), true, end + 2); else copy(at + 2);
        continue;
      }
      const end = inlineEnd(source, at);
      if (end >= 0) { keep(source.slice(at + 1, end), false, end + 1); continue; }
    }
    copy(at + 1);
  }
  return { text, formulas, lines };
}
export const stripMarks = (text: string) => text.replace(/[\uE000-\uE003]/g, '');
export const restoreMath = (text: string, formulas: Formula[]) => text.replace(/\uE000(\d+)\uE001/g, (_, n) => formulas[Number(n)]?.raw ?? '');
