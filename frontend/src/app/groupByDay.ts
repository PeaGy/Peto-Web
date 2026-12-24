import { dayLabel } from '../features/settings/settingsDates';

/** Chia một danh sách (đã xếp mới trước) thành Hôm nay, Hôm qua, 7 ngày qua, rồi từng tháng. Dùng ở thanh bên và Thư viện. */
export function groupByDay<T>(items: T[], time: (item: T) => number, now = Date.now() / 1000) {
  const midnight = new Date(now * 1000).setHours(0, 0, 0, 0) / 1000;
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const seconds = time(item), at = new Date(seconds * 1000);
    const month = `Tháng ${at.getMonth() + 1}${at.getFullYear() === new Date(now * 1000).getFullYear() ? '' : `, ${at.getFullYear()}`}`;
    const label = seconds >= midnight ? 'Hôm nay' : dayLabel(seconds, now) === 'Hôm qua' ? 'Hôm qua' : seconds >= midnight - 7 * 86_400 ? '7 ngày qua' : month;
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1)!.items.push(item);
  }
  return groups;
}
