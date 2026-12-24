import { useCallback, useEffect, useRef, useState } from "react";
import { UnauthorizedError, applyUsageReset, getUsage, type WeeklyUsage } from "../../shared/api/api";
import { LoadFailed, LoadingNote, Pending, SettingsGroup, SettingsRow } from "./settingsUi";
import {
  DAY, WEEK, clockLabel, durationLabel, level, pace, percentLabel, resetLabel, statusLine,
} from "./usageView";
import "./usage.css";

export { percentLabel, resetLabel } from "./usageView";

function UsageRow({ title, detail, percent, tick, caption, waiting }: {
  title: string; detail: string; percent: number; tick: number | null; caption: string | null; waiting: boolean;
}) {
  return (
    <div className="usage-row">
      <div className="usage-row-head"><span className="settings-row-label">{title}</span>
        <span className="usage-row-percent"><Pending on={waiting}>{percentLabel(percent)}</Pending></span></div>
      <div className="usage-track" {...(waiting ? { "aria-hidden": true } : { role: "img", "aria-label": `${title}: đã dùng ${percentLabel(percent)}` })}>
        {!waiting && <span className={`usage-track-fill ${level(percent)}`} style={{ width: `${Math.min(100, percent)}%` }} />}
        {!waiting && tick !== null && <span className="usage-track-tick" style={{ left: `${tick}%` }} aria-hidden="true" />}
      </div>
      <div className="usage-row-foot"><Pending on={waiting}>{detail}</Pending>{caption && <span>{caption}</span>}</div>
    </div>
  );
}

/** Dài bằng câu nhận xét thường gặp nhất, để trên điện thoại chỗ giữ sẵn cũng xuống đúng hai dòng. */
const WAITING_STATUS = "Đúng nhịp. Bạn sẽ tới lúc đặt lại vào thứ sáu 25/12 mà vẫn còn dư.";

/** Tên các phần như máy chủ trả (`features/usage/api.py`), để vẽ sẵn hàng trong lúc chờ số. */
const GROUPS: WeeklyUsage["groups"] = [
  { key: "chat", label: "Trò chuyện", percent: 0 }, { key: "agent", label: "Peto Agent", percent: 0 },
  { key: "companion", label: "Companion", percent: 0 }, { key: "imagine", label: "Tạo ảnh", percent: 0 },
];

/**
 * Cài đặt → Mức dùng, mẫu "Hai thanh" (chủ web chọn ngày 10/12/2026, theo trang Usage của Claude): thanh Phiên hiện tại và
 * Tuần này, mỗi thanh có vạch "Bây giờ" để biết đang dùng nhanh hay chậm; dòng nhận xét đầu trang; tuần này dùng vào đâu;
 * lượt đặt lại chủ web tặng, người dùng tự bấm dùng.
 */
export default function UsageSettings({ open, onUnauthorized }: { open: boolean; onUnauthorized: () => void }) {
  const [usage, setUsage] = useState<WeeklyUsage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [resetting, setResetting] = useState<number | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const loadVersion = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setFailed(false);
    try {
      const next = await getUsage();
      if (version !== loadVersion.current) return;
      setUsage(next);
      setLoadedAt(Date.now() / 1000);
      setNow(Date.now() / 1000);
    } catch (err) {
      if (version !== loadVersion.current) return;
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setFailed(true);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // Vạch "Bây giờ" nhích theo thời gian khi trang đang mở.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  async function spendReset(id: number) {
    setResetting(id);
    setResetError(null);
    try {
      setUsage(await applyUsageReset(id));
      setLoadedAt(Date.now() / 1000);
      setNow(Date.now() / 1000);
    } catch (err) {
      if (err instanceof UnauthorizedError) return onUnauthorized();
      setResetError(err instanceof Error ? err.message : "Chưa dùng được lượt đặt lại. Thử lại nhé.");
    } finally {
      setResetting(null);
    }
  }

  if (failed) return <LoadFailed text="Chưa tải được mức dùng." onRetry={() => void load()} />;

  const waiting = !usage;
  // Đang chờ thì vẫn vẽ đủ hai thanh và các hàng; con số giữ chỗ nằm dưới khối xám.
  const session = usage ? usage.session : { hours: 5, share_percent: 0, started_at: null, resets_at: null, used_percent: 0 };
  const limited = !!usage && !usage.unlimited && !usage.measuring;
  const sessionLength = (session?.hours ?? 5) * 3600;
  const weekDay = usage?.started_at ? Math.min(7, Math.floor((now - usage.started_at) / DAY) + 1) : null;
  const resets = usage?.resets ?? [];
  return (
    <div className="usage-panel">
      <LoadingNote on={waiting} label="Đang tải mức dùng" />
      <SettingsGroup
        title={<Pending on={waiting}>Gói {usage ? usage.tier_label ?? (usage.unlimited ? "Owner" : "Free") : "Free"}</Pending>}
        desc={<Pending on={waiting} width="min(320px, 80%)" block>{usage ? statusLine(usage, now) : WAITING_STATUS}</Pending>}
        action={<button type="button" className="settings-button quiet usage-refresh" disabled={waiting}
          onClick={() => void load()} aria-label="Tải lại mức dùng">
          <Pending on={waiting}>Cập nhật lúc {clockLabel(loadedAt || now)}</Pending>
        </button>}>
        {session && <UsageRow title="Phiên hiện tại" waiting={waiting}
          detail={session.resets_at ? `Bắt đầu lại lúc ${clockLabel(session.resets_at)}` : "Bắt đầu từ lần dùng tới"}
          percent={session.used_percent} tick={pace(session.started_at, sessionLength, now)}
          caption={session.started_at ? `Bây giờ: ${durationLabel(now - session.started_at)} / ${session.hours} giờ` : null} />}
        <UsageRow title="Tuần này" waiting={waiting}
          detail={usage?.resets_at ? `Đặt lại ${resetLabel(usage.resets_at)}` : "Bắt đầu từ lần dùng tới"}
          percent={usage?.used_percent ?? 0} tick={pace(usage?.started_at ?? null, WEEK, now)}
          caption={weekDay ? `Bây giờ: ngày ${weekDay}/7` : null} />
      </SettingsGroup>
      <SettingsGroup title="Tuần này dùng vào đâu">
        <ul className="settings-list usage-groups">
          {(usage?.groups ?? GROUPS).map(group => <li key={group.key}>{group.label}{" "}
            <Pending on={waiting}>{percentLabel(group.percent)}</Pending></li>)}
        </ul>
      </SettingsGroup>
      {limited && <SettingsGroup title="Lượt đặt lại">
        {resets.length ? resets.map(item => (
          <SettingsRow key={item.id} label="Đặt lại mức tuần" desc={`Chủ web tặng · Hết hạn ${resetLabel(item.expires_at)}`}>
            <button type="button" className="settings-button primary" disabled={resetting !== null} onClick={() => void spendReset(item.id)}>
              {resetting === item.id ? "Đang đặt lại…" : "Dùng ngay"}
            </button>
          </SettingsRow>
        )) : <p className="settings-note">Chưa có lượt đặt lại nào. Khi được tặng, lượt đặt lại hiện ở đây kèm hạn dùng.</p>}
        {resetError && <p className="voice-error" role="alert">{resetError}</p>}
      </SettingsGroup>}
      {limited && session && <p className="settings-note usage-limit">
        Mỗi phiên {session.hours} giờ dùng tối đa {Math.round(session.share_percent)}% mức tuần. Dùng hết thì chờ tới lúc đặt lại.
      </p>}
    </div>
  );
}
