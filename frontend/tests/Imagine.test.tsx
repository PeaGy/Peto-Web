import { act, fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Imagine from '../src/features/imagine/Imagine';
import * as api from '../src/shared/api/api';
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
  aspect_ratio: '16:9', created_at: 1788990000,
  images: [{ id: 'img-1', mime: 'image/png', url: '/api/imagine/images/img-1' },
    { id: 'img-2', mime: 'image/png', url: '/api/imagine/images/img-2' }],
};
const props = { active: true, onUnauthorized: vi.fn(), onOpenSidebar: vi.fn() };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const sourceFile = () => new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], 'anh-goc.png', { type: 'image/png' });
const editedJob: api.ImagineJob = { ...job, source_image: { id: 'source-1', mime: 'image/png', url: '/api/imagine/images/source-1' } };
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/imagine');
  Element.prototype.scrollTo = vi.fn();
  vi.mocked(api.listImagineJobs).mockResolvedValue([]);
  vi.mocked(api.createImagineJob).mockResolvedValue(job);
  vi.mocked(api.deleteImagineJob).mockResolvedValue();
  vi.mocked(api.deleteImagineImage).mockResolvedValue({ job_deleted: false });
  vi.mocked(api.setImagineImageLiked).mockImplementation(async (_id, liked) => liked);
  vi.mocked(api.getImagineWorkspace).mockImplementation(async imageId => ({ root_image_id: imageId, root_job: job, jobs: [] }));
});

it('tạo thêm dùng đúng cấu hình và nguồn của lượt cũ, giữ bản nháp và chặn bấm trùng', async () => {
  const oldJob = { ...editedJob, n: 3, source_images: [editedJob.source_image!, job.images[0]] };
  vi.mocked(api.listImagineJobs).mockResolvedValue([oldJob]);
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(request.promise);
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  await screen.findByRole('img', { name: 'Ảnh gốc để chỉnh sửa' });
  fireEvent.change(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'), { target: { value: 'Bản nháp chưa gửi' } });
  view();
  const button = screen.getByRole('button', { name: 'Tạo thêm', exact: true });
  fireEvent.click(button); fireEvent.click(button);
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
  expect(api.createImagineJob).toHaveBeenCalledWith({ prompt: oldJob.prompt, quality: 'medium', resolution: '2k', aspect_ratio: '16:9', n: 3,
    source_images: [{ image_id: 'source-1' }, { image_id: 'img-1' }] });
  expect(screen.getByText('Đang gửi yêu cầu…')).toBeTruthy();
  expect(document.querySelectorAll('.generation-tile[data-pending="true"]')).toHaveLength(3);
  await act(async () => request.resolve({ ...oldJob, id: 'another-job' }));
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe('Bản nháp chưa gửi');
  expect(screen.getByRole('img', { name: 'Ảnh gốc để chỉnh sửa' }).getAttribute('src')).toContain('data:image/png');
  expect(screen.getByRole('button', { name: 'Số ảnh: 1 ảnh' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '1K' }).getAttribute('aria-pressed')).toBe('true');
});

it('tạo thêm chưa xác nhận thì giữ bản nháp và yêu cầu kiểm tra, không gửi lại', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.createImagineJob).mockRejectedValue(new api.ImagineRequestUncertainError('repeat-uncertain'));
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Để sau' } });
  view();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo thêm', exact: true }));
  await screen.findByRole('button', { name: 'Kiểm tra lượt vừa gửi' });
  view();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo thêm', exact: true }));
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại', exact: true }));
  expect((screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement).value).toBe('Để sau');
});

it('dùng lại mô tả phục hồi cả số ảnh gốc', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, n: 4 }]);
  await open();
  view();
  fireEvent.click(screen.getByRole('button', { name: 'Dùng lại mô tả' }));
  expect(screen.getByRole('button', { name: 'Số ảnh: 4 ảnh' })).toBeTruthy();
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('thêm nhiều ảnh, ghép ảnh thư viện và gửi đúng thứ tự ảnh đầu', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile(), sourceFile()] } });
  await screen.findByRole('img', { name: 'Ảnh tham chiếu 2' });
  fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả', exact: true }));
  const library = screen.getByRole('dialog', { name: 'Thư viện ảnh' });
  fireEvent.click(within(library).getByRole('button', { name: 'Chọn', exact: true }));
  fireEvent.click(within(library).getAllByRole('button', { name: 'Chọn ảnh: Mèo trên mặt trăng' })[1]);
  fireEvent.click(within(library).getByRole('button', { name: 'Dùng làm tham chiếu' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Đặt làm ảnh đầu' })[1]);
  fireEvent.change(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'), { target: { value: 'Ghép 3 ảnh' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({
    source_images: [{ image_id: 'img-2' }, { data: png }, { data: png }],
  })));
});

it('từ chối ảnh thứ sáu mà giữ nguyên năm ảnh và mô tả', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: Array.from({ length: 5 }, sourceFile) } });
  await screen.findByRole('img', { name: 'Ảnh tham chiếu 5' });
  const input = screen.getByLabelText('Bạn muốn sửa gì trong ảnh?');
  fireEvent.change(input, { target: { value: 'Giữ mô tả này' } });
  fireEvent.paste(input, { clipboardData: { files: [sourceFile()] } });
  expect(screen.getByRole('alert').textContent).toContain('tối đa 5');
  expect(screen.getAllByRole('img', { name: /Ảnh tham chiếu/ })).toHaveLength(5);
  expect((input as HTMLTextAreaElement).value).toBe('Giữ mô tả này');
});

it('ảnh đính kèm không có hướng dẫn thừa; đổi thứ tự giữ mô tả và không tự gửi', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile(), sourceFile()] } });
  await screen.findByRole('img', { name: 'Ảnh tham chiếu 2' });
  const input = screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: 'Giữ chiếc nơ màu đỏ.' } });
  expect(screen.queryByText('Gợi ý chỉnh sửa')).toBeNull();
  expect(screen.queryByText(/ảnh tham chiếu · Khi để Tự động/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Đổi nền' })).toBeNull();
  expect(input.value).toBe('Giữ chiếc nơ màu đỏ.');
  expect(api.createImagineJob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Đặt làm ảnh đầu' }));
  expect(screen.getByRole('status').textContent).toContain('Số thứ tự ảnh đã thay đổi');
  expect(input.value).toContain('Giữ chiếc nơ màu đỏ.');
  fireEvent.click(screen.getByRole('button', { name: 'Đóng nhắc thứ tự ảnh' }));
  expect(screen.queryByText(/Số thứ tự ảnh đã thay đổi/)).toBeNull();
});

it('thêm ảnh đang xem làm tham chiếu giữ nguồn và mô tả đang viết', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  await screen.findByRole('img', { name: 'Ảnh gốc để chỉnh sửa' });
  fireEvent.change(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'), { target: { value: 'Ghép thêm mèo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2: Mèo trên mặt trăng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thêm làm tham chiếu' }));
  expect(screen.getByRole('img', { name: 'Ảnh tham chiếu 2' }).getAttribute('src')).toBe(job.images[1].url);
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe('Ghép thêm mèo');
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({
    source_images: [{ data: png }, { image_id: 'img-2' }], prompt: 'Ghép thêm mèo',
  })));
});

it('so sánh với từng ảnh tham chiếu và mở lại nguồn sau tải lịch sử', async () => {
  const sources = [editedJob.source_image!, { id: 'source-2', mime: 'image/png', url: '/api/imagine/images/source-2' }];
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, source_images: sources }]);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }));
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'So sánh trước / sau' }));
  fireEvent.click(within(dialog).getByRole('combobox', { name: 'Chọn ảnh gốc để so sánh' }));
  fireEvent.click(within(dialog).getByRole('option', { name: 'Ảnh 2' }));
  expect(within(dialog).getByRole('img', { name: 'Ảnh gốc 2' }).getAttribute('src')).toBe(sources[1].url);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Dùng lại mô tả' }));
  expect(screen.getByRole('img', { name: 'Ảnh tham chiếu 2' }).getAttribute('src')).toBe(sources[1].url);
});

it('phục hồi lượt đang chạy rồi hiện kết quả mà không POST lần nữa', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, status: 'running', images: [], n: 2 }]);
  vi.mocked(api.getImagineJob).mockResolvedValue({ ...job, status: 'complete' });
  await open();
  expect(screen.getByText('Đang tạo 2 ảnh…')).toBeTruthy();
  await screen.findByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }, { timeout: 2500 });
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it.each(['kẹt', 'lỗi'])('hiện ảnh sửa đã xong dù lượt khác bị %s, không cần F5', async mode => {
  const pending: api.ImagineJob = { ...job, id: 'editing', root_image_id: 'img-1',
    edit_parent_image_id: 'img-1', status: 'running', images: [] };
  const complete: api.ImagineJob = { ...pending, status: 'complete',
    images: [{ id: 'edited-image', mime: 'image/png', url: '/api/imagine/images/edited-image' }] };
  const other: api.ImagineJob = { ...pending, id: 'other-edit', root_image_id: 'img-2' };
  vi.mocked(api.listImagineJobs).mockResolvedValue([job, pending, other]);
  vi.mocked(api.getImagineWorkspace).mockResolvedValue({ root_image_id: 'img-1', root_job: job, jobs: [pending] });
  vi.mocked(api.getImagineJob).mockImplementation(id => id === pending.id ? Promise.resolve(complete)
    : mode === 'kẹt' ? new Promise(() => {}) : Promise.reject(new Error('Mất kết nối')));
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }));
  await waitFor(() => expect(window.location.pathname).toBe('/imagine/img-1/edited-image'), { timeout: 2500 });
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  expect(dialog.querySelector('.workspace-picture img')?.getAttribute('src')).toBe(complete.images[0].url);
  expect(within(dialog).getByRole('button', { name: 'Phiên bản 1' }).getAttribute('aria-current')).toBe('true');
  expect(within(dialog).queryByText('Peto đang chỉnh sửa ảnh…')).toBeNull();
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it.each(['đóng', 'mở ảnh khác'])('kết quả sửa về muộn không kéo người dùng lại sau khi %s', async action => {
  const pending: api.ImagineJob = { ...job, id: 'editing', root_image_id: 'img-1', status: 'running', images: [] };
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.listImagineJobs).mockResolvedValue([job, pending]);
  vi.mocked(api.getImagineJob).mockReturnValue(request.promise);
  vi.mocked(api.getImagineWorkspace).mockImplementation(async imageId => ({
    root_image_id: imageId, root_job: job, jobs: imageId === 'img-1' ? [pending] : [],
  }));
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }));
  await waitFor(() => expect(api.getImagineJob).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại', exact: true }));
  if (action === 'mở ảnh khác') fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2: Mèo trên mặt trăng' }));
  await act(async () => request.resolve({ ...pending, status: 'complete', images: [
    { id: 'edited-image', mime: 'image/png', url: '/api/imagine/images/edited-image' },
  ] }));
  expect(window.location.pathname).toBe(action === 'đóng' ? '/imagine' : '/imagine/img-2/img-2');
  if (action === 'đóng') expect(screen.queryByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeNull();
  else expect(screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' }).querySelector('.workspace-picture img')?.getAttribute('src')).toBe(job.images[1].url);
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('mất phản hồi POST thì kiểm tra mã cũ trước khi cho tạo tiếp', async () => {
  vi.mocked(api.createImagineJob).mockRejectedValue(new api.ImagineRequestUncertainError('request-1234567890'));
  vi.mocked(api.checkImagineRequest).mockResolvedValue(job);
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'mèo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lượt vừa gửi' }));
  await screen.findByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' });
  expect(api.checkImagineRequest).toHaveBeenCalledWith('request-1234567890');
  expect(api.createImagineJob).toHaveBeenCalledOnce();
});

it('tải thêm ảnh cũ mà không mất lượt mới trong thư viện', async () => {
  const page = Array.from({ length: 40 }, (_, index) => ({ ...job, id: `job-${index}`, images: [{ ...job.images[0], id: `image-${index}` }] }));
  vi.mocked(api.listImagineJobs).mockResolvedValueOnce(page).mockResolvedValueOnce([{ ...job, id: 'older', prompt: 'Ảnh rất cũ' }]);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh cũ hơn' }));
  await screen.findByRole('button', { name: 'Xem ảnh 1: Ảnh rất cũ' });
  expect(api.listImagineJobs).toHaveBeenLastCalledWith('job-39');
  expect(screen.getAllByRole('button', { name: /Xem ảnh 1:/ })).toHaveLength(41);
});

it('mở lịch sử tải đúng ảnh cha nằm ngoài trang thư viện hiện tại', async () => {
  const child = { ...job, id: 'child', prompt: 'Lượt sửa sau', images: [{ ...job.images[0], id: 'child-image' }],
    source_images: [{ ...editedJob.source_image!, parent_job_id: job.id, parent_image_id: 'img-2' }] };
  vi.mocked(api.listImagineJobs).mockResolvedValue([child]);
  vi.mocked(api.getImagineJob).mockResolvedValue(job);
  await open();
  view();
  const details = screen.getByText('Lịch sử chỉnh sửa').closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  const original = await within(details).findByRole('button', { name: job.prompt });
  expect(api.getImagineJob).toHaveBeenCalledWith(job.id, expect.any(AbortSignal));
  fireEvent.click(original);
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  expect(dialog.querySelector('.workspace-picture img')!.getAttribute('src')).toBe(job.images[1].url);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Dùng ảnh này' }));
  expect(screen.getByRole('img', { name: 'Ảnh gốc để chỉnh sửa' }).getAttribute('src')).toBe(job.images[1].url);
});

it('FileReader về muộn không khôi phục ảnh đã bị gỡ', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  await screen.findByRole('img', { name: 'Ảnh gốc để chỉnh sửa' });
  let reader!: { result: string; onload: () => void };
  vi.stubGlobal('FileReader', class {
    result = ''; onload = () => {}; onerror = () => {};
    readAsDataURL() { reader = this; }
  });
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  fireEvent.click(screen.getByRole('button', { name: 'Gỡ ảnh gốc' }));
  await act(async () => { reader.result = `data:image/png;base64,${png}`; reader.onload(); });
  expect(screen.queryByRole('img', { name: /Ảnh gốc để chỉnh sửa|Ảnh tham chiếu/ })).toBeNull();
});
afterEach(() => vi.unstubAllGlobals());
/** Giả lập điện thoại: CSS đổi bố cục ở mốc 720px, còn JS đọc cùng mốc qua matchMedia. */
function stubPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn() }));
}
/** Mở khung xem ảnh đầu tiên; Dùng lại mô tả, Tạo thêm, ảnh gốc và Xóa ảnh nằm trong đó. */
function view(name: RegExp = /^Xem ảnh 1: /) { fireEvent.click(screen.getByRole('button', { name })); }
async function open() {
  const view = render(<Imagine {...props} />);
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
  return view;
}

it('chỉ hiện Loading chính cho tới khi tải xong thư viện, đổi tab không tải lại', async () => {
  const request = deferred<api.ImagineJob[]>();
  vi.mocked(api.listImagineJobs).mockReturnValue(request.promise);
  const view = render(<Imagine {...props} />);
  expect(screen.getByRole('status', { name: 'Loading' }).classList.contains('brand-loading--screen')).toBe(true);
  expect(screen.queryByLabelText('Bức ảnh bạn muốn tạo')).toBeNull();
  expect(screen.queryByText('Đang mở bộ ảnh của bạn')).toBeNull();
  view.rerender(<Imagine {...props} active={false} />);
  expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
  await act(async () => request.resolve([job]));
  view.rerender(<Imagine {...props} />);
  expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull();
  expect(screen.getByLabelText('Bức ảnh bạn muốn tạo')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Xem ảnh 1:/ })).toBeTruthy();
  expect(api.listImagineJobs).toHaveBeenCalledOnce();
});

it('gửi đúng các lựa chọn trong ô nhập', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Mèo trắng đội mũ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: '2K', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Tỉ lệ: Tự động' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: '16:9' }));
  fireEvent.click(screen.getByRole('button', { name: 'Số ảnh: 1 ảnh' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: '2 ảnh' }));
  expect(screen.getByRole('button', { name: 'Tỉ lệ: 16:9' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByRole('button', { name: /Xem ảnh 1:/ });
  expect(api.createImagineJob).toHaveBeenCalledWith({
    prompt: expect.stringContaining('Mèo trắng'), quality: 'medium', resolution: '2k', aspect_ratio: '16:9', n: 2,
  });
});

it('keeps the request and draft across tab switches, without stealing chat focus', async () => {
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(request.promise);
  const view = await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: job.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  fireEvent.submit(screen.getByLabelText('Bức ảnh bạn muốn tạo').closest('form')!);
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
  view.rerender(<><Imagine {...props} active={false} /><input aria-label="Trò chuyện" /></>);
  screen.getByLabelText('Trò chuyện').focus();
  await act(async () => request.resolve(job));
  expect(document.activeElement).toBe(screen.getByLabelText('Trò chuyện'));
  view.rerender(<Imagine {...props} />);
  await screen.findByRole('button', { name: /Xem ảnh 1:/ });
  expect((screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement).value).toBe(job.prompt);
  expect(api.listImagineJobs).toHaveBeenCalledTimes(1);
});

it('waits for gallery loading before accepting a generation request', async () => {
  const loading = deferred<api.ImagineJob[]>();
  vi.mocked(api.listImagineJobs).mockReturnValueOnce(loading.promise);
  render(<Imagine {...props} />);
  expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy();
  expect(screen.queryByLabelText('Bức ảnh bạn muốn tạo')).toBeNull();
  expect(api.createImagineJob).not.toHaveBeenCalled();
  await act(async () => loading.resolve([job]));
  expect(screen.getByRole('button', { name: /Xem ảnh 1:/ })).toBeTruthy();
});

it('keeps the prompt when generation fails, then allows another attempt', async () => {
  vi.mocked(api.createImagineJob).mockRejectedValueOnce(new Error('Peto đang bận.'));
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: job.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  expect((await screen.findByRole('alert')).textContent).toContain('Peto đang bận.');
  expect((screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement).value).toBe(job.prompt);
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByRole('button', { name: /Xem ảnh 1:/ });
});

it('retries loading without losing the draft', async () => {
  vi.mocked(api.listImagineJobs).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([job]);
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Đang viết' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại' }));
  await screen.findByRole('button', { name: /Xem ảnh 1:/ });
  expect((screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement).value).toBe('Đang viết');
});

it('lượt chưa có ảnh nói rõ lý do; xóa phải xác nhận, xóa lỗi thì lượt ở lại', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([{ ...job, status: 'failed', images: [], error: 'Peto chưa tạo được ảnh.' }]);
  vi.mocked(api.deleteImagineJob).mockRejectedValueOnce(new Error('Chưa xóa được')).mockResolvedValue();
  await open();
  expect(screen.getByText('Peto chưa tạo được ảnh.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Xóa lượt ảnh:/ }));
  expect(api.deleteImagineJob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Giữ lại' }));
  expect(api.deleteImagineJob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Xóa lượt ảnh:/ }));
  const dialog = screen.getByRole('dialog', { name: 'Xóa lượt ảnh này?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa lượt', exact: true }));
  await within(dialog).findByRole('alert');
  expect(screen.getByText('Peto chưa tạo được ảnh.')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa lượt', exact: true }));
  await waitFor(() => expect(screen.queryByText('Peto chưa tạo được ảnh.')).toBeNull());
});

it('xóa một bản sửa trong khung xem thì về ảnh chính, ảnh trong lưới vẫn còn', async () => {
  const child: api.ImagineJob = { ...job, id: 'child', prompt: 'Thêm mũ', root_image_id: 'img-1', edit_parent_image_id: 'img-1', status: 'complete',
    images: [{ id: 'child-image', mime: 'image/png', url: '/api/imagine/images/child-image' }] };
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.getImagineWorkspace).mockResolvedValue({ root_image_id: 'img-1', root_job: job, jobs: [child] });
  vi.mocked(api.deleteImagineImage).mockResolvedValue({ job_deleted: true });
  await open();
  view();
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Phiên bản 1' }));
  // Bản sửa mang câu lệnh sửa, nên không mời dùng lại hay tạo thêm từ nó.
  expect(within(dialog).queryByRole('button', { name: 'Tạo thêm' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa ảnh' }));
  const confirm = screen.getByRole('dialog', { name: 'Xóa ảnh này?' });
  expect(confirm.textContent).toContain('ảnh chính vẫn còn');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xóa ảnh' }));
  await waitFor(() => expect(window.location.pathname).toBe('/imagine/img-1/img-1'));
  expect(api.deleteImagineImage).toHaveBeenCalledWith('child-image');
  expect(within(dialog).queryByRole('button', { name: 'Phiên bản 1' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Quay lại', exact: true }));
  expect(screen.getAllByRole('button', { name: /^Xem ảnh \d: / })).toHaveLength(2);
});

it('opens the correct image, navigates the set, downloads it and closes with Escape', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  await open();
  fireEvent.click(screen.getByRole('button', { name: /Xem ảnh 1:/ }));
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  expect(within(dialog).getByRole('img', { hidden: true }).getAttribute('src')).toBe(job.images[0].url);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Sau →' }));
  expect(within(dialog).getByRole('link', { name: /Tải ảnh xuống/ }).getAttribute('href')).toBe(job.images[1].url + '?download=1');
  fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  view();
  fireEvent.click(screen.getByRole('button', { name: 'Dùng lại mô tả' }));
  expect((screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement).value).toBe(job.prompt);
  expect(screen.getByRole('button', { name: 'Chi tiết' }).getAttribute('aria-pressed')).toBe('true');
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('returns to login when the image request is unauthorized', async () => {
  vi.mocked(api.createImagineJob).mockRejectedValue(new api.UnauthorizedError());
  await open();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: job.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await waitFor(() => expect(props.onUnauthorized).toHaveBeenCalledTimes(1));
});

it('xem trước ảnh đính kèm, giữ ảnh khi lỗi rồi gửi lại đúng nội dung', async () => {
  vi.mocked(api.createImagineJob).mockRejectedValueOnce(new Error('Peto đang bận.')).mockResolvedValue(editedJob);
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  const preview = await screen.findByRole('img', { name: 'Ảnh gốc để chỉnh sửa' });
  expect(preview.getAttribute('src')).toBe('data:image/png;base64,' + png);
  expect(api.createImagineJob).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'), { target: { value: 'Thêm mũ tím' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await screen.findByText('Peto đang bận.');
  expect(screen.getByRole('img', { name: 'Ảnh gốc để chỉnh sửa' })).toBe(preview);
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe('Thêm mũ tím');
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await screen.findByRole('button', { name: /^Xem ảnh 2:/ });
  expect(api.createImagineJob).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: 'Thêm mũ tím', source_image: { data: png } }));
  expect(vi.mocked(api.createImagineJob).mock.calls[1][0]).not.toHaveProperty('source_image_id');
  expect(screen.getAllByRole('button', { name: /Xem ảnh \d:/ })).toHaveLength(2);
});

it('gỡ ảnh trở về tạo ảnh mới, không gửi lại ảnh đã gỡ', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files: [sourceFile()] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Gỡ ảnh gốc' }));
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: 'Mèo trắng' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await screen.findByRole('button', { name: /Xem ảnh 1:/ });
  expect(vi.mocked(api.createImagineJob).mock.calls[0][0]).not.toHaveProperty('source_image');
  expect(vi.mocked(api.createImagineJob).mock.calls[0][0]).not.toHaveProperty('source_image_id');
});

it.each([
  [new File(['ghi chú'], 'ghi-chu.txt', { type: 'text/plain' })],
  [new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'qua-lon.png', { type: 'image/png' })],
  Array.from({ length: 6 }, sourceFile),
])('từ chối tệp sai loại, quá lớn hoặc nhiều ảnh trước khi gọi dịch vụ: %#', async (...files) => {
  await open();
  fireEvent.change(screen.getByLabelText('Chọn ảnh để sửa'), { target: { files } });
  await screen.findByRole('alert');
  expect(screen.queryByRole('img', { name: 'Ảnh gốc để chỉnh sửa' })).toBeNull();
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('sửa đúng ảnh đã chọn trong bộ ảnh mà không tải lên lần nữa', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.createImagineJob).mockResolvedValue({ ...editedJob, id: 'edited-2' });
  await open();
  fireEvent.click(screen.getByRole('button', { name: /Xem ảnh 2:/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Dùng ảnh này' }));
  expect(screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Ảnh gốc để chỉnh sửa' }).getAttribute('src')).toBe(job.images[1].url);
  expect(document.activeElement).toBe(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'));
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe(job.prompt);
  expect(api.createImagineJob).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Dùng ảnh này' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Bạn muốn sửa gì trong ảnh?'), { target: { value: 'Đổi nền' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ source_image_id: 'img-2', aspect_ratio: 'auto' })));
  expect(vi.mocked(api.createImagineJob).mock.calls[0][0]).not.toHaveProperty('source_image');
});

it('xem và dùng lại đúng ảnh gốc của lượt sửa', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([editedJob]);
  await open();
  view();
  expect(screen.getByText('Đã chỉnh sửa')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh gốc' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: 'Xóa ảnh' })).toBeNull();
  expect(dialog.querySelector('.workspace-picture img')!.getAttribute('src')).toBe(editedJob.source_image!.url);
  expect(within(dialog).queryByRole('button', { name: 'Sau →' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Quay lại' }));
  view();
  fireEvent.click(screen.getByRole('button', { name: 'Dùng lại mô tả' }));
  expect((screen.getByLabelText('Bạn muốn sửa gì trong ảnh?') as HTMLTextAreaElement).value).toBe(job.prompt);
  fireEvent.click(screen.getByRole('button', { name: 'Sửa ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ source_image_id: 'source-1' })));
});

it('nhận ảnh kéo thả và ảnh dán vào ô nhập', async () => {
  await open();
  const form = screen.getByLabelText('Bức ảnh bạn muốn tạo').closest('form')!;
  fireEvent.drop(form, { dataTransfer: { files: [sourceFile()] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Gỡ ảnh gốc' }));
  fireEvent.paste(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { clipboardData: { files: [sourceFile()] } });
  await screen.findByRole('button', { name: 'Gỡ ảnh gốc' });
  expect(api.createImagineJob).not.toHaveBeenCalled();
});

it('menu tỉ lệ mở ở mục đang chọn, đi bằng phím, Escape trả về nút, chạm ngoài thì đóng', async () => {
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(request.promise);
  await open();
  const ratio = screen.getByRole('button', { name: 'Tỉ lệ: Tự động' });
  fireEvent.click(ratio);
  expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: 'Tự động' }));
  // Hai cột: mũi tên xuống nhảy cả hàng.
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: '16:9' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(ratio);
  fireEvent.click(ratio);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.change(screen.getByLabelText('Bức ảnh bạn muốn tạo'), { target: { value: job.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  expect((screen.getByRole('button', { name: 'Tỉ lệ: Tự động' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Số ảnh: 1 ảnh' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => request.resolve(job));
});

it('điện thoại: chất lượng và cỡ ảnh gộp một nút; cuộn thì ô nhập thu gọn, bấm vào mở lại, chạm ra ngoài thì thu', async () => {
  stubPhone();
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Chất lượng và cỡ ảnh: Nhanh · 1K' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Chi tiết · 2K' }));
  const gallery = document.querySelector('.imagine-gallery')!, dock = document.querySelector('.studio-dock')!;
  Object.defineProperty(gallery, 'clientHeight', { value: 700 });
  gallery.scrollTop = 300; fireEvent.scroll(gallery);
  expect(dock.classList.contains('small')).toBe(true);
  expect(screen.queryByRole('group', { name: 'Tùy chọn tạo ảnh' })).toBeNull();
  const input = screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement;
  act(() => { input.focus(); });
  expect(dock.classList.contains('small')).toBe(false);
  fireEvent.pointerDown(document.body);
  expect(dock.classList.contains('small')).toBe(true);
  expect(document.activeElement).not.toBe(input);
  fireEvent.change(input, { target: { value: 'Mèo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ quality: 'medium', resolution: '2k' })));
});

it('xóa từng ảnh trong thư viện: lượt còn ảnh thì ở lại, xóa ảnh cuối thì lượt biến mất', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.deleteImagineImage).mockResolvedValueOnce({ job_deleted: false }).mockResolvedValueOnce({ job_deleted: true });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả' }));
  const library = screen.getByRole('dialog', { name: 'Thư viện ảnh' });
  const removeFirstTile = async () => {
    fireEvent.click(within(library).getByRole('button', { name: 'Chọn' }));
    fireEvent.click(within(library).getAllByRole('button', { name: /^Chọn ảnh: / })[0]);
    fireEvent.click(within(library).getByRole('button', { name: 'Xóa' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Xóa ảnh này?' })).getByRole('button', { name: 'Xóa ảnh' }));
    await within(library).findByRole('button', { name: 'Chọn' });
  };

  await removeFirstTile();
  expect(api.deleteImagineImage).toHaveBeenLastCalledWith('img-1');
  // Bộ ảnh phía sau được đồng bộ nhưng không nhận focus khi thư viện đang mở.
  expect(screen.getAllByRole('button', { name: /^Xem ảnh \d: /, hidden: true })).toHaveLength(1);
  expect(within(library).getAllByRole('button', { name: /^Xem ảnh: / })).toHaveLength(1);

  await removeFirstTile();
  expect(api.deleteImagineImage).toHaveBeenLastCalledWith('img-2');
  expect(document.querySelectorAll('.generation-tile')).toHaveLength(0);
  expect(within(library).getByText('Chưa có ảnh nào. Ảnh bạn tạo sẽ hiện ở đây.')).toBeTruthy();
});

it('nút thích trong khung xem ảnh lưu lên máy chủ, lỗi thì trả lại', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.setImagineImageLiked).mockRejectedValueOnce(new Error('Chưa lưu được, thử lại nhé.'));
  await open();
  fireEvent.click(screen.getByRole('button', { name: /Xem ảnh 2:/ }));
  const dialog = screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' });
  const like = () => within(dialog).getByRole('button', { name: 'Thích' });
  expect(like().getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(like());
  expect(like().getAttribute('aria-pressed')).toBe('true');
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Chưa lưu được');
  expect(like().getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(like());
  await waitFor(() => expect(api.setImagineImageLiked).toHaveBeenLastCalledWith('img-2', true));
  expect(like().getAttribute('aria-pressed')).toBe('true');
  expect(within(dialog).queryByRole('alert')).toBeNull();
});

it('điện thoại: bấm tạo ảnh thì ô nhập bỏ focus và vẫn giữ mô tả', async () => {
  stubPhone();
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(request.promise);
  await open();
  const input = screen.getByLabelText('Bức ảnh bạn muốn tạo') as HTMLTextAreaElement;
  act(() => { input.focus(); });
  fireEvent.change(input, { target: { value: job.prompt } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo ảnh', exact: true }));
  expect(document.activeElement).not.toBe(input);
  await act(async () => request.resolve(job));
  expect(document.activeElement).not.toBe(input);
  expect(input.value).toBe(job.prompt);
});

it('gửi chỉnh sửa trong khung xem dùng đúng ảnh, một kết quả và chống gửi trùng', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  const request = deferred<api.ImagineJob>();
  vi.mocked(api.createImagineJob).mockReturnValue(request.promise);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2: Mèo trên mặt trăng' }));
  fireEvent.change(screen.getByLabelText('Mô tả chỉnh sửa ảnh'), { target: { value: 'Đổi nền thành biển' } });
  fireEvent.click(screen.getByRole('combobox', { name: 'Tỉ lệ ảnh chỉnh sửa' }));
  fireEvent.click(screen.getByRole('option', { name: '3:4' }));
  const send = screen.getByRole('button', { name: 'Gửi chỉnh sửa ảnh' });
  fireEvent.click(send); fireEvent.click(send);
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledTimes(1));
  expect(api.createImagineJob).toHaveBeenCalledWith({ prompt: 'Đổi nền thành biển', quality: 'medium', resolution: '2k', aspect_ratio: '3:4', n: 1, source_image_id: 'img-2', edit_parent_image_id: 'img-2' });
  await act(async () => request.resolve({ ...job, id: 'next', root_image_id: 'img-2', status: 'running', images: [] }));
  expect(screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeTruthy();
  expect(screen.getByText('Peto đang chỉnh sửa ảnh…')).toBeTruthy();
});

it('lỗi chỉnh sửa giữ mô tả trong khung xem để người dùng sửa hoặc thử lại', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.createImagineJob).mockRejectedValue(new Error('Không nhận được ảnh nguồn.'));
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }));
  const input = screen.getByLabelText('Mô tả chỉnh sửa ảnh');
  fireEvent.change(input, { target: { value: 'Thêm chiếc mũ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi chỉnh sửa ảnh' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Không nhận được ảnh nguồn.');
  expect((input as HTMLTextAreaElement).value).toBe('Thêm chiếc mũ');
  expect(screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeTruthy();
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
});

it('chỉnh sửa chưa xác nhận giữ khung xem để kiểm tra lượt cũ và không tự gửi lại', async () => {
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.createImagineJob).mockRejectedValue(new api.ImagineRequestUncertainError('workspace-request'));
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 1: Mèo trên mặt trăng' }));
  fireEvent.change(screen.getByLabelText('Mô tả chỉnh sửa ảnh'), { target: { value: 'Đổi màu mũ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi chỉnh sửa ảnh' }));
  await screen.findByRole('button', { name: 'Kiểm tra lượt vừa gửi' });
  expect(screen.getByRole('dialog', { name: 'Xem ảnh đã tạo' })).toBeTruthy();
  expect(api.createImagineJob).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('button', { name: 'Gửi chỉnh sửa ảnh' }) as HTMLButtonElement).disabled).toBe(true);
});

it('mở URL phiên bản, chọn ảnh cũ để sửa tiếp và giữ thư viện chỉ có ảnh chính', async () => {
  const child: api.ImagineJob = { ...job, id: 'child', status: 'complete', root_image_id: 'img-1', edit_parent_image_id: 'img-1',
    images: [{ id: 'version-1', mime: 'image/png', url: '/api/imagine/images/version-1' }] };
  vi.mocked(api.listImagineJobs).mockResolvedValue([job]);
  vi.mocked(api.getImagineWorkspace).mockResolvedValue({ root_image_id: 'img-1', root_job: job, jobs: [child] });
  window.history.replaceState(null, '', '/imagine/img-1/version-1');
  await open();
  const dialog = await screen.findByRole('dialog', { name: 'Xem ảnh đã tạo' });
  await waitFor(() => expect(dialog.querySelector('.workspace-picture img')?.getAttribute('src')).toBe(child.images[0].url));
  const rail = within(dialog).getByRole('navigation', { name: 'Lịch sử chỉnh sửa ảnh' });
  expect(within(rail).getByRole('button', { name: 'Phiên bản 1' }).getAttribute('aria-current')).toBe('true');
  fireEvent.click(within(rail).getByRole('button', { name: 'Ảnh chính', exact: true }));
  expect(window.location.pathname).toBe('/imagine/img-1/img-1');
  fireEvent.change(screen.getByLabelText('Mô tả chỉnh sửa ảnh'), { target: { value: 'Sửa từ ảnh gốc' } });
  vi.mocked(api.createImagineJob).mockResolvedValue({ ...child, id: 'branch', images: [{ ...child.images[0], id: 'branch-image' }] });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi chỉnh sửa ảnh' }));
  await waitFor(() => expect(api.createImagineJob).toHaveBeenCalledWith(expect.objectContaining({ source_image_id: 'img-1', edit_parent_image_id: 'img-1' })));
  await waitFor(() => expect(window.location.pathname).toBe('/imagine/img-1/branch-image'));
  expect(screen.getByRole('button', { name: 'Phiên bản 1', exact: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Phiên bản 2', exact: true })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại', exact: true }));
  expect(document.querySelectorAll('.generation-tile')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả', exact: true }));
  expect(screen.getAllByRole('button', { name: `Xem ảnh: ${job.prompt}`, exact: true })).toHaveLength(2);
});
