import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { preloadLazyParts } from './lazyParts';
import App from '../src/app/App';
import * as api from '../src/shared/api/api';
import * as mathMarkdown from '../src/shared/markdown/mathMarkdown';
import * as documentApi from '../src/features/documents/documentApi';
import * as projectApi from '../src/features/projects/projectApi';
import * as adminApi from '../src/features/admin/adminApi';
import * as searchApi from '../src/features/search/searchApi';
import { CHAT_DRAFT_PREFIX, draftKey } from '../src/features/chat/chatDrafts';
import { forgetEmailToken } from '../src/app/emailLink';
vi.mock('../src/features/admin/adminApi', async original => ({ ...await original<typeof import('../src/features/admin/adminApi')>(), getAdminOverview: vi.fn() }));
vi.mock('../src/features/search/searchApi', () => ({ searchEverything: vi.fn() }));
vi.mock('../src/features/projects/projectApi', async original => ({ ...await original<typeof import('../src/features/projects/projectApi')>(), listProjects: vi.fn() }));
vi.mock('../src/features/documents/documentApi', async original => ({ ...await original<typeof import('../src/features/documents/documentApi')>(), listDocuments: vi.fn(), getDocument: vi.fn() }));

vi.mock('../src/shared/api/api', async (original) => ({
  ...await original<typeof import('../src/shared/api/api')>(),
  // Lời báo mức dùng phía trên ô nhắn (UsageNotice) tự tải /api/usage; các bài ở đây không cần nó.
  getUsage: vi.fn(() => new Promise(() => {})),
  getAuthState: vi.fn(), listConversations: vi.fn(), getMessages: vi.fn(), getChatTurnReceipt: vi.fn(),
  conversationVersions: vi.fn(), updateConversation: vi.fn(),
  sendMessage: vi.fn(), stopChat: vi.fn(), deleteConversation: vi.fn(), logout: vi.fn(),
  listImagineJobs: vi.fn(), createImagineJob: vi.fn(),
  getProfile: vi.fn(), saveProfile: vi.fn(), uploadAvatar: vi.fn(), resetAvatar: vi.fn(),
  getAgentDevice: vi.fn(), answerAgentDevice: vi.fn(), listAgentDevices: vi.fn(), revokeAgentDevice: vi.fn(),
  getCompanionMemory: vi.fn(), emailLoginStatus: vi.fn(), openEmailLink: vi.fn(),
  sendEmailLink: vi.fn(), enterEmailCode: vi.fn(),
}));

const conversation = (id: string): api.Conversation => ({ id, title: id, created_at: 0, updated_at: 0, message_count: 2 });
const row = (content: string): api.Message => ({ role: 'user', content });
// Câu trả lời đang chạy nằm trong từng `span` một từ (fadeWords.ts): so chữ của cả đoạn.
const written = (text: string) => (_: string, node: Element | null) => node?.tagName === 'P' && node.textContent === text;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

beforeAll(preloadLazyParts);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.stopChat).mockResolvedValue({ stopped: true, state: 'stopped', conversation_id: null, message: null });
  vi.mocked(projectApi.listProjects).mockResolvedValue([]);
  vi.mocked(searchApi.searchEverything).mockResolvedValue({ items: [], more: false });
  vi.mocked(api.conversationVersions).mockResolvedValue([]);
  vi.mocked(api.updateConversation).mockResolvedValue();
  vi.mocked(api.getCompanionMemory).mockResolvedValue({ available: true, enabled: true, pending: false, sorting: false, limit: 20, memories: [] });
  localStorage.clear();
  // Mã Peto Agent còn sót từ test trước sẽ mở hộp kết nối trong mọi test sau.
  sessionStorage.clear();
  forgetEmailToken();
  window.history.replaceState(null, '', '/');
  vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
    providers: { discord: true, google: true, github: true },
    user: { id: 'acc-111', provider: 'discord', username: 'demo', display_name: 'Demo', avatar_url: '' } });
  vi.mocked(api.listConversations).mockResolvedValue({ conversations: [conversation('A'), conversation('B')], has_more: false });
  vi.mocked(api.getMessages).mockResolvedValue([]);
  vi.mocked(api.getChatTurnReceipt).mockResolvedValue({ state: 'missing' });
  vi.mocked(api.deleteConversation).mockResolvedValue();
  vi.mocked(api.listImagineJobs).mockResolvedValue([]);
  vi.mocked(api.listAgentDevices).mockResolvedValue({ devices: [] });
  vi.mocked(documentApi.listDocuments).mockResolvedValue({ documents: [] });
  // vi.fn() trả undefined: không cài sẵn thì mọi test mở Cài đặt vỡ ở .then().
  vi.mocked(api.getProfile).mockResolvedValue({ profile: { full_name: '', nickname: '', occupation: '', instructions: '' },
    occupations: [], limits: { full_name: 80, nickname: 40, instructions: 1500 } });
  Element.prototype.scrollTo = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:review');
  URL.revokeObjectURL = vi.fn();
});

async function openApp() {
  render(<App />);
  // Lần dựng đầu tiên trong tệp mất hơn 1 giây khi chạy cả bộ test song song.
  await screen.findByRole('button', { name: 'A', exact: true }, { timeout: 5000 });
}

it('chọn dự án từ dưới ô nhập desktop và lấy lại nháp khi quay về ngoài dự án', async () => {
  vi.mocked(projectApi.listProjects).mockResolvedValue([{ id: 'P', name: 'Báo cáo', created_at: 1, updated_at: 1 }]);
  await openApp();
  const draft = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: 'Nháp cá nhân' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chọn dự án: Dự án' }));
  const picker = screen.getByRole('dialog', { name: 'Chọn dự án' });
  fireEvent.click(within(picker).getByRole('button', { name: 'Báo cáo' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chọn dự án: Báo cáo' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Chọn dự án' })).getByRole('button', { name: 'Ngoài dự án' }));
  await waitFor(() => expect(draft.value).toBe('Nháp cá nhân'));
  expect(api.sendMessage).not.toHaveBeenCalled();
});

describe('soạn tiếp trong lúc Peto trả lời', () => {
  it('giữ chữ qua xác nhận tin đầu đến muộn, Enter không gửi thêm, hoàn tất không tự gửi', async () => {
    const done = deferred<void>();
    let callbacks!: Parameters<typeof api.sendMessage>[1];
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { callbacks = handlers; await done.promise; });
    await openApp();
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Tin đầu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    expect(input.disabled).toBe(false);
    fireEvent.change(input, { target: { value: 'Câu tiếp theo\nĐã soạn sẵn' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.submit(input.closest('form')!);
    expect(api.sendMessage).toHaveBeenCalledOnce();
    act(() => { callbacks.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Tin đầu' }); callbacks.onDelta?.('Đang trả lời'); });
    await waitFor(() => expect(window.location.pathname).toBe('/chat/C'));
    expect(input.value).toBe('Câu tiếp theo\nĐã soạn sẵn');
    expect(input).toBe(screen.getByLabelText('Nhắn cho Peto'));
    await act(async () => { callbacks.onDone?.(); done.resolve(); });
    expect(input.value).toBe('Câu tiếp theo\nĐã soạn sẵn');
    expect(api.sendMessage).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Gửi', exact: true })).toHaveProperty('disabled', false);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { handlers.onMeta?.('C', 'low'); handlers.onDone?.(); });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.sendMessage).mock.calls[1][0]).toMatchObject({ conversationId: 'C', message: 'Câu tiếp theo\nĐã soạn sẵn' });
  });

  it.each(['dừng', 'lỗi'] as const)('%s sau khi nhận tin giữ nháp tiếp theo', async outcome => {
    const done = deferred<void>();
    let callbacks!: Parameters<typeof api.sendMessage>[1];
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, signal) => {
      callbacks = handlers;
      handlers.onMeta?.('A', 'low', { id: 10, role: 'user', content: 'Câu đầu' });
      handlers.onDelta?.('Câu trả lời dở');
      signal?.addEventListener('abort', () => done.reject(new DOMException('Đã dừng', 'AbortError')), { once: true });
      await done.promise;
    });
    await openApp();
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Câu đầu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await screen.findByText(written('Câu trả lời dở'));
    fireEvent.change(input, { target: { value: 'Nháp mới cần giữ' } });
    if (outcome === 'dừng') fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
    else await act(async () => { callbacks.onError?.('Dịch vụ đang bận'); done.resolve(); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Dừng', exact: true })).toBeNull());
    expect(input.value).toBe('Nháp mới cần giữ');
    expect(api.sendMessage).toHaveBeenCalledOnce();
    cleanup(); await openApp();
    expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Nháp mới cần giữ');
  });

  it('Back sang chat B lúc A trả lời cho soạn riêng, hoàn tất A không xóa nháp B', async () => {
    const done = deferred<void>();
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('A', 'low', { id: 10, role: 'user', content: 'Tin A' });
      await done.promise; handlers.onDelta?.('Xong A'); handlers.onDone?.();
    });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await waitFor(() => expect(api.getMessages).toHaveBeenCalledWith('A', expect.anything(), expect.anything()));
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Tin A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    fireEvent.change(input, { target: { value: 'Nháp A tiếp' } });
    act(() => history.back()); await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    fireEvent.change(input, { target: { value: 'Nháp B riêng' } });
    await act(async () => done.resolve());
    expect(input.value).toBe('Nháp B riêng');
    act(() => history.forward()); await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
    expect(input.value).toBe('Nháp A tiếp');
    expect(api.sendMessage).toHaveBeenCalledOnce();
  });
});

describe('bản nháp Chat riêng', () => {
  const input = () => screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
  const draftStorageKey = (id: string | null, projectId: string | null = null) =>
    draftKey({ ownerId: 'acc-111', conversationId: id, projectId });
  const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
  const select = async (id: string) => {
    fireEvent.click(screen.getByRole('button', { name: id, exact: true }));
    await waitFor(() => expect(window.location.pathname).toBe(`/chat/${id}`));
    await waitFor(() => expect(api.getMessages).toHaveBeenCalledWith(id, expect.anything(), expect.anything()));
  };

  it('chat mới, A và B giữ nháp riêng qua Back/Forward, không dựng lại ô soạn', async () => {
    await openApp();
    const node = input();
    type('Nháp chat mới');
    await select('A'); expect(input().value).toBe(''); type('Nháp A');
    await select('B'); expect(input().value).toBe(''); type('Nháp B');
    act(() => history.back());
    await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
    expect(input().value).toBe('Nháp A');
    act(() => history.back());
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(input().value).toBe('Nháp chat mới');
    act(() => history.forward());
    await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
    expect(input().value).toBe('Nháp A');
    expect(input()).toBe(node);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('F5 mô phỏng khôi phục chữ ở deep link; không phục hồi tệp', async () => {
    await openApp(); await select('A'); type('Nháp chưa gửi');
    await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement,
      new File(['nội dung'], 'private.txt', { type: 'text/plain' }));
    await select('B');
    expect(screen.queryByRole('button', { name: 'Gỡ private.txt' })).toBeNull();
    await select('A');
    expect(screen.getByRole('button', { name: 'Gỡ private.txt' })).toBeTruthy();
    cleanup(); await openApp();
    expect(input().value).toBe('Nháp chưa gửi');
    expect(screen.queryByRole('button', { name: 'Gỡ private.txt' })).toBeNull();
    expect(sessionStorage.getItem(draftStorageKey('A'))).toBe(JSON.stringify({ text: 'Nháp chưa gửi' }));
  });

  it('xác nhận gửi đến muộn chỉ xóa nháp đã gửi, không xóa nháp B đang mở', async () => {
    const done = deferred<void>();
    let callbacks!: Parameters<typeof api.sendMessage>[1];
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { callbacks = handlers; await done.promise; });
    await openApp(); await select('B'); type('B chưa gửi');
    await select('A'); type('Gửi từ A');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    act(() => history.back());
    await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    expect(input().value).toBe('B chưa gửi');
    act(() => callbacks.onMeta?.('A', 'low', { id: 10, role: 'user', content: 'Gửi từ A' }));
    expect(input().value).toBe('B chưa gửi');
    expect(sessionStorage.getItem(draftStorageKey('A'))).toBeNull();
    await act(async () => { callbacks.onDone?.(); done.resolve(); });
    cleanup(); await openApp();
    expect(input().value).toBe('B chưa gửi');
    await select('A'); expect(input().value).toBe('');
  });

  /** Từ thanh bên vào trang Dự án, mở một dự án rồi bấm Cuộc trò chuyện mới. */
  async function newProjectChat(name: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Dự án', exact: true }));
    const list = await screen.findByRole('main', { name: 'Dự án' });
    fireEvent.click(await within(list).findByRole('button', { name: new RegExp(`^${name}\\d* ?`) }));
    fireEvent.click(within(await screen.findByRole('main', { name: `Dự án ${name}` })).getByRole('button', { name: 'Cuộc trò chuyện mới' }));
    await screen.findByLabelText('Nhắn cho Peto');
  }

  it('chat mới trong các dự án có nháp riêng và F5 giữ đúng projectId khi gửi', async () => {
    vi.mocked(projectApi.listProjects).mockResolvedValue(['P', 'Q'].map(id => ({ id, name: id, created_at: 0, updated_at: 0 })));
    vi.mocked(api.listConversations).mockImplementation(async (_offset, _limit, _query, filter) =>
      ({ conversations: filter?.projectId ? [] : [conversation('A'), conversation('B')], has_more: false }));
    await openApp(); type('Nháp thường');
    await newProjectChat('P');
    expect(input().value).toBe(''); type('Nháp P');
    await newProjectChat('Q');
    expect(input().value).toBe(''); type('Nháp Q');
    await newProjectChat('P');
    expect(input().value).toBe('Nháp P');
    const length = history.length;
    cleanup(); await openApp();
    expect(history.length).toBe(length);
    expect(input().value).toBe('Nháp P');
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'low', row('Nháp P')); handlers.onDone?.();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0]).toMatchObject({ message: 'Nháp P', projectId: 'P' });
    expect(sessionStorage.getItem(draftStorageKey(null, 'P'))).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(draftStorageKey(null, 'Q'))!).text).toBe('Nháp Q');
  });

  it('đăng xuất xóa mọi nháp của Chat và không xóa dữ liệu tính năng khác', async () => {
    vi.mocked(api.logout).mockResolvedValue();
    await openApp(); type('Nháp mới'); await select('A'); type('Nháp A');
    sessionStorage.setItem('unrelated', 'Giữ nguyên');
    fireEvent.click(screen.getByRole('button', { name: /Demo/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Đăng xuất' }));
    await screen.findByRole('link', { name: /Tiếp tục với Discord/ });
    expect(Object.keys(sessionStorage).filter(key => key.startsWith(CHAT_DRAFT_PREFIX))).toEqual([]);
    expect(sessionStorage.getItem('unrelated')).toBe('Giữ nguyên');
  });

  it('mạng hỏng lúc xác minh đăng nhập không xóa nháp đã lưu', async () => {
    sessionStorage.setItem(draftStorageKey('A'), JSON.stringify({ text: 'Nháp cần giữ' }));
    vi.mocked(api.getAuthState).mockRejectedValue(new TypeError('Mạng hỏng'));
    render(<App />);
    await screen.findByText(/Chưa kết nối được dịch vụ đăng nhập/);
    expect(sessionStorage.getItem(draftStorageKey('A'))).not.toBeNull();
  });

  it('xóa chat thành công mới xóa nháp, lỗi xóa giữ lại chữ và nháp chat khác', async () => {
    await openApp(); type('Nháp thường'); await select('B'); type('Nháp B'); await select('A'); type('Nháp A');
    const deleteA = () => {
      fireEvent.click(screen.getByLabelText('Tùy chọn A'));
      fireEvent.click(screen.getByRole('button', { name: 'Xóa hội thoại' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Xóa hội thoại' }));
    };
    vi.mocked(api.deleteConversation).mockRejectedValueOnce(new Error('Chưa xóa được chat'));
    deleteA(); await screen.findByText('Chưa xóa được chat');
    expect(input().value).toBe('Nháp A');
    vi.mocked(api.deleteConversation).mockResolvedValue();
    deleteA(); await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(input().value).toBe('Nháp thường');
    expect(sessionStorage.getItem(draftStorageKey('A'))).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(draftStorageKey('B'))!).text).toBe('Nháp B');
  });

  it('phiên hết hạn giữa lúc mở chat xóa mọi nháp, không ghi lại sau unmount', async () => {
    await openApp(); type('Nháp chat mới'); await select('A'); type('Nháp A');
    vi.mocked(api.getMessages).mockRejectedValue(new api.UnauthorizedError());
    fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
    await screen.findByRole('link', { name: /Tiếp tục với Discord/ });
    cleanup();
    expect(Object.keys(sessionStorage).filter(key => key.startsWith(CHAT_DRAFT_PREFIX))).toEqual([]);
  });

  it('quay lại chat mới từ Imagine giữ nháp và lỗi gửi chưa được nhận', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Tin chưa được nhận'));
    await openApp(); type('Nháp bị từ chối');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await screen.findByText('Tin chưa được nhận');
    fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
    await screen.findByLabelText('Bức ảnh bạn muốn tạo');
    act(() => history.back());
    expect(await screen.findByText('Tin chưa được nhận')).toBeTruthy();
    expect(input().value).toBe('Nháp bị từ chối');
    // Mở cuộc mới thì lỗi cũ hết, chữ chưa gửi vẫn còn.
    fireEvent.click(within(document.querySelector('aside')!).getByRole('button', { name: 'Tạo ảnh', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
    expect(input().value).toBe('Nháp bị từ chối');
    expect(api.sendMessage).toHaveBeenCalledOnce();
  });

  it('xóa dự án hoàn tất sau khi chuyển sang Imagine không kéo về Chat hoặc xóa nháp thường', async () => {
    vi.mocked(projectApi.listProjects).mockResolvedValue([{ id: 'P', name: 'P', created_at: 0, updated_at: 0 }]);
    vi.mocked(api.listConversations).mockImplementation(async (_offset, _limit, _query, filter) =>
      ({ conversations: filter?.projectId ? [] : [conversation('A'), conversation('B')], has_more: false }));
    const deleted = deferred<void>();
    vi.spyOn(projectApi, 'deleteProject').mockImplementation(() => deleted.promise);
    await openApp(); type('Nháp thường cần giữ');
    await newProjectChat('P'); type('Nháp P');
    fireEvent.click(screen.getByRole('button', { name: 'Mở dự án P' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tùy chọn dự án P' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa dự án' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Xóa dự án này?' })).getByRole('button', { name: 'Xóa' }));
    act(() => {
      history.pushState(history.state, '', '/imagine');
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    });
    await screen.findByLabelText('Bức ảnh bạn muốn tạo');
    await act(async () => deleted.resolve());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xóa dự án này?' })).toBeNull());
    expect(window.location.pathname).toBe('/imagine');
    expect(sessionStorage.getItem(draftStorageKey(null, 'P'))).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
    expect(input().value).toBe('Nháp thường cần giữ');
  });

  it('Back về chat mới thường trước metadata của dự án không nhận nhầm URL hay phản hồi của dự án', async () => {
    vi.mocked(projectApi.listProjects).mockResolvedValue([{ id: 'P', name: 'P', created_at: 0, updated_at: 0 }]);
    vi.mocked(api.listConversations).mockImplementation(async (_offset, _limit, _query, filter) =>
      ({ conversations: filter?.projectId ? [] : [conversation('A'), conversation('B')], has_more: false }));
    const done = deferred<void>();
    let callbacks!: Parameters<typeof api.sendMessage>[1];
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { callbacks = handlers; await done.promise; });
    await openApp(); type('Nháp thường'); await select('A');
    await newProjectChat('P'); type('Tin dự án');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    // Qua trang Dự án: danh sách, dự án P, chat mới, cộng với cuộc A.
    act(() => history.go(-4));
    await waitFor(() => expect(input().value).toBe('Nháp thường'));
    act(() => {
      callbacks.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Tin dự án' });
      callbacks.onDelta?.('Phản hồi riêng của dự án');
    });
    expect(window.location.pathname).toBe('/');
    expect(input().value).toBe('Nháp thường');
    expect(screen.queryByText('Tin dự án', { selector: 'p' })).toBeNull();
    expect(screen.queryByText('Phản hồi riêng của dự án')).toBeNull();
    expect(sessionStorage.getItem(draftStorageKey(null, 'P'))).toBeNull();
    await act(async () => { callbacks.onDone?.(); done.resolve(); });
  });
});

it('mở URL chat ngoài danh sách gần đây và đọc thiết lập lưu trữ', async () => {
  window.history.replaceState(null, '', '/chat/archived-link?source=bookmark');
  vi.mocked(api.getMessages).mockImplementation(async (id, _signal, settings) => {
    expect(id).toBe('archived-link');
    settings?.({ archived: true, persona: 'roleplay' });
    return [row('Nội dung từ đường dẫn cá nhân')];
  });
  await openApp();
  await screen.findByText('Nội dung từ đường dẫn cá nhân');
  expect(document.querySelector('.archived-chat-notice')?.textContent).toContain('Hội thoại đã lưu trữ');
  expect(screen.queryByLabelText('Nhắn cho Peto')).toBeNull();
  expect(api.getMessages).toHaveBeenCalledOnce();
  expect(window.location.pathname).toBe('/chat/archived-link');
  expect(window.location.search).toBe('?source=bookmark');
});

it('tin đầu gắn URL trên entry hiện tại, không đọc lại lịch sử hay mất nháp khi chọn lại chat', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
    handlers.onMeta?.('A', 'low', { id: 10, role: 'user', content: 'Tin đầu' });
    handlers.onDelta?.('Câu trả lời đầu tiên');
    handlers.onDone?.(11);
  });
  await openApp();
  const length = history.length;
  const composer = screen.getByLabelText('Nhắn cho Peto');
  fireEvent.change(composer, { target: { value: 'Tin đầu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Câu trả lời đầu tiên');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Dừng', exact: true })).toBeNull());
  expect(window.location.pathname).toBe('/chat/A');
  expect(history.length).toBe(length);
  fireEvent.change(composer, { target: { value: 'Nháp tiếp theo' } });
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  expect(api.getMessages).not.toHaveBeenCalled();
  expect(history.length).toBe(length);
  expect(screen.getByLabelText('Nhắn cho Peto')).toBe(composer);
  expect((composer as HTMLTextAreaElement).value).toBe('Nháp tiếp theo');
});

it('Peto im lặng có chủ đích: dòng mờ hiện ngay khi lượt xong, không cần tải lại', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
    handlers.onMeta?.('S', 'low', { id: 20, role: 'user', content: 'intelligent test: do not reply' });
    handlers.onDone?.(21);
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'intelligent test: do not reply' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  expect(await screen.findByText('Peto không viết gì cho lượt này.')).toBeTruthy();
  expect(screen.queryByText(/chưa hoàn tất/)).toBeNull();
});

it('ID đến muộn ở Imagine không kéo về Chat; quay lại tiếp tục cùng luồng', async () => {
  const meta = deferred<void>(), done = deferred<void>();
  let signal: AbortSignal | undefined;
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, requestSignal) => {
    signal = requestSignal;
    await meta.promise;
    handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Tin chờ ID' });
    handlers.onDelta?.('Phần đang nhận');
    await done.promise;
    handlers.onDelta?.(' và phần cuối');
    handlers.onDone?.();
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tin chờ ID' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByLabelText('Bức ảnh bạn muốn tạo');
  await act(async () => meta.resolve());
  expect(window.location.pathname).toBe('/imagine');
  fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
  await screen.findByText(written('Phần đang nhận'));
  expect(window.location.pathname).toBe('/chat/C');
  expect(api.getMessages).not.toHaveBeenCalled();
  expect(signal?.aborted).toBe(false);
  await act(async () => done.resolve());
  await screen.findByText(written('Phần đang nhận và phần cuối'));
  expect(api.sendMessage).toHaveBeenCalledOnce();
});

it('đổi URL bằng history khi đang trả lời không hủy luồng hoặc ghi chữ vào chat khác', async () => {
  const done = deferred<void>();
  let handlers!: Parameters<typeof api.sendMessage>[1];
  let signal: AbortSignal | undefined;
  vi.mocked(api.getMessages).mockImplementation(async id => [row(`Lịch sử ${id}`)]);
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, callbacks, requestSignal) => {
    handlers = callbacks; signal = requestSignal;
    callbacks.onMeta?.('A', 'low', { id: 10, role: 'user', content: 'Tin tiếp theo' });
    callbacks.onDelta?.('Phần đầu');
    await done.promise;
    callbacks.onDone?.();
  });
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await screen.findByText('Lịch sử A');
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tin tiếp theo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText(written('Phần đầu'));
  const visit = (path: string) => act(() => {
    history.pushState(history.state, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  });
  visit('/chat/B');
  await screen.findByText('Lịch sử B');
  act(() => handlers.onDelta?.(' và phần sau'));
  expect(screen.queryByText(written('Phần đầu và phần sau'))).toBeNull();
  expect(signal?.aborted).toBe(false);
  visit('/chat/A');
  await screen.findByText(written('Phần đầu và phần sau'));
  expect(api.getMessages).toHaveBeenCalledTimes(2);
  await act(async () => done.resolve());
  expect(api.sendMessage).toHaveBeenCalledOnce();
});

it('Back rồi Forward trước khi có ID vẫn giữ tin đầu đang chờ máy chủ', async () => {
  const meta = deferred<void>(), done = deferred<void>();
  let signal: AbortSignal | undefined;
  vi.mocked(api.getMessages).mockResolvedValue([row('Lịch sử trước đó')]);
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, requestSignal) => {
    signal = requestSignal;
    await meta.promise;
    handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Tin đầu chờ ID' });
    handlers.onDelta?.('Câu trả lời mới');
    await done.promise;
    handlers.onDone?.();
  });
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await screen.findByText('Lịch sử trước đó');
  fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tin đầu chờ ID' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
  expect(vi.mocked(api.sendMessage).mock.calls[0][0].conversationId).toBeNull();
  act(() => history.back());
  await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
  await screen.findByText('Lịch sử trước đó');
  act(() => history.forward());
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  await screen.findByText('Tin đầu chờ ID', { selector: 'p' });
  expect(window.location.pathname).toBe('/');
  expect(signal?.aborted).toBe(false);
  await act(async () => meta.resolve());
  await screen.findByText(written('Câu trả lời mới'));
  expect(window.location.pathname).toBe('/chat/C');
  expect(api.getMessages).toHaveBeenCalledTimes(2);
  await act(async () => done.resolve());
});

it('quay lại luồng đang chạy rồi gặp lỗi vẫn thử lại đúng tin gốc', async () => {
  const done = deferred<void>();
  let handlers!: Parameters<typeof api.sendMessage>[1];
  vi.mocked(api.sendMessage).mockImplementationOnce(async (_payload, callbacks) => {
    handlers = callbacks;
    callbacks.onMeta?.('A', 'low', { id: 50, role: 'user', content: 'Câu cần thử lại' });
    callbacks.onDelta?.('Phần trả lời dở');
    await done.promise;
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Câu cần thử lại' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText(written('Phần trả lời dở'));
  const visit = (path: string) => act(() => {
    history.pushState(history.state, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  });
  visit('/chat/B');
  await waitFor(() => expect(api.getMessages).toHaveBeenCalledWith('B', expect.anything(), expect.anything()));
  act(() => handlers.onError?.('Dịch vụ tạm lỗi trong chat A'));
  expect(screen.queryByText('Dịch vụ tạm lỗi trong chat A')).toBeNull();
  visit('/chat/A');
  await screen.findByText(written('Phần trả lời dở'));
  await screen.findByText('Dịch vụ tạm lỗi trong chat A');
  await act(async () => done.resolve());
  const retry = screen.getByRole('button', { name: 'Thử lại', exact: true });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(api.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
    conversationId: 'A', branchMessageId: 50, message: 'Câu cần thử lại',
  }), expect.anything(), expect.anything()));
});

it('sửa tin tạo URL bản rẽ nhánh bằng push, giữ entry bản gốc', async () => {
  vi.mocked(api.getMessages).mockImplementation(async id => [
    { id: 12, role: 'user', content: id === 'A' ? 'Câu cũ' : 'Câu mới' },
    { id: 13, role: 'assistant', content: id === 'A' ? 'Đáp cũ' : 'Đáp mới' },
  ]);
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, callbacks) => {
    callbacks.onMeta?.('branch-id', 'low', { id: 12, role: 'user', content: 'Câu mới' });
    callbacks.onDelta?.('Đáp mới');
    callbacks.onDone?.();
  });
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await screen.findByText('Đáp cũ');
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Nháp gốc chưa gửi' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Sửa tin nhắn', exact: true }));
  const length = history.length;
  fireEvent.change(screen.getByRole('textbox', { name: 'Sửa tin nhắn' }), { target: { value: 'Câu mới' } });
  fireEvent.submit(screen.getByRole('textbox', { name: 'Sửa tin nhắn' }).closest('form')!);
  await screen.findByText('Đáp mới');
  expect(window.location.pathname).toBe('/chat/branch-id');
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('');
  expect(history.length).toBe(length + 1);
  expect(api.getMessages).toHaveBeenCalledTimes(2);
  act(() => history.back());
  await screen.findByText('Đáp cũ');
  expect(window.location.pathname).toBe('/chat/A');
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Nháp gốc chưa gửi');
  expect(api.deleteConversation).not.toHaveBeenCalled();
});

it('deep link vào chat dự án ngoài danh sách gần đây giữ project_id khi gửi tiếp', async () => {
  window.history.replaceState(null, '', '/chat/project-thread');
  vi.mocked(api.getMessages).mockImplementation(async (_id, _signal, settings) => {
    settings?.({ project_id: 'P' });
    return [row('Lịch sử của dự án')];
  });
  await openApp();
  await screen.findByText('Lịch sử của dự án');
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tiếp tục dự án' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    conversationId: 'project-thread', projectId: 'P', message: 'Tiếp tục dự án',
  }), expect.anything(), expect.anything()));
});

it('lưu trữ chat đang mở, đọc lại trong Cài đặt và khôi phục để tiếp tục', async () => {
  let archived=false;
  vi.mocked(api.listConversations).mockImplementation(async (_offset,_limit,_query,filter) => ({conversations:filter?.archived ? archived ? [{...conversation('A'),archived:true}] : [] : archived ? [conversation('B')] : [conversation('A'),conversation('B')],has_more:false}));
  vi.mocked(api.updateConversation).mockImplementation(async (_id,change) => {if(change.archived!==undefined)archived=change.archived;});
  vi.mocked(api.getMessages).mockImplementation(async (_id,_signal,onSettings) => {onSettings?.({archived});return [{id:1,role:'user',content:'Lịch sử được giữ'}];});
  await openApp();
  fireEvent.click(screen.getByRole('button',{name:'A',exact:true}));
  await screen.findByText('Lịch sử được giữ');
  fireEvent.click(screen.getByRole('button',{name:'Tùy chọn A',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu trữ',exact:true}));
  await waitFor(() => expect(screen.queryByRole('button',{name:'A',exact:true})).toBeNull());
  expect(screen.queryByText('Lịch sử được giữ')).toBeNull();
  await fromAccountMenu('Cài đặt');
  fireEvent.click(screen.getByRole('button',{name:'Dữ liệu và kết nối',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:'Quản lý đã lưu trữ'}));
  fireEvent.click(await screen.findByRole('button',{name:'A',exact:true}));
  await screen.findByText('Lịch sử được giữ');
  expect(screen.queryByLabelText('Nhắn cho Peto')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Khôi phục để tiếp tục'}));
  await screen.findByLabelText('Nhắn cho Peto');
  await screen.findByRole('button',{name:'A',exact:true});
  expect(api.updateConversation).toHaveBeenLastCalledWith('A',{archived:false});
  expect(api.deleteConversation).not.toHaveBeenCalled();
});

it('lưu trữ mất mạng giữ nguyên chat đang mở và báo lỗi tiếng Việt', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{id:1,role:'user',content:'Nội dung chưa lưu trữ'}]);
  vi.mocked(api.updateConversation).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await openApp();
  fireEvent.click(screen.getByRole('button',{name:'A',exact:true}));
  await screen.findByText('Nội dung chưa lưu trữ');
  fireEvent.click(screen.getByRole('button',{name:'Tùy chọn A',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu trữ',exact:true}));
  await screen.findByText('Chưa lưu được thay đổi. Hãy thử lại.');
  expect(screen.getByText('Nội dung chưa lưu trữ')).toBeTruthy();
  expect(screen.getByRole('button',{name:'A',exact:true})).toBeTruthy();
});

it('mất luồng sau khi máy chủ nhận tin thì đồng bộ mà không gửi lại và giữ bản nháp mới', async () => {
  const user: api.Message = { id: 10, role: 'user', content: 'Tin cần phục hồi' };
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
    handlers.onMeta?.('C', 'low', user);
    handlers.onDelta?.('Một phần');
    throw new TypeError('Mất kết nối');
  });
  vi.mocked(api.getMessages).mockResolvedValue([user, { id: 11, role: 'assistant', content: 'Câu trả lời đã lưu đầy đủ', status: 'complete' }]);
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: user.content } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Có mạng lại rồi, Peto đang lấy tiếp câu trả lời…');
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Bản nháp tiếp theo' } });
  await screen.findByText('Câu trả lời đã lưu đầy đủ');
  expect(api.sendMessage).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Bản nháp tiếp theo');
  expect(screen.queryByRole('button', { name: 'Thử lại', exact: true })).toBeNull();
});
it('chủ động dừng câu đang trả lời không tự đồng bộ hoặc gửi lại', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, signal) => {
    handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Tin cần dừng' });
    handlers.onDelta?.('Phần cần giữ');
    await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tin cần dừng' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText(written('Phần cần giữ'));
  fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
  // Như Grok: ghi ngay trong bong bóng trả lời, không còn dòng báo trên ô nhắn.
  await screen.findByText('Đã dừng theo yêu cầu của bạn.');
  expect(screen.getByText(written('Phần cần giữ'))).toBeTruthy();
  expect(screen.queryByText('Đã dừng. Phần đã trả lời được giữ lại.')).toBeNull();
  expect(api.getMessages).not.toHaveBeenCalled();
  expect(screen.queryByText('Có mạng lại rồi, Peto đang lấy tiếp câu trả lời…')).toBeNull();
  expect(api.sendMessage).toHaveBeenCalledOnce();
});

/** Bấm ô tài khoản ở đáy thanh bên rồi chọn một mục trong menu tài khoản. */
/** Ô của Cá nhân hóa sau khi hồ sơ đã tải: trước đó ô nằm sẵn dưới khối xám và bị khóa. */
async function loaded(label: string) {
  const field = await screen.findByLabelText(label);
  await waitFor(() => expect(field).toHaveProperty('disabled', false));
  return field;
}

async function fromAccountMenu(item: string) {
  fireEvent.click(screen.getByRole('button', { name: /^Tài khoản · / }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

it('cập nhật tiêu đề nền ở lần thử cuối mà không tải lại tin nhắn', async () => {
  vi.mocked(api.listConversations).mockResolvedValue({ conversations: [
    { ...conversation('A'), title_state: 'pending', title_attempts: 3 },
  ], has_more: false });
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await waitFor(() => expect(api.getMessages).toHaveBeenCalled());
  const reads = vi.mocked(api.getMessages).mock.calls.length;
  vi.mocked(api.listConversations).mockResolvedValue({ conversations: [
    { ...conversation('A'), title: 'Giải thích registry .shop', title_state: 'generated', title_attempts: 3 },
  ], has_more: false });
  expect(await screen.findByRole('button', { name: 'Giải thích registry .shop', exact: true }, { timeout: 4000 })).toBeTruthy();
  expect(vi.mocked(api.getMessages).mock.calls.length).toBe(reads);
});

it('không xử lý lại Markdown của lịch sử khi gõ bản nháp', async () => {
  const content = 'Lịch sử dài với công thức $x^2$ và code:\n\n```js\nconst answer = 42;\n```';
  vi.mocked(api.getMessages).mockResolvedValue(Array.from({ length: 40 }, () => ({ role: 'assistant', content })));
  const normalize = vi.spyOn(mathMarkdown, 'normalizeMath');
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await waitFor(() => expect(document.querySelectorAll('.bubble')).toHaveLength(40));
  // Công thức và tô màu code tải riêng rồi vẽ lại các tin cần chúng một lần; chờ xong lượt đó rồi mới đếm.
  await waitFor(() => expect(document.querySelectorAll('.katex')).toHaveLength(40));
  await waitFor(() => expect(document.querySelectorAll('code.hljs')).toHaveLength(40));
  normalize.mockClear();
  await userEvent.type(screen.getByRole('textbox', { name: 'Nhắn cho Peto' }), 'Tin nhắn mới');
  expect(normalize).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: 'Nhắn cho Peto' }) as HTMLTextAreaElement).value).toBe('Tin nhắn mới');
});

it('liên kết đăng nhập của Peto Agent mở trang cho phép, xong thì vào app như thường', async () => {
  window.history.replaceState(null, '', '/?agent_code=kxmt-4p2q');
  vi.mocked(api.getAgentDevice).mockResolvedValue({ user_code: 'KXMT-4P2Q', name: 'DESKTOP-BINH', requested_at: 1, expires_in: 500 });
  vi.mocked(api.answerAgentDevice).mockResolvedValue(true);
  await openApp();
  const dialog = await screen.findByRole('dialog', { name: 'Cho Peto Agent dùng tài khoản này?' });
  expect(window.location.search).toBe('');
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Cho phép' }));
  await within(dialog).findByText(/Quay lại Peto Agent/);
  expect(api.answerAgentDevice).toHaveBeenCalledWith('KXMT-4P2Q', true);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Về Peto Web' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Đã kết nối Peto Agent' })).toBeNull());
  expect(sessionStorage.getItem('peto-agent-code')).toBeNull();
});

it('liên kết ?settings=agent của Peto Agent bản desktop mở Cài đặt → Tài khoản, nơi có danh sách máy', async () => {
  window.history.replaceState(null, '', '/?settings=agent&x=1');
  await openApp();
  const dialog = within(await screen.findByRole('dialog', { name: 'Cài đặt' }));
  // 11/12/2026: mục Peto Agent gộp vào Tài khoản.
  expect(dialog.getByRole('button', { name: 'Tài khoản' }).getAttribute('aria-current')).toBe('page');
  expect(dialog.queryByRole('button', { name: 'Peto Agent' })).toBeNull();
  expect(await dialog.findByRole('heading', { name: 'Máy chạy Peto Agent' })).toBeTruthy();
  expect(window.location.search).toBe('?x=1');
  expect(sessionStorage.getItem('peto-settings-link')).toBeNull();
  window.history.replaceState(null, '', '/');
});

it.each([['ho-so', 'Cá nhân hóa', 'Cá nhân hóa'], ['ket-noi', 'Dữ liệu và kết nối', 'Dữ liệu và kết nối'],
  ['chia-se', 'Dữ liệu và kết nối', 'Link chia sẻ']])('liên kết cũ ?settings=%s vẫn mở đúng chỗ', async (id, item, title) => {
  window.history.replaceState(null, '', `/?settings=${id}`);
  await openApp();
  const dialog = within(await screen.findByRole('dialog', { name: 'Cài đặt' }));
  expect(dialog.getByRole('button', { name: item, exact: true }).getAttribute('aria-current')).toBe('page');
  expect(dialog.getByRole('heading', { name: title, level: 2 })).toBeTruthy();
  window.history.replaceState(null, '', '/');
});

it('liên kết ?settings= lạ bị bỏ qua', async () => {
  window.history.replaceState(null, '', '/?settings=khong-co');
  await openApp();
  expect(window.location.search).toBe('');
  expect(screen.queryByRole('dialog', { name: 'Cài đặt' })).toBeNull();
});

it('ô Tạo mới trong cuộc trò chuyện mới: gửi tin đầu xong khung vẫn mở', async () => {
  vi.mocked(documentApi.listDocuments).mockResolvedValue({ documents: [] });
  vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
    handlers.onMeta?.('C', 'low', row(payload.message)); handlers.onDelta?.('Xong.'); handlers.onDone?.();
  });
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'Mở khung bên phải' }));
  const panel = screen.getByRole('complementary', { name: 'Khung bên phải' });
  fireEvent.click(within(panel).getByRole('button', { name: /Slide/ }));
  const box = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
  expect(box.value).toBe('Làm slide về ');
  fireEvent.change(box, { target: { value: 'Làm slide về ong' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  expect(await screen.findByText('Xong.')).toBeTruthy();
  expect(screen.getByRole('complementary', { name: 'Khung bên phải' })).toBe(panel);
  await waitFor(() => expect(documentApi.listDocuments).toHaveBeenCalledWith('C', expect.any(AbortSignal)));
  fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
  await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Khung bên phải' })).toBeNull());
});

it('yêu cầu file bằng chat thường nhận thẻ xem trước, bấm vào thì mở trang soạn ở khung bên phải', async () => {
  const artifact: api.DocumentArtifact = { id: 'D1', title: 'Bài văn', filename: 'Bài văn.docx', format: 'docx', style: 'essay', pages: 2, version: 1 };
  const saved = { ...artifact, conversation_id: 'C', created_at: 1, content: '# Bài văn\nNội dung mẫu', versions: [{ version: 1, title: 'Bài văn', created_at: 1 }] };
  vi.mocked(documentApi.listDocuments).mockResolvedValue({ documents: [saved] });
  vi.mocked(documentApi.getDocument).mockResolvedValue(saved);
  vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
    handlers.onMeta?.('C', 'low', row('Tạo file Word'));
    handlers.onDocumentStatus?.('Đang tạo tệp');
    handlers.onArtifact?.(artifact);
    handlers.onDelta?.('Đã tạo bài nghị luận.');
    handlers.onDone?.();
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tạo file Word' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  expect(await screen.findByRole('link', { name: 'Tải Bài văn.docx' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tạo tài liệu', exact: true })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Đang tạo tệp')).toBeNull();
  expect(document.querySelector('.document-shelf')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mở rộng Bài văn.docx' }));
  const panel = within(await screen.findByRole('complementary', { name: 'Khung bên phải' }));
  expect((await panel.findByRole('textbox', { name: 'Nội dung tài liệu' })).textContent).toBe('Nội dung mẫu');
  expect(screen.getByLabelText('Nhắn cho Peto')).toBeTruthy();
  fireEvent.click(panel.getByRole('button', { name: 'Đóng khung bên phải' }));
  await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Khung bên phải' })).toBeNull());
  fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true, altKey: true });
  expect(await screen.findByRole('complementary', { name: 'Khung bên phải' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
  await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Khung bên phải' })).toBeNull());
});

it('gửi Word qua dấu cộng, giữ bản nháp khi đọc và chỉ hiện thẻ sau khi đọc đủ', async () => {
  const result = deferred<void>();
  vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
    expect(payload.attachments?.[0].name).toBe('ke-hoach.docx');
    handlers.onStep?.({ id: 'read-1', kind: 'read', label: 'Đang đọc ke-hoach.docx…', state: 'live', start: 0 });
    await result.promise;
    handlers.onStep?.({ id: 'read-1', kind: 'read', label: 'Đã đọc ke-hoach.docx', state: 'done', start: 0, end: 800 });
    handlers.onMeta?.('C', 'low', { role: 'user', content: 'Tóm tắt', attachments: [{
      id: 'word-1', name: 'ke-hoach.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'file', size: 1200,
      url: '/api/attachments/word-1', document: { status: 'ready', notice: 'Đã đọc phần thân văn bản và bảng biểu trong Word.', characters: 500 },
    }] });
    handlers.onDelta?.('Đây là tóm tắt giả để kiểm tra giao diện.');
    handlers.onDone?.();
  });
  await openApp();
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input.accept).toContain('.docx');
  await userEvent.upload(input, new File(['tai lieu gia'], 'ke-hoach.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tóm tắt' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Đang đọc ke-hoach.docx');
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Tóm tắt');
  await act(async () => result.resolve());
  await screen.findByText('Đây là tóm tắt giả để kiểm tra giao diện.');
  expect(screen.queryByText('Đã đọc chữ')).toBeNull();
  expect(screen.queryByText('Đang đọc ke-hoach.docx')).toBeNull();
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('');
  expect(screen.getByRole('link', { name: /ke-hoach.docx/ }).getAttribute('href')).toBe('/api/attachments/word-1');
});

it('gửi tệp Excel: có ghi chú phần đọc được, sau khi nhận không thêm dòng xác nhận đọc đủ', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
    expect(payload.attachments?.[0].name).toBe('bang-diem.xlsx');
    handlers.onMeta?.('C', 'low', { role: 'user', content: 'Ai điểm cao nhất?', attachments: [{
      id: 'excel-1', name: 'bang-diem.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'file', size: 9000,
      url: '/api/attachments/excel-1', document: { status: 'ready', notice: 'Đã đọc 2 trang tính, 14 hàng có dữ liệu.', characters: 900, sheets: 2, sheets_read: 2, rows: 14 },
    }] });
    handlers.onDelta?.('Trần Gia Bảo cao nhất.');
    handlers.onDone?.();
  });
  await openApp();
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input.accept).toContain('.xlsx');
  await userEvent.upload(input, new File(['bang tinh gia'], 'bang-diem.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  expect(screen.getByText(/Peto đọc dữ liệu, công thức, ghi chú, biểu đồ và bảng tổng hợp trong tệp Excel, và sửa thẳng được/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Ai điểm cao nhất?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  expect(await screen.findByText('Trần Gia Bảo cao nhất.')).toBeTruthy();
  expect(screen.queryByText('Đã đọc chữ · 2 trang tính')).toBeNull();
  expect(screen.queryByText(/bảng tổng hợp trong tệp Excel/)).toBeNull();
});

it('lịch sử PDF báo rõ phần không đọc được và vẫn tải lại được', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{ role: 'user', content: 'Xem PDF', attachments: [{
    id: 'pdf-1', name: 'ban-scan.pdf', mime: 'application/pdf', kind: 'file', size: 1200, url: '/api/attachments/pdf-1',
    document: { status: 'partial', notice: 'Có trang không có lớp chữ đọc được. Chưa hỗ trợ OCR.', characters: 100, pages: 3 },
  }] }]);
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  fireEvent.click(await screen.findByText('Đọc được một phần · 3 trang'));
  expect(screen.getByText('Có trang không có lớp chữ đọc được. Chưa hỗ trợ OCR.')).toBeTruthy();
  expect(screen.getByRole('link', { name: /ban-scan.pdf/ }).getAttribute('download')).toBe('ban-scan.pdf');
});

it('dừng khi đang đọc tệp giữ bản nháp và bỏ trạng thái đang đọc', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, signal) => {
    handlers.onStep?.({ id: 'read-1', kind: 'read', label: 'Đang đọc 1 tệp…', state: 'live', start: 0 });
    await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => {
      handlers.onStep?.({ id: 'read-1', kind: 'read', label: 'Trạng thái đến muộn', state: 'done', start: 0, end: 900 });
      reject(new DOMException('Đã dừng', 'AbortError'));
    }));
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Đọc tài liệu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Đang đọc 1 tệp');
  fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
  await screen.findByText('Đã dừng gửi. Tin vẫn còn trong ô nhắn.');
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Đọc tài liệu');
  expect(screen.queryByText('Đang đọc 1 tệp')).toBeNull();
  expect(screen.queryByText('Trạng thái đến muộn')).toBeNull();
});

it('bỏ bản nháp khi Grok viết lại câu trả lời sau khi tìm web', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
    handlers.onMeta?.('C', 'low', row('So sánh'));
    handlers.onDelta?.('Không giống đâu ad. Bản nháp.');
    handlers.onReplace?.('');
    handlers.onDelta?.('Không giống đâu ad. Có nguồn.');
    handlers.onDone?.();
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'So sánh' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText(/Có nguồn/);
  expect(screen.queryByText('Không giống đâu ad. Bản nháp.')).toBeNull();
});

it('tự động tìm web, hiển thị tiến trình và nguồn cùng câu trả lời', async () => {
  const result = deferred<void>();
  vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
    expect(payload.webSearch).toBe('auto');
    handlers.onMeta?.('C', 'low', row('Tìm Python'));
    handlers.onStep?.({ id: 'search-1', kind: 'search', label: 'Đang tìm trên web…', state: 'live', start: 0 });
    await result.promise;
    handlers.onStep?.({ id: 'search-1', kind: 'search', label: 'Đã tìm trên web', state: 'done', start: 0, end: 2000 });
    handlers.onSources?.([{ url: 'https://docs.python.org/3/', title: 'Tài liệu Python' }]);
    handlers.onDelta?.('Có tài liệu chính thức.');
    handlers.onDone?.();
  });
  await openApp();
  expect(screen.queryByLabelText('Tìm kiếm web')).toBeNull();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tìm Python' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Đang tìm trên web');
  expect((screen.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => result.resolve());
  await screen.findByText('Có tài liệu chính thức.');
  expect(screen.queryByText('Đang tìm trên web')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mở 1 nguồn tham khảo' }));
  expect(screen.getByRole('link', { name: /Tài liệu Python/ }).getAttribute('href')).toBe('https://docs.python.org/3/');
});

it('nguồn xuất hiện khi mở lịch sử và loại bỏ liên kết không an toàn', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{ role: 'assistant', content: 'Câu trả lời cũ', sources: [
    { url: 'https://docs.python.org/3/', title: 'Tài liệu Python' },
    { url: 'https://docs.python.org/3/', title: 'Trùng' },
    { url: 'javascript:alert(1)', title: 'Nguồn nguy hiểm' },
  ] }]);
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mở 1 nguồn tham khảo' }));
  expect(screen.getByRole('link', { name: /Tài liệu Python/ }).getAttribute('rel')).toContain('noreferrer');
  expect(screen.queryByText('Nguồn nguy hiểm')).toBeNull();
});

it('dừng lúc đang tìm web không để tiến trình treo hoặc nhận nguồn đến muộn', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, signal) => {
    handlers.onMeta?.('C', 'low', row('Tìm Python'));
    handlers.onStep?.({ id: 'search-1', kind: 'search', label: 'Đang tìm trên web…', state: 'live', start: 0 });
    await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => {
      handlers.onSources?.([{ url: 'https://example.com', title: 'Nguồn đến muộn' }]);
      handlers.onStep?.({ id: 'search-1', kind: 'search', label: 'Đã tìm trên web', state: 'done', start: 0, end: 3000 });
      reject(new DOMException('Đã dừng', 'AbortError'));
    }));
  });
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tìm Python' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Đang tìm trên web');
  fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
  await screen.findByText('Đã dừng theo yêu cầu của bạn.');
  expect(screen.queryByText('Đang tìm trên web')).toBeNull();
  expect(screen.getByText('Đã dừng khi đang tìm trên web')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Mở 1 nguồn tham khảo' })).toBeNull();
});

it('giữ chế độ tìm và bản nháp khi máy chủ từ chối, gửi đúng chế độ tắt', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Đang bận'));
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }));
  fireEvent.click(screen.getByRole('button', { name: /Tắt tìm kiếm web/ }));
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Giải thích Python' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Đang bận');
  fireEvent.click(screen.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }));
  expect(screen.getByRole('button', { name: /Bật tìm kiếm web/ })).toBeTruthy();
  expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Giải thích Python');
  expect(vi.mocked(api.sendMessage).mock.calls[0][0].webSearch).toBe('off');
});

it('menu dấu cộng chọn được tệp, đóng bằng Escape và bật lại tìm web tự động', async () => {
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp'));
  await openApp();
  const trigger = screen.getByRole('button', { name: 'Thêm ảnh và tùy chọn' });
  fireEvent.click(trigger);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /Thêm ảnh hoặc tệp/ }));
  expect(screen.queryByRole('button', { name: 'Viết tài liệu', exact: true })).toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('group', { name: 'Tùy chọn tin nhắn' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByLabelText('Nhắn cho Peto'));
  expect(screen.queryByRole('group', { name: 'Tùy chọn tin nhắn' })).toBeNull();
  fireEvent.click(trigger);
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  const picker = vi.spyOn(input, 'click');
  fireEvent.click(screen.getByRole('button', { name: /Thêm ảnh hoặc tệp/ }));
  expect(picker).toHaveBeenCalledOnce();
  picker.mockRestore();
  await userEvent.upload(input, new File(['ghi chú'], 'note.txt', { type: 'text/plain' }));
  expect(screen.getByRole('button', { name: 'Gỡ note.txt' })).toBeTruthy();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: /Tắt tìm kiếm web/ }));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: /Bật tìm kiếm web/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  await screen.findByText('Giữ bản nháp');
  expect(vi.mocked(api.sendMessage).mock.calls[0][0].webSearch).toBe('auto');
});

it('allows many code files but keeps the image, PDF and Word cap', async () => {
  await openApp();
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  const code = Array.from({ length: 5 }, (_, i) => new File(['x'], `mod${i}.py`, { type: 'text/x-python' }));
  await userEvent.upload(input, code);
  expect(screen.getByRole('button', { name: 'Gỡ mod4.py' })).toBeTruthy();
  expect(screen.queryByText(/tối đa 4 ảnh, PDF, Word hoặc Excel/)).toBeNull();
  const images = Array.from({ length: 5 }, (_, i) => new File(['x'], `anh${i}.png`, { type: 'image/png' }));
  await userEvent.upload(input, images);
  expect(screen.getByText(/Mỗi tin chỉ gửi tối đa 4 ảnh, PDF, Word hoặc Excel/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Gỡ anh3.png' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Gỡ anh4.png' })).toBeNull();
});

it('keeps image generation alive while navigating to chat and back', async () => {
  const generated = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(generated.promise);
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByLabelText('Bức ảnh bạn muốn tạo');
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Mèo tím' } });
  fireEvent.submit(screen.getByLabelText('Bức ảnh bạn muốn tạo').closest('form')!);
  // Lúc yêu cầu còn đang gửi, ô ảnh chờ đã hiện sẵn với đúng số ảnh.
  await screen.findByText('Đang gửi yêu cầu…');
  expect(document.querySelectorAll('.generation-tile[data-pending="true"]')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
  const chat = screen.getByLabelText('Nhắn cho Peto');
  chat.focus();
  await act(async () => generated.resolve({ id: 'image-job', prompt: 'Mèo tím', quality: 'low', resolution: '1k', aspect_ratio: 'auto', created_at: null,
    images: [{ id: 'image-1', mime: 'image/png', url: '/api/imagine/images/image-1' }] }));
  expect(document.activeElement).toBe(chat);
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByRole('button', { name: 'Xem ảnh 1: Mèo tím' });
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
  expect(api.listImagineJobs).toHaveBeenCalledTimes(1);
});

it('giữ ảnh gốc và yêu cầu chỉnh sửa khi chuyển sang chat rồi quay lại', async () => {
  await openApp();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByLabelText('Bức ảnh bạn muốn tạo');
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [new File(['anh-gia'], 'anh-goc.png', { type: 'image/png' })] } });
  const prompt = await screen.findByLabelText('Bạn muốn sửa gì trong ảnh?');
  fireEvent.change(prompt, { target: { value: 'Đổi nền xanh' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe('Đổi nền xanh');
  expect(screen.getByRole('img', { name: 'Ảnh gốc để chỉnh sửa' })).toBeTruthy();
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

describe('Conversation navigation', () => {
  it('ignores late A results after choosing B', async () => {
    const a = deferred<api.Message[]>();
    vi.mocked(api.getMessages).mockImplementation((id) => id === 'A' ? a.promise : Promise.resolve([row('Nội dung B')]));
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    expect(screen.getByRole('status', { name: 'Đang mở hội thoại' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
    await screen.findByText('Nội dung B');
    await act(async () => a.resolve([row('Nội dung A')]));
    expect(screen.queryByText('Nội dung A')).toBeNull();
    expect(screen.getByRole('button', { name: 'B', exact: true }).getAttribute('aria-current')).toBe('page');
  });

  it('ignores old results after starting a new conversation', async () => {
    const a = deferred<api.Message[]>();
    vi.mocked(api.getMessages).mockReturnValue(a.promise);
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
    await act(async () => a.resolve([row('Nội dung cũ')]));
    expect(screen.queryByText('Nội dung cũ')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /Demo/ })).toBeTruthy();
  });

  it('blocks send while history failed and offers to reload it', async () => {
    vi.mocked(api.getMessages).mockRejectedValueOnce(new Error('Mạng lỗi')).mockResolvedValue([row('Đã tải lại')]);
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await screen.findByText('Mạng lỗi');
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Nháp'}});
    expect((screen.getByRole('button', { name: 'Gửi', exact: true }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    await screen.findByText('Đã tải lại');
    expect((screen.getByRole('button', { name: 'Gửi', exact: true }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Sending and stopping', () => {
  it('xác nhận Dừng đến trước metadata vẫn nhận đúng chat và giữ nháp mới', async () => {
    const stream = deferred<void>();
    const ack = deferred<api.StopChatResult>();
    let signal!: AbortSignal;
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, _handlers, incoming) => {
      signal = incoming!;
      signal.addEventListener('abort', () => stream.reject(new DOMException('Đã dừng', 'AbortError')));
      await stream.promise;
    });
    vi.mocked(api.stopChat).mockReturnValue(ack.promise);
    await openApp();
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Câu đã gửi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    fireEvent.change(input, { target: { value: 'Nháp tiếp theo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
    expect(api.stopChat).toHaveBeenCalledWith(vi.mocked(api.sendMessage).mock.calls[0][0].requestId);
    expect(signal.aborted).toBe(false);
    expect(screen.getByRole('button', { name: 'Đang dừng…', exact: true })).toHaveProperty('disabled', true);
    await act(async () => ack.resolve({ stopped: true, state: 'stopped', conversation_id: 'C', message: { id: 10, role: 'user', content: 'Câu đã gửi' } }));
    await screen.findByText('Đã dừng theo yêu cầu của bạn.');
    expect(window.location.pathname).toBe('/chat/C');
    expect(input.value).toBe('Nháp tiếp theo');
    expect(api.getMessages).not.toHaveBeenCalled();
    expect(api.sendMessage).toHaveBeenCalledOnce();
  });

  it('Dừng bị lỗi mạng không tự hủy stream hoặc báo đã dừng, cho xác nhận lại', async () => {
    const stream = deferred<void>();
    let signal!: AbortSignal;
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, incoming) => {
      signal = incoming!;
      handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Câu hỏi' });
      signal.addEventListener('abort', () => stream.reject(new DOMException('Đã dừng', 'AbortError')));
      await stream.promise;
    });
    vi.mocked(api.stopChat).mockRejectedValueOnce(new Error('Mất mạng'));
    await openApp();
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Câu hỏi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
    await screen.findByText('Chưa xác nhận được Dừng trên máy chủ. Bạn bấm Dừng lại nhé.');
    expect(signal.aborted).toBe(false);
    expect(screen.queryByText('Đã dừng theo yêu cầu của bạn.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
    await screen.findByText('Đã dừng theo yêu cầu của bạn.');
    expect(api.stopChat).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Chưa xác nhận được Dừng trên máy chủ. Bạn bấm Dừng lại nhé.')).toBeNull();
  });

  it.each(['.messages', '.chat-tools'])('thả tệp ở %s thêm vào nháp hiện tại, không tự gửi', async selector => {
    await openApp();
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'Nội dung đang soạn' } });
    const target = document.querySelector(selector)!;
    const file = new File(['Ghi chú'], 'drop.txt', { type: 'text/plain' });
    const dataTransfer = { files: [file], types: ['Files'] };
    fireEvent.dragEnter(target, { dataTransfer });
    expect(screen.getAllByRole('status').some(node => node.textContent?.includes('Thêm ảnh và tệp'))).toBe(true);
    fireEvent.drop(target, { dataTransfer });
    expect(await screen.findByRole('button', { name: 'Gỡ drop.txt' })).toBeTruthy();
    expect(screen.getAllByText('drop.txt')).toHaveLength(1);
    expect(screen.getByLabelText('Nhắn cho Peto')).toBe(input);
    expect(input.value).toBe('Nội dung đang soạn');
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('kéo tệp thả vào ô nhắn thì thành đính kèm', async () => {
    await openApp();
    const form = screen.getByPlaceholderText('Nhắn cho Peto…').closest('form')!;
    const file = new File(['xin chào'], 'ghi-chu.txt', { type: 'text/plain' });
    const dataTransfer = { files: [file], types: ['Files'] };
    fireEvent.dragEnter(form, { dataTransfer });
    expect(screen.getByText('Thêm ảnh và tệp')).toBeTruthy();
    fireEvent.drop(form, { dataTransfer });
    expect(await screen.findByText('ghi-chu.txt')).toBeTruthy();
    expect(screen.queryByText('Thêm ảnh và tệp')).toBeNull();
  });

  it('allows messages longer than the former 4,000 character limit', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp để kiểm tra'));
    await openApp();
    const longText = 'Nội dung web đầy đủ. '.repeat(300);
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target:{value:longText}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi',exact:true}));
    await screen.findByText('Giữ bản nháp để kiểm tra');
    expect(vi.mocked(api.sendMessage).mock.calls[0][0].message).toBe(longText.trim());
  });
  it('keeps the draft and selected file on rejection, then sends it once successfully', async () => {
    vi.mocked(api.sendMessage).mockImplementationOnce(async (_payload, handlers) => handlers.onError?.('Tạm thời bận'))
      .mockImplementationOnce(async (_payload, handlers) => {
        handlers.onMeta?.('C', 'low', { role: 'user', content: 'Bản nháp', attachments: [] });
        handlers.onDelta?.('Đã nhận'); handlers.onDone?.();
      });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Bản nháp'}});
    const file = new File(['Ghi chú'], 'note.txt', {type: 'text/plain'});
    await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, file);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await screen.findByText('Tạm thời bận');
    expect((screen.getByPlaceholderText('Nhắn cho Peto…') as HTMLTextAreaElement).value).toBe('Bản nháp');
    expect(screen.getByRole('button', {name: 'Gỡ note.txt'})).toBeTruthy();
    expect(document.querySelectorAll('.bubble').length).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await screen.findByText('Đã nhận');
    await waitFor(() => expect((screen.getByPlaceholderText('Nhắn cho Peto…') as HTMLTextAreaElement).disabled).toBe(false));
    expect(document.querySelectorAll('.bubble.user').length).toBe(1);
    expect((screen.getByPlaceholderText('Nhắn cho Peto…') as HTMLTextAreaElement).value).toBe('');
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('dòng thời gian "Đang làm": bước từ máy chủ, tóm tắt suy nghĩ của Grok, thu lại khi đã trả lời', async () => {
    const reply = deferred<void>();
    const thought = '**Checking the math**\n\nThe user wants 2 + 2.';
    const think = { id: 'think-1', kind: 'think', label: 'Đã suy nghĩ', state: 'done', start: 0, end: 4200, summary: thought } as const;
    const search = { id: 'search-2', kind: 'search', label: 'Đã tìm trên web', state: 'done', start: 4200, end: 6400, detail: '3 nguồn' } as const;
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row('Giải giúp'));
      handlers.onStep?.({ id: 'think-1', kind: 'think', label: 'Đang suy nghĩ…', state: 'live', start: 0 });
      handlers.onThinking?.(thought, 'think-1');
      await reply.promise;
      handlers.onStep?.(think);
      handlers.onStep?.(search);
      handlers.onDelta?.('Kết quả là 4.');
      handlers.onWork?.({ ms: 8000, complete: true, steps: [think, search] });
      handlers.onDone?.();
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Giải giúp'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    // Mới nghĩ: một hàng mang ý mới nhất, chưa có dòng "Đang làm".
    expect((await screen.findByRole('button', {name: 'Checking the math'})).getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.work-head')).toBeNull();
    await act(async () => reply.resolve());
    await screen.findByText('Kết quả là 4.');
    expect(document.querySelector('.work-timeline')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Đã suy nghĩ 6 giây'}));
    expect(screen.queryByText('The user wants 2 + 2.')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Checking the math'}));
    expect(screen.getByText('The user wants 2 + 2.')).toBeTruthy();
    expect(screen.getByText('3 nguồn')).toBeTruthy();
  });

  it('mỗi lần tìm/đọc trong tệp là một bước riêng; không có bản chốt thì trình duyệt tự đóng nhật ký', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row('Log này lỗi gì?'));
      handlers.onStep?.({ id: 'lookup-1', kind: 'lookup', label: 'Đang tìm “ERROR” trong app.log…', state: 'live', start: 100 });
      handlers.onStep?.({ id: 'lookup-1', kind: 'lookup', label: 'Đã tìm “ERROR” trong app.log: 2 dòng khớp', state: 'done', start: 100, end: 300 });
      handlers.onStep?.({ id: 'lookup-2', kind: 'lookup', label: 'Đã đọc app.log, dòng 19.990–20.000', state: 'done', start: 400, end: 600 });
      handlers.onDelta?.('Lỗi ở dòng 19.996.');
      handlers.onDone?.();
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Log này lỗi gì?'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    await screen.findByText('Lỗi ở dòng 19.996.');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', {name: 'Đã làm trong 1 giây'}));
    expect(screen.getByText('Đã tìm “ERROR” trong app.log: 2 dòng khớp')).toBeTruthy();
    expect(screen.getAllByText('Đã đọc app.log, dòng 19.990–20.000')).toHaveLength(1);
    expect(screen.queryByText('Đang tìm “ERROR” trong app.log…')).toBeNull();
    expect(screen.queryByText('Đang gửi và chờ máy chủ')).toBeNull();
  });

  it('máy chủ đang đủ lượt chạy: dòng chờ báo thứ tự trong hàng, tới lượt thì đổi lại', async () => {
    const reply = deferred<void>();
    let sent: Parameters<typeof api.sendMessage>[1] | undefined;
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { sent = handlers; await reply.promise; });
    render(<App />);
    fireEvent.change(await screen.findByPlaceholderText('Nhắn cho Peto…'), { target: { value: 'Chào Peto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    expect(await screen.findByText('Đang gửi và chờ máy chủ')).toBeTruthy();
    await waitFor(() => expect(sent).toBeTruthy());
    act(() => sent!.onQueue?.(2));
    expect(screen.getByText('Peto đang bận, bạn đứng thứ 2')).toBeTruthy();
    act(() => sent!.onQueue?.(1));
    expect(screen.getByText('Peto đang bận, sắp tới lượt bạn')).toBeTruthy();
    await act(async () => sent!.onMeta?.('C', 'medium', row('Chào Peto')));
    expect(screen.getByText('Đang chuẩn bị câu trả lời')).toBeTruthy();
    expect(screen.queryByText(/Peto đang bận/)).toBeNull();
    await act(async () => { sent!.onDelta?.('Chào bạn'); sent!.onDone?.(); reply.resolve(); });
  });

  it('gom tra cứu GitHub thành một dòng và giữ lỗi trong phần mở rộng', async () => {
    const reply = deferred<void>();
    const issue = 'Không tìm thấy missing.ts; thư mục gốc vẫn đọc được.';
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row('Đọc repo'));
      handlers.onStep?.({ id: 'github-1', kind: 'github', label: 'Đang đọc GitHub · 10 mục đã đọc · 2 mục chưa đọc được', state: 'live', start: 0, problems: [issue] });
      await reply.promise;
      handlers.onStep?.({ id: 'github-1', kind: 'github', label: 'Đọc GitHub · 11 mục đã đọc · 2 mục chưa đọc được', state: 'done', start: 0, end: 5000, problems: [issue] });
      handlers.onDelta?.('Đã khảo sát các tệp đọc được.');
      handlers.onDone?.();
    });
    await openApp();
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), {target: {value: 'Đọc repo'}});
    fireEvent.click(screen.getByRole('button', {name: 'Gửi', exact: true}));
    const step = await screen.findByRole('button', {name: 'Đang đọc GitHub 10 mục đã đọc · 2 mục chưa đọc được'});
    expect(step.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(issue)).toBeNull();
    await act(async () => reply.resolve());
    await screen.findByText('Đã khảo sát các tệp đọc được.');
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', {name: 'Đã làm trong 5 giây'}));
    fireEvent.click(screen.getByRole('button', {name: 'Đọc GitHub 11 mục đã đọc · 2 mục chưa đọc được 5 giây'}));
    expect(screen.getByText(issue)).toBeTruthy();
  });

  it('sửa cùng một tệp Excel nhiều lần trong một lượt chỉ để lại một thẻ, là bản cuối', async () => {
    const card = (version: number, changes: string[], count: number): api.DocumentArtifact => ({
      id: 'W1', title: 'bang', filename: 'bang.xlsx', version, format: 'xlsx', style: 'workbook', pages: 5, changes, change_count: count,
    });
    const first = ["'Bang_luong'!A8: \"NV003\" → \"NV004\""];
    const all = [...first, ...Array.from({ length: 9 }, (_, index) => `'Tong_hop'!B${5 + index}: điền công thức =A${5 + index}`)];
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row('Sửa bảng'));
      handlers.onArtifact?.(card(1, first, 1));
      handlers.onArtifact?.(card(2, all, 10));
      handlers.onDelta?.('Đã sửa xong.');
      handlers.onDone?.();
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Sửa bảng'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    await screen.findByText('Đã sửa xong.');
    expect(screen.getAllByRole('region', {name: 'Bảng tính bang.xlsx'})).toHaveLength(1);
    expect(screen.getByText(/phiên bản 2/)).toBeTruthy();
    expect(screen.getByText('và 6 thay đổi khác')).toBeTruthy();
  });

  it('lượt hỏng trước khi có chữ vẫn giữ nhật ký để thấy Peto đã thử gì', async () => {
    const failed = { id: 'tool-1', kind: 'tool', label: 'Sửa tệp bị từ chối, chưa ghi gì', state: 'failed', start: 1000, end: 4000,
      problems: ['Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10'] } as const;
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row('Sửa bảng'));
      handlers.onStep?.(failed);
      handlers.onWork?.({ ms: 300_000, complete: false, steps: [failed] });
      handlers.onError?.('Peto chờ 5 phút mà không nhận được gì thêm từ dịch vụ AI nên dừng lượt này. Phần đã làm được giữ lại.');
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Sửa bảng'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    await screen.findByText(/Peto chờ 5 phút/);
    expect(screen.getByRole('button', {name: 'Đã dừng sau 5 phút'}).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Thay đổi 9: ô F10 nằm trong vùng gộp E10:F10')).toBeTruthy();
    expect(document.querySelectorAll('.bubble.assistant').length).toBe(1);
  });

  it('stops an empty reply in the bubble and retries it in the same conversation', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers, signal) => {
      handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Xin chào' });
      await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError'))));
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Xin chào'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    await screen.findByRole('button', {name:'Dừng', exact:true});
    fireEvent.click(screen.getByRole('button', {name:'Dừng', exact:true}));
    await screen.findByText('Đã dừng theo yêu cầu của bạn.');
    expect(document.querySelectorAll('.bubble.assistant').length).toBe(1);
    expect(screen.getByText('Đã dừng', {selector: '.message-stopped-tag'})).toBeTruthy();
    // "Thử lại" gửi lại đúng câu hỏi đã lưu; máy chủ thay câu trả lời dở ngay trong hội thoại này.
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'low', { id: 10, role: 'user', content: 'Xin chào' });
      handlers.onDelta?.('Chào bạn');
      handlers.onDone?.();
    });
    fireEvent.click(screen.getByRole('button', {name:'Thử lại', exact:true}));
    await screen.findByText('Chào bạn');
    const payload = vi.mocked(api.sendMessage).mock.calls.at(-1)![0];
    expect(payload).toMatchObject({conversationId: 'C', branchMessageId: 10, message: 'Xin chào'});
    expect(screen.queryByText('Đã dừng theo yêu cầu của bạn.')).toBeNull();
  });

  it('marks visible partial text incomplete after a stream error', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'low', row('Xin chào'));
      handlers.onDelta?.('Phần đầu'); handlers.onError?.('AI lỗi');
    });
    await openApp();
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), {target: {value: 'Xin chào'}});
    fireEvent.click(screen.getByRole('button', {name:'Gửi', exact:true}));
    await screen.findByText('Câu trả lời chưa hoàn tất');
    expect(screen.getByText(written('Phần đầu'))).toBeTruthy();
    expect(document.querySelectorAll('.bubble.user').length).toBe(1);
  });
});

it('asks before deleting and keeps the conversation when cancelled', async () => {
  await openApp();
  fireEvent.click(screen.getByLabelText('Tùy chọn A'));
  fireEvent.click(screen.getByRole('button', {name:'Xóa hội thoại'}));
  const dialog = screen.getByRole('dialog');
  expect(api.deleteConversation).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', {name:'Giữ lại'}));
  expect(api.deleteConversation).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Cài đặt → Giao diện → Chuyển động: mặc định Mượt dù máy giảm chuyển động; Giảm và Theo máy áp ngay', async () => {
  const original = window.matchMedia;
  const listeners: (() => void)[] = [];
  let deviceReduces = true;
  window.matchMedia = vi.fn((query: string) => ({ get matches() { return query.includes('reduce') ? deviceReduces : false; },
    media: query, addEventListener: (_: string, listener: () => void) => listeners.push(listener),
    removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
  await openApp();
  expect(document.documentElement.dataset.motion).toBe('full');
  await fromAccountMenu('Cài đặt');
  const group = within(screen.getByRole('radiogroup', {name: 'Hiệu ứng'}));
  expect((group.getByRole('radio', {name: /Mượt/}) as HTMLInputElement).checked).toBe(true);

  fireEvent.click(group.getByRole('radio', {name: /Giảm/}));
  expect(document.documentElement.dataset.motion).toBe('reduced');
  expect(localStorage.getItem('peto-motion')).toBe('reduced');

  fireEvent.click(group.getByRole('radio', {name: /Theo máy/}));
  expect(document.documentElement.dataset.motion).toBe('reduced');
  deviceReduces = false;
  act(() => listeners.forEach(listener => listener()));
  expect(document.documentElement.dataset.motion).toBe('full');

  fireEvent.click(group.getByRole('radio', {name: /Mượt/}));
  expect(localStorage.getItem('peto-motion')).toBe('full');
  expect(document.documentElement.dataset.motion).toBe('full');
  window.matchMedia = original;
});

it('opens settings from the account menu and switches to the light theme', async () => {
  await openApp();
  expect(document.documentElement.dataset.theme).toBe('dark');
  await fromAccountMenu('Cài đặt');
  const dialog = screen.getByRole('dialog', {name: 'Cài đặt'});
  expect(within(dialog).getByRole('heading', {name: 'Giao diện'})).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('radio', {name: 'Sáng'}));
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(localStorage.getItem('peto-theme')).toBe('light');
  fireEvent.click(within(dialog).getByRole('button', {name: 'Đóng cài đặt'}));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('hộp Cài đặt chung không còn nhóm Companion (đã sang /companion/settings/); Trí nhớ vẫn ở đây', async () => {
  await openApp();
  await fromAccountMenu('Cài đặt');
  const dialog = within(screen.getByRole('dialog', {name: 'Cài đặt'}));
  for (const gone of ['Nhân vật', 'Giọng nói', 'Tra web']) {
    expect(dialog.queryByRole('button', {name: gone, exact: true})).toBeNull();
  }
  expect(dialog.queryByText('Companion')).toBeNull();
  expect(dialog.getByRole('button', {name: 'Trí nhớ', exact: true})).toBeTruthy();
  expect(dialog.queryByRole('radiogroup', {name: 'Nhân vật cử động'})).toBeNull();
});

it('renders Markdown tables as a scrollable table', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{ role:'assistant', content:'| A | B |\n| --- | --- |\n| Một | Hai |'}]);
  await openApp();
  fireEvent.click(screen.getByRole('button', {name:'A', exact:true}));
  expect(await screen.findByRole('table')).toBeTruthy();
  expect(screen.getByRole('region', {name:'Bảng nội dung'})).toBeTruthy();
});

describe('Khối code trong chat', () => {
  const withCode = (fence: string) => {
    vi.mocked(api.getMessages).mockResolvedValue([{ role: 'assistant', content: fence }]);
  };
  const openChat = async () => {
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  };
  const PY_CODE = '```python\ndef chao():\n    return "xin chào"\n```';

  it('gắn nhãn ngôn ngữ và tô màu cú pháp', async () => {
    withCode(PY_CODE);
    await openChat();
    expect(await screen.findByText('Python')).toBeTruthy();
    // `def` phải thành thẻ riêng mang lớp của highlight.js, không còn chữ trơn.
    expect(document.querySelector('.hljs-keyword')?.textContent).toBe('def');
    expect(document.querySelector('.hljs-string')?.textContent).toBe('"xin chào"');
  });

  it('tô màu C# và các ngôn ngữ ngoài web, kèm nhãn gọn', async () => {
    withCode('```cs\npublic class Xin { public string Ten = "An"; }\n```');
    await openChat();
    expect(await screen.findByText('C#')).toBeTruthy();
    expect(document.querySelector('.hljs-keyword')?.textContent).toBe('public');
    expect(document.querySelector('.hljs-string')?.textContent).toBe('"An"');
  });

  it('nhận alias viết sau dấu ba nháy', async () => {
    withCode('```ts\nconst x: number = 1;\n```');
    await openChat();
    expect(await screen.findByText('TypeScript')).toBeTruthy();
  });

  it('vẫn dựng khối cho code không ghi ngôn ngữ', async () => {
    withCode('```\nkhong ro ngon ngu\n```');
    await openChat();
    expect(await screen.findByText('Mã')).toBeTruthy();
  });

  // Nút của khối code tên đúng "Sao chép"; nút chép cả câu trả lời tên "Sao chép câu trả lời", nên phải so khớp trọn.
  it('nút sao chép chép đúng nguyên văn code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    withCode(PY_CODE);
    await openChat();
    fireEvent.click(await screen.findByRole('button', { name: /^Sao chép$/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('def chao():\n    return "xin chào"\n'));
    await screen.findByRole('button', { name: /^Đã chép$/ });
  });

  it('báo khi trình duyệt chặn clipboard', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('bi chan')) } });
    withCode('```python\nx = 1\n```');
    await openChat();
    fireEvent.click(await screen.findByRole('button', { name: /^Sao chép$/ }));
    await screen.findByRole('button', { name: /^Chưa chép được$/ });
  });

  it('nút dưới câu trả lời chép chữ gốc Markdown, giữ nguyên công thức', async () => {
    // Đúng thứ cần khi web hiển thị sai: chép ra là thấy model viết ~P chứ không phải thiếu dấu phủ định.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const answer = '**Cách gọn nhất:** đổi kéo theo.\n\n$P \\to (Q \\to R) \\equiv ~P \\lor ~Q \\lor R$';
    vi.mocked(api.getMessages).mockResolvedValue([{ role: 'user', content: 'giải giúp' }, { role: 'assistant', content: answer }]);
    await openChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Sao chép câu trả lời' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(answer));
    await screen.findByRole('button', { name: 'Đã chép câu trả lời' });
    // Nút chép tin của người dùng có nhãn riêng, không bị lẫn với nút chép câu trả lời.
    expect(screen.getAllByRole('button', { name: /câu trả lời$/ })).toHaveLength(1);
  });
});

describe('Màn hình đăng nhập', () => {
  const chuaDangNhap = (providers: Record<string, boolean>) => {
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: false,
      login_configured: true, providers: providers as never });
  };

  it('bày Google, Discord, GitHub rồi ô email, không còn lối vào khách', async () => {
    chuaDangNhap({ discord: true, google: true, github: true, email: true });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Trò chuyện cùng Peto' })).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tiếp tục bằng email' })).toBeTruthy();
    expect(screen.getByText('hoặc')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tiếp tục với Discord' }).getAttribute('href')).toBe('/api/auth/discord/login');
    expect(screen.getByRole('link', { name: 'Tiếp tục với Google' }).getAttribute('href')).toBe('/api/auth/google/login');
    expect(screen.getByRole('link', { name: 'Tiếp tục với GitHub' }).getAttribute('href')).toBe('/api/auth/github/login');
    expect(screen.queryByRole('link', { name: /Steam/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Điều khoản' }).getAttribute('href')).toBe('/docs/dieu-khoan/');
    expect(screen.getByRole('link', { name: 'Chính sách quyền riêng tư' }).getAttribute('href')).toBe('/docs/quyen-rieng-tu/');
    expect(screen.queryByRole('button', { name: /Khách/ })).toBeNull();
  });

  it('chưa bật email thì không có ô email lẫn vạch "hoặc"', async () => {
    chuaDangNhap({ discord: true, google: true, github: true, email: false });
    render(<App />);
    await screen.findByRole('link', { name: 'Tiếp tục với Discord' });
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByText('hoặc')).toBeNull();
  });

  const signedInState = (): api.AuthState => ({ authenticated: true, login_configured: true,
    providers: { discord: true, google: true, github: true, email: true },
    user: { id: 'acc-mail', provider: 'email', username: '', display_name: 'an', avatar_url: '' } });

  async function sendTo(address = 'an@vidu.com') {
    vi.mocked(api.sendEmailLink).mockResolvedValue();
    vi.mocked(api.emailLoginStatus).mockResolvedValue({ state: 'waiting' });
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: address } });
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục bằng email' }));
    await screen.findByRole('heading', { name: 'Kiểm tra email của bạn' });
  }

  /** Giả một tab khác báo: trang đang chờ hỏi máy chủ ngay thay vì đợi vài giây. */
  async function askNow() {
    const asked = vi.mocked(api.emailLoginStatus).mock.calls.length;
    const channel = new BroadcastChannel('peto-auth');
    // Báo lại tới khi trang chịu hỏi: máy bận thì một lần báo có thể tới muộn hoặc rơi đúng lúc trang chưa nghe (27/12/2026).
    await waitFor(() => {
      channel.postMessage('signed-in');
      expect(vi.mocked(api.emailLoginStatus).mock.calls.length).toBeGreaterThan(asked);
    }, { timeout: 5000, interval: 100 });
    channel.close();
  }

  it('email không cần mật khẩu: gửi thư, bấm thư cùng trình duyệt thì trang đang chờ tự vào app tại bookmark', async () => {
    window.history.replaceState(null, '', '/chat/A?source=bookmark');
    chuaDangNhap({ discord: true, google: true, github: true, email: true });
    render(<App />);
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'sai-dang' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục bằng email' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Email chưa đúng dạng. Kiểm tra lại giúp mình nhé.');
    expect(api.sendEmailLink).not.toHaveBeenCalled();

    await sendTo(' an@vidu.com ');
    expect(api.sendEmailLink).toHaveBeenCalledWith('an@vidu.com');
    expect(screen.getByText('an@vidu.com')).toBeTruthy();
    expect(screen.queryByLabelText(/mật khẩu/i)).toBeNull();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Nhập mã', 'Gửi lại thư', 'Dùng email khác']);

    vi.mocked(api.sendEmailLink).mockRejectedValueOnce(new Error('Thư vừa được gửi. Đợi 40 giây rồi gửi lại nhé.'));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại thư' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Thư vừa được gửi. Đợi 40 giây rồi gửi lại nhé.');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại thư' }));
    expect(await screen.findByText('Đã gửi lại thư.')).toBeTruthy();

    vi.mocked(api.emailLoginStatus).mockResolvedValue({ state: 'signed_in' });
    vi.mocked(api.getAuthState).mockResolvedValue(signedInState());
    await askNow();
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
    expect(window.location.pathname).toBe('/chat/A');
    expect(localStorage.getItem('peto-last-login')).toBe('email');
  });

  it('thư mở ở nơi khác: tự sang ô nhập mã, sai thì báo đỏ, đủ 6 số đúng thì vào app', async () => {
    chuaDangNhap({ discord: true, email: true });
    render(<App />);
    await sendTo();
    vi.mocked(api.emailLoginStatus).mockResolvedValue({ state: 'code' });
    await askNow();
    expect(await screen.findByRole('heading', { name: 'Nhập mã' })).toBeTruthy();
    const input = screen.getByLabelText('Mã 6 số') as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');

    fireEvent.change(input, { target: { value: '48 29' } });
    expect(input.value).toBe('4829');
    fireEvent.click(screen.getByRole('button', { name: 'Vào Peto' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Mã gồm 6 số.');
    expect(api.enterEmailCode).not.toHaveBeenCalled();

    vi.mocked(api.enterEmailCode).mockRejectedValueOnce(new Error('Mã chưa đúng. Xem lại giúp mình nhé.'));
    fireEvent.change(input, { target: { value: '111111' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Mã chưa đúng. Xem lại giúp mình nhé.'));

    vi.mocked(api.enterEmailCode).mockResolvedValue({ state: 'signed_in' });
    vi.mocked(api.getAuthState).mockResolvedValue(signedInState());
    fireEvent.change(input, { target: { value: '482 915' } });
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
    expect(api.enterEmailCode).toHaveBeenLastCalledWith('482915');
  });

  it.each([
    ['nhập sai mã quá nhiều', { state: 'code' as const }, 'Nhập sai mã nhiều lần quá. Gửi thư mới để lấy mã khác nhé.', 'alert'],
    ['đã đăng nhập ở nơi mở thư', { state: 'elsewhere' as const }, 'Bạn đã đăng nhập ở nơi mở thư. Muốn vào cả ở đây thì gửi thư mới nhé.', 'status'],
    ['thư hết hạn', { state: 'expired' as const }, 'Thư vừa rồi đã hết hạn. Gửi thư mới giúp mình nhé.', 'alert'],
  ])('%s: về trang đầu, nói rõ lý do và giữ email', async (_name, answer, text, role) => {
    chuaDangNhap({ discord: true, email: true });
    render(<App />);
    await sendTo();
    vi.mocked(api.emailLoginStatus).mockResolvedValue(answer);
    await askNow();
    if (answer.state === 'code') {
      vi.mocked(api.enterEmailCode).mockResolvedValue({ state: 'expired', message: text });
      fireEvent.change(await screen.findByLabelText('Mã 6 số'), { target: { value: '111111' } });
    }
    expect((await screen.findByText(text)).getAttribute('role')).toBe(role);
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('an@vidu.com');
  });

  it('nhớ lối đăng nhập lần trước và chỉ ghi khi đã vào được', async () => {
    chuaDangNhap({ discord: true, google: true, github: true, email: true });
    localStorage.setItem('peto-last-login', 'github');
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Tiếp tục với GitHub, đã dùng lần trước' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tiếp tục với Google' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Tiếp tục với Google' }));
    expect(localStorage.getItem('peto-last-login')).toBe('github');
    cleanup();

    // Google đưa người dùng trở lại, đã đăng nhập.
    vi.mocked(api.getAuthState).mockResolvedValue({ ...signedInState(), user: { ...signedInState().user!, provider: 'google' } });
    render(<App />);
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
    expect(localStorage.getItem('peto-last-login')).toBe('google');
  });

  it('đăng nhập cho Peto Agent: tiêu đề nói rõ, và mã vẫn còn sau khi đăng nhập bằng email', async () => {
    window.history.replaceState(null, '', '/?agent_code=kxmt-4p2q');
    chuaDangNhap({ discord: true, email: true });
    vi.mocked(api.getAgentDevice).mockResolvedValue({ user_code: 'KXMT-4P2Q', name: 'DESKTOP-BINH', requested_at: 1, expires_in: 500 });
    render(<App />);
    expect(await screen.findByRole('heading', { name: /^Đăng nhập để kết\snối Peto\sAgent$/ })).toBeTruthy();
    await sendTo();
    vi.mocked(api.emailLoginStatus).mockResolvedValue({ state: 'signed_in' });
    vi.mocked(api.getAuthState).mockResolvedValue(signedInState());
    await askNow();
    expect(await screen.findByRole('dialog', { name: 'Cho Peto Agent dùng tài khoản này?' })).toBeTruthy();
  });

  it('trang mở từ nút trong thư (cùng trình duyệt): xóa token khỏi địa chỉ, báo tab đang chờ, vào thẳng Peto', async () => {
    const token = 'T0ken_' + 'a'.repeat(37);
    window.history.replaceState(null, '', `/#email_token=${token}`);
    vi.mocked(api.getAuthState).mockResolvedValueOnce({ authenticated: false, login_configured: true,
      providers: { discord: true, email: true } }).mockResolvedValue(signedInState());
    vi.mocked(api.openEmailLink).mockResolvedValue({ kind: 'signed_in' });
    const heard = vi.fn();
    const listener = new BroadcastChannel('peto-auth');
    listener.onmessage = event => heard(event.data);
    render(<App />);
    expect(window.location.hash).toBe('');
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
    expect(api.openEmailLink).toHaveBeenCalledTimes(1);
    expect(api.openEmailLink).toHaveBeenCalledWith(token);
    await waitFor(() => expect(heard).toHaveBeenCalledWith('signed-in'));
    listener.close();
  });

  it('mở thư ở nơi khác: hiện mã và nơi đang chờ, chép được, hoặc Đăng nhập ở đây', async () => {
    const token = 'b'.repeat(43);
    window.history.replaceState(null, '', `/#email_token=${token}`);
    chuaDangNhap({ discord: true, email: true });
    vi.mocked(api.openEmailLink).mockResolvedValueOnce({ kind: 'code', code: '482915', device: 'Chrome trên Windows',
      requestedAt: Date.UTC(2026, 10, 19, 6, 51) / 1000 }).mockResolvedValueOnce({ kind: 'signed_in' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Dùng mã này để vào' })).toBeTruthy();
    expect(screen.getByText('482915')).toBeTruthy();
    expect(screen.getByText(/Nhập mã ở nơi bạn vừa yêu cầu đăng nhập: Chrome trên Windows, lúc \d\d:51\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Chép mã' }));
    expect(await screen.findByRole('button', { name: 'Đã chép' })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('482915');

    vi.mocked(api.getAuthState).mockResolvedValue(signedInState());
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập ở đây' }));
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
    expect(api.openEmailLink).toHaveBeenLastCalledWith(token, true);
  });

  it('đường dẫn hết hạn: trang riêng, Gửi thư mới về trang đăng nhập; đang đăng nhập sẵn thì Mở Peto', async () => {
    window.history.replaceState(null, '', `/#email_token=${'c'.repeat(43)}`);
    chuaDangNhap({ discord: true, email: true });
    vi.mocked(api.openEmailLink).mockResolvedValue({ kind: 'expired' });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Đường dẫn này đã hết hạn' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'support@peagy.com' }).getAttribute('href')).toBe('mailto:support@peagy.com');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi thư mới' }));
    expect(await screen.findByRole('heading', { name: 'Trò chuyện cùng Peto' })).toBeTruthy();
    cleanup();

    window.history.replaceState(null, '', `/#email_token=${'d'.repeat(43)}`);
    vi.mocked(api.getAuthState).mockResolvedValue(signedInState());
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mở Peto' }));
    await screen.findByLabelText('Nhắn cho Peto', { exact: true });
  });

  it('mất mạng lúc mở đường dẫn: báo lỗi và thử lại được', async () => {
    window.history.replaceState(null, '', `/#email_token=${'e'.repeat(43)}`);
    chuaDangNhap({ discord: true, email: true });
    vi.mocked(api.openEmailLink).mockRejectedValueOnce(new Error('Bạn thử nhiều lần quá. Thử lại sau 5 phút.'))
      .mockResolvedValueOnce({ kind: 'expired' });
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toBe('Bạn thử nhiều lần quá. Thử lại sau 5 phút.');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('heading', { name: 'Đường dẫn này đã hết hạn' })).toBeTruthy();
  });

  it('ẩn nút Google, GitHub khi chưa khai credential', async () => {
    chuaDangNhap({ discord: true, google: false, github: true });
    render(<App />);
    await screen.findByRole('link', { name: /Tiếp tục với Discord/ });
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
    expect(screen.getByRole('link', { name: /GitHub/ })).toBeTruthy();
    cleanup();
    chuaDangNhap({ discord: true, google: false, github: false });
    render(<App />);
    await screen.findByRole('link', { name: /Tiếp tục với Discord/ });
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
  });

  it('đăng xuất xong vẫn còn đủ các cách đăng nhập', async () => {
    // handleUnauthorized từng dựng AuthState mới toanh, làm mất `providers`,
    // nên nút Google biến mất tới khi F5. Đăng xuất không đổi gì ở máy chủ.
    vi.mocked(api.logout).mockResolvedValue(undefined);
    await openApp();
    await fromAccountMenu('Đăng xuất');

    expect(await screen.findByRole('link', { name: /Tiếp tục với Discord/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Google/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /GitHub/ })).toBeTruthy();
    // Không gọi lại /api/auth/me: thông tin đã biết thì giữ lấy.
    expect(api.getAuthState).toHaveBeenCalledTimes(1);
  });

  it('đăng xuất khỏi một chat không biến chat đó thành đích quay về của tài khoản khác', async () => {
    // Đổi Google ↔ Discord từng mở /chat/<id của tài khoản cũ> và báo "Không tìm thấy hội thoại".
    vi.mocked(api.logout).mockResolvedValue(undefined);
    window.history.replaceState(null, '', '/chat/A?source=bookmark');
    sessionStorage.setItem('peto-chat-login-return', '/chat/B');
    await openApp();
    await waitFor(() => expect(api.getMessages).toHaveBeenCalled());
    await fromAccountMenu('Đăng xuất');

    fireEvent.click(await screen.findByRole('link', { name: /Tiếp tục với Discord/ }));
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
    expect(sessionStorage.getItem('peto-chat-login-return')).toBeNull();
  });

  it('báo lỗi thay vì bày nút chết khi không gọi được /api/auth/me', async () => {
    // getAuthState hỏng -> login_configured false. Trước đây màn hình vẫn bày
    // nút Discord bấm không ăn thua và giấu Google, làm người dùng tưởng thiếu
    // cấu hình Google trong khi thật ra backend không chạy.
    vi.mocked(api.getAuthState).mockRejectedValue(new Error('mat mang'));
    render(<App />);
    expect(await screen.findByText(/Chưa kết nối được dịch vụ đăng nhập/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Tiếp tục với Discord/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
  });

  it('tài khoản GitHub hiện tên đăng nhập và nơi đăng nhập', async () => {
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
      providers: { discord: true, google: true, github: true },
      user: { id: 'acc-gh', provider: 'github', username: 'pear-dev', display_name: 'Pear Dev', avatar_url: '' } });
    render(<App />);
    await screen.findByRole('button', { name: 'A', exact: true });
    // Không có ảnh đại diện thì rơi về chữ cái đầu, không phải <img src="">.
    expect(document.querySelector('img.account-avatar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tài khoản · Pear Dev' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Pear Dev/ }));
    const dialog = within(screen.getByRole('dialog', { name: 'Cài đặt' }));
    expect(dialog.getByText('@pear-dev · Đăng nhập bằng GitHub')).toBeTruthy();
  });
});

describe('Thanh bên', () => {
  beforeEach(() => localStorage.removeItem('peto-sidebar-collapsed'));

  it('thu gọn, mở lại và nhớ lựa chọn', async () => {
    await openApp();
    const sidebar = document.querySelector('.sidebar')!;
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn thanh bên' }));
    expect(sidebar.classList.contains('collapsed')).toBe(true);
    expect(localStorage.getItem('peto-sidebar-collapsed')).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: 'Mở danh sách hội thoại' }));
    expect(sidebar.classList.contains('collapsed')).toBe(false);
    expect(localStorage.getItem('peto-sidebar-collapsed')).toBe('0');
  });

  it('mở app vẫn thu gọn nếu lần trước đã thu gọn', async () => {
    localStorage.setItem('peto-sidebar-collapsed', '1');
    await openApp();
    expect(document.querySelector('.sidebar')!.classList.contains('collapsed')).toBe(true);
    expect(document.querySelector('.app')!.classList.contains('sidebar-hidden')).toBe(true);
    expect(screen.getByRole('button', { name: 'Mở danh sách hội thoại' })).toBeTruthy();
  });

  it('có nhãn Gần đây ngay trên lịch sử trò chuyện', async () => {
    await openApp();
    expect(screen.getByRole('heading', { name: 'Gần đây' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Gần đây' })).toBeTruthy();
  });

  it('từ Tạo ảnh bấm cuộc đang mở để quay về, bấm Cuộc trò chuyện mới thì mở cuộc mới', async () => {
    vi.mocked(api.getMessages).mockResolvedValue([row('Nội dung A')]);
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await screen.findByText('Nội dung A');

    fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    expect(await screen.findByText('Nội dung A')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cuộc trò chuyện mới', exact: true }));
    expect(screen.queryByText('Nội dung A')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /Demo/ })).toBeTruthy();
  });
});

describe('Chọn mức suy nghĩ', () => {
  beforeEach(() => localStorage.removeItem('peto-effort'));

  it('mở menu, đánh dấu mức đang chọn và đổi được mức', async () => {
    await openApp();
    const trigger = screen.getByRole('button', { name: /Mức suy nghĩ: Tự động/ });
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent))
      .toEqual(['Tự động', 'Thấp', 'Trung bình', 'Cao']);
    expect(screen.getByRole('menuitemradio', { name: 'Tự động' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Cao' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: /Mức suy nghĩ: Cao/ })).toBeTruthy();
    expect(localStorage.getItem('peto-effort')).toBe('high');
  });

  it('dùng được bằng bàn phím, Escape trả con trỏ về nút', async () => {
    await openApp();
    const trigger = screen.getByRole('button', { name: /Mức suy nghĩ/ });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const auto = await screen.findByRole('menuitemradio', { name: 'Tự động' });
    await waitFor(() => expect(document.activeElement).toBe(auto));
    fireEvent.keyDown(auto, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: 'Thấp' }));
    fireEvent.keyDown(auto, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: 'Cao' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('gửi đúng mức đã chọn lên máy chủ', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { handlers.onDone?.(); });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: /Mức suy nghĩ/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Trung bình' }));
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), { target: { value: 'Giải giúp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0]).toMatchObject({ effort: 'medium' });
  });
});

describe('Menu tài khoản và hộp Cài đặt', () => {
  const account = () => screen.getByRole('button', { name: 'Tài khoản · Demo' });

  it('ô tài khoản gọn một dòng, @tên người dùng nằm trong menu; bấm vào mở menu chứ không mở thẳng Cài đặt', async () => {
    await openApp();
    expect(account().textContent).toBe('DDemo');
    expect(account().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(account());
    const menu = within(await screen.findByRole('menu', { name: 'Tài khoản' }));
    expect(account().getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('dialog', { name: 'Cài đặt' })).toBeNull();
    const items = menu.getAllByRole('menuitem');
    expect(items[0].textContent).toContain('Demo @demo');
    expect(items.slice(1).map((item) => item.textContent?.trim())).toEqual(['Cá nhân hóa', 'Cài đặt', 'Hướng dẫn', 'Đăng xuất']);
    expect(menu.getByRole('menuitem', { name: 'Hướng dẫn' }).getAttribute('href')).toBe('/docs/');
  });

  it('tên gói nằm cạnh tên như Claude ("Demo · Owner")', async () => {
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
      providers: { discord: true, google: true, github: true },
      user: { id: 'acc-111', provider: 'discord', username: 'demo', display_name: 'Demo', avatar_url: '', plan: 'Owner' } });
    await openApp();
    const button = screen.getByRole('button', { name: 'Tài khoản · Demo · Owner' });
    expect(button.querySelector('.account-title')!.textContent).toBe('Demo· Owner');
  });

  it('chủ web mở Quản trị từ menu; trang có URL riêng /admin', async () => {
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
      providers: { discord: true, google: true, github: true },
      user: { id: 'acc-111', provider: 'discord', username: 'demo', display_name: 'Demo', avatar_url: '', is_owner: true } });
    vi.mocked(adminApi.getAdminOverview).mockRejectedValue(new Error('Máy chủ bận'));
    await openApp();
    fireEvent.click(account());
    const menu = within(await screen.findByRole('menu', { name: 'Tài khoản' }));
    fireEvent.click(menu.getByRole('menuitem', { name: 'Quản trị' }));
    expect(await screen.findByRole('heading', { name: 'Tổng quan vận hành' })).toBeTruthy();
    expect(window.location.pathname).toBe('/admin');
    expect(await screen.findByText('Máy chủ bận')).toBeTruthy();
    // Khung chat ẩn hẳn khi đang ở trang Quản trị.
    expect(document.querySelector<HTMLElement>('.chat-layout')!.hidden).toBe(true);
  });

  it('tài khoản thường gõ /admin thì về trang chủ và không gọi API thống kê', async () => {
    window.history.replaceState(null, '', '/admin');
    await openApp();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(adminApi.getAdminOverview).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Tổng quan vận hành' })).toBeNull();
  });

  it('menu đi bằng mũi tên; Esc đóng menu và trả tiêu điểm về ô tài khoản', async () => {
    await openApp();
    fireEvent.click(account());
    await screen.findByRole('menu', { name: 'Tài khoản' });
    expect(document.activeElement?.textContent).toContain('Demo');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Cá nhân hóa');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Đăng xuất');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toContain('Demo');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(account());
    // Menu mờ đi rồi mới gỡ; jsdom không chạy hiệu ứng nên đợi lượt gỡ dự phòng.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('bấm ra ngoài thì đóng menu', async () => {
    await openApp();
    fireEvent.click(account());
    await screen.findByRole('menu', { name: 'Tài khoản' });
    fireEvent.pointerDown(document.body);
    expect(account().getAttribute('aria-expanded')).toBe('false');
    // Menu mờ đi rồi mới gỡ; jsdom không chạy hiệu ứng nên đợi lượt gỡ dự phòng.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('mỗi lần một mục: đổi mục thì đổi tiêu đề, chữ đang gõ ở Cá nhân hóa vẫn còn khi quay lại', async () => {
    await openApp();
    await fromAccountMenu('Cài đặt');
    const dialog = within(screen.getByRole('dialog', { name: 'Cài đặt' }));
    expect(dialog.getByRole('button', { name: 'Giao diện' }).getAttribute('aria-current')).toBe('page');

    fireEvent.click(dialog.getByRole('button', { name: 'Cá nhân hóa' }));
    expect(dialog.getByRole('heading', { name: 'Cá nhân hóa' })).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Cá nhân hóa' }).getAttribute('aria-current')).toBe('page');
    expect(dialog.getByRole('button', { name: 'Giao diện' }).getAttribute('aria-current')).toBeNull();
    await waitFor(() => expect(dialog.getByLabelText('Peto gọi bạn là')).toHaveProperty('disabled', false));
    fireEvent.change(dialog.getByLabelText('Peto gọi bạn là'), { target: { value: 'Bé Na' } });

    fireEvent.click(dialog.getByRole('button', { name: 'Tài khoản' }));
    expect(dialog.getByRole('heading', { name: 'Tài khoản' })).toBeTruthy();
    expect(dialog.getByText('@demo · Đăng nhập bằng Discord')).toBeTruthy();
    expect(dialog.queryByRole('textbox', { name: 'Peto gọi bạn là' })).toBeNull();
    expect(dialog.getByRole('link', { name: 'Mở hướng dẫn dùng Peto' }).getAttribute('href')).toBe('/docs/');

    fireEvent.click(dialog.getByRole('button', { name: 'Cá nhân hóa' }));
    expect((dialog.getByLabelText('Peto gọi bạn là') as HTMLInputElement).value).toBe('Bé Na');
    // Chữ chưa lưu còn nguyên nên không tải lại đè lên.
    expect(api.getProfile).toHaveBeenCalledTimes(1);
  });

  it('sáu mục chia ba cụm', async () => {
    await openApp();
    await fromAccountMenu('Cài đặt');
    const clusters = [...document.querySelectorAll('.settings-nav-list')].map(list => [...list.querySelectorAll('.settings-nav-item')].map(item => item.textContent));
    expect(clusters).toEqual([['Tài khoản', 'Mức dùng'], ['Giao diện', 'Cá nhân hóa', 'Trí nhớ'], ['Dữ liệu và kết nối']]);
  });

  it('mở Cá nhân hóa từ menu thì vào thẳng trang đó; nút quay lại về danh sách mục; đóng thì tiêu điểm về ô tài khoản', async () => {
    await openApp();
    await fromAccountMenu('Cá nhân hóa');
    const element = screen.getByRole('dialog', { name: 'Cài đặt' });
    const dialog = within(element);
    expect(dialog.getByRole('heading', { name: 'Cá nhân hóa' })).toBeTruthy();
    expect(element.dataset.page).toBe('section');
    fireEvent.click(dialog.getByRole('button', { name: 'Quay lại danh sách cài đặt' }));
    expect(element.dataset.page).toBe('list');
    fireEvent.click(dialog.getByRole('button', { name: 'Dữ liệu và kết nối' }));
    expect(element.dataset.page).toBe('section');
    // Trang con: mục cha vẫn sáng, nút quay lại về trang cha và tiêu điểm về đúng nút Quản lý vừa bấm.
    fireEvent.click(dialog.getByRole('button', { name: 'Quản lý link chia sẻ' }));
    expect(dialog.getByRole('heading', { name: 'Link chia sẻ' })).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Dữ liệu và kết nối' }).getAttribute('aria-current')).toBe('page');
    const back = dialog.getByRole('button', { name: 'Quay lại Dữ liệu và kết nối' });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(dialog.getByRole('heading', { name: 'Dữ liệu và kết nối' })).toBeTruthy();
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Quản lý link chia sẻ' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Đóng cài đặt' }));
    expect(screen.queryByRole('dialog', { name: 'Cài đặt' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(account()));
  });
});

describe('Cá nhân hóa trong Cài đặt', () => {
  const PROFILE = { full_name: 'Nguyễn An', nickname: 'An', occupation: 'student', instructions: 'Trả lời ngắn.' };
  const data = () => ({ profile: PROFILE, limits: { full_name: 80, nickname: 40, instructions: 1500 },
    occupations: [{ value: 'student', label: 'Học sinh, sinh viên' }, { value: 'other', label: 'Khác' }] });
  const openSettings = async () => {
    await openApp();
    await fromAccountMenu('Cá nhân hóa');
  };

  it('tải hồ sơ vào các ô và chỉ cho lưu khi có thay đổi', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(data());
    await openSettings();
    expect((await loaded('Họ và tên') as HTMLInputElement).value).toBe('Nguyễn An');
    expect((screen.getByLabelText('Peto gọi bạn là') as HTMLInputElement).value).toBe('An');
    expect(screen.getByRole('combobox', { name: 'Công việc' }).textContent).toContain('Học sinh, sinh viên');
    expect((screen.getByLabelText('Hướng dẫn cho Peto') as HTMLTextAreaElement).value).toBe('Trả lời ngắn.');
    const save = screen.getByRole('button', { name: 'Lưu thay đổi' });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Peto gọi bạn là'), { target: { value: 'Bé An' } });
    expect(save).toHaveProperty('disabled', false);
  });

  it('lưu đúng giá trị rồi hiện bản máy chủ đã chuẩn hóa', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(data());
    vi.mocked(api.saveProfile).mockResolvedValue({ ...PROFILE, nickname: 'Bé An', occupation: 'other' });
    await openSettings();
    fireEvent.change(await loaded('Peto gọi bạn là'), { target: { value: '  Bé   An ' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Công việc' }));
    fireEvent.click(screen.getByRole('option', { name: 'Khác' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await screen.findByText('Đã lưu');
    expect(api.saveProfile).toHaveBeenCalledWith({ ...PROFILE, nickname: '  Bé   An ', occupation: 'other' });
    expect((screen.getByLabelText('Peto gọi bạn là') as HTMLInputElement).value).toBe('Bé An');
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toHaveProperty('disabled', true);
  });

  it('lưu hỏng thì báo lỗi và giữ nguyên chữ đang gõ', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(data());
    vi.mocked(api.saveProfile).mockRejectedValue(new Error('Tên để Peto gọi dài quá, tối đa 40 ký tự nhé.'));
    await openSettings();
    fireEvent.change(await loaded('Peto gọi bạn là'), { target: { value: 'Tên mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Tên để Peto gọi dài quá, tối đa 40 ký tự nhé.');
    expect((screen.getByLabelText('Peto gọi bạn là') as HTMLInputElement).value).toBe('Tên mới');
  });

  it('không tải được hồ sơ thì cho thử lại', async () => {
    vi.mocked(api.getProfile).mockRejectedValueOnce(new Error('mat mang')).mockResolvedValue(data());
    await openSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    expect((await loaded('Họ và tên') as HTMLInputElement).value).toBe('Nguyễn An');
  });

  it('đổi ảnh và về mặc định cập nhật toàn ứng dụng, giữ chữ hồ sơ chưa lưu', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(data());
    vi.mocked(api.uploadAvatar).mockResolvedValue({ avatar_url: '/api/profile/avatar?v=new', custom_avatar: true });
    vi.mocked(api.resetAvatar).mockResolvedValue({ avatar_url: '/default-avatar.png', custom_avatar: false });
    await openSettings();
    fireEvent.change(await loaded('Họ và tên'), { target: { value: 'Tên chưa lưu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đổi ảnh đại diện' }));
    expect(screen.getByRole('menuitem', { name: 'Về mặc định' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Ảnh đại diện' }), { key: 'Escape' });
    const file = new File(['photo'], 'photo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Chọn ảnh đại diện'), { target: { files: [file] } });
    await waitFor(() => expect(document.querySelectorAll('img[src="/api/profile/avatar?v=new"]').length).toBeGreaterThanOrEqual(2));
    expect(api.uploadAvatar).toHaveBeenCalledWith(file);
    expect((screen.getByLabelText('Họ và tên') as HTMLInputElement).value).toBe('Tên chưa lưu');
    fireEvent.click(screen.getByRole('button', { name: 'Đổi ảnh đại diện' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Về mặc định' }));
    await waitFor(() => expect(document.querySelectorAll('img[src="/default-avatar.png"]').length).toBeGreaterThanOrEqual(2));
    expect(api.saveProfile).not.toHaveBeenCalled();
  });

  it('từ chối tệp sai, giữ ảnh cũ khi tải lên bị lỗi và cho chọn lại cùng tệp', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(data());
    vi.mocked(api.uploadAvatar).mockRejectedValueOnce(new Error('Không đọc được ảnh.')).mockResolvedValue({ avatar_url: '/api/profile/avatar?v=retry', custom_avatar: true });
    await openSettings();
    const picker = await screen.findByLabelText('Chọn ảnh đại diện');
    fireEvent.change(picker, { target: { files: [new File(['svg'], 'bad.svg', { type: 'image/svg+xml' })] } });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Chọn ảnh PNG, JPEG hoặc WebP, tối đa 10 MB nhé.');
    expect(api.uploadAvatar).not.toHaveBeenCalled();
    const file = new File(['photo'], 'photo.png', { type: 'image/png' });
    fireEvent.change(picker, { target: { files: [file] } });
    expect(await screen.findByText('Không đọc được ảnh.')).toBeTruthy();
    expect(document.querySelector('img[src^="/api/profile/avatar"]')).toBeNull();
    fireEvent.change(picker, { target: { files: [file] } });
    await waitFor(() => expect(document.querySelector('img[src="/api/profile/avatar?v=retry"]')).toBeTruthy());
    expect(api.uploadAvatar).toHaveBeenCalledTimes(2);
  });
});

describe('Lời chào theo giờ', () => {
  // Chỉ giả lập Date; timer vẫn chạy thật để findBy/waitFor không bị treo.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 11, 20, 30)); // tối thứ Sáu
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('chào theo buổi trên máy thay cho "Chào tên"', async () => {
    await openApp();
    expect(screen.getByRole('heading', { level: 1, name: 'Chào buổi tối, Demo' })).toBeTruthy();
  });

  it('gọi bằng tên đặt trong Hồ sơ nếu có', async () => {
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
      providers: { discord: true, google: true, github: true },
      user: { id: 'acc-111', provider: 'discord', username: 'demo', display_name: 'Demo', avatar_url: '', nickname: 'Bé Na' } });
    await openApp();
    expect(screen.getByRole('heading', { level: 1, name: 'Chào buổi tối, Bé Na' })).toBeTruthy();
  });

  it('lưu tên mới trong Hồ sơ là lời chào đổi theo ngay', async () => {
    vi.mocked(api.saveProfile).mockResolvedValue({ full_name: '', nickname: 'Bé An', occupation: '', instructions: '' });
    await openApp();
    await fromAccountMenu('Cá nhân hóa');
    fireEvent.change(await loaded('Peto gọi bạn là'), { target: { value: 'Bé An' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    await screen.findByText('Đã lưu');
    expect(screen.getByRole('heading', { level: 1, name: 'Chào buổi tối, Bé An' })).toBeTruthy();
  });

  it('quay lại tab khi đã sang buổi khác thì chọn câu hợp giờ', async () => {
    await openApp();
    vi.mocked(Math.random).mockReturnValue(0.99);
    const comeBack = () => act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    vi.setSystemTime(new Date(2026, 8, 11, 21, 45)); // vẫn buổi tối: giữ câu cũ
    comeBack();
    expect(screen.getByRole('heading', { level: 1, name: 'Chào buổi tối, Demo' })).toBeTruthy();

    vi.setSystemTime(new Date(2026, 8, 12, 7, 0)); // sáng thứ Bảy
    comeBack();
    expect(screen.getByRole('heading', { level: 1, name: 'Cuối tuần vui chứ, Demo?' })).toBeTruthy();
  });
});

describe('Bố cục màn hình trống', () => {
  const originalMatchMedia = window.matchMedia;
  let animate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    animate = vi.fn();
    // jsdom không có Web Animations API và không tính bố cục, nên giả cả hai: ô
    // nhắn "ở giữa" (top 400) khi còn trống, "ở đáy" (top 700) khi đã có tin.
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => {
      const top = document.querySelector('main.chat')?.classList.contains('empty-state') ? 400 : 700;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON() {} } as DOMRect;
    });
    // Như máy chủ thật: meta xác nhận đã lưu tin, thiếu nó App trả lại danh sách cũ.
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
      handlers.onMeta?.('C', 'low', row('Chào Peto'));
      handlers.onDone?.();
    });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    window.matchMedia = originalMatchMedia;
  });

  // Chỉ đếm hiệu ứng của ô nhắn: ba chấm trên nút xuống cuối (JumpButton) cũng gọi animate.
  const moves = () => animate.mock.calls.filter((_, at) => (animate.mock.contexts[at] as Element).matches('.composer-wrap'));

  const send = (text: string) => {
    fireEvent.change(screen.getByPlaceholderText('Nhắn cho Peto…'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  };

  it('còn trống không có gợi ý, gửi tin đầu là về bố cục thường', async () => {
    await openApp();
    const main = document.querySelector('main.chat')!;
    expect(main.classList.contains('empty-state')).toBe(true);
    expect(document.querySelector('.welcome-hints')).toBeNull();
    send('Chào Peto');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    expect(main.classList.contains('empty-state')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Viết giúp mình một email ngắn' })).toBeNull();
  });

  it('gửi tin đầu thì ô nhắn trượt từ giữa xuống đáy', async () => {
    await openApp();
    send('Chào Peto');
    await waitFor(() => expect(moves()).toHaveLength(1));
    expect(moves()[0][0]).toEqual([{ transform: 'translateY(-300px)' }, { transform: 'none' }]);
    expect(moves()[0][1]).toMatchObject({ duration: 300 });
  });

  it('Chuyển động là Giảm thì chỉ hiện dần, không trượt', async () => {
    localStorage.setItem('peto-motion', 'reduced');
    await openApp();
    send('Chào Peto');
    await waitFor(() => expect(moves()).toHaveLength(1));
    expect(moves()[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it('mở hội thoại từ màn hình trống thì đổi ngay, không hiệu ứng', async () => {
    vi.mocked(api.getMessages).mockResolvedValue([row('Nội dung A')]);
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await screen.findByText('Nội dung A');
    expect(document.querySelector('main.chat')!.classList.contains('empty-state')).toBe(false);
    expect(animate).not.toHaveBeenCalled();
  });
});

it('Xem tất cả mở Thư viện; cuộc cũ hơn 50 cuộc ở thanh bên mở được từ đó và vẫn có tên ở thanh trên', async () => {
  const first = Array.from({length:50}, (_, i) => conversation(i === 0 ? 'A' : `Chat ${i}`));
  vi.mocked(api.listConversations).mockImplementation(async (offset = 0, limit = 50) => ({ has_more: false,
    conversations: limit === 50 ? first : offset ? [] : [conversation('Hội thoại cũ')] }));
  vi.mocked(api.getMessages).mockImplementation(async (_id, _signal, onSettings) => { onSettings?.({ title: 'Hội thoại cũ', pinned: false }); return [row('Nội dung cũ')]; });
  await openApp();
  fireEvent.click(screen.getByRole('button', {name:'Xem tất cả'}));
  const library = await screen.findByRole('main', { name: 'Thư viện' });
  expect(window.location.pathname).toBe('/library/chats');
  fireEvent.click(await within(library).findByRole('button', { name: /^Hội thoại cũ/ }));
  await screen.findByText('Nội dung cũ');
  expect(window.location.pathname).toBe(`/chat/${encodeURIComponent('Hội thoại cũ')}`);
  expect(document.querySelector('.chat-tools')!.textContent).toContain('Hội thoại cũ');
});

describe('link dán vào ô nhắn', () => {
  const REPO = 'https://github.com/PeaGy/Peto-Web';
  const SONG = 'https://www.youtube.com/watch?v=sqK-jh4TDXo&list=RDsqK-jh4TDXo';
  const paste = (text: string) => fireEvent.paste(screen.getByLabelText('Nhắn cho Peto'),
    { clipboardData: { files: [], getData: () => text } });
  afterEach(() => vi.unstubAllGlobals());

  it('thành thẻ ngắn, gửi đi vẫn có link đầy đủ, tin đã gửi hiện nhãn', async () => {
    const reply = deferred<void>();
    vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
      handlers.onMeta?.('C', 'medium', row(payload.message)); await reply.promise;
    });
    await openApp();
    const input = screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'phân tích repo này giúp tôi' } });
    paste(REPO);
    expect(input.value).toBe('phân tích repo này giúp tôi');
    expect(screen.getByText('PeaGy/Peto-Web')).toBeTruthy();
    // Dán lại cùng link không thêm thẻ thứ hai; gõ tiếp không làm mất thẻ.
    paste(REPO);
    fireEvent.change(input, { target: { value: 'phân tích repo này giúp tôi nhé' } });
    expect(screen.getAllByText('PeaGy/Peto-Web')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0].message).toBe(`phân tích repo này giúp tôi nhé\n${REPO}`);
    const label = await screen.findByRole('link', { name: 'PeaGy/Peto-Web' });
    expect(label.getAttribute('href')).toBe(REPO);
    expect(screen.queryByRole('button', { name: 'Gỡ link PeaGy/Peto-Web' })).toBeNull();
    await act(async () => reply.resolve());
  });

  it('link YouTube lấy tiêu đề video; gỡ thẻ thì link không còn trong nháp; dán chữ kèm link vẫn dán chữ', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ video_id: 'sqK-jh4TDXo', title: 'Machine Love (feat. Kasane Teto)', artist: 'Jamie Paige' })));
    vi.stubGlobal('fetch', fetcher);
    await openApp();
    paste(SONG);
    expect(await screen.findByText('Machine Love (feat. Kasane Teto)')).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith('/api/companion/player/videos/sqK-jh4TDXo');
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ link Machine Love (feat. Kasane Teto)' }));
    expect(screen.queryByText('Machine Love (feat. Kasane Teto)')).toBeNull();
    // Link lẫn với chữ: ô nhắn để trình duyệt dán như thường (sự kiện không bị chặn).
    const event = createEvent.paste(screen.getByLabelText('Nhắn cho Peto'), { clipboardData: { files: [], getData: () => `xem ${REPO}` } });
    fireEvent(screen.getByLabelText('Nhắn cho Peto'), event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('banner tải danh sách hội thoại', () => {
  const LIST_ERROR = 'Không tải được danh sách hội thoại. Thử tải lại nhé.';
  const page = { conversations: [conversation('A'), conversation('B')], has_more: false };
  // Danh sách chung; danh sách của từng dự án có projectId.
  const main = (filter?: { projectId?: string }) => !filter?.projectId;

  it('một lần tải hỏng thoáng qua thì thử lại im lặng, không hiện banner', async () => {
    let failures = 1;
    vi.mocked(api.listConversations).mockImplementation(async (_offset, _limit, _query, filter) => {
      if (main(filter) && failures-- > 0) throw new TypeError('Failed to fetch');
      return page;
    });
    render(<App />);
    await screen.findByRole('button', { name: 'A', exact: true }, { timeout: 6000 });
    expect(screen.queryByText(LIST_ERROR)).toBeNull();
  }, 15000);

  it('hỏng cả lần thử lại mới báo, và lần tải được sau đó tự tắt banner', async () => {
    let failures = 2;
    vi.mocked(api.listConversations).mockImplementation(async (_offset, _limit, _query, filter) => {
      if (main(filter) && failures-- > 0) throw new TypeError('Failed to fetch');
      return page;
    });
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { handlers.onDone?.(); });
    render(<App />);
    await screen.findByText(LIST_ERROR, undefined, { timeout: 6000 });
    // Lượt chat xong làm mới danh sách; lần này tải được nên banner của chính lỗi đó biến mất.
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Chào' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await screen.findByRole('button', { name: 'A', exact: true }, { timeout: 6000 });
    await waitFor(() => expect(screen.queryByText(LIST_ERROR)).toBeNull());
  }, 15000);
});

describe('Hội thoại nhập vai cũ', () => {
  it('menu dấu cộng không còn chế độ nhập vai, và tin gửi đi không kèm persona', async () => {
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { handlers.onDone?.(); });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm ảnh và tùy chọn' }));
    expect(screen.queryByRole('button', { name: /nhập vai/i })).toBeNull();
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Kể chuyện đi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0]).not.toHaveProperty('persona');
  });

  it('chỉ còn để xem: có nhãn ở thanh bên, không có ô nhắn, bấm để bắt đầu hội thoại mới', async () => {
    vi.mocked(api.listConversations).mockResolvedValue({
      conversations: [{ ...conversation('A'), persona: 'roleplay' }, conversation('B')], has_more: false });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /^A.*Nhập vai$/ }));
    await waitFor(() => expect(api.getMessages).toHaveBeenCalled());
    expect(await screen.findByText('Hội thoại nhập vai cũ chỉ còn để xem')).toBeTruthy();
    expect(screen.queryByLabelText('Nhắn cho Peto')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu hội thoại mới' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(screen.getByLabelText('Nhắn cho Peto')).toBeTruthy();
    expect(screen.queryByText('Hội thoại nhập vai cũ chỉ còn để xem')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'B', exact: true }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    expect(screen.getByLabelText('Nhắn cho Peto')).toBeTruthy();
  });
});

describe('Chọn model', () => {
  it('chat A/B khôi phục model và effort qua Back, F5 và trình duyệt không có lựa chọn cục bộ', async () => {
    signIn([{ ...MODELS[0], efforts: ['low', 'medium', 'high'] },
      { ...MODELS[1], efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] }]);
    vi.mocked(api.getMessages).mockImplementation(async (id, _signal, settings) => {
      settings?.(id === 'A' ? { model: 'luna', effort: 'xhigh' } : { model: 'peto', effort: 'low' });
      return [row(`Tin ${id}`)];
    });
    const select = async (id: string, model: string, effort: string) => {
      fireEvent.click(screen.getByRole('button', { name: id, exact: true }));
      await screen.findByText(`Tin ${id}`);
      expect(screen.getByRole('button', { name: `Model: ${model}, Mức suy nghĩ: ${effort}` })).toBeTruthy();
    };
    await openApp(); await select('A', '6 Luna', 'Rất cao'); await select('B', 'Peto', 'Thấp');
    act(() => history.back()); await screen.findByText('Tin A');
    expect(screen.getByRole('button', { name: 'Model: 6 Luna, Mức suy nghĩ: Rất cao' })).toBeTruthy();
    cleanup(); localStorage.clear(); await openApp(); await screen.findByText('Tin A');
    expect(screen.getByRole('button', { name: /Mức suy nghĩ: Rất cao/ })).toBeTruthy();
    expect(api.updateConversation).not.toHaveBeenCalled();
  });

  it('chọn khi chưa gửi lưu ngay đúng chat; gửi đợi thao tác lưu xong', async () => {
    signIn([{ ...MODELS[0], efforts: ['low', 'medium', 'high'] }, MODELS[1]]);
    vi.mocked(api.getMessages).mockImplementation(async (_id, _signal, settings) => { settings?.({ model: 'peto', effort: 'low' }); return [row('Lịch sử A')]; });
    const saved = deferred<void>(); vi.mocked(api.updateConversation).mockReturnValue(saved.promise);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => { handlers.onMeta?.('A', 'high'); handlers.onDone?.(); });
    await openApp(); fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await screen.findByText('Lịch sử A');
    fireEvent.click(screen.getByRole('button', { name: /Mức suy nghĩ: Thấp/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Mức suy nghĩ/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Cao', exact: true }));
    await waitFor(() => expect(api.updateConversation).toHaveBeenCalledWith('A', { model: 'peto', effort: 'high' }));
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Tiếp nhé' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    expect(api.sendMessage).not.toHaveBeenCalled();
    await act(async () => saved.resolve());
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0]).toMatchObject({ conversationId: 'A', model: 'peto', effort: 'high' });
  });
  it('Haiku có đủ năm effort, không có none; đổi từ Luna bỏ mức không hỗ trợ', async () => {
    localStorage.setItem('peto-model', 'luna');
    localStorage.setItem('peto-effort', 'none');
    signIn([
      MODELS[0],
      { ...MODELS[1], efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
      { key: 'haiku', label: 'Haiku 5.5', description: 'Nhanh, của Claude',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    ]);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp'));
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: /Model: 6 Luna/ }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Model' })).getByRole('menuitemradio', { name: /Haiku 5.5/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Model: Haiku 5.5, Mức suy nghĩ: Tự động' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Mức suy nghĩ/ }));
    const menu = screen.getByRole('menu', { name: 'Mức suy nghĩ' });
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(6);
    expect(within(menu).queryByRole('menuitemradio', { name: 'Không suy luận' })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Tối đa' }));
    expect(await send('chào')).toMatchObject({ model: 'haiku', effort: 'max' });
    expect(localStorage.getItem('peto-model')).toBe('haiku');
  });
  it('Luna có đầy đủ effort, đổi về Peto không gửi mức không hỗ trợ', async () => {
    localStorage.setItem('peto-model', 'luna');
    signIn([
      { ...MODELS[0], efforts: ['low', 'medium', 'high'] },
      { ...MODELS[1], efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
    ]);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp'));
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: /Mức suy nghĩ: Tự động/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Mức suy nghĩ/ }));
    const menu = screen.getByRole('menu', { name: 'Mức suy nghĩ' });
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(7);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Tối đa' }));
    expect((await send('chào')).effort).toBe('max');
    fireEvent.click(screen.getByRole('button', { name: /Model: 6 Luna/ }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Model' })).getByRole('menuitemradio', { name: /Peto.*Mặc định/ }));
    expect(screen.getByRole('button', { name: 'Model: Peto, Mức suy nghĩ: Tự động' })).toBeTruthy();
    vi.mocked(api.sendMessage).mockClear();
    expect((await send('tiếp')).effort).toBe('auto');
  });
  const MODELS: api.ModelOption[] = [
    { key: 'peto', label: 'Peto', description: 'Mặc định' },
    { key: 'luna', label: '6 Luna', description: 'Nhanh, của OpenAI' },
  ];
  const signIn = (models: api.ModelOption[], extra: Partial<api.AccountUser> = {}) =>
    vi.mocked(api.getAuthState).mockResolvedValue({ authenticated: true, login_configured: true,
      providers: { discord: true, google: true, github: true },
      user: { id: 'acc-111', provider: 'discord', username: 'demo', display_name: 'Demo', avatar_url: '', models, ...extra } });
  const send = async (text: string) => {
    fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    return vi.mocked(api.sendMessage).mock.calls[0][0];
  };

  it('nút "Peto · Tự động" ở hàng dưới ô nhập, đổi sang 6 Luna, nhớ lựa chọn và gửi kèm tin nhắn', async () => {
    signIn(MODELS);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp'));
    await openApp();
    // Như Claude (27/12/2026): một nút gộp model và mức suy nghĩ, bên phải hàng dưới ô nhắn.
    const trigger = screen.getByRole('button', { name: 'Model: Peto, Mức suy nghĩ: Tự động' });
    expect(trigger.closest('.composer-foot')).not.toBeNull();
    // Chat mới chưa có câu trả lời nào nên chưa có dòng nhắc Peto là AI.
    expect(screen.queryByRole('link', { name: 'Peto là AI và có thể trả lời sai.' })).toBeNull();
    expect(trigger.textContent).toBe('Peto · Tự động');
    expect(document.querySelector('.desktop-composer-settings, .desktop-model-settings')).toBeNull();
    fireEvent.click(trigger);
    await screen.findByRole('menu', { name: 'Model và mức suy nghĩ' });
    const menu = screen.getByRole('group', { name: 'Model' });
    expect(within(menu).getByRole('menuitemradio', { name: /Peto/ }).getAttribute('aria-checked')).toBe('true');
    // Gọn như Claude (25/11/2026): dòng "Mức suy nghĩ · Tự động ›" mở menu phụ; → mở và đặt con trỏ ở mức đang chọn, ← quay về.
    const row = screen.getByRole('menuitem', { name: /Mức suy nghĩ/ });
    expect(row.textContent).toBe('Mức suy nghĩTự động');
    expect(screen.queryByRole('menu', { name: 'Mức suy nghĩ' })).toBeNull();
    row.focus();
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    const auto = within(screen.getByRole('menu', { name: 'Mức suy nghĩ' })).getByRole('menuitemradio', { name: 'Tự động' });
    expect(auto.getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(auto));
    fireEvent.keyDown(auto, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Thấp');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.queryByRole('menu', { name: 'Mức suy nghĩ' })).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(screen.getByRole('menu', { name: 'Model và mức suy nghĩ' })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /6 Luna.*Nhanh, của OpenAI/ }));
    expect(screen.queryByRole('menu', { name: 'Model và mức suy nghĩ' })).toBeNull();
    expect(screen.getByRole('button', { name: /Model: 6 Luna/ })).toBeTruthy();
    expect(localStorage.getItem('peto-model')).toBe('luna');
    expect((await send('chào')).model).toBe('luna');
  });

  it('tài khoản chỉ có Peto thì không có nút, lựa chọn cũ không còn dùng được thì gửi bằng Peto', async () => {
    localStorage.setItem('peto-model', 'luna');
    signIn([MODELS[0]]);
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Giữ bản nháp'));
    await openApp();
    expect(screen.queryByRole('button', { name: /^Model:/ })).toBeNull();
    expect((await send('chào')).model).toBe('peto');
  });

});

it('Ctrl+K mở tìm hội thoại như Grok, nút tìm ghi phím tắt đó', async () => {
  await openApp();
  const search = screen.getByRole('button', { name: 'Tìm kiếm', exact: true });
  expect(search.getAttribute('aria-keyshortcuts')).toBe('Control+K');
  expect(search.querySelector('kbd')!.textContent).toBe('Ctrl+K');
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  expect(await screen.findByRole('combobox', { name: 'Tìm kiếm' })).toBeTruthy();
});

it('mở kết quả tìm là tới đúng tin nhắn khớp, kể cả khi cuộc đó đang mở', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{ id: 1, ...row('Câu hỏi đầu') }, { id: 2, role: 'assistant', content: 'Uống **cà phê** trước 4 giờ' }, { id: 3, ...row('Cảm ơn') }]);
  vi.mocked(searchApi.searchEverything).mockResolvedValue({ more: false, items: [
    { kind: 'chat', id: 'B', title: 'B', at: 1, place: '', conversation_id: 'B', message_id: 2, snippet: 'Uống cà phê trước 4 giờ' }] });
  await openApp();
  for (const again of [false, true]) {
    fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm', exact: true }));
    const box = screen.getByRole('combobox', { name: 'Tìm kiếm' });
    fireEvent.change(box, { target: { value: 'ca phe' } });
    await screen.findByText('cà phê', { selector: '.search-snippet mark' });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement?.getAttribute('data-message-id')).toBe('2'));
    expect(screen.queryByRole('dialog', { name: 'Tìm kiếm' })).toBeNull();
    expect(window.location.pathname).toBe('/chat/B');
    expect(api.getMessages).toHaveBeenCalledTimes(1);
    if (!again) (document.activeElement as HTMLElement).blur();
  }
});

it('"Hỏi Peto" đặt chữ vào ô nhắn của cuộc mới, giữ nháp đang có và không gửi', async () => {
  await openApp();
  fireEvent.change(screen.getByLabelText('Nhắn cho Peto'), { target: { value: 'Nháp cũ' } });
  fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
  await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
  fireEvent.click(screen.getByRole('button', { name: 'Tìm kiếm', exact: true }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Tìm kiếm' }), { target: { value: 'pha trà sữa' } });
  await waitFor(() => expect(searchApi.searchEverything).toHaveBeenLastCalledWith('all', 'pha trà sữa', 0, 20, expect.any(AbortSignal)));
  fireEvent.click(await screen.findByRole('option', { name: 'Hỏi Peto “pha trà sữa”' }));
  await waitFor(() => expect((screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement).value).toBe('Nháp cũ\npha trà sữa'));
  expect(window.location.pathname).toBe('/');
  expect(api.sendMessage).not.toHaveBeenCalled();
});

it('tìm nội dung lịch sử qua máy chủ, đổi tên và ghim', async () => {
  await openApp();
  fireEvent.click(screen.getByRole('button',{name:'Tìm kiếm',exact:true}));
  fireEvent.change(screen.getByRole('combobox', {name:'Tìm kiếm'}), {target:{value:'nội dung cũ'}});
  await waitFor(() => expect(searchApi.searchEverything).toHaveBeenLastCalledWith('all','nội dung cũ',0,20,expect.any(AbortSignal)));
  fireEvent.click(screen.getByRole('button',{name:'Đóng tìm kiếm'}));
  fireEvent.click(screen.getByLabelText('Tùy chọn A'));
  fireEvent.click(screen.getAllByRole('button',{name:'Đổi tên'})[0]);
  fireEvent.change(screen.getByRole('textbox',{name:'Đổi tên hội thoại'}),{target:{value:'Tên mới'}});
  fireEvent.click(screen.getByRole('button',{name:'Lưu',exact:true}));
  await waitFor(() => expect(api.updateConversation).toHaveBeenCalledWith('A',{title:'Tên mới'}));
  await waitFor(() => expect(screen.queryByRole('dialog',{name:'Đổi tên hội thoại'})).toBeNull());
  fireEvent.click(screen.getByLabelText('Tùy chọn A'));
  fireEvent.click(screen.getAllByRole('button',{name:'Ghim',exact:true})[0]);
  await waitFor(() => expect(api.updateConversation).toHaveBeenCalledWith('A',{pinned:true}));
});

it('sửa trực tiếp gửi ID lượt gốc, không xóa lịch sử và không có nút tạo lại', async () => {
  vi.mocked(api.getMessages).mockResolvedValue([{id:12,role:'user',content:'Câu cũ'}, {id:13,role:'assistant',content:'Đáp cũ'}]);
  await openApp();
  fireEvent.click(screen.getByRole('button',{name:'A',exact:true}));
  fireEvent.click(await screen.findByRole('button',{name:'Sửa tin nhắn',exact:true}));
  fireEvent.change(screen.getByRole('textbox',{name:'Sửa tin nhắn'}),{target:{value:'Câu mới'}});
  fireEvent.submit(screen.getByRole('textbox',{name:'Sửa tin nhắn'}).closest('form')!);
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(expect.objectContaining({message:'Câu mới',branchMessageId:12,conversationId:'A'}),expect.anything(),expect.anything()));
  expect(screen.queryByRole('button',{name:'Tạo lại',exact:true})).toBeNull();
  expect(api.deleteConversation).not.toHaveBeenCalled();
});

it('giữ phần sửa từ tab cũ qua tải lại mà không đè nháp soạn tin hoặc gửi lại', async () => {
  window.history.replaceState(null, '', '/chat/A');
  vi.mocked(api.getMessages)
    .mockResolvedValueOnce([{ id: 12, role: 'user', content: 'Câu cũ ở tab này' },
      { id: 13, role: 'assistant', content: '', status: 'incomplete', stopped: true }])
    .mockResolvedValue([{ id: 14, role: 'user', content: 'Câu mới từ tab kia' },
      { id: 15, role: 'assistant', content: 'Phản hồi mới', status: 'complete' }]);
  vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => {
    handlers.onError?.('Không tìm thấy tin nhắn', 404);
  });
  const app = render(<App />);
  await screen.findByText('Câu cũ ở tab này');
  fireEvent.change(screen.getByRole('textbox', { name: 'Nhắn cho Peto' }), { target: { value: 'Nháp soạn tin riêng' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sửa tin nhắn', exact: true }));
  const editor = screen.getByRole('textbox', { name: 'Sửa tin nhắn', exact: true });
  const rejected = 'Phần vừa sửa\nDòng thứ hai';
  fireEvent.change(editor, { target: { value: rejected } });
  fireEvent.submit(editor.closest('form')!);

  expect(await screen.findByRole('textbox', { name: 'Bản sửa chưa gửi' })).toHaveProperty('value', rejected);
  expect(screen.queryByText('Không tìm thấy tin nhắn')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới nhất' }));
  await screen.findByText('Câu mới từ tab kia');
  expect(screen.queryByText('Câu cũ ở tab này')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tải bản mới nhất' })).toBeNull();
  expect(window.location.pathname).toBe('/chat/A');
  expect(api.sendMessage).toHaveBeenCalledOnce();
  expect(screen.getByRole('textbox', { name: 'Bản sửa chưa gửi' })).toHaveProperty('value', rejected);
  expect(screen.getByRole('textbox', { name: 'Nhắn cho Peto' })).toHaveProperty('value', 'Nháp soạn tin riêng');

  app.unmount();
  render(<App />);
  await screen.findByText('Câu mới từ tab kia');
  expect(screen.getByRole('textbox', { name: 'Bản sửa chưa gửi' })).toHaveProperty('value', rejected);
  fireEvent.click(screen.getByRole('button', { name: 'Bỏ bản sửa' }));
  expect(screen.queryByRole('textbox', { name: 'Bản sửa chưa gửi' })).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Nhắn cho Peto' })).toHaveProperty('value', 'Nháp soạn tin riêng');
});

describe('khôi phục bản sửa khi luồng ngắt trước xác nhận', () => {
  const original: api.Message = { id: 12, role: 'user', content: 'Câu hỏi cũ trước khi sửa' };
  const edited = 'Bản sửa khi mất mạng\nGiữ nguyên dòng này';
  const stored: api.Message = { id: 14, role: 'user', content: edited };
  const response: api.Message = { id: 15, role: 'assistant', content: 'Đáp án của bản sửa', status: 'complete' };

  async function submitEdit() {
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa tin nhắn', exact: true }));
    const editor = screen.getByRole('textbox', { name: 'Sửa tin nhắn' });
    fireEvent.change(editor, { target: { value: edited } });
    fireEvent.submit(editor.closest('form')!);
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    return vi.mocked(api.sendMessage).mock.calls[0][0].requestId;
  }

  it('mất mạng trước khi lưu vẫn mở lại đúng chữ sau F5 và dùng lại mã lượt khi chủ động gửi', async () => {
    window.history.replaceState(null, '', '/chat/A');
    vi.mocked(api.getMessages).mockResolvedValue([original]);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Mất mạng'));
    vi.mocked(api.sendMessage).mockImplementationOnce(async (_payload, _handlers, signal) => {
      await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    const app = render(<App />);
    const composer = await screen.findByRole('textbox', { name: 'Nhắn cho Peto' });
    fireEvent.change(composer, { target: { value: 'Nháp soạn tin riêng' } });
    const requestId = await submitEdit();
    const key = draftKey({ ownerId: 'acc-111', conversationId: 'A', projectId: null });
    expect(JSON.parse(sessionStorage.getItem(key)!).edit_drafts).toEqual([{ messageId: 12, requestId, text: edited }]);
    act(() => window.dispatchEvent(new Event('offline')));
    expect(await screen.findByRole('textbox', { name: 'Bản sửa chưa gửi' })).toHaveProperty('value', edited);
    expect(api.getChatTurnReceipt).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new Event('online')));
    await screen.findByRole('button', { name: 'Mở lại bản sửa' });
    expect(api.sendMessage).toHaveBeenCalledOnce();

    app.unmount();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mở lại bản sửa' }));
    const editor = screen.getByRole('textbox', { name: 'Sửa tin nhắn' });
    expect(editor).toHaveProperty('value', edited);
    vi.mocked(api.sendMessage).mockImplementationOnce(async (_payload, handlers) => {
      vi.mocked(api.getMessages).mockResolvedValue([stored, response]);
      handlers.onMeta?.('A', 'low', stored);
      handlers.onDelta?.(response.content);
      handlers.onDone?.(response.id);
    });
    fireEvent.submit(editor.closest('form')!);
    await screen.findByText(response.content);
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      requestId, conversationId: 'A', branchMessageId: 12, message: edited,
    }), expect.anything(), expect.anything());
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ text: 'Nháp soạn tin riêng' });
  });

  it.each(['A', 'branch-id'])('đối chiếu đúng lượt đã lưu khi mất xác nhận (%s)', async destination => {
    window.history.replaceState(null, '', '/chat/A');
    vi.mocked(api.getMessages).mockResolvedValue([original]);
    vi.mocked(api.sendMessage).mockImplementationOnce(async () => {
      vi.mocked(api.getChatTurnReceipt).mockResolvedValue({
        state: 'saved', conversation_id: destination, message_id: 14, content: edited,
      });
      vi.mocked(api.getMessages).mockImplementation(async id => id === destination ? [stored, response] : [original]);
      throw new TypeError('Mất xác nhận');
    });
    render(<App />);
    const requestId = await submitEdit();
    await screen.findByText(response.content);
    expect(api.getChatTurnReceipt).toHaveBeenCalledWith(requestId, expect.any(AbortSignal));
    expect(api.sendMessage).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe(`/chat/${destination}`);
    expect(screen.queryByRole('textbox', { name: 'Bản sửa chưa gửi' })).toBeNull();
    expect(sessionStorage.getItem(draftKey({ ownerId: 'acc-111', conversationId: 'A', projectId: null }))).toBeNull();
  });
});

it('lỗi sau khi nhận tin có thể thử lại từ tin đã lưu', async () => {
  await openApp();
  vi.mocked(api.sendMessage).mockImplementationOnce(async (_payload, handlers) => {
    handlers.onMeta?.('A','low',{id:50,role:'user',content:'Chào'});
    handlers.onError?.('Dịch vụ tạm lỗi');
  });
  fireEvent.change(screen.getByRole('textbox',{name:'Nhắn cho Peto'}),{target:{value:'Chào'}});
  fireEvent.click(screen.getByRole('button',{name:'Gửi',exact:true}));
  const retry = await screen.findByRole('button',{name:'Thử lại',exact:true});
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(api.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({branchMessageId:50,message:'Chào',conversationId:'A'}),expect.anything(),expect.anything()));
});

describe('Grok UX integration — local model mocks only', () => {
  const choices = [{ conversation_id: 'A', message_id: 20 }, { conversation_id: 'B', message_id: 40 }];
  const original: api.Message[] = [{ id: 10, role: 'user', content: 'Cùng một câu hỏi' },
    { id: 20, role: 'assistant', content: 'Bản thứ nhất', status: 'complete', reply_variants: { index: 0, choices } }];
  const variant: api.Message[] = [{ id: 30, role: 'user', content: 'Cùng một câu hỏi' },
    { id: 40, role: 'assistant', content: 'Bản thứ hai', status: 'complete', reply_variants: { index: 1, choices } }];

  it('regenerate branches a completed turn; both versions navigate without extra model calls', async () => {
    vi.mocked(api.getMessages).mockImplementation(async id => id === 'A' ? original : variant);
    vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
      expect(payload).toMatchObject({ conversationId: 'A', branchMessageId: 10, message: 'Cùng một câu hỏi', model: 'peto' });
      handlers.onMeta?.('B', 'low', variant[0]); handlers.onDelta?.('Bản thứ hai'); handlers.onDone?.(40);
    });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo lại câu trả lời' }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    expect(await screen.findByText('2/2')).toBeTruthy();
    // ‹ › đổi câu trả lời tại chỗ (22/11/2026): khung tin nhắn không bị xóa trắng hay hiện "Đang mở hội thoại", ô câu
    // trả lời vẫn là cùng một phần tử, nút vừa bấm giữ focus, và địa chỉ được thay chứ không thêm lịch sử.
    const answer = screen.getByText('Bản thứ hai').closest('article');
    const historyLength = window.history.length;
    const previous = screen.getByRole('button', { name: 'Câu trả lời trước' });
    previous.focus();
    fireEvent.click(previous);
    expect(screen.queryByText('Đang mở hội thoại')).toBeNull();
    expect(screen.getByText('Bản thứ hai')).toBeTruthy();
    expect(await screen.findByText('Bản thứ nhất')).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
    expect(screen.getByText('Bản thứ nhất').closest('article')).toBe(answer);
    expect(answer?.getAttribute('data-message-id')).toBe('20');
    expect(window.history.length).toBe(historyLength);
    expect(screen.getByText('1/2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Câu trả lời sau' }));
    expect(await screen.findByText('Bản thứ hai')).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe('/chat/B'));
    expect(api.sendMessage).toHaveBeenCalledOnce();
    expect(api.deleteConversation).not.toHaveBeenCalled();
  });

  it('sửa tin nhắn xong thì ‹ › dưới tin đó quay lại được câu hỏi và câu trả lời cũ', async () => {
    const versions = [{ conversation_id: 'A', message_id: 10 }, { conversation_id: 'B', message_id: 30 }];
    const before: api.Message[] = [{ id: 10, role: 'user', content: 'Câu hỏi gốc' }, { id: 20, role: 'assistant', content: 'Trả lời gốc', status: 'complete' }];
    const after: api.Message[] = [{ id: 30, role: 'user', content: 'Câu hỏi đã sửa', question_variants: { index: 1, choices: versions } },
      { id: 40, role: 'assistant', content: 'Trả lời mới', status: 'complete' }];
    let edited = false;
    vi.mocked(api.getMessages).mockImplementation(async id => id === 'B' ? after
      : edited ? [{ ...before[0], question_variants: { index: 0, choices: versions } }, before[1]] : before);
    vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
      expect(payload).toMatchObject({ conversationId: 'A', branchMessageId: 10, message: 'Câu hỏi đã sửa' });
      edited = true;
      handlers.onMeta?.('B', 'low', { id: 30, role: 'user', content: 'Câu hỏi đã sửa' }); handlers.onDelta?.('Trả lời mới'); handlers.onDone?.(40);
    });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa tin nhắn' }));
    expect(screen.queryByRole('group', { name: 'Phiên bản tin nhắn' })).toBeNull();
    const box = screen.getByRole('textbox', { name: 'Sửa tin nhắn' });
    fireEvent.change(box, { target: { value: 'Câu hỏi đã sửa' } });
    fireEvent.submit(box.closest('form')!);
    const group = await screen.findByRole('group', { name: 'Phiên bản tin nhắn' });
    expect(group.textContent).toBe('2/2');
    expect(group.closest('article')?.dataset.role).toBe('user');
    expect(screen.queryByRole('group', { name: 'Phiên bản câu trả lời' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bản trước của tin nhắn' }));
    expect(await screen.findByText('Trả lời gốc')).toBeTruthy();
    expect(screen.getByText('Câu hỏi gốc')).toBeTruthy();
    await waitFor(() => expect(window.location.pathname).toBe('/chat/A'));
    fireEvent.click(screen.getByRole('button', { name: 'Bản sau của tin nhắn' }));
    expect(await screen.findByText('Trả lời mới')).toBeTruthy();
    expect(api.sendMessage).toHaveBeenCalledOnce();
  });

  it('preserves a scoped draft excerpt and sends it separately, then retains the stored quote after acceptance', async () => {
    sessionStorage.setItem(draftKey({ ownerId: 'acc-111', conversationId: 'A', projectId: null }), JSON.stringify({
      text: 'Giải thích thêm', quoted_source: { message_id: 20, text: 'Bản thứ nhất' },
    }));
    vi.mocked(api.getMessages).mockResolvedValue(original);
    vi.mocked(api.sendMessage).mockImplementation(async (payload, handlers) => {
      expect(payload).toMatchObject({ message: 'Giải thích thêm', conversationId: 'A', quotedSource: { message_id: 20, text: 'Bản thứ nhất' } });
      handlers.onMeta?.('A', 'low', { id: 50, role: 'user', content: payload.message, quoted_source: payload.quotedSource });
      handlers.onDelta?.('Giải thích tổng hợp'); handlers.onDone?.(60);
    });
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    const input = await screen.findByRole('textbox', { name: 'Nhắn cho Peto' });
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe('Giải thích thêm'));
    fireEvent.click(screen.getByRole('button', { name: 'Về tin nhắn được trích dẫn' }));
    expect(document.activeElement?.getAttribute('data-message-id')).toBe('20');
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
    expect(await screen.findByText('Giải thích tổng hợp')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gỡ đoạn trích' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Về tin nhắn được trích dẫn' }).closest('article')?.getAttribute('data-message-id')).toBe('50');
    expect(screen.getAllByRole('button', { name: 'Tạo lại câu trả lời' })).toHaveLength(2);
    expect(api.sendMessage).toHaveBeenCalledOnce();
  });

  it('accepts a legacy completed answer without status', async () => {
    vi.mocked(api.getMessages).mockResolvedValue(original.map(({ reply_variants: _, status: __, ...rest }) => rest));
    vi.mocked(api.sendMessage).mockImplementation(async (_payload, handlers) => handlers.onError?.('Mock refusal keeps original'));
    await openApp();
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo lại câu trả lời' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
    expect(vi.mocked(api.sendMessage).mock.calls[0][0]).toMatchObject({ branchMessageId: 10, conversationId: 'A' });
  });
});

describe('gửi tin lúc mất mạng (27/12/2026, theo Claude)', () => {
  let online = false;
  const input = () => screen.getByLabelText('Nhắn cho Peto') as HTMLTextAreaElement;
  const send = (text: string) => {
    fireEvent.change(input(), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi', exact: true }));
  };
  const cut = () => { online = false; act(() => { window.dispatchEvent(new Event('offline')); }); };
  const back = () => { online = true; act(() => { window.dispatchEvent(new Event('online')); }); };
  const answered: typeof api.sendMessage = async (payload, handlers) => {
    handlers.onMeta?.('A', 'low', { id: 10, role: 'user', content: payload.message });
    handlers.onDelta?.('Trời nắng');
    handlers.onDone?.(11);
  };
  const HELD = 'Mất kết nối. Tin sẽ gửi khi có mạng lại.';
  const bubbles = (text: string) => screen.queryAllByText(text).filter(node => node.closest('.bubble.user')).length;

  beforeEach(() => {
    online = true;
    // Chỉ lời dò "có mạng chưa" đi qua fetch thật ở đây; các API khác đã giả lập.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return new Response('{}', { status: 200 });
    });
  });
  afterEach(() => { vi.mocked(globalThis.fetch).mockRestore(); });

  it('bấm gửi lúc đang mất mạng: giữ tin, ô nhắn trống để gõ tiếp, có mạng thì gửi đúng một lần', async () => {
    vi.mocked(api.sendMessage).mockImplementation(answered);
    await openApp();
    cut();
    await screen.findByText('Mất kết nối. Bạn kiểm tra lại mạng nhé.');
    send('Mai có mưa không?');
    await screen.findByText(HELD);
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(bubbles('Mai có mưa không?')).toBe(1);
    expect(input().value).toBe('');
    fireEvent.change(input(), { target: { value: 'Câu sau' } });
    back();
    await screen.findByText('Trời nắng');
    expect(api.sendMessage).toHaveBeenCalledOnce();
    // Chưa gửi lần nào thì không cần hỏi máy chủ.
    expect(api.getChatTurnReceipt).not.toHaveBeenCalled();
    expect(bubbles('Mai có mưa không?')).toBe(1);
    expect(input().value).toBe('Câu sau');
    expect(screen.queryByText(HELD)).toBeNull();
  });

  it('rớt mạng ngay lúc gửi: hỏi máy chủ trước, chưa tới thì gửi lại cùng mã lượt', async () => {
    vi.mocked(api.sendMessage).mockImplementationOnce(async () => { online = false; throw new TypeError('Failed to fetch'); })
      .mockImplementation(answered);
    await openApp();
    send('Chào');
    await screen.findByText(HELD);
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    back();
    await screen.findByText('Trời nắng', undefined, { timeout: 4000 });
    const [first, second] = vi.mocked(api.sendMessage).mock.calls.map(call => call[0].requestId);
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(second).toBe(first);
    expect(api.getChatTurnReceipt).toHaveBeenCalledWith(first, expect.any(AbortSignal));
  });

  it('tin đã tới máy chủ rồi mới rớt mạng thì không gửi lại, chỉ đọc câu trả lời', async () => {
    vi.mocked(api.sendMessage).mockImplementationOnce(async () => { online = false; throw new TypeError('Failed to fetch'); });
    vi.mocked(api.getChatTurnReceipt).mockResolvedValue({ state: 'saved', conversation_id: 'A', message_id: 10, content: 'Chào' });
    vi.mocked(api.getMessages).mockResolvedValue([{ id: 10, role: 'user', content: 'Chào', turn_state: 'complete' },
      { id: 11, role: 'assistant', content: 'Chào bạn nha', status: 'complete', reply_to: 10 }]);
    await openApp();
    send('Chào');
    await screen.findByText(HELD);
    back();
    await screen.findByText('Chào bạn nha', undefined, { timeout: 4000 });
    expect(api.sendMessage).toHaveBeenCalledOnce();
    expect(bubbles('Chào')).toBe(1);
    expect(input().value).toBe('');
    expect(window.location.pathname).toBe('/chat/A');
  });

  it('bấm Dừng lúc chờ mạng: tin về lại ô nhắn trước phần gõ thêm và không tự gửi nữa', async () => {
    vi.mocked(api.sendMessage).mockImplementation(answered);
    await openApp();
    cut();
    send('Tin chờ');
    await screen.findByText(HELD);
    fireEvent.change(input(), { target: { value: 'Gõ thêm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dừng', exact: true }));
    await screen.findByText('Đã dừng gửi. Tin vẫn còn trong ô nhắn.');
    expect(input().value).toBe('Tin chờ\nGõ thêm');
    expect(bubbles('Tin chờ')).toBe(0);
    back();
    await waitFor(() => expect(screen.queryByText(/^Mất kết nối/)).toBeNull());
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.stopChat).not.toHaveBeenCalled();
  });

  it('mở hội thoại hỏng vì mất mạng thì chỉ báo một lần, có mạng lại tự mở', async () => {
    await openApp();
    cut();
    vi.mocked(api.getMessages).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([row('Nội dung A')]);
    fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
    await screen.findByText('Chưa mở được cuộc trò chuyện này.');
    expect(document.querySelector('.chat-error')).toBeNull();
    back();
    await screen.findByText('Nội dung A');
  });

  it('danh sách bên trái cũng tải hỏng thì câu giữa trang vẫn nói về cuộc trò chuyện, không báo thêm', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      await openApp();
      vi.mocked(api.getMessages).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([row('Nội dung A')]);
      vi.mocked(api.listConversations).mockRejectedValue(new TypeError('Failed to fetch'));
      cut();
      fireEvent.click(screen.getByRole('button', { name: 'A', exact: true }));
      await screen.findByText('Chưa mở được cuộc trò chuyện này.');
      const list = vi.mocked(api.listConversations);
      list.mockClear();
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(screen.queryByText(/danh sách hội thoại/)).toBeNull();
      list.mockResolvedValue({ conversations: [{ id: 'A', title: 'A', updated_at: 1 }], total: 1 } as never);
      online.mockReturnValue(true);
      back();
      await screen.findByText('Nội dung A');
      expect(list).toHaveBeenCalled();
    } finally { online.mockRestore(); }
  });

  it('có mạng mà gửi mãi không được thì thôi thử, báo lỗi và trả tin về ô nhắn', async () => {
    vi.mocked(api.sendMessage).mockRejectedValue(new TypeError('Failed to fetch'));
    await openApp();
    send('Tin kẹt');
    await screen.findByText('Chưa gửi được tin. Bạn thử lại nhé.', undefined, { timeout: 12000 });
    expect(vi.mocked(api.sendMessage).mock.calls.length).toBeLessThanOrEqual(5);
    expect(input().value).toBe('Tin kẹt');
    expect(screen.getByRole('button', { name: 'Thử lại', exact: true })).toBeTruthy();
  }, 20000);
});
