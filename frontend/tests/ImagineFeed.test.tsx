import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ImagineImage, ImagineJob } from '../src/shared/api/api';
import ImagineFeed from '../src/features/imagine/ImagineFeed';

const result: ImagineImage = { id: 'result', mime: 'image/png', url: '/result.png' };
const job = (change: Partial<ImagineJob> = {}): ImagineJob => ({ id: 'job', prompt: 'Mô tả', quality: 'low', resolution: '1k', aspect_ratio: 'auto', created_at: 1, status: 'complete', n: 1, images: [result], ...change });
const actions = () => ({ onOpen: vi.fn(), onCancel: vi.fn(), onReuse: vi.fn(), onDelete: vi.fn() });
const feed = (jobs: ImagineJob[], change = {}) => <ImagineFeed jobs={jobs} sending={null} columns={3} paused={false} disconnected={false}
  pendingOrder={jobs.filter(item => item.status === 'running' || item.status === 'queued')} cancellingId={null} reuseDisabled={false} {...actions()} {...change} />;
const tiles = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('.feed-tiles > li')];
const ratio = (node: HTMLElement) => Number.parseFloat(node.style.aspectRatio);
afterEach(() => vi.restoreAllMocks());

it('tỉ lệ Tự động đọc từ ảnh nguồn đang hiện và giữ khung khi xong; không tải ảnh ẩn để đo', () => {
  const probe = vi.spyOn(window, 'Image');
  const pending = job({ status: 'running', images: [], n: 2, source_image: { id: 'nguon', mime: 'image/png', url: '/nguon.png' } } as Partial<ImagineJob>);
  const { container, rerender } = render(feed([pending]));
  const source = container.querySelector<HTMLImageElement>('.generation-source')!;
  Object.defineProperties(source, { naturalWidth: { value: 1200 }, naturalHeight: { value: 1800 } });
  fireEvent.load(source);
  expect(tiles(container).map(ratio)).toEqual([expect.closeTo(2 / 3), expect.closeTo(2 / 3)]);
  rerender(feed([{ ...pending, status: 'complete', images: [result, { ...result, id: 'hai' }] }]));
  expect(container.querySelector('.generation-source')).toBeNull();
  expect(tiles(container).map(ratio)).toEqual([expect.closeTo(2 / 3), expect.closeTo(2 / 3)]);
  expect(probe).not.toHaveBeenCalled();
});

it('kích thước máy chủ gửi quyết định khung; ảnh cực dài hay cực dẹt vẫn trong khung hợp lý', () => {
  const { container } = render(feed([job({ aspect_ratio: '1:1', images: [{ ...result, width: 1000, height: 800 }] }),
    job({ id: 'dai', images: [{ ...result, id: 'dai', width: 10, height: 8000 }] }), job({ id: 'det', images: [{ ...result, id: 'det', width: 8000, height: 10 }] })]));
  expect(tiles(container).map(ratio)).toEqual([1.25, .42, 2.4]);
});

it('ảnh chỉ hiện sau decode và bỏ kết quả decode cũ khi ảnh thay đổi', async () => {
  let finish!: () => void;
  const { container, rerender } = render(feed([job()]));
  const picture = container.querySelector<HTMLImageElement>('.generation-result img')!;
  Object.defineProperty(picture, 'naturalWidth', { value: 100 });
  picture.decode = () => new Promise<void>(resolve => { finish = resolve; });
  fireEvent.load(picture);
  expect(tiles(container)[0].dataset.ready).toBe('false');
  rerender(feed([job({ images: [{ ...result, url: '/new.png' }] })]));
  await act(async () => finish());
  expect(tiles(container)[0].dataset.ready).toBe('false');
  picture.decode = vi.fn().mockResolvedValue(undefined);
  fireEvent.load(picture);
  await waitFor(() => expect(tiles(container)[0].dataset.ready).toBe('true'));
});

it('ảnh nhỏ hỏng thì dùng ảnh gốc, hỏng nữa mới báo; Tải lại ảnh không mở khung xem', () => {
  const calls = actions();
  const { container } = render(feed([job()], calls));
  const picture = () => container.querySelector<HTMLImageElement>('.generation-result img')!;
  expect(picture().getAttribute('src')).toBe('/api/library/thumbs/imagine/result');
  fireEvent.error(picture());
  expect(picture().getAttribute('src')).toBe('/result.png');
  expect(screen.queryByText('Chưa tải được ảnh')).toBeNull();
  const broken = picture();
  fireEvent.error(broken);
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại ảnh' }));
  expect(picture()).not.toBe(broken);
  expect(calls.onOpen).not.toHaveBeenCalled();
});

it('lượt đang chờ nói đúng thứ tự và bỏ được; lượt chưa rõ kết quả nói rõ là không tự gửi lại', () => {
  const calls = actions();
  const jobs = [job({ id: 'hai', prompt: 'Lượt hai', status: 'queued', images: [] }), job({ id: 'mot', prompt: 'Lượt một', status: 'queued', images: [] }),
    job({ id: 'chay', status: 'running', images: [] }), job({ id: 'ro', prompt: 'Chưa rõ', status: 'unknown', images: [] })];
  render(feed(jobs, { ...calls, pendingOrder: [jobs[2], jobs[1], jobs[0]] }));
  expect(screen.getByText('Đang chờ · thứ 2')).toBeTruthy();
  expect(screen.getByText('Chờ 2 lượt phía trước')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Bỏ lượt đang chờ: Lượt hai' }));
  expect(calls.onCancel).toHaveBeenCalledWith(jobs[0]);
  expect(screen.getByText(/Lượt này không được tự gửi lại\./)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Dùng lại mô tả' }));
  expect(calls.onReuse).toHaveBeenCalledWith(jobs[3]);
});
