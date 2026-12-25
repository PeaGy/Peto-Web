import type { AuthProvider } from '../shared/api/api';

/**
 * Nhãn "Đã dùng lần trước" ở trang đăng nhập (25/12/2026): trình duyệt này nhớ lối đăng nhập gần nhất. Chỉ lưu tên lối
 * (google, discord, github, email), không lưu tên hay địa chỉ email, và giữ qua lúc đăng xuất vì đó là lúc cần tới nó.
 */
const LAST = 'peto-last-login';
const STARTED = 'peto-login-started';
const METHODS: readonly string[] = ['google', 'discord', 'github', 'email'];

const known = (value: string | null | undefined): AuthProvider | null =>
  value && METHODS.includes(value) ? value as AuthProvider : null;

export function lastLogin(): AuthProvider | null {
  try { return known(localStorage.getItem(LAST)); } catch { return null; }
}

/** Vừa bấm một lối đăng nhập; chỉ thành "lần trước" khi đăng nhập xong. */
export function loginStarted(method: AuthProvider) {
  try { sessionStorage.setItem(STARTED, method); } catch { /* Bộ nhớ bị chặn thì chỉ mất cái nhãn. */ }
}

/** Đã ở trong app. `provider` là lối gần nhất máy chủ biết, dùng khi trình duyệt này chưa nhớ gì. */
export function loginFinished(provider: AuthProvider) {
  try {
    const started = known(sessionStorage.getItem(STARTED));
    sessionStorage.removeItem(STARTED);
    if (started) localStorage.setItem(LAST, started);
    else if (!known(localStorage.getItem(LAST))) localStorage.setItem(LAST, provider);
  } catch { /* Như trên. */ }
}
