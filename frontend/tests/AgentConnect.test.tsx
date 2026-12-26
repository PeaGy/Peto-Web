import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AgentConnectScreen from '../src/app/AgentConnectScreen';
import { forgetAgentCode, takeAgentCode } from '../src/app/agentCode';
import * as api from '../src/shared/api/api';

vi.mock('../src/shared/api/api', async (original) => ({
  ...await original<typeof import('../src/shared/api/api')>(),
  getAgentDevice: vi.fn(), answerAgentDevice: vi.fn(),
}));

const requested_at = new Date(2026, 11, 26, 15, 42).getTime() / 1000;
const pending: api.AgentDevicePending = { user_code: 'KXMT-4P2Q', name: 'DESKTOP-BINH', requested_at, expires_in: 500 };
const user = { display_name: 'Người Thử', provider: 'google' } as api.AccountUser;

function open(props: Partial<Parameters<typeof AgentConnectScreen>[0]> = {}) {
  const calls = { onClose: vi.fn(), onUnauthorized: vi.fn(), onSwitchAccount: vi.fn().mockResolvedValue(undefined) };
  render(<AgentConnectScreen code="KXMT-4P2Q" user={user} {...calls} {...props} />);
  return calls;
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => vi.unstubAllGlobals());

it('lấy mã từ liên kết, xóa khỏi thanh địa chỉ và giữ qua lúc đăng nhập chuyển hướng', () => {
  window.history.replaceState(null, '', '/?agent_code=kxmt-4p2q&x=1#imagine');
  expect(takeAgentCode()).toBe('KXMT-4P2Q');
  expect(window.location.search).toBe('?x=1');
  expect(window.location.hash).toBe('#imagine');
  // Trang tải lại sau khi đăng nhập Discord: URL không còn mã nhưng vẫn nhớ.
  window.history.replaceState(null, '', '/');
  expect(takeAgentCode()).toBe('KXMT-4P2Q');
  forgetAgentCode();
  expect(takeAgentCode()).toBeNull();
  window.history.replaceState(null, '', '/?agent_code=<script>');
  expect(takeAgentCode()).toBeNull();
});

it('hỏi cho phép: thấy tài khoản, tên máy, giờ yêu cầu và mã', async () => {
  vi.mocked(api.getAgentDevice).mockResolvedValue(pending);
  open();
  expect(await screen.findByRole('dialog', { name: 'Cho Peto Agent dùng tài khoản này?' })).toBeTruthy();
  expect(screen.getByText('Người Thử')).toBeTruthy();
  expect(screen.getByText('DESKTOP-BINH')).toBeTruthy();
  expect(screen.getByText('Yêu cầu lúc 15:42 · mã KXMT-4P2Q')).toBeTruthy();
  expect(screen.getByText(/Chỉ cho phép nếu chính bạn/)).toBeTruthy();
});

it('cho phép xong thì bảo quay lại Peto Agent, quên mã, và có nút mở app trên Windows', async () => {
  vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
  sessionStorage.setItem('peto-agent-code', 'KXMT-4P2Q');
  vi.mocked(api.getAgentDevice).mockResolvedValue(pending);
  vi.mocked(api.answerAgentDevice).mockResolvedValue(true);
  const { onClose } = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Cho phép' }));
  expect(await screen.findByRole('dialog', { name: 'Đã kết nối Peto Agent' })).toBeTruthy();
  expect(api.answerAgentDevice).toHaveBeenCalledWith('KXMT-4P2Q', true);
  expect(sessionStorage.getItem('peto-agent-code')).toBeNull();
  expect(screen.getByRole('link', { name: 'Mở Peto Agent' }).getAttribute('href')).toBe('dsh://open');
  fireEvent.click(screen.getByRole('button', { name: 'Về Peto Web' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('không có nút mở app khi duyệt trên điện thoại', async () => {
  vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile' });
  vi.mocked(api.getAgentDevice).mockResolvedValue(pending);
  vi.mocked(api.answerAgentDevice).mockResolvedValue(true);
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Cho phép' }));
  await screen.findByRole('dialog', { name: 'Đã kết nối Peto Agent' });
  expect(screen.queryByRole('link', { name: 'Mở Peto Agent' })).toBeNull();
});

it('từ chối thì báo máy đó không vào được', async () => {
  vi.mocked(api.getAgentDevice).mockResolvedValue(pending);
  vi.mocked(api.answerAgentDevice).mockResolvedValue(true);
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Từ chối' }));
  expect(await screen.findByRole('dialog', { name: 'Đã từ chối kết nối' })).toBeTruthy();
  expect(api.answerAgentDevice).toHaveBeenCalledWith('KXMT-4P2Q', false);
});

it('yêu cầu hết hạn, lúc mở trang hay lúc bấm Cho phép, đều không báo là đã kết nối', async () => {
  vi.mocked(api.getAgentDevice).mockResolvedValueOnce(null).mockResolvedValue(pending);
  vi.mocked(api.answerAgentDevice).mockResolvedValue(false);
  open();
  expect(await screen.findByRole('dialog', { name: 'Yêu cầu này đã hết hạn' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cho phép' })).toBeNull();
  cleanup();
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Cho phép' }));
  expect(await screen.findByRole('dialog', { name: 'Yêu cầu này đã hết hạn' })).toBeTruthy();
});

it('mất mạng thì thử lại được, và gửi hỏng thì vẫn ở màn hỏi', async () => {
  vi.mocked(api.getAgentDevice).mockRejectedValueOnce(new Error('Mất mạng rồi.')).mockResolvedValue(pending);
  vi.mocked(api.answerAgentDevice).mockRejectedValue(new Error('Chưa gửi được.'));
  open();
  expect((await screen.findByRole('alert')).textContent).toBe('Mất mạng rồi.');
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cho phép' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Chưa gửi được.');
  expect(screen.getByRole('button', { name: 'Cho phép' })).toBeTruthy();
});

it('đổi tài khoản thì đăng xuất nhưng giữ mã; hết phiên thì báo cho app', async () => {
  sessionStorage.setItem('peto-agent-code', 'KXMT-4P2Q');
  vi.mocked(api.getAgentDevice).mockResolvedValue(pending);
  const { onSwitchAccount } = open();
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi tài khoản' }));
  expect(onSwitchAccount).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('peto-agent-code')).toBe('KXMT-4P2Q');
  vi.mocked(api.getAgentDevice).mockRejectedValue(new api.UnauthorizedError());
  const { onUnauthorized } = open();
  await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
});
