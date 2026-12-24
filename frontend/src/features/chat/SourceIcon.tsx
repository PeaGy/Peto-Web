import { useState } from 'react';
import { GitHubIcon } from '../../shared/ui/GitHubIcon';
import { YouTubeIcon } from '../../shared/ui/YouTubeIcon';
import { safeSourceUrl } from './sourceData';

export function GlobeIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" /><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" stroke="currentColor" strokeWidth="1.6" /></svg>;
}

export function sourceHost(url: string) { return new URL(url).hostname.replace(/^www\./, ''); }

/**
 * Tên để đọc của một nguồn. Grok không gửi tiêu đề trang, tên chỉ là tên miền (1.920 trên 1.920 nguồn đã lưu tới 24/12/2026),
 * mà tên miền đã hiện ở cạnh; khi đó lấy phần còn lại của địa chỉ: tên bài nếu đọc được ra chữ, không thì cả đường dẫn.
 */
export function sourceName({ url, title }: { url: string; title: string }) {
  const page = new URL(url);
  if (title !== page.hostname && title !== sourceHost(url) && title !== url) return title;
  let path = page.pathname;
  try { path = decodeURIComponent(path); } catch { /* địa chỉ mã hóa hỏng: giữ nguyên */ }
  const parts = path.split('/').filter(Boolean);
  const last = parts.at(-1);
  if (!last) return 'Trang chủ';
  const words = last.replace(/\.(?:s?html?|php|aspx?)$/i, '').split(/[-_\s]+/).filter(Boolean);
  if (words.length < 4) return parts.join(' › ');
  const name = words.join(' ');
  return name.charAt(0).toLocaleUpperCase('vi') + name.slice(1);
}

export function faviconUrl(url: string): string | undefined {
  if (!safeSourceUrl(url)) return;
  const host = sourceHost(url);
  // Icons receive only the public hostname; chat URLs, query strings and referrers stay private.
  if (!/^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(host) || /\.(?:local|localhost|internal|lan|test|invalid)$/i.test(host)) return;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`;
}

export function SourceIcon({ url }: { url: string }) {
  const host = sourceHost(url);
  const belongsTo = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const [failedHost, setFailedHost] = useState<string | null>(null);
  if (belongsTo('youtube.com') || belongsTo('youtu.be') || belongsTo('youtube-nocookie.com')) return <YouTubeIcon />;
  if (belongsTo('github.com')) return <GitHubIcon />;
  const src = faviconUrl(url);
  return src && failedHost !== host
    ? <img src={src} alt="" width="16" height="16" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedHost(host)} />
    : <GlobeIcon />;
}
