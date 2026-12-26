import { UnauthorizedError } from '../../shared/api/api';
import { apiFetch } from '../../shared/api/request';

export interface DocumentSummary { id: string; conversation_id: string; title: string; version: number; created_at: number; format?: 'docx' | 'pdf' | 'pptx' | 'xlsx' | null; pages?: number | null; updated_at?: number; style?: DocumentStyle }
export type DocumentStyle = 'report' | 'essay' | 'classic' | 'band' | 'minimal' | 'clean' | 'academic' | 'bold' | 'sheet' | 'workbook' | 'wordedit';
export interface SavedDocument extends DocumentSummary {
  content: string;
  /** Tăng mỗi lần tự lưu ghi đè lên cùng một phiên bản tự sửa. */
  revision?: number; hand?: number;
  /** Đã lưu nhưng chưa xuất tệp được, chẳng hạn công thức viết dở. */
  problem?: string | null;
  versions: { version: number; title: string; created_at: number; updated_at?: number; hand?: number }[];
}
/** Tài liệu bằng chữ sửa thẳng được trên trang. Slide, bảng tính và tệp Office người dùng gửi thì nhờ Peto sửa. */
export const isPage = (item: Pick<DocumentSummary, 'format' | 'style'>) => item.format !== 'pptx' && item.format !== 'xlsx' && item.style !== 'wordedit' && item.style !== 'workbook';
export class DocumentError extends Error { constructor(message: string, public status: number) { super(message); } }

async function checked(response: Response) {
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new DocumentError(typeof error?.detail === 'string' ? error.detail : 'Chưa xử lý được tài liệu. Bạn thử lại nhé.', response.status);
  }
  return response;
}
async function json<T>(url: string, init?: RequestInit): Promise<T> {
  return (await checked(await apiFetch(url, init))).json();
}
export const listDocuments = (id: string, signal?: AbortSignal) => json<{ documents: DocumentSummary[] }>(`/api/documents?conversation_id=${encodeURIComponent(id)}`, { signal });
export const getDocument = (id: string, version?: number, signal?: AbortSignal) => json<SavedDocument>(`/api/documents/${encodeURIComponent(id)}${version ? `?version=${version}` : ''}`, { signal });
const send = (method: string, body?: object, extra?: RequestInit): RequestInit => ({ method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), ...extra });
const path = (id: string) => `/api/documents/${encodeURIComponent(id)}`;
type Page = { title: string; content: string; style?: DocumentStyle };
/** Yêu cầu gửi lúc đóng trang chỉ được tối đa 64 KB; dài hơn thì gửi thường. */
const parting = (page: Page, keepalive?: boolean) => keepalive && page.content.length < 20_000 ? { keepalive } : undefined;
/** Tạo trang trống người dùng tự viết. Không có hội thoại thì máy chủ tạo luôn một hội thoại chưa có tên. */
export const newPage = (page: Page, conversationId: string | null, projectId: string | null, keepalive?: boolean) =>
  json<SavedDocument>('/api/documents/pages', send('POST', { ...page, conversation_id: conversationId, ...(conversationId ? {} : { project_id: projectId }) }, parting(page, keepalive)));
export const savePage = (id: string, page: Page, base: { version: number; revision: number }, options: { newVersion?: boolean; keepalive?: boolean } = {}) =>
  json<SavedDocument>(`${path(id)}/page`, send('PUT', { ...page, base_version: base.version, base_revision: base.revision, new_version: Boolean(options.newVersion) }, parting(page, options.keepalive)));
export const renameDocument = (id: string, title: string) => json<SavedDocument>(path(id), send('PATCH', { title }));
export const copyDocument = (id: string) => json<SavedDocument>(`${path(id)}/copy`, send('POST'));
export const getPages = (id: string, version: number, signal?: AbortSignal) => json<{ pages: number; revision: number }>(`${path(id)}/pages?version=${version}`, { signal });
export const getChatImages = (conversationId: string, signal?: AbortSignal) => json<{ images: { number: number; id: string; filename: string }[] }>(`/api/documents/images?conversation_id=${encodeURIComponent(conversationId)}`, { signal });
/** Một ô của lưới xem: chữ đã định dạng kiểu Việt Nam, kiểu giá trị (số, chữ, đúng/sai) và công thức nếu có. */
export interface SheetCell { d: string; t: 'n' | 's' | 'b'; f?: string }
export interface SheetChartData {
  type: 'column' | 'bar' | 'line' | 'pie'; title: string; row: number; col: number; width: number; height: number;
  categories: string[]; series: { name: string; values: (number | null)[]; labels: string[] }[];
  axis?: { min: number; max: number; step: number; labels: string[] };
}
export interface SheetData {
  name: string; title: string; columns: { header: string; width: number; wrap: boolean }[];
  rows: (SheetCell | null)[][]; total: (SheetCell | null)[] | null; formulas: number; charts: SheetChartData[];
}
export interface TableGrid { kind?: undefined; title: string; sheets: SheetData[] }

/** Một ô của tệp người dùng Peto đã sửa: chữ đã định dạng, kiểu (số, chữ, đúng/sai, lỗi), công thức, số thứ tự kiểu ô;
 * p là công thức chưa có kết quả (Excel tính khi mở tệp). */
export interface WorkbookCell { d?: string; t?: 'n' | 's' | 'b' | 'e'; f?: string; s?: number; p?: 1 }
/** Kiểu ô rút gọn: đậm, nghiêng, gạch chân, gạch ngang, màu chữ, màu nền, cỡ chữ (pt), căn ngang/dọc, xuống dòng, thụt
 * lề, viền từng cạnh (như "1px solid #000000"). */
export interface WorkbookStyle {
  b?: 1; i?: 1; u?: 1; x?: 1; c?: string; f?: string; z?: number; h?: string; v?: string; w?: 1; in?: number;
  bd?: Partial<Record<'l' | 'r' | 't' | 'b', string>>;
}
export interface WorkbookSheet {
  name: string; kind: 'workbook'; hidden: boolean; cols: { width: number; hidden?: boolean }[]; heights: Record<string, number>;
  hiddenRows: number[]; rowHeight: number; cells: [number, number, WorkbookCell][]; merges: number[][]; freeze: [number, number];
  changed: number[][]; charts: SheetChartData[]; formulas: number; used: [number, number]; truncated: boolean;
}
/** Một dòng thay đổi: trang, vùng (A9:F9, 9:10 là cả hàng, G:H là cả cột, rỗng là cả trang) và chữ. */
export interface WorkbookChange { sheet: string; where: string; text: string }
export interface WorkbookGrid { kind: 'workbook'; title: string; styles: WorkbookStyle[]; sheets: WorkbookSheet[]; changes: WorkbookChange[] }
export type SheetGrid = TableGrid | WorkbookGrid;
/** Lưới bảng tính: bảng Peto tạo (tính lại từ bảng đã lưu) hoặc tệp người dùng Peto đã sửa (đọc từ tệp). Không lưu đệm
 * giữa các tài khoản. */
export const getSheet = (id: string, version: number, signal?: AbortSignal) => json<SheetGrid>(`/api/documents/${encodeURIComponent(id)}/sheet?version=${version}`, { signal });
/** Một phần chữ trong bản xem tệp Word đã sửa: chữ, công thức (LaTeX) hay hình; state là phần Peto chèn hay xóa. */
export interface WordPart { text?: string; math?: string; display?: boolean; image?: boolean; state?: 'ins' | 'del' | null; b?: boolean; i?: boolean }
export interface WordBlock {
  type: 'p' | 'table'; parts?: WordPart[]; rows?: { cells: { parts: WordPart[]; span?: number }[]; state?: 'ins' | 'del' }[];
  label?: string; number?: number; state?: 'ins' | 'del'; align?: 'center' | 'right'; heading?: boolean;
  /** Mã các dấu sửa (w:id) trong khối, để biết khối thuộc dòng thay đổi nào. */
  revs?: number[];
}
/** Bản xem tệp Word Peto đã sửa: đoạn và bảng theo thứ tự, cùng các dòng thay đổi kèm [mã đầu, mã cuối] dấu sửa của dòng. */
export interface WordPreview { kind: 'word'; title: string; blocks: WordBlock[]; truncated: boolean; changes: { text: string; revs: number[] }[] }
export const getWordPreview = (id: string, version: number, signal?: AbortSignal) => json<WordPreview>(`/api/documents/${encodeURIComponent(id)}/word?version=${version}`, { signal });
export const deleteDocument = (id: string) => json(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
export async function downloadDocument(document: Pick<SavedDocument, 'id' | 'version'>, format: 'docx' | 'pdf') {
  const response = await checked(await apiFetch(`/api/documents/${encodeURIComponent(document.id)}/export/${format}?version=${document.version}`));
  return response.blob();
}

/** Ghi chú cho người thuyết trình của từng slide, đọc từ bài thuyết trình đã lưu (JSON của create_presentation). */
export function slideNotes(document: SavedDocument): string[] {
  if (document.format !== 'pptx') return [];
  try {
    const deck = JSON.parse(document.content) as { slides?: { notes?: unknown }[] };
    return (deck.slides ?? []).map(slide => typeof slide.notes === 'string' ? slide.notes : '');
  } catch {
    return [];
  }
}
/** Gợi ý Peto để trên trang, còn chờ Nhận hoặc Bỏ (backend/features/documents/page_ask.py). */
export interface PageSuggestion { id: string; original: string; replacement: string; quote: { text: string; before: string; after: string; inline: boolean } | null }
export const getSuggestions = (id: string, signal?: AbortSignal) => json<{ suggestions: PageSuggestion[] }>(`${path(id)}/suggestions`, { signal });
export const decideSuggestions = (id: string, ids: string[], state: 'accepted' | 'dropped') => json<{ suggestions: PageSuggestion[] }>(`${path(id)}/suggestions`, send('POST', { ids, state }));
