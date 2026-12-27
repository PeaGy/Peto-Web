import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message, WebSource } from '../src/shared/api/api';
import { ChatMessage } from '../src/features/chat/ChatMessage';
import { healStreamingMarkdown } from '../src/features/chat/healStreamingMarkdown';
import { conversationMarkdown, printableResponse } from '../src/features/chat/responseExport';
import { withSources } from '../src/features/chat/replyEvents';
import { imageSite, joinImageLines, unfinishedImageStart, webImages } from '../src/features/chat/webImageData';

// Địa chỉ và tên thật Grok trả về ngày 27/12/2026: có ngoặc, dấu phẩy, dấu sao.
const PHOTOS = [
  ['Porsche 911 Turbo S Cabriolet | Porsche USA', 'https://a.storyblok.com/f/322327/5760x2850/487d3ceaf7/cabrio.jpg/m/2560x1440/smart/filters:format(webp)'],
  ['Porsche 911 Turbo S | Porsche USA', 'https://a.storyblok.com/f/322327/5760x2850/bfd3b7659e/rear.jpg/m/2560x1440/smart/filters:format(webp)'],
  ['2024 Porsche 911 Review, Pricing, and Specs', 'https://hips.hearstapps.com/hmg-prod/images/dakar.jpg?crop=0.564xw:0.476xh;0.311xw,0.383xh&resize=1600:*'],
  ['Highlight features of the Porsche 911 GT3 S/C.', 'https://a.storyblok.com/f/322327/3200x1800/b159726a0f/gt3.jpg/m/2560x1440/smart/filters:format(webp)'],
] as const;
const src = (index: number) => `/api/web-images/${'a'.repeat(32)}/anh${index}`;
const line = ([title, url]: readonly [string, string]) => `![${title}](${url})`;
const found = (count = 4): WebSource[] => PHOTOS.slice(0, count).map(([title, url], index) => ({ url, title, kind: 'image', src: src(index) }));
const reply = (count: number, between = '\n') => `Đây là vài chiếc:\n\n${PHOTOS.slice(0, count).map(line).join(between)}\n\nHai chiếc đầu là Turbo S.`;

function show(content: string, sources: WebSource[] = found(), writing = false) {
  const message: Message = { id: writing ? undefined : 5, role: 'assistant', content, sources, status: 'complete' };
  return render(<ChatMessage message={message} live={writing} writing={writing} onPreview={() => {}} />);
}
const tiles = () => screen.queryAllByRole('button', { name: /^Xem ảnh: / });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
});

describe('khung ảnh từ web', () => {
  it('bốn ảnh: hiện ba ô, ô cuối ghi +1, ảnh tải qua máy chủ Peto chứ không từ trang lạ', () => {
    const { container } = show(reply(4));
    expect(tiles().map(tile => tile.getAttribute('aria-label'))).toEqual(['Xem ảnh: Porsche 911 Turbo S Cabriolet | Porsche USA',
      'Xem ảnh: Porsche 911 Turbo S | Porsche USA', 'Xem ảnh: 2024 Porsche 911 Review, Pricing, and Specs, còn 1 ảnh nữa']);
    expect([...container.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual([src(0), src(1), src(2)]);
    expect([...container.querySelectorAll('.web-image-site')].map(site => site.textContent)).toEqual(['Porsche USA', 'Porsche USA', 'hearstapps.com']);
    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByText('Hai chiếc đầu là Turbo S.')).toBeTruthy();
    // Ảnh không phải nguồn tham khảo.
    expect(screen.queryByRole('button', { name: /nguồn tham khảo/ })).toBeNull();
  });

  it.each([1, 2, 3])('%i ảnh thì đúng ngần ấy ô, không có dấu +', count => {
    const { container } = show(reply(count));
    expect(tiles()).toHaveLength(count);
    expect(container.querySelector('.web-images')?.getAttribute('data-count')).toBe(String(count));
    expect(container.querySelector('.web-image-more')).toBeNull();
  });

  it('dòng trống giữa các ảnh vẫn chung một khung', () => {
    const { container } = show(reply(3, '\n\n'));
    expect(container.querySelectorAll('.web-images')).toHaveLength(1);
    expect(tiles()).toHaveLength(3);
  });

  it('bấm ô nhỏ mở trình xem đúng ảnh đó, bản lớn, có tên bài và link ảnh gốc', () => {
    show(reply(4));
    fireEvent.click(tiles()[1]);
    const viewer = screen.getByRole('dialog', { name: 'Xem ảnh từ web', hidden: true });
    expect(viewer.querySelector('.chat-image-original')?.getAttribute('src')).toBe(`${src(1)}?size=l`);
    expect(within(viewer).getByText('2/4')).toBeTruthy();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Ảnh tiếp theo', hidden: true }));
    const origin = within(viewer).getByRole('link', { name: 'hearstapps.com', hidden: true });
    expect(origin.getAttribute('href')).toBe(PHOTOS[2][1]);
    expect(origin.getAttribute('rel')).toContain('noreferrer');
    fireEvent.click(within(viewer).getByRole('button', { name: 'Đóng ảnh', hidden: true }));
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  });

  it('ảnh không được máy chủ xác nhận chỉ là link chữ, trình duyệt không tải nó', () => {
    const { container } = show('Xem nè:\n\n![Ảnh lạ](https://ke-xau.example/x.png?du-lieu=bi-mat)', []);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'Ảnh lạ' }).getAttribute('href')).toBe('https://ke-xau.example/x.png?du-lieu=bi-mat');
    // Nguồn giả tự khai src ở nơi khác cũng không được.
    expect(webImages([{ url: PHOTOS[0][1], title: 'x', kind: 'image', src: 'https://ke-xau.example/a' }]).size).toBe(0);
  });

  it('ảnh hỏng thì ảnh dư thế chỗ; hỏng hết thì nói một câu', () => {
    const { container } = show(reply(4));
    fireEvent.error(container.querySelector('img')!);
    expect(tiles()).toHaveLength(3);
    expect(container.querySelector('.web-image-more')).toBeNull();
    for (let left = 3; left; left--) fireEvent.error(container.querySelector('img')!);
    expect(tiles()).toHaveLength(0);
    expect(screen.getByText('Không tải được ảnh từ web.')).toBeTruthy();
  });

  it('đang viết: giữ sẵn ba ô, chưa xác nhận thì là ô chờ, không lộ chữ thô hay link', () => {
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { run(0); return 0; });
    const { container } = show(`Đây:\n\n${line(PHOTOS[0])}\n${line(PHOTOS[1]).slice(0, 60)}`, found(1), true);
    expect(container.querySelector('.web-images')?.getAttribute('data-count')).toBe('3');
    expect(tiles()).toHaveLength(1);
    expect(container.querySelectorAll('.web-image.waiting')).toHaveLength(2);
    expect(container.textContent).not.toMatch(/!\[|https:|Turbo S \|/);
    vi.unstubAllGlobals();
  });

  it('ảnh trong bảng hay danh sách là một ô nhỏ tại chỗ', () => {
    const { container } = show(`- 911: ${line(PHOTOS[0])}\n- Taycan`);
    expect(container.querySelector('li .web-images.inline')).toBeTruthy();
    expect(tiles()).toHaveLength(1);
  });
});

describe('chữ của ảnh từ web', () => {
  it('mọi chỗ cắt giữa một ảnh đều được giấu tới khi ảnh viết xong', () => {
    const text = `Đây:\n\n${line(PHOTOS[0])}`;
    for (let end = text.indexOf('!') + 1; end < text.length; end++) expect(healStreamingMarkdown(text.slice(0, end)).trim(), text.slice(0, end)).toBe('Đây:');
    for (const photo of PHOTOS) expect(healStreamingMarkdown(line(photo))).toBe(line(photo));
    expect(unfinishedImageStart('Tuyệt vời!')).toBe(-1);
    expect(unfinishedImageStart('Tuyệt! Xong')).toBe(-1);
  });

  it('gộp dòng trống giữa các ảnh nhưng không đụng khối code và đoạn chữ', () => {
    expect(joinImageLines('![a](x)\n\n\n![b](y)\n\nChữ')).toBe('![a](x)\n![b](y)\n\nChữ');
    const code = '```md\n![a](x)\n\n![b](y)\n```';
    expect(joinImageLines(code)).toBe(code);
  });

  it('tên trang: phần sau dấu |, không thì tên miền gọn', () => {
    expect(imageSite({ title: 'Bánh mì | Món ngon mỗi ngày', url: 'https://cdn.a.com/x' })).toBe('Món ngon mỗi ngày');
    expect(imageSite({ title: 'Cầu Vàng - Đà Nẵng', url: 'https://cdn.tgdd.vn/x' })).toBe('tgdd.vn');
    expect(imageSite({ title: '', url: 'https://media.bbc.co.uk/x' })).toBe('bbc.co.uk');
  });

  it('bản in giữ tên và link ảnh, bản Markdown giữ nguyên, không kéo ảnh của trang khác', () => {
    const { container } = show(reply(2));
    const printed = printableResponse(container.querySelector('[data-message-content]')!);
    expect(printed.querySelector('img, button')).toBeNull();
    expect([...printed.querySelectorAll('a')].map(link => [link.textContent, link.getAttribute('href')])).toEqual(
      PHOTOS.slice(0, 2).map(([title, url]) => [`Ảnh: ${title}`, url]));
    const file = conversationMarkdown('Xe', [{ role: 'assistant', content: reply(2), sources: found(2) }]);
    expect(file).toContain(line(PHOTOS[0]));
    expect(file).not.toContain('### Nguồn');
  });
});

it('sự kiện nguồn lúc đang chạy giữ cả ảnh (tab gửi và tab xem cùng)', () => {
  const page: WebSource = { url: 'https://newsroom.porsche.com/911', title: 'Porsche', kind: 'result' };
  const next = withSources({ role: 'assistant', content: '' }, [...found(2), page]);
  expect(next.sources?.map(source => source.kind)).toEqual(['result', 'image', 'image']);
  expect(webImages(next.sources).size).toBe(2);
});
