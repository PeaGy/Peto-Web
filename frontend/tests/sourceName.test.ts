import { expect, it } from 'vitest';
import { sourceName } from '../src/features/chat/SourceIcon';

it('nguồn chỉ có tên miền thì lấy tên từ địa chỉ; có tiêu đề thật thì giữ nguyên', () => {
  const name = (url: string, title = new URL(url).hostname) => sourceName({ url, title });
  expect(name('https://www.snapchat.com/@sirmemeofficial')).toBe('@sirmemeofficial');
  expect(name('https://x.com/sirmapy/status/2128', 'x.com')).toBe('sirmapy › status › 2128');
  expect(name('https://vnexpress.net/grok-ra-ban-moi-4812.html')).toBe('Grok ra ban moi 4812');
  expect(name('https://vi.wikipedia.org/wiki/L%E1%BB%8Bch_s%E1%BB%AD', 'vi.wikipedia.org')).toBe('wiki › Lịch_sử');
  expect(name('https://www.trang.example/', 'trang.example')).toBe('Trang chủ');
  expect(name('https://trang.example/%E0%A4%A', 'trang.example')).toBe('%E0%A4%A');
  expect(name('https://trang.example/a', 'Bài viết thật')).toBe('Bài viết thật');
});
