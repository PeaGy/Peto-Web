import { beforeEach, expect, it } from 'vitest';
import { rememberChatLogin, rememberCompanionLogin, takeChatLogin } from '../src/app/chatLoginReturn';

beforeEach(() => { sessionStorage.clear(); history.replaceState(null, '', '/'); });

it('chỉ lưu URL chat và chỉ dùng một lần sau đăng nhập', () => {
  history.replaceState(null, '', '/chat/A?source=bookmark');
  rememberChatLogin();
  history.replaceState(null, '', '/');
  expect(takeChatLogin()).toBe('/chat/A?source=bookmark');
  expect(takeChatLogin()).toBeNull();
  history.replaceState(null, '', '/imagine');
  rememberChatLogin();
  expect(takeChatLogin()).toBeNull();
});

it('quay lại Companion một lần khi máy chủ chuyển về từ /companion/', () => {
  history.replaceState(null, '', '/?tiep=companion');
  expect(rememberCompanionLogin()).toBe(true);
  history.replaceState(null, '', '/');
  rememberChatLogin(); // Bấm nút đăng nhập ở trang chủ không được xóa đích này.
  expect(takeChatLogin()).toBe('/companion');
  expect(takeChatLogin()).toBeNull();
});

it.each(['/', '/?tiep=https://example.com', '/chat/A?tiep=companion'])('không nhớ Companion từ %s', url => {
  history.replaceState(null, '', url);
  expect(rememberCompanionLogin()).toBe(false);
  expect(takeChatLogin()).toBeNull();
});

it.each(['/companion/', '/companion/../api/auth/me', '//example.com/companion/', 'https://example.com/companion/', 'https://example.com/chat/A', '//example.com/chat/A', '/api/auth/me', '/chat/A/extra'])('không chuyển tới URL ngoài phạm vi: %s', path => {
  sessionStorage.setItem('peto-chat-login-return', path);
  expect(takeChatLogin()).toBeNull();
  expect(sessionStorage.getItem('peto-chat-login-return')).toBeNull();
});
