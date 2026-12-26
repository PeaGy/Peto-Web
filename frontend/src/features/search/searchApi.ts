import { UnauthorizedError } from '../../shared/api/api';
import type { LibraryItem } from '../library/libraryApi';
import { apiFetch } from '../../shared/api/request';

export type SearchKind = 'all' | 'chats' | 'documents' | 'images' | 'projects';
/** Một kết quả: thứ có trong Thư viện, hoặc một dự án. `snippet` là câu có chữ khớp. */
export type SearchItem = (LibraryItem | { kind: 'project'; id: string; title: string; at: number; place: string; conversation_id: null; count: number }) & { snippet?: string };
export type SearchPage = { items: SearchItem[]; more: boolean };

export async function searchEverything(kind: SearchKind, query: string, offset: number, limit: number, signal: AbortSignal): Promise<SearchPage> {
  const response = await apiFetch(`/api/library/search?kind=${kind}&offset=${offset}&limit=${limit}&q=${encodeURIComponent(query)}`, { signal });
  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) throw new Error('Không tìm được');
  const page = await response.json() as { items: SearchItem[]; has_more: boolean };
  // Danh sách tìm không vẽ tờ giấy nhỏ, nên máy chủ không gửi phần đó.
  return { more: page.has_more, items: page.items.map(item => item.kind === 'document' ? { ...item, preview: false, excerpt: '' } : item) };
}
