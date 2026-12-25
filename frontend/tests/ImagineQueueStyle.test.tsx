import { fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import Imagine from '../src/features/imagine/Imagine';
import * as api from '../src/shared/api/api';

// Phong cách, hàng chờ, biến thể của Tạo ảnh (28/11/2026).
const render = (ui: ReactNode) => renderUi(ui, { wrapper: BrowserRouter });

vi.mock('../src/shared/api/api', async (original) => ({
  ...await original<typeof import('../src/shared/api/api')>(),
  listImagineJobs: vi.fn(), createImagineJob: vi.fn(), deleteImagineJob: vi.fn(),
  deleteImagineImage: vi.fn(), setImagineImageLiked: vi.fn(),
  getImagineJob: vi.fn(), checkImagineRequest: vi.fn(),
  getImagineWorkspace: vi.fn(), saveImagineRevision: vi.fn(),
}));
const job: api.ImagineJob = {
  id: 'job-1', prompt: 'Mèo trên mặt trăng', quality: 'medium', resolution: '2k',
  aspect_ratio: '16:9', created_at: 1788990000, status: 'complete',
  images: [{ id: 'img-1', mime: 'image/png', url: '/api/imagine/images/img-1' },
    { id: 'img-2', mime: 'image/png', url: '/api/imagine/images/img-2' }],
};
const props = { active: true, onUnauthorized: vi.fn(), onOpenSidebar: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/imagine');
  Element.prototype.scrollTo = vi.fn();
  vi.mocked(api.listImagineJobs).mockResolvedValue([]);
  vi.mocked(api.createImagineJob).mockResolvedValue(job);
  vi.mocked(api.deleteImagineJob).mockResolvedValue();
  vi.mocked(api.getImagineWorkspace).mockImplementation(async imageId => ({ root_image_id: imageId, root_job: job, jobs: [] }));
});

async function open() {
  const view = render(<Imagine {...props} />);
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
  return view;
}
const view = () => fireEvent.click(screen.getByRole('button', { name: /^Xem ảnh 1: / }));
const details = () => document.querySelector('.job-details') as HTMLElement;
const section = (id: string) => document.querySelector(`[data-job-id="${id}"]`) as HTMLElement;

it('chip Phong cách mở lưới ảnh mẫu, đi bằng phím, nhớ lựa chọn và gửi kèm mã phong cách', async () => {
  await open();
  const chip = screen.getByRole('button', { name: 'Phong cách: Không' });
  fireEvent.click(chip);
  const menu = screen.getByRole('menu', { name: 'Phong cách' });
  expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(7);
  expect(document.activeElement).toBe(within(menu).getByRole('menuitemradio', { name: 'Không dùng phong cách' }));
  // Bốn cột: mũi tên xuống nhảy cả hàng (Không → Tranh vẽ).
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(within(menu).getByRole('menuitemradio', { name: 'Tranh vẽ' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(chip);
  fireEvent.click(chip);
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Manga' }));
  expect(screen.getByRole('button', { name: 'Phong cách: Manga' })).toBeTruthy();
  expect(localStorage.getItem('peto-imagine-style')).toBe('manga');
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Mèo ngủ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Mèo ngủ', style: 'manga' })));
  fireEvent.click(screen.getByRole('button', { name: 'Phong cách: Manga' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Không dùng phong cách' }));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Tạo ảnh', exact: true }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledTimes(2));
  expect(vi.mocked(api.createImagineJob).mock.calls[1][0]).not.toHaveProperty('style');
});

it('phong cách đã lưu được đọc lại; mã lạ trong bộ nhớ thì coi như chưa chọn', async () => {
  localStorage.setItem('peto-imagine-style', 'render3d');
  const view = await open();
  expect(screen.getByRole('button', { name: 'Phong cách: 3D' })).toBeTruthy();
  view.unmount();
  localStorage.setItem('peto-imagine-style', 'không-có');
  await open();
  expect(screen.getByRole('button', { name: 'Phong cách: Không' })).toBeTruthy();
});

it('lượt có phong cách hiện nhãn; Tạo thêm và Dùng lại mô tả giữ phong cách của lượt đó', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, style: 'pixel' }]);
  await open();
  view();
  expect(within(details()).getByText('Pixel')).toBeTruthy();
  fireEvent.click(within(details()).getByRole('button', { name: 'Dùng lại mô tả' }));
  expect(screen.getByRole('button', { name: 'Phong cách: Pixel' })).toBeTruthy();
  // Đổi phong cách của bản nháp không đổi phong cách của lượt cũ khi Tạo thêm.
  fireEvent.click(screen.getByRole('button', { name: 'Phong cách: Pixel' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Manga' }));
  view();
  fireEvent.click(within(details()).getByRole('button', { name: 'Tạo thêm', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ prompt: job.prompt, style: 'pixel' })));
});

it('đang có lượt chạy vẫn gửi được lượt mới; lượt chờ hiện thứ tự và bỏ được', async () => {
  const running: api.ImagineJob = { ...job, id: 'running', prompt: 'Đang chạy', status: 'running', images: [], n: 1, created_at: 100 };
  const waiting: api.ImagineJob = { ...job, id: 'waiting', prompt: 'Đang chờ', status: 'queued', images: [], n: 1, created_at: 200 };
  vi.mocked(api.listImagineJobs).mockResolvedValue([waiting, running]);
  vi.mocked(api.getImagineJob).mockImplementation(async id => id === 'running' ? running : waiting);
  await open();
  const box = screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement;
  expect(box.disabled).toBe(false);
  expect(within(section('waiting')).getByText('Đang chờ · thứ 1')).toBeTruthy();
  expect(within(section('waiting')).getByText('Chờ 1 lượt phía trước')).toBeTruthy();
  expect(within(section('waiting')).queryByRole('button', { name: /Xóa lượt ảnh/ })).toBeNull();
  expect(within(section('running')).queryByText(/Đang chờ ·/)).toBeNull();
  fireEvent.change(box, { target: { value: 'Lượt thứ ba' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Lượt thứ ba' })));
  fireEvent.click(within(section('waiting')).getByRole('button', { name: 'Bỏ lượt đang chờ: Đang chờ' }));
  await waitFor(() => expect(api.deleteImagineJob).toHaveBeenCalledWith('waiting'));
  await waitFor(() => expect(section('waiting')).toBeNull());
});

it('đủ bốn lượt chạy và chờ thì khóa nút gửi; bỏ lượt bị từ chối thì báo lý do của máy chủ', async () => {
  const pending = [0, 1, 2, 3].map(index => ({ ...job, id: `p${index}`, prompt: `Lượt ${index}`, status: index ? 'queued' : 'running',
    images: [], n: 1, created_at: index } as api.ImagineJob));
  vi.mocked(api.listImagineJobs).mockResolvedValue(pending);
  vi.mocked(api.getImagineJob).mockImplementation(async id => pending.find(item => item.id === id)!);
  vi.mocked(api.deleteImagineJob).mockRejectedValue(new Error('Lượt này đang tạo ảnh. Đợi lượt tạo ảnh kết thúc trước khi xóa nhé.'));
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Thêm nữa' } });
  expect((screen.getByRole('button', { name: 'Tạo ảnh', exact: true }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Đang chờ · thứ 3')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Bỏ lượt đang chờ: Lượt 1' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Đợi lượt tạo ảnh kết thúc');
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('khung xem tạo biến thể từ ảnh đang xem: lượt mới cùng mô tả, đúng số ảnh, đóng khung xem', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, style: 'painting' }]);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2: Mèo trên mặt trăng' }));
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  expect((within(dialog).getByRole('button', { name: '2 biến thể' })).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(dialog).getByRole('button', { name: '4 biến thể' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo 4 biến thể' }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith({ prompt: job.prompt, quality: 'medium', resolution: '2k',
    aspect_ratio: '16:9', n: 4, source_image_id: 'img-2', variation: true, style: 'painting' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeNull());
});

it('khung xem ảnh gốc của lượt sửa không có nút biến thể', async () => {
  const source = { id: 'source-1', mime: 'image/png', url: '/api/imagine/images/source-1' };
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, source_image: source, source_images: [source] }]);
  await open();
  view();
  fireEvent.click(screen.getByRole('button', { name: /Xem ảnh gốc/ }));
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  expect(within(dialog).queryByRole('button', { name: /biến thể/ })).toBeNull();
});

it('lượt biến thể hiện nhãn Biến thể và Tạo thêm gửi lại đúng kiểu biến thể', async () => {
  const source = { id: 'img-9', mime: 'image/png', url: '/api/imagine/images/img-9' };
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, variation: true, source_image: source, source_images: [source] }]);
  await open();
  view();
  expect(within(details()).getByText('Biến thể')).toBeTruthy();
  expect(within(details()).queryByText('Đã chỉnh sửa')).toBeNull();
  fireEvent.click(within(details()).getByRole('button', { name: 'Tạo thêm', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ source_image_id: 'img-9', variation: true })));
});
