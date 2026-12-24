import { useCallback, useEffect, useRef, useState } from 'react';
import { UnauthorizedError, type Conversation } from '../../shared/api/api';
import { loadLibrary, type LibraryResult, type LibraryTab } from './libraryApi';

const PAGE = 40;
const TYPING_MS = 220;

/**
 * Dữ liệu của trang Thư viện. Thẻ đã xem thì hiện lại ngay rồi mới hỏi máy chủ; đang gõ tìm thì giữ kết quả cũ tới khi có kết
 * quả mới, nên danh sách không nháy. `conversations` đổi (đổi tên, ghim, lưu trữ, xóa từ menu) thì tải lại đúng chỗ đang xem.
 */
export function useLibrary(tab: LibraryTab, text: string, conversations: Conversation[], loadingList: boolean, onUnauthorized: () => void) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Record<string, LibraryResult>>({});
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const held = useRef<Partial<Record<LibraryTab, LibraryResult>>>({});
  const key = `${tab}\n${query}`;
  const current = results[key];
  if (current) held.current[tab] = current;

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(text.trim()), text.trim() ? TYPING_MS : 0);
    return () => window.clearTimeout(timer);
  }, [text]);

  const load = useCallback(async (from: LibraryResult['items'], limit: number) => {
    request.current?.abort();
    const controller = request.current = new AbortController();
    setLoading(true);
    setFailed(false);
    try {
      const page = await loadLibrary(tab, query, from.length, limit, controller.signal);
      if (controller.signal.aborted) return;
      const known = new Set(from.map(item => `${item.kind}:${item.id}`));
      setResults(all => ({ ...all, [key]: { more: page.more, items: [...from, ...page.items.filter(item => !known.has(`${item.kind}:${item.id}`))] } }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof UnauthorizedError) onUnauthorized();
      else setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [tab, query, key, onUnauthorized]);
  const shownCount = current?.items.length ?? 0;
  const reload = () => load([], Math.min(100, Math.max(PAGE, shownCount)));
  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => { void latest.current(); }, [load]);
  useEffect(() => () => request.current?.abort(), []);
  // Lần đầu có danh sách không tính là thay đổi: trang đã tự tải rồi.
  const ready = useRef(false);
  useEffect(() => {
    if (ready.current) void latest.current();
    else ready.current = !loadingList;
  }, [conversations]);

  const shown = current ?? (query ? held.current[tab] : undefined);
  return { shown, settled: Boolean(current), query, loading, failed, retry: () => void latest.current(), loadMore: () => current && void load(current.items, PAGE) };
}
