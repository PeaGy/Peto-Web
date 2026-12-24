import { SETTINGS_SECTIONS, type SettingsSection } from "./SettingsDialog";

const LINK_KEY = "peto-settings-link";

// Mã mục cũ vẫn mở đúng chỗ: ứng dụng Peto Agent cũ mở `?settings=agent` (gộp vào Tài khoản ngày 11/12/2026); Hồ sơ thành
// Cá nhân hóa, Kết nối vào Dữ liệu và kết nối ngày 24/12/2026.
const MOVED: Record<string, SettingsSection> = { agent: "tai-khoan", "ho-so": "ca-nhan-hoa", "ket-noi": "du-lieu" };

function section(value: string | null): SettingsSection | null {
  const wanted = value !== null && Object.hasOwn(MOVED, value) ? MOVED[value] : value;
  return SETTINGS_SECTIONS.find((item) => item.id === wanted)?.id ?? null;
}

/**
 * Mục Cài đặt mà liên kết `?settings=<mục>` muốn mở, rồi xóa tham số khỏi thanh địa chỉ. Peto Agent bản desktop mở
 * `?settings=agent` từ nút "Manage on Peto Web" để người dùng tới thẳng danh sách thiết bị (nay nằm trong mục Tài
 * khoản); bản có thẻ mức dùng mở `?settings=muc-dung`.
 *
 * Mục được giữ trong sessionStorage vì đăng nhập Discord/Google/GitHub chuyển hướng đi rồi quay về, làm mất tham số.
 */
export function takeSettingsLink(): SettingsSection | null {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("settings");
    if (fromUrl !== null) {
      url.searchParams.delete("settings");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      const wanted = section(fromUrl);
      if (wanted) sessionStorage.setItem(LINK_KEY, wanted);
    }
    return section(sessionStorage.getItem(LINK_KEY));
  } catch {
    return null;
  }
}

export function forgetSettingsLink(): void {
  try {
    sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Không xóa được thì lần tải trang sau trong cùng tab lại mở mục đó một lần nữa.
  }
}
