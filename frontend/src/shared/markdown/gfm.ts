/**
 * GFM (bảng, danh sách việc, gạch ngang…) dùng chung cho mọi nơi vẽ Markdown của Peto.
 *
 * Gạch ngang chỉ nhận hai dấu ngã `~~chữ~~`. Mặc định remark-gfm nhận cả một dấu, nên "đừng mơ ♡~. Nhưng… chóng mặt~."
 * bị gạch cả đoạn ở giữa (2/12/2026): Peto hay kết câu bằng "~". Bản xuất Word và PDF (markdown-it) vốn chỉ nhận hai dấu.
 */
import type { Options } from "react-markdown";
import remarkGfm from "remark-gfm";

export const gfm: NonNullable<Options["remarkPlugins"]>[number] = [remarkGfm, { singleTilde: false }];
