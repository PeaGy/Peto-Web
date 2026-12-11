import { useCallback, useEffect, useId, useRef, useState } from "react";
import { UnauthorizedError, listAgentDevices, revokeAgentDevice, revokeAllAgentDevices, type AgentDevice } from "../../shared/api/api";
import { SettingsIcon } from "./settingsUi";

/**
 * "11/12, 11:11", thêm năm khi khác năm nay; theo giờ của trình duyệt. Thời điểm máy chủ trả về tính bằng giây.
 */
export function deviceTime(seconds: number, now = Date.now() / 1000): string {
  const at = new Date(seconds * 1000);
  const year = at.getFullYear() === new Date(now * 1000).getFullYear() ? "" : `/${at.getFullYear()}`;
  const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return `${at.getDate()}/${at.getMonth() + 1}${year}, ${clock}`;
}

/** Nút ⋯ của một máy và trình đơn chỉ có "Ngắt kết nối", như bảng "Where you're logged in" của Claude. */
function DeviceMenu({ device, busy, onRevoke }: { device: AgentDevice; busy: boolean; onRevoke: () => void }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) item.current?.focus(); }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return <div className="agent-device-menu" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="agent-device-more" aria-label={`Tùy chọn cho ${device.name}`}
      aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} disabled={busy}
      onClick={() => setOpen((value) => !value)}>
      <SettingsIcon name="more" size={18} />
    </button>
    {open && <div id={menuId} role="menu" aria-label={device.name} className="agent-device-options popup-menu" onKeyDown={(event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
      <button ref={item} type="button" role="menuitem" className="danger" onClick={() => { setOpen(false); onRevoke(); }}>
        <SettingsIcon name="logout" />Ngắt kết nối
      </button>
    </div>}
  </div>;
}

/**
 * Cài đặt → Tài khoản → "Máy chạy Peto Agent" (chủ web chọn ngày 11/12/2026, theo bảng "Where you're logged in" của
 * Claude): các máy đã đăng nhập Peto Agent (ứng dụng và lệnh peto), ngắt từng máy bằng nút ⋯ hoặc ngắt mọi máy. Trước
 * đó là mục Cài đặt → Peto Agent riêng, kèm số bước trong ngày; số bước đã bỏ, mức dùng nằm ở mục Mức dùng.
 */
export default function AgentDevices({ open, onUnauthorized }: { open: boolean; onUnauthorized: () => void }) {
  const [devices, setDevices] = useState<AgentDevice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setFailed(false);
    try {
      const next = await listAgentDevices();
      if (version === loadVersion.current) setDevices(next.devices);
    } catch (err) {
      if (version !== loadVersion.current) return;
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setFailed(true);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmAll(false);
    void load();
    return () => {
      loadVersion.current += 1;
    };
  }, [open, load]);

  async function revoke(deviceId: string | null) {
    setBusy(deviceId ?? "all");
    setError(null);
    try {
      if (deviceId === null) await revokeAllAgentDevices();
      else await revokeAgentDevice(deviceId);
      setDevices((prev) => deviceId === null ? [] : prev && prev.filter((device) => device.id !== deviceId));
      setConfirmAll(false);
    } catch (err) {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setError(err instanceof Error ? err.message : "Chưa ngắt kết nối được. Thử lại nhé.");
    } finally {
      setBusy(null);
    }
  }

  const now = Date.now() / 1000;
  return <section className="settings-group agent-devices-group" aria-labelledby="agent-devices-title">
    <div className="agent-devices-head">
      <div>
        <h3 id="agent-devices-title" className="settings-group-title">Máy chạy Peto Agent</h3>
        <p className="settings-note">Ứng dụng Peto Agent và lệnh peto đã đăng nhập bằng tài khoản này.</p>
      </div>
      {devices && devices.length > 1 && <button type="button" className={`settings-button${confirmAll ? " danger" : ""}`}
        disabled={busy !== null} onClick={() => confirmAll ? void revoke(null) : setConfirmAll(true)}>
        {busy === "all" ? "Đang ngắt…" : confirmAll ? "Bấm lần nữa để ngắt mọi máy" : "Ngắt mọi máy"}
      </button>}
    </div>
    {failed ? <div className="voice-row">
      <p className="settings-hint" role="alert">Chưa tải được danh sách máy.</p>
      <button type="button" className="settings-button" onClick={() => void load()}>Thử lại</button>
    </div> : !devices ? <p className="settings-note" role="status">Đang tải danh sách máy…</p>
      : devices.length === 0 ? <p className="settings-note agent-empty">
        Chưa có máy nào. Tải ứng dụng ở <a href="/download/">trang tải Peto Agent</a>, hoặc chạy <code>peto login</code> trong
        cửa sổ dòng lệnh.
      </p> : <div className="agent-devices-wrap"><table className="agent-devices">
        <thead><tr>
          <th scope="col">Máy</th>
          <th scope="col" className="agent-devices-since">Kết nối lúc</th>
          <th scope="col">Dùng lần cuối</th>
          <th scope="col"><span className="sr-only">Thao tác</span></th>
        </tr></thead>
        <tbody>
          {devices.map((device) => <tr key={device.id}>
            <th scope="row">{device.name}</th>
            <td className="agent-devices-since">{deviceTime(device.created_at, now)}</td>
            <td>{deviceTime(device.last_used_at, now)}</td>
            <td><DeviceMenu device={device} busy={busy !== null} onRevoke={() => void revoke(device.id)} /></td>
          </tr>)}
        </tbody>
      </table></div>}
    {error && <p className="voice-error" role="alert">{error}</p>}
  </section>;
}
