/** Công thức toán trong tin nhắn (KaTeX). Tệp này tải riêng, chỉ khi có tin nhắn chứa công thức (xem markdownExtras.ts). */
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import katex from "katex";
import "katex/dist/katex.min.css";
import type { MarkdownExtra } from "./markdownExtras";

// Kết quả thử gần đây: câu trả lời đang chạy thử lại cùng một phần công thức ở nhiều lần vẽ liền nhau.
const tried = new Map<string, boolean>();

/** KaTeX dựng được công thức này không (dùng để vẽ dần công thức đang viết, 5/12/2026). Cùng bản KaTeX với rehype-katex. */
function renders(tex: string, display: boolean): boolean {
  const key = `${display ? "D" : "I"}${tex}`;
  const known = tried.get(key);
  if (known !== undefined) return known;
  let ok = true;
  try { katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore", trust: false }); }
  catch { ok = false; }
  if (tried.size > 200) tried.clear();
  tried.set(key, ok);
  return ok;
}

export const extra: MarkdownExtra = {
  remark: [remarkMath],
  rehype: [[rehypeKatex, { trust: false, strict: "ignore" }]],
  renders,
};
