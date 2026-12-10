import { useCallback, useEffect, useRef, useState } from "react";
import { UnauthorizedError, applyUsageReset, getUsage, type WeeklyUsage } from "../../shared/api/api";
import { clockLabel, percentLabel, resetLabel } from "./usageView";
import "./usage.css";

const WARN_KEY = "peto-usage-warn";
const MAX_TIMER = 24 * 3600 * 1000;

function warnLevel(percent: number): 80 | 95 | null {
  return percent >= 95 ? 95 : percent >= 80 ? 80 : null;
}

function dismissedKey(usage: WeeklyUsage, levelValue: number): string {
  return `${WARN_KEY}:${usage.resets_at ?? 0}:${levelValue}`;
}

function wasDismissed(key: string): boolean {
  try { return localStorage.getItem(WARN_KEY) === key; } catch { return false; }
}

/**
 * Lời báo mức dùng phía trên ô nhắn (mẫu "Hai thanh", 10/12/2026): nhắc ở 80% và 95% mức tuần (ẩn được, mỗi mốc một
 * lần trong tuần), và báo khi bị chặn kèm giờ đặt lại; hết tuần mà còn lượt đặt lại thì có nút dùng ngay. Tài khoản chủ
 * web và lúc máy chủ chỉ đo thì không hiện gì. ``refreshKey`` đổi (lượt chat xong, có lỗi) thì tải lại.
 */
export default function UsageNotice({ refreshKey, onOpenUsage, onUnauthorized, onBlockedChange }: {
  refreshKey: string | number;
  onOpenUsage: () => void;
  onUnauthorized: () => void;
  onBlockedChange: (message: string | null) => void;
}) {
  const [usage, setUsage] = useState<WeeklyUsage | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const version = useRef(0);

  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const next = await getUsage();
      if (current === version.current) setUsage(next);
    } catch (err) {
      if (current !== version.current) return;
      if (err instanceof UnauthorizedError) onUnauthorized();
    }
  }, [onUnauthorized]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  useEffect(() => {
    const visible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [load]);

  const blocked = usage && !usage.unlimited && !usage.measuring ? usage.blocked ?? null : null;
  useEffect(() => { onBlockedChange(blocked?.message ?? null); }, [blocked?.message, onBlockedChange]);

  // Tới giờ đặt lại thì tự tải lại, để ô nhắn mở lại mà không cần F5.
  useEffect(() => {
    if (!blocked) return;
    const wait = Math.min(MAX_TIMER, Math.max(1000, blocked.resets_at * 1000 - Date.now() + 2000));
    const timer = window.setTimeout(() => void load(), wait);
    return () => window.clearTimeout(timer);
  }, [blocked, load]);

  if (!usage || usage.unlimited || usage.measuring) return null;

  if (blocked) {
    const reset = blocked.scope === "week" ? usage.resets?.[0] : undefined;
    const hours = usage.session?.hours ?? 5;
    const title = blocked.scope === "week" ? "Hết mức dùng tuần này" : blocked.scope === "session" ? `Hết mức của phiên ${hours} giờ`
      : "Peto đang chạm mức dùng chung của tuần";
    const when = blocked.scope === "week" ? `Mức dùng đặt lại lúc ${resetLabel(blocked.resets_at)}.`
      : blocked.scope === "session" ? `Phiên mới bắt đầu lúc ${clockLabel(blocked.resets_at)}.`
      : `Bạn thử lại sau ${resetLabel(blocked.resets_at)} nhé.`;
    async function spend() {
      if (!reset) return;
      setBusy(true);
      setFailure(null);
      try {
        setUsage(await applyUsageReset(reset.id));
      } catch (err) {
        if (err instanceof UnauthorizedError) return onUnauthorized();
        setFailure(err instanceof Error ? err.message : "Chưa dùng được lượt đặt lại.");
      } finally {
        setBusy(false);
      }
    }
    return (
      <div className="usage-banner blocked" role="status">
        <span className="usage-banner-dot" aria-hidden="true" />
        <span className="usage-banner-text"><b>{title}.</b> {when}{reset ? " Bạn còn một lượt đặt lại." : ""}{failure ? ` ${failure}` : ""}</span>
        {reset ? <button type="button" className="usage-banner-action primary" disabled={busy} onClick={() => void spend()}>
          {busy ? "Đang đặt lại…" : "Dùng lượt đặt lại"}
        </button> : <button type="button" className="usage-banner-action" onClick={onOpenUsage}>Xem mức dùng</button>}
      </div>
    );
  }

  const weekLevel = warnLevel(usage.used_percent);
  if (!weekLevel || !usage.resets_at) return null;
  const key = dismissedKey(usage, weekLevel);
  if (dismissed === key || wasDismissed(key)) return null;
  function dismiss() {
    setDismissed(key);
    try { localStorage.setItem(WARN_KEY, key); } catch { /* Trình duyệt chặn lưu: chỉ ẩn trong lần mở này. */ }
  }
  return (
    <div className="usage-banner" role="status">
      <span className="usage-banner-dot" aria-hidden="true" />
      <span className="usage-banner-text">Bạn đã dùng <b>{percentLabel(usage.used_percent)}</b> mức tuần. Đặt lại lúc {resetLabel(usage.resets_at)}.</span>
      <button type="button" className="usage-banner-action" onClick={onOpenUsage}>Xem mức dùng</button>
      <button type="button" className="usage-banner-close" aria-label="Ẩn lời nhắc mức dùng" onClick={dismiss}>×</button>
    </div>
  );
}
