import type { Paragraph, PhrasingContent, Root, RootContent } from 'mdast';
import type { WebSource } from '../../shared/api/api';
import { safeSourceUrl } from './sourceData';

/**
 * Ảnh Peto tìm trên web và viết thành `![tên bài](địa chỉ)` trong câu trả lời (27/12/2026, theo Claude). Chỉ ảnh máy chủ đã
 * xác nhận (nguồn `kind: 'image'`, có `src` đã ký) mới được hiện; địa chỉ khác thành link chữ. Máy chủ tải ảnh hộ, trình
 * duyệt không chạm vào trang lạ (backend/features/chat/web_images.py).
 */
export interface WebImage { url: string; title: string; src: string }

const SRC = /^\/api\/web-images\/[a-f0-9]{32}\/[A-Za-z0-9_-]+$/;

export function webImages(sources: WebSource[] | undefined): Map<string, WebImage> {
  const found = new Map<string, WebImage>();
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source?.kind !== 'image' || !safeSourceUrl(source.url) || typeof source.src !== 'string' || !SRC.test(source.src)) continue;
    found.set(source.url, { url: source.url, title: typeof source.title === 'string' ? source.title.trim().slice(0, 200) : '', src: source.src });
  }
  return found;
}

/** Tên trang ở góc ảnh. Grok không cho biết trang chứa ảnh: lấy phần sau dấu | của tên bài ("… | Porsche USA"), không có thì
 * tên miền của ảnh, bỏ phần đầu của máy chủ ảnh (hips.hearstapps.com → hearstapps.com). */
export function imageSite({ url, title }: { url: string; title: string }): string {
  const site = title.includes('|') ? title.split('|').at(-1)!.trim() : '';
  if (site && site.length <= 28 && /\p{L}/u.test(site)) return site;
  const parts = new URL(url).hostname.split('.');
  const keep = parts.length > 2 && /^(?:com?|net|org|gov|edu|ac)$/.test(parts.at(-2)!) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

const IMAGE_LINE = /^ {0,3}!\[.*\]\(\S+\)[ \t]*$/;

/** Peto có lúc để dòng trống giữa các ảnh: bỏ dòng đó để chúng nằm chung một khung, và chung một khối lúc đang viết. */
export function joinImageLines(text: string): string {
  if (!text.includes('![')) return text;
  const kept: string[] = [];
  let fence = false, waiting = 0;
  for (const line of text.split('\n')) {
    if (/^ {0,3}(?:```|~~~)/.test(line)) fence = !fence;
    const blank = line.trim() === '';
    if (!fence && blank && (waiting || (kept.length && IMAGE_LINE.test(kept.at(-1)!)))) { waiting++; continue; }
    if (waiting) {
      if (!IMAGE_LINE.test(line)) kept.push(...Array<string>(waiting).fill(''));
      waiting = 0;
    }
    kept.push(line);
  }
  return [...kept, ...Array<string>(waiting).fill('')].join('\n');
}

/** Chỗ bắt đầu một ảnh chưa viết xong ở cuối chữ đang chạy, hoặc -1. Địa chỉ ảnh hay có ngoặc: `filters:format(webp)`. */
export function unfinishedImageStart(text: string): number {
  const start = text.lastIndexOf('![');
  // Ảnh từ web đứng đầu dòng; dấu chấm than cuối câu thường thì để yên.
  if (/(?:^|\n) {0,3}!$/.test(text)) return text.length - 1;
  if (start < 0) return -1;
  const rest = text.slice(start);
  if (/[\r\n]/.test(rest)) return -1;
  const open = rest.indexOf('](');
  if (open < 0) return /\](?!$)/.test(rest) ? -1 : start;
  let depth = 1;
  for (const char of rest.slice(open + 2)) {
    if (/\s/.test(char)) return -1;
    if (char === '(') depth++;
    if (char === ')' && --depth === 0) return -1;
  }
  return start;
}

const isSpace = (node: PhrasingContent) => node.type === 'break' || (node.type === 'text' && !node.value.trim());

/** Đoạn chỉ gồm ảnh thành một khung lưới. `writing`: khối cuối của câu trả lời đang chạy, còn có thể thêm ảnh. */
export function remarkWebImages({ writing }: { writing: boolean }) {
  return (tree: Root) => {
    const walk = (parent: { children: RootContent[] }) => {
      parent.children.forEach((node, index) => {
        if (node.type === 'paragraph') {
          const images = node.children.filter(child => child.type === 'image');
          if (!images.length || !node.children.every(child => child.type === 'image' || isSpace(child))) return;
          const list = images.map(image => ({ url: image.url, alt: image.alt ?? '' }));
          const grid: Paragraph = { type: 'paragraph', children: [], data: { hName: 'figure', hProperties: {
            'data-web-images': JSON.stringify(list), ...(writing ? { 'data-writing': 'true' } : {}) } } };
          parent.children[index] = grid;
        } else if ('children' in node && node.type !== 'table') walk(node as { children: RootContent[] });
      });
    };
    walk(tree);
  };
}
