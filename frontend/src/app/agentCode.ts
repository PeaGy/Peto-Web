const CODE_KEY = 'peto-agent-code';
const CODE_PATTERN = /^[A-Z2-9]{4}-?[A-Z2-9]{4}$/i;

/**
 * Lấy mã kết nối Peto Agent từ liên kết `?agent_code=` rồi xóa khỏi thanh địa chỉ.
 *
 * Mã được giữ trong sessionStorage vì đăng nhập Discord/Google chuyển hướng đi rồi quay về, làm mất tham số trên URL.
 */
export function takeAgentCode(): string | null {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('agent_code');
    if (fromUrl !== null) {
      url.searchParams.delete('agent_code');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      if (CODE_PATTERN.test(fromUrl.trim())) sessionStorage.setItem(CODE_KEY, fromUrl.trim().toUpperCase());
    }
    return sessionStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
}

export function forgetAgentCode(): void {
  try {
    sessionStorage.removeItem(CODE_KEY);
  } catch {
    // Không xóa được thì lần tải trang sau chỉ báo yêu cầu đã hết hạn.
  }
}
