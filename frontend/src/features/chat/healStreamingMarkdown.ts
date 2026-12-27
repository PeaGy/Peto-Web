import remend, { isWithinCodeBlock, isWithinMathBlock } from 'remend';
import { pendingCitationStart } from './Citations';
import { unfinishedImageStart } from './webImageData';

// Link và ảnh do Peto tự xử lý (remend đổi chúng thành địa chỉ giả `streamdown:`); công thức `$$` để nguyên, vì đóng sớm
// một công thức viết dở làm KaTeX báo lỗi đỏ nhấp nháy.
const OPTIONS = { links: false, images: false, katex: false } as const;
const PARTIAL_LINK = /\[([^[\]\r\n]*)\]\([^)\s]*$/;
// Dấu mở chưa có chữ nào sau nó (`**` đầu tên tin kế tiếp): remend không có gì để bọc nên để nguyên, và nó hiện thô.
// Thấy trên Grok thật ngày 5/12/2026: 4 trong 521 lần vẽ của một câu trả lời dài lộ `**` ở cuối.
const DANGLING = /(^|[ \t\n])(?:\*{1,3}|_{1,3}|~{1,2}|`{1,2})$/;

/** Dấu ` trên dòng trước vị trí này là số lẻ: đang ở trong code một dòng. */
function inInlineCode(text: string, index: number): boolean {
  const line = text.slice(text.lastIndexOf('\n', index - 1) + 1, index);
  return (line.match(/`/g)?.length ?? 0) % 2 === 1;
}

function untouchable(text: string, index: number): boolean {
  return isWithinCodeBlock(text, index) || isWithinMathBlock(text, index) || inInlineCode(text, index);
}

/**
 * Vá Markdown của khối đang viết dở trong câu trả lời đang chạy (5/12/2026, thư viện `remend` của Vercel, Apache-2.0).
 *
 * Trước đây `**chữ đậm` hay `[trang](https://…` chưa viết xong hiện dấu thô cho tới khi mảnh chữ đóng nó tới. Giờ:
 * - dấu trích nguồn còn dở (`[web:1`, `[[3]](…`) được để nguyên ở cuối, để `remarkCitations` ẩn nó như trước;
 * - link còn dở chỉ hiện chữ của nó, ảnh còn dở chưa hiện;
 * - `remend` đóng chữ đậm, nghiêng, gạch ngang và code một dòng, không đụng vào trong khối code hay công thức;
 * - dấu mở chưa có chữ sau nó (`**` cuối cùng) tạm ẩn cho tới khi chữ tới.
 * Khoảng trắng cuối được giữ, vì `remend` cắt nó đi. Chỉ dùng khi đang chạy: chữ đã xong không đi qua hàm này.
 */
export function healStreamingMarkdown(text: string): string {
  let cut = pendingCitationStart(text);
  if (cut > 0 && text[cut - 1] === '!') cut = -1; // `![` là ảnh đang viết, không phải dấu trích nguồn.
  const citation = cut < 0 ? '' : text.slice(cut);
  let head = cut < 0 ? text : text.slice(0, cut);
  const image = unfinishedImageStart(head);
  const link = image >= 0 ? null : PARTIAL_LINK.exec(head);
  if (image >= 0 && !untouchable(head, image)) head = head.slice(0, image);
  else if (link && !untouchable(head, link.index)) head = head.slice(0, link.index) + link[1];
  const body = head.trimEnd();
  let healed = remend(body, OPTIONS);
  const dangling = DANGLING.exec(healed);
  if (dangling && !untouchable(healed, healed.length - 1)) healed = healed.slice(0, dangling.index + dangling[1].length);
  return healed + head.slice(body.length) + citation;
}
