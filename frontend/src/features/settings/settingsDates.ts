const two = (value: number) => String(value).padStart(2, "0");

/** "Hôm nay", "Hôm qua", "22/12", thêm năm khi khác năm nay. Giờ theo trình duyệt; máy chủ trả thời điểm tính bằng giây. */
export function dayLabel(seconds: number, now = Date.now() / 1000): string {
  const at = new Date(seconds * 1000);
  const today = new Date(now * 1000);
  const start = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((start(today) - start(at)) / 86_400_000);
  if (days === 0) return "Hôm nay";
  if (days === 1) return "Hôm qua";
  return `${at.getDate()}/${at.getMonth() + 1}${at.getFullYear() === today.getFullYear() ? "" : `/${at.getFullYear()}`}`;
}

/** "Hôm nay lúc 17:04", "22/12 lúc 21:31". */
export function dayTimeLabel(seconds: number, now = Date.now() / 1000): string {
  const at = new Date(seconds * 1000);
  return `${dayLabel(seconds, now)} lúc ${two(at.getHours())}:${two(at.getMinutes())}`;
}
