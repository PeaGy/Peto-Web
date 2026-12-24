import { useCallback, useEffect, useRef, useState } from "react";
import { UnauthorizedError, listAgentDevices, revokeAgentDevice, revokeAllAgentDevices, type AgentDevice } from "../../shared/api/api";
import { dayLabel, dayTimeLabel } from "./settingsDates";
import { LoadFailed, LoadingNote, PendingRows, SettingsGroup } from "./settingsUi";

/**
 * Cài đặt → Tài khoản → "Máy chạy Peto Agent": các máy đã đăng nhập Peto Agent (ứng dụng và lệnh peto). Mỗi máy một hàng
 * với lần dùng gần nhất và ngày nối, vì nhiều máy có thể trùng tên (24/12/2026; trước đó là một bảng). Ngắt một máy hay
 * mọi máy đều phải bấm hai lần.
 */
export default function AgentDevices({ open, onUnauthorized }: { open: boolean; onUnauthorized: () => void }) {
  const [devices, setDevices] = useState<AgentDevice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  /** Nút đang chờ bấm lần hai: mã một máy, hay "all". */
  const [confirm, setConfirm] = useState<string | null>(null);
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
    setConfirm(null);
    void load();
    return () => {
      loadVersion.current += 1;
    };
  }, [open, load]);

  async function revoke(target: string) {
    setBusy(target);
    setError(null);
    try {
      if (target === "all") await revokeAllAgentDevices();
      else await revokeAgentDevice(target);
      setDevices((prev) => target === "all" ? [] : prev && prev.filter((device) => device.id !== target));
      setConfirm(null);
    } catch (err) {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setError(err instanceof Error ? err.message : "Chưa ngắt kết nối được. Thử lại nhé.");
    } finally {
      setBusy(null);
    }
  }

  /** Nút bấm hai lần; rời khỏi nút thì thôi chờ. */
  function revokeButton(target: string, text: string, again: string, name?: string) {
    const asking = confirm === target;
    return <button type="button" className={`settings-button ${asking ? "danger" : "quiet"}`} disabled={busy !== null}
      aria-label={name && `${asking ? again : text} ${name}`} onBlur={() => setConfirm(null)}
      onClick={() => asking ? void revoke(target) : setConfirm(target)}>
      {busy === target ? "Đang ngắt…" : asking ? again : text}
    </button>;
  }

  const now = Date.now() / 1000;
  const newest = devices && devices.length > 1
    ? devices.reduce((best, device) => device.last_used_at > best.last_used_at ? device : best).id : null;
  return (
    <SettingsGroup title="Máy chạy Peto Agent" className="agent-devices"
      action={devices && devices.length > 1 ? revokeButton("all", "Ngắt mọi máy", "Bấm lần nữa để ngắt mọi máy") : null}>
      <LoadingNote on={!devices && !failed} label="Đang tải danh sách máy" />
      {failed ? <LoadFailed text="Chưa tải được danh sách máy." onRetry={() => void load()} />
        : !devices ? <PendingRows rows={2} />
        : devices.length === 0 ? <p className="settings-note">
          Chưa có máy nào. Tải ứng dụng ở <a href="/download/">trang tải Peto Agent</a>, hoặc chạy <code>peto login</code> trong
          cửa sổ dòng lệnh.
        </p> : <ul className="settings-list" aria-label="Máy chạy Peto Agent">
          {devices.map((device) => <li key={device.id} className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">{device.name}
                {device.id === newest && <span className="settings-tag">Dùng gần nhất</span>}</span>
              <p className="settings-row-desc">{dayTimeLabel(device.last_used_at, now)} · nối từ {dayLabel(device.created_at, now).toLowerCase()}</p>
            </div>
            <div className="settings-row-control">{revokeButton(device.id, "Ngắt", "Bấm lần nữa để ngắt", device.name)}</div>
          </li>)}
        </ul>}
      {error && <p className="voice-error" role="alert">{error}</p>}
    </SettingsGroup>
  );
}
