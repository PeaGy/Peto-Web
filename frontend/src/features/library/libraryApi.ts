import { listConversations, UnauthorizedError, type Conversation } from '../../shared/api/api';
import type { DocumentStyle, DocumentSummary } from '../documents/documentApi';
import { apiFetch } from '../../shared/api/request';

/** Các trang của Thư viện, mỗi trang một đường dẫn (routes.ts). `archived` là thẻ Trò chuyện đang lọc cuộc đã lưu trữ. */
export type LibraryTab = 'recent' | 'chats' | 'archived' | 'documents' | 'images';

type Base = { id: string; title: string; at: number; place: string };
export type LibraryItem = Base & (
  | { kind: 'chat'; conversation_id: string; chat?: Conversation; message_id?: number }
  | { kind: 'document'; conversation_id: string; version: number; format: DocumentSummary['format']; style: DocumentStyle; preview: boolean; excerpt: string }
  | { kind: 'file' | 'image'; conversation_id: string; message_id?: number }
  | { kind: 'imagine'; conversation_id: null });
export type LibraryResult = { items: LibraryItem[]; more: boolean };

export async function loadLibrary(tab: LibraryTab, query: string, offset: number, limit: number, signal: AbortSignal): Promise<LibraryResult> {
  if (tab === 'chats' || tab === 'archived') {
    const page = await listConversations(offset, limit, query, { archived: tab === 'archived' }, signal);
    return { more: page.has_more, items: page.conversations.map(chat => ({ kind: 'chat', id: chat.id, title: chat.title, at: chat.updated_at,
      place: '', conversation_id: chat.id, chat })) };
  }
  const response = await apiFetch(`/api/library?tab=${tab}&offset=${offset}&limit=${limit}&q=${encodeURIComponent(query)}`, { signal });
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) throw new Error('Không tải được Thư viện');
  const page = await response.json() as { items: LibraryItem[]; has_more: boolean };
  return { items: page.items, more: page.has_more };
}

export const thumbUrl = (item: LibraryItem) => item.kind === 'document' ? `/api/library/thumbs/document/${encodeURIComponent(item.id)}/${item.version}`
  : `/api/library/thumbs/${item.kind}/${encodeURIComponent(item.id)}`;
export const pictureUrl = (item: LibraryItem) => item.kind === 'imagine' ? `/api/imagine/images/${encodeURIComponent(item.id)}` : `/api/attachments/${encodeURIComponent(item.id)}`;

export type PaperKind = 'text' | 'sheet' | 'slides';
export function paperKind(item: LibraryItem): PaperKind {
  if (item.kind === 'document') return item.format === 'xlsx' || item.style === 'workbook' ? 'sheet' : item.format === 'pptx' ? 'slides' : 'text';
  return /\.(xlsx?|xlsm|csv|tsv)$/i.test(item.title) ? 'sheet' : /\.pptx?$/i.test(item.title) ? 'slides' : 'text';
}

/** "Word", "Excel", "Trang viết", "Tệp bạn gửi", "Ảnh Tạo ảnh"… */
export function kindLabel(item: LibraryItem): string {
  if (item.kind === 'chat') return 'Trò chuyện';
  if (item.kind === 'file') return 'Tệp bạn gửi';
  if (item.kind === 'image') return 'Ảnh bạn gửi';
  if (item.kind === 'imagine') return 'Tạo ảnh';
  if (item.kind !== 'document') return '';
  const paper = paperKind(item);
  return paper === 'sheet' ? 'Excel' : paper === 'slides' ? 'PowerPoint' : item.format === 'pdf' ? 'PDF' : item.format === 'docx' || item.style === 'wordedit' ? 'Word' : 'Trang viết';
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

/** Tách tên thành ba phần quanh chữ đang tìm, không phân biệt dấu và chữ hoa. Không thấy trong tên thì trả nguyên tên. */
export function splitMatch(text: string, query: string): [string, string, string] {
  const wanted = fold(query.trim());
  if (!wanted) return [text, '', ''];
  const letters = [...text.normalize('NFC')], folded = letters.map(fold);
  for (let start = 0; start < letters.length; start++) {
    let seen = '';
    for (let end = start; end < letters.length && seen.length < wanted.length; end++) {
      seen += folded[end];
      if (seen === wanted) return [letters.slice(0, start).join(''), letters.slice(start, end + 1).join(''), letters.slice(end + 1).join('')];
    }
  }
  return [text, '', ''];
}
