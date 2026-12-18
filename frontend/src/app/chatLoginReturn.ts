import { chatId, chatRoute, VIEW_PATHS } from './routes';

const KEY = 'peto-chat-login-return';

/** Chỉ nhớ chat khi người dùng bắt đầu đăng nhập; không lưu tin nhắn hay thông tin xác thực. */
export function rememberChatLogin() {
  const id = chatId(window.location.pathname);
  if (!id) return;
  try { sessionStorage.setItem(KEY, chatRoute(id) + window.location.search); } catch { /* Vẫn đăng nhập được khi bộ nhớ bị chặn. */ }
}

/** Máy chủ chuyển người chưa đăng nhập từ /companion/ về "/?tiep=companion" (``backend/core/airi_static.py``): nhớ để quay
 * lại Companion sau khi đăng nhập. Trả về true khi URL có tham số đó, để nơi gọi bỏ nó khỏi thanh địa chỉ. */
export function rememberCompanionLogin(): boolean {
  if (window.location.pathname !== '/' || new URLSearchParams(window.location.search).get('tiep') !== 'companion') return false;
  try { sessionStorage.setItem(KEY, VIEW_PATHS.companion); } catch { /* Đăng nhập xong thì về Chat. */ }
  return true;
}

/** Chủ động đăng xuất: chat của tài khoản cũ không còn là đích quay về của lần đăng nhập sau. */
export function forgetChatLogin() {
  try { sessionStorage.removeItem(KEY); } catch { /* Bộ nhớ bị chặn thì cũng chẳng có gì để xóa. */ }
}

/** Đọc một lần sau đăng nhập; chỉ chấp nhận URL chat cùng nguồn gốc, hoặc đúng trang Companion. */
export function takeChatLogin(): string | null {
  try {
    const saved = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!saved) return null;
    if (saved === VIEW_PATHS.companion) return saved;
    const url = new URL(saved, window.location.origin);
    const id = chatId(url.pathname);
    return url.origin === window.location.origin && id ? chatRoute(id) + url.search : null;
  } catch { return null; }
}
