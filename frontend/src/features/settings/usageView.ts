import type { WeeklyUsage } from "../../shared/api/api";

/** Phép tính và chữ dùng chung cho Cài đặt → Mức dùng và lời báo trong khung chat. Thời điểm tính bằng giây. */
export const DAY = 86_400;
export const WEEK = 7 * DAY;

/** "20:00" theo giờ của trình duyệt. */
export function clockLabel(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** "thứ ba", "chủ nhật". */
export function weekdayLabel(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("vi-VN", { weekday: "long" });
}

/** "thứ Ba 25/11": luôn kèm ngày, vì ngày đặt lại có thể trùng thứ với hôm nay (tuần sau). */
export function dayLabel(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${weekdayLabel(seconds)} ${date.getDate()}/${date.getMonth() + 1}`;
}

/** "20:00, thứ Ba 25/11". */
export function resetLabel(seconds: number): string {
  return `${clockLabel(seconds)}, ${dayLabel(seconds)}`;
}

/** Phần trăm hiện cho người dùng: số nguyên, phần lẻ dưới 1% ghi "<1%" để không thành "0%" khi đã có dùng. */
export function percentLabel(value: number): string {
  if (value > 0 && value < 1) return "<1%";
  return `${Math.round(value)}%`;
}

/** Màu thanh: bình thường, sắp hết (từ 80%), hết. */
export function level(percent: number): "" | "high" | "full" {
  return percent >= 100 ? "full" : percent >= 80 ? "high" : "";
}

/** Vị trí "bây giờ" trong một khoảng (0–100), để so với phần đã dùng. */
export function pace(startedAt: number | null | undefined, length: number, now: number): number | null {
  if (!startedAt) return null;
  return Math.min(100, Math.max(0, ((now - startedAt) / length) * 100));
}

/** "2 giờ 56 phút", "45 phút". */
export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds / 60));
  const hours = Math.floor(total / 60), minutes = total % 60;
  return hours ? `${hours} giờ ${minutes} phút` : `${minutes} phút`;
}

/** Dòng nhận xét đầu trang, như "On track…" của Claude. */
export function statusLine(usage: WeeklyUsage, now: number): string {
  if (usage.unlimited) return "Tài khoản chủ web không bị giới hạn; số dưới đây để đo.";
  if (usage.measuring) return "Đang đo thử, chưa giới hạn.";
  const blocked = usage.blocked;
  if (blocked?.scope === "week") return `Đã hết mức tuần. Mức dùng đặt lại lúc ${resetLabel(blocked.resets_at)}.`;
  if (blocked?.scope === "session") return `Đã hết mức của phiên này. Phiên mới bắt đầu lúc ${clockLabel(blocked.resets_at)}.`;
  if (blocked) return blocked.message;
  if (!usage.resets_at) return "Tuần mới bắt đầu từ lần dùng tới.";
  const expected = pace(usage.started_at, WEEK, now) ?? 0;
  const day = dayLabel(usage.resets_at);
  if (usage.used_percent > expected + 5) return `Đang dùng nhanh hơn nhịp tuần. Cứ thế này bạn sẽ hết trước ${day}.`;
  return `Đúng nhịp. Bạn sẽ tới lúc đặt lại vào ${day} mà vẫn còn dư.`;
}
