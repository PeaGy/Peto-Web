import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { UnauthorizedError, applyUsageReset, getUsage, type WeeklyUsage } from "../../shared/api/api";
import { SettingsGroup } from "./settingsUi";
import {
  DAY, WEEK, clockLabel, durationLabel, level, pace, percentLabel, resetLabel, statusLine, weekdayLabel,
} from "./usageView";
import "./usage.css";

export { percentLabel, resetLabel } from "./usageView";

function UsageRow({ title, detail, percent, tick, caption, children }: {
  title: string; detail: string; percent: number; tick: number | null; caption: string | null; children?: ReactNode;
}) {
  return (
    <div className="usage-row">
      <div className="usage-row-label"><b>{title}</b><span>{detail}</span></div>
      <div className="usage-track" role="img" aria-label={`${title}: đã dùng ${percentLabel(percent)}`}>
        <span className={`usage-track-fill ${level(percent)}`} style={{ width: `${Math.min(100, percent)}%` }} />
        {tick !== null && <span className="usage-track-tick" style={{ left: `${tick}%` }} aria-hidden="true" />}
      </div>
      <span className="usage-row-percent">{percentLabel(percent)}</span>
      {caption && <span className="usage-row-caption">{caption}</span>}
      {children}
    </div>
  );
}

/**
 * Cài đặt → Mức dùng, mẫu "Hai thanh" (chủ web chọn ngày 10/12/2026, theo trang Usage của Claude): thanh Phiên hiện tại và
 * Tuần này, mỗi thanh có vạch "Bây giờ" để biết đang dùng nhanh hay chậm; dòng nhận xét đầu trang; lượt đặt lại chủ web
 * tặng, người dùng tự bấm dùng.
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

  if (failed) return <SettingsGroup>
    <p className="usage-note" role="alert">Chưa tải được mức dùng. <button type="button" className="usage-retry" onClick={() => void load()}>Thử lại</button></p>
  </SettingsGroup>;
  if (!usage) return <SettingsGroup><p className="usage-note">Đang tải mức dùng…</p></SettingsGroup>;

  const session = usage.session;
  const limited = !usage.unlimited && !usage.measuring;
  const sessionLength = (session?.hours ?? 5) * 3600;
  const weekDay = usage.started_at ? Math.min(7, Math.floor((now - usage.started_at) / DAY) + 1) : null;
  const resets = usage.resets ?? [];
  return (
    <SettingsGroup>
      <div className="usage-panel">
        <div className="usage-panel-head">
          <span className="usage-tier">{usage.unlimited ? "Chủ web" : `Hạng ${usage.tier_label ?? "Cơ bản"}`}</span>
          <button type="button" className="usage-refresh" onClick={() => void load()} aria-label="Tải lại mức dùng">
            Cập nhật lúc {clockLabel(loadedAt || now)}
          </button>
        </div>
        <p className="usage-status">{statusLine(usage, now)}</p>
        <div className="usage-rows">
          {session && <UsageRow title="Phiên hiện tại"
            detail={session.resets_at ? `Bắt đầu lại lúc ${clockLabel(session.resets_at)}` : "Bắt đầu từ lần dùng tới"}
            percent={session.used_percent} tick={pace(session.started_at, sessionLength, now)}
            caption={session.started_at ? `Bây giờ: ${durationLabel(now - session.started_at)} / ${session.hours} giờ` : null} />}
          <UsageRow title="Tuần này"
            detail={usage.resets_at ? `Đặt lại ${clockLabel(usage.resets_at)}, ${weekdayLabel(usage.resets_at)}` : "Bắt đầu từ lần dùng tới"}
            percent={usage.used_percent} tick={pace(usage.started_at, WEEK, now)}
            caption={weekDay ? `Bây giờ: ngày ${weekDay}/7` : null}>
            <ul className="usage-legend">
              {usage.groups.map(group => <li key={group.key}><span className={`usage-dot usage-${group.key}`} aria-hidden="true" />{group.label} <b>{percentLabel(group.percent)}</b></li>)}
            </ul>
          </UsageRow>
        </div>
        {limited && <div className="usage-resets">
          <h4>Lượt đặt lại</h4>
          {resets.length ? resets.map(item => (
            <div key={item.id} className="usage-reset-card">
              <div><b>Đặt lại mức tuần</b><span>Chủ web tặng · Hết hạn {resetLabel(item.expires_at)}</span></div>
              <button type="button" className="usage-reset-use" disabled={resetting !== null} onClick={() => void spendReset(item.id)}>
                {resetting === item.id ? "Đang đặt lại…" : "Dùng ngay"}
              </button>
            </div>
          )) : <p className="usage-note">Chưa có lượt đặt lại nào. Khi được tặng, lượt đặt lại hiện ở đây kèm hạn dùng.</p>}
          {resetError && <p className="usage-note usage-error" role="alert">{resetError}</p>}
        </div>}
        {limited && session && <p className="usage-note">
          Mỗi phiên {session.hours} giờ dùng tối đa {Math.round(session.share_percent)}% mức tuần. Dùng hết thì chờ tới lúc đặt lại.
        </p>}
      </div>
    </SettingsGroup>
  );
}
