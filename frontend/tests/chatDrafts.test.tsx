import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CHAT_DRAFT_PREFIX, ChatDraftStore, draftKey, newChatContext, type DraftScope } from '../src/features/chat/chatDrafts';
import { useChatDrafts } from '../src/features/chat/useChatDrafts';

const scope = (conversationId: string | null = 'A', projectId: string | null = null, ownerId = 'account'): DraftScope =>
  ({ ownerId, conversationId, projectId });
const key = (id: string | null = 'A') => draftKey(scope(id));
beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers(); URL.revokeObjectURL = vi.fn(); });
afterEach(() => vi.useRealTimers());

it('tách tài khoản, hội thoại và chat mới theo dự án; chuyển dự án không đổi khóa chat có ID', () => {
  expect(draftKey(scope('A', 'P'))).toBe(key());
  const scopes = [scope(), scope('B'), scope(null), scope(null, 'P'), scope(null, 'Q'), scope('A', null, 'other')];
  expect(new Set(scopes.map(draftKey)).size).toBe(scopes.length);
});

it('lưu chữ nguyên vẹn nhưng không lưu tệp hay URL xem trước; xóa chữ thì xóa bản lưu', () => {
  const store = new ChatDraftStore();
  const text = 'Tiếng Việt 👋\n'.repeat(1500);
  store.setText(key(), text);
  store.setFiles(key(), [{ id: 'file', file: new File(['bí mật'], 'note.txt'), previewUrl: 'blob:secret' }]);
  expect(sessionStorage.getItem(key())).toBeNull();
  vi.advanceTimersByTime(250);
  expect(JSON.parse(sessionStorage.getItem(key())!)).toEqual({ text });
  expect(new ChatDraftStore().get(key())).toMatchObject({ text, files: [] });
  store.setText(key(), ''); store.flush();
  expect(sessionStorage.getItem(key())).toBeNull();
});

it('giữ bản sửa cũ qua nâng cấp và chỉ dọn đúng bản được xác nhận', () => {
  sessionStorage.setItem(key(), JSON.stringify({ text: 'Nháp soạn', rejected_edit: { messageId: 1, text: 'Bản sửa từ tab cũ' } }));
  const store = new ChatDraftStore();
  const earlier = { messageId: 2, text: 'Bản trước', requestId: '0123456789abcdef' };
  const latest = { ...earlier, text: 'Bản mới hơn' };
  store.saveEdit(key(), earlier);
  store.saveEdit(key(), latest);
  expect(store.resolveEdit(key(), earlier)).toBe(false);
  expect(new ChatDraftStore().get(key()).edits).toEqual([
    expect.objectContaining({ messageId: 1, text: 'Bản sửa từ tab cũ', conflict: true }),
    expect.objectContaining(latest),
  ]);
  expect(store.resolveEdit(key(), latest)).toBe(true);
  expect(new ChatDraftStore().get(key())).toMatchObject({
    text: 'Nháp soạn', edits: [expect.objectContaining({ messageId: 1, text: 'Bản sửa từ tab cũ' })],
  });
});

it('xác nhận gửi xóa đúng nháp cũ, không xóa chat đang mở hoặc chữ/tệp thêm sau khi gửi', () => {
  const store = new ChatDraftStore();
  store.setText(key(), 'Đã gửi');
  store.setFiles(key(), [{ id: 'old', file: new File(['a'], 'a.txt'), previewUrl: 'blob:old' }]);
  const sent = store.snapshot(key());
  store.setText(key('B'), 'Nháp B');
  store.accept(sent);
  expect(store.get(key())).toMatchObject({ text: '', files: [] });
  expect(store.get(key('B')).text).toBe('Nháp B');
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  store.setText(key(), 'Lượt nữa');
  const next = store.snapshot(key());
  store.setText(key(), 'Chữ mới hơn');
  store.setFiles(key(), [{ id: 'new', file: new File(['b'], 'b.txt'), previewUrl: null }]);
  store.accept(next);
  expect(store.get(key())).toMatchObject({ text: 'Chữ mới hơn', files: [{ id: 'new' }] });
});

it('xóa hội thoại/dự án chỉ xóa phạm vi tương ứng, kể cả nháp chưa đọc vào bộ nhớ', () => {
  const store = new ChatDraftStore();
  for (const s of [scope(), scope('B'), scope(null, 'P'), scope('C', 'P'), scope(null)]) store.setText(draftKey(s), 'Nháp');
  store.flush();
  const fresh = new ChatDraftStore();
  fresh.removeConversation('A'); fresh.removeProject('P');
  expect(sessionStorage.getItem(key())).toBeNull();
  expect(sessionStorage.getItem(draftKey(scope(null, 'P')))).toBeNull();
  expect(fresh.get(key('B')).text).toBe('Nháp');
  expect(fresh.get(key('C')).text).toBe('Nháp');
  expect(fresh.get(key(null)).text).toBe('Nháp');
});

it('chat mới mang chữ gõ sau khi gửi theo ID vừa cấp, không để sót nháp ở trang chủ', () => {
  const store = new ChatDraftStore();
  store.setText(key(null), 'Tin đầu');
  const sent = store.snapshot(key(null));
  store.setText(key(null), 'Câu hỏi tiếp theo');
  store.accept(sent, 'C');
  expect(store.get(key('C')).text).toBe('Câu hỏi tiếp theo');
  expect(store.get(key(null)).text).toBe('');
  expect(sessionStorage.getItem(key(null))).toBeNull();
  expect(new ChatDraftStore().get(key('C')).text).toBe('Câu hỏi tiếp theo');
});

it('xác nhận chat mới không đè nháp đích hoặc hồi sinh nháp của tài khoản đã đóng', () => {
  const store = new ChatDraftStore();
  store.setText(key(null), 'Tin đầu');
  const sent = store.snapshot(key(null));
  store.setText(key(null), 'Nháp mới');
  store.setText(key('C'), 'Nháp đích');
  store.accept(sent, 'C');
  expect(store.get(key('C')).text).toBe('Nháp đích');
  expect(store.get(key(null)).text).toBe('Nháp mới');
  store.clear(); store.accept(sent, 'C');
  expect(sessionStorage.length).toBe(0);
});

it('đăng xuất hủy ghi đang chờ, thu hồi mọi URL và không xóa storage tính năng khác', () => {
  sessionStorage.setItem('other-feature', 'giữ');
  const store = new ChatDraftStore();
  for (const id of ['A', 'B']) {
    store.setText(key(id), id);
    store.setFiles(key(id), [{ id, file: new File(['a'], 'a.png'), previewUrl: `blob:${id}` }]);
  }
  const sent = store.snapshot(key());
  store.clear(); store.accept(sent); vi.runAllTimers();
  expect(sessionStorage.length).toBe(1);
  expect(sessionStorage.getItem('other-feature')).toBe('giữ');
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('storage bị chặn, đầy hoặc JSON hỏng vẫn cho gõ/chọn tệp và chuyển chat', () => {
  sessionStorage.setItem(key(), '{broken');
  expect(new ChatDraftStore().get(key()).text).toBe('');
  const blocked = new ChatDraftStore(() => { throw new DOMException('Bị chặn', 'SecurityError'); });
  blocked.setOwner('account'); blocked.setText(key(), 'Nháp trong RAM'); blocked.flush();
  expect(blocked.get(key()).text).toBe('Nháp trong RAM');
  blocked.clear();
  const full = new ChatDraftStore(() => ({ ...sessionStorage, getItem: () => null,
    setItem: () => { throw new DOMException('Hết dung lượng', 'QuotaExceededError'); } }) as Storage);
  full.setText(key(), 'Vẫn gõ được'); full.flush();
  expect(full.get(key()).text).toBe('Vẫn gõ được');
});

it('chưa xác minh đăng nhập không xóa nháp; xác minh tài khoản khác loại nháp cũ', () => {
  sessionStorage.setItem(key(), JSON.stringify({ text: 'Nháp cũ' }));
  const other = draftKey(scope('A', null, 'other'));
  sessionStorage.setItem(other, JSON.stringify({ text: 'Nháp mới' }));
  const { result, rerender } = renderHook(({ current, authenticated }) => useChatDrafts(current, authenticated),
    { initialProps: { current: null as DraftScope | null, authenticated: undefined as boolean | undefined } });
  expect(sessionStorage.getItem(key())).not.toBeNull();
  rerender({ current: scope(), authenticated: true });
  expect(result.current.draft).toBe('Nháp cũ');
  expect(sessionStorage.getItem(other)).toBeNull();
  act(() => result.current.setDraft('Chữ chưa flush'));
  sessionStorage.setItem(other, JSON.stringify({ text: 'Nháp đúng tài khoản mới' }));
  rerender({ current: scope('A', null, 'other'), authenticated: true });
  expect(result.current.draft).toBe('Nháp đúng tài khoản mới');
  vi.runAllTimers();
  expect(sessionStorage.getItem(key())).toBeNull();
  expect(JSON.parse(sessionStorage.getItem(other)!).text).toBe('Nháp đúng tài khoản mới');
});

it('pagehide ghi ký tự cuối trước debounce; remount phục hồi chữ, tệp chỉ theo chat trong RAM', () => {
  const { result, rerender, unmount } = renderHook(({ current }) => useChatDrafts(current, true), { initialProps: { current: scope() } });
  act(() => {
    result.current.setDraft('Ký tự cuối');
    result.current.setDraftFiles([{ id: 'file', file: new File(['a'], 'a.png'), previewUrl: 'blob:preview' }]);
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(JSON.parse(sessionStorage.getItem(key())!).text).toBe('Ký tự cuối');
  rerender({ current: scope('B') });
  expect(result.current.draft).toBe(''); expect(result.current.draftFiles).toEqual([]);
  rerender({ current: scope() });
  expect(result.current.draftFiles).toHaveLength(1);
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  const fresh = renderHook(() => useChatDrafts(scope(), true));
  expect(fresh.result.current.draft).toBe('Ký tự cuối');
  expect(fresh.result.current.draftFiles).toEqual([]);
});

it('StrictMode khôi phục nháp và không hồi sinh nháp khi phiên hết hạn', () => {
  sessionStorage.setItem(key(), JSON.stringify({ text: 'Khôi phục' }));
  const { result, rerender, unmount } = renderHook(({ loggedIn }) => useChatDrafts(loggedIn ? scope() : null, loggedIn),
    { initialProps: { loggedIn: true }, wrapper: StrictMode });
  expect(result.current.draft).toBe('Khôi phục');
  act(() => result.current.setDraft('Nháp cuối'));
  rerender({ loggedIn: false }); unmount(); vi.runAllTimers();
  expect(sessionStorage.getItem(key())).toBeNull();
});

it('ngữ cảnh history kiểm tra đúng tài khoản, không chứa nội dung nháp', () => {
  const context = { ownerId: 'account', projectId: 'P' };
  expect(newChatContext({ chatDraftContext: context }, 'account')).toEqual(context);
  for (const state of [null, {}, { chatDraftContext: context }, { chatDraftContext: { ...context, projectId: 123 } }]) {
    expect(newChatContext(state, 'other')).toEqual({ ownerId: 'other', projectId: null });
  }
  // Trang cũ còn lưu "persona" trong history: bỏ qua, không mang theo.
  expect(newChatContext({ chatDraftContext: { ...context, persona: 'roleplay' } }, 'account')).toEqual(context);
  expect(CHAT_DRAFT_PREFIX).toContain('v1');
});

it('lưu quote riêng với chữ, phục hồi qua reload và giữ scope hội thoại/tài khoản', () => {
  const store = new ChatDraftStore(), quote = { message_id: 7, text: 'Đoạn đã chọn 👋' };
  store.setText(key(), 'Câu hỏi của tôi'); store.setQuote(key(), quote); store.flush();
  expect(JSON.parse(sessionStorage.getItem(key())!)).toEqual({ text: 'Câu hỏi của tôi', quoted_source: quote });
  const restored = new ChatDraftStore();
  expect(restored.get(key())).toMatchObject({ text: 'Câu hỏi của tôi', quote });
  expect(restored.get(key('B')).quote).toBeUndefined();
  expect(restored.get(draftKey(scope('A', null, 'other'))).quote).toBeUndefined();
  restored.setQuote(key(), null); restored.flush();
  expect(JSON.parse(sessionStorage.getItem(key())!)).toEqual({ text: 'Câu hỏi của tôi' });
});

it('đoạn chọn trên trang nằm trong nháp, qua tải lại vẫn còn; gửi xong thì chỉ gỡ đúng đoạn đã gửi', () => {
  const page = { id: 'D1', title: 'Báo cáo', markdown: '**a**', before: '', after: 'b', inline: true };
  const quote = { message_id: null, text: 'a', page }, store = new ChatDraftStore();
  store.setQuote(key(), quote); store.flush();
  const restored = new ChatDraftStore();
  expect(restored.get(key()).quote).toEqual(quote);
  const sent = restored.snapshot(key());
  restored.setQuote(key(), { ...quote, page: { ...page, after: 'chỗ khác' } });
  restored.accept(sent);
  expect(restored.get(key()).quote).toMatchObject({ page: { after: 'chỗ khác' } });
  restored.accept(restored.snapshot(key()));
  expect(restored.get(key()).quote).toBeUndefined();
});

it('nháp chỉ có quote cũng được lưu; không hồi sinh ID/đoạn trích lỗi từ storage', () => {
  const store = new ChatDraftStore(), quote = { message_id: 7, text: 'Chỉ quote' };
  store.setQuote(key(), quote); store.flush();
  expect(new ChatDraftStore().get(key()).quote).toEqual(quote);
  for (const invalid of [{ message_id: null, text: 'mất nguồn' }, { message_id: -1, text: 'x' },
    { message_id: 1, text: 'x'.repeat(2001) }, { message_id: 1, text: '' }, { message_id: true, text: 'x' }]) {
    sessionStorage.setItem(key(), JSON.stringify({ text: 'Giữ chữ', quoted_source: invalid }));
    expect(new ChatDraftStore().get(key())).toMatchObject({ text: 'Giữ chữ', files: [] });
    expect(new ChatDraftStore().get(key()).quote).toBeUndefined();
  }
});

it('snapshot nhận chỉ xóa quote đã gửi và giữ chữ/quote mới hơn', () => {
  const store = new ChatDraftStore(), sentQuote = { message_id: 7, text: 'Đã gửi' }, newer = { message_id: 8, text: 'Đoạn khác' };
  store.setText(key(), 'Tin trước'); store.setQuote(key(), sentQuote);
  const sent = store.snapshot(key());
  store.setText(key(), 'Tin sau'); store.accept(sent);
  expect(store.get(key())).toMatchObject({ text: 'Tin sau', quote: undefined });
  store.setQuote(key(), sentQuote); const again = store.snapshot(key()); store.setQuote(key(), newer);
  store.accept(again);
  expect(store.get(key())).toMatchObject({ text: 'Tin sau', quote: newer });
  expect(again.quote).toEqual(sentQuote);
});

it('quote chọn sau lần gửi đầu đi theo chat mới; quote đã gửi không đi theo nháp', () => {
  const store = new ChatDraftStore(); store.setText(key(null), 'Tin đầu');
  const first = store.snapshot(key(null)), quote = { message_id: 9, text: 'Nháp sau khi gửi' };
  store.setText(key(null), 'Câu hỏi kế'); store.setQuote(key(null), quote); store.accept(first, 'C');
  expect(store.get(key('C'))).toMatchObject({ text: 'Câu hỏi kế', quote });
  expect(store.get(key(null))).toMatchObject({ text: '', quote: undefined });
  const next = store.snapshot(key('C')); store.accept(next);
  expect(store.get(key('C'))).toMatchObject({ text: '', quote: undefined }); expect(sessionStorage.getItem(key('C'))).toBeNull();
});

it('hook đổi hội thoại/đăng xuất không dùng nhầm quote hoặc hồi sinh callback đã đóng', () => {
  const quote = { message_id: 7, text: 'Quote tài khoản cũ' };
  const { result, rerender } = renderHook(({ current, loggedIn }) => useChatDrafts(current, loggedIn),
    { initialProps: { current: scope() as DraftScope | null, loggedIn: true } });
  act(() => result.current.setDraftQuote(quote)); expect(result.current.draftQuote).toEqual(quote);
  const snapshot = result.current.snapshotDraft()!;
  rerender({ current: scope('B'), loggedIn: true }); expect(result.current.draftQuote).toBeUndefined();
  rerender({ current: scope(), loggedIn: true }); expect(result.current.draftQuote).toEqual(quote);
  rerender({ current: null, loggedIn: false });
  act(() => result.current.acceptDraft(snapshot)); vi.runAllTimers();
  expect(sessionStorage.getItem(key())).toBeNull(); expect(result.current.draftQuote).toBeUndefined();
});

it('tin chờ mạng rời ô nhắn nhưng vẫn được lưu; tải lại trang thì về ô nhắn trước phần gõ thêm', () => {
  const key = draftKey({ ownerId: 'u1', conversationId: 'A', projectId: null });
  const store = new ChatDraftStore();
  store.setText(key, 'Tin chờ');
  const sent = store.snapshot(key);
  store.hold(sent, 'Tin chờ');
  expect(store.get(key).text).toBe('');
  expect(new ChatDraftStore().get(key).text).toBe('Tin chờ');
  store.setText(key, 'Gõ thêm');
  store.flush();
  expect(new ChatDraftStore().get(key).text).toBe('Tin chờ\nGõ thêm');
  // Máy chủ nhận tin: chỉ còn phần gõ thêm.
  store.accept(sent, 'A');
  expect(new ChatDraftStore().get(key).text).toBe('Gõ thêm');
});
