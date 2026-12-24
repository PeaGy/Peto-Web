import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AgentDevices from '../src/features/settings/AgentDevices';
import { dayTimeLabel } from '../src/features/settings/settingsDates';
import * as api from '../src/shared/api/api';

vi.mock('../src/shared/api/api', async (original) => ({
  ...await original<typeof import('../src/shared/api/api')>(),
  listAgentDevices: vi.fn(), revokeAgentDevice: vi.fn(), revokeAllAgentDevices: vi.fn(),
}));

const NOW = new Date(2026, 11, 11, 15, 0).getTime() / 1000;
const devices: api.AgentDevices = {
  devices: [
    { id: 'd1', name: 'DESKTOP-BINH', created_at: new Date(2026, 10, 13, 16, 53).getTime() / 1000, last_used_at: NOW - 300 },
    { id: 'd2', name: 'LAPTOP-TRUONG', created_at: new Date(2025, 7, 24, 9, 5).getTime() / 1000, last_used_at: NOW - 3 * 86400 },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
});

it('mỗi máy một hàng: tên, lần dùng gần nhất, ngày nối; máy dùng gần nhất có nhãn; ngắt một máy phải bấm hai lần', async () => {
  vi.mocked(api.listAgentDevices).mockResolvedValue(devices);
  vi.mocked(api.revokeAgentDevice).mockResolvedValue();
  render(<AgentDevices open onUnauthorized={vi.fn()} />);
  const [first, second] = within(await screen.findByRole('list')).getAllByRole('listitem');
  expect(first.textContent).toContain('DESKTOP-BINHDùng gần nhất');
  expect(first.textContent).toContain('Hôm nay lúc 14:55 · nối từ 13/11');
  expect(second.textContent).toContain('8/12 lúc 15:00 · nối từ 24/8/2025');
  expect(second.textContent).not.toContain('Dùng gần nhất');

  const button = screen.getByRole('button', { name: 'Ngắt DESKTOP-BINH' });
  fireEvent.click(button);
  expect(button.textContent).toBe('Bấm lần nữa để ngắt');
  // Rời khỏi nút thì thôi chờ, bấm lại vẫn là lần đầu.
  fireEvent.blur(button);
  expect(button.textContent).toBe('Ngắt');
  fireEvent.click(button);
  expect(api.revokeAgentDevice).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByText('DESKTOP-BINH')).toBeNull());
  expect(api.revokeAgentDevice).toHaveBeenCalledWith('d1');
  expect(screen.getByText('LAPTOP-TRUONG')).toBeTruthy();
});

it('ngắt mọi máy cần bấm hai lần', async () => {
  vi.mocked(api.listAgentDevices).mockResolvedValue(devices);
  vi.mocked(api.revokeAllAgentDevices).mockResolvedValue();
  render(<AgentDevices open onUnauthorized={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ngắt mọi máy' }));
  expect(api.revokeAllAgentDevices).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Bấm lần nữa để ngắt mọi máy' }));
  expect(await screen.findByText(/Chưa có máy nào/)).toBeTruthy();
  expect(api.revokeAllAgentDevices).toHaveBeenCalledTimes(1);
});

it('chưa có máy thì chỉ trang tải và peto login; lỗi tải thì cho thử lại', async () => {
  vi.mocked(api.listAgentDevices).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ devices: [] });
  render(<AgentDevices open onUnauthorized={vi.fn()} />);
  expect((await screen.findByRole('alert')).textContent).toContain('Chưa tải được danh sách máy');
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  const empty = await screen.findByText(/Chưa có máy nào/);
  expect(empty.textContent).toContain('peto login');
  expect(within(empty).getByRole('link', { name: 'trang tải Peto Agent' }).getAttribute('href')).toBe('/download/');
  expect(screen.queryByRole('button', { name: 'Ngắt mọi máy' })).toBeNull();
});

it('phiên hết hạn thì về màn đăng nhập', async () => {
  vi.mocked(api.listAgentDevices).mockRejectedValue(new api.UnauthorizedError());
  const onUnauthorized = vi.fn();
  render(<AgentDevices open onUnauthorized={onUnauthorized} />);
  await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
});

it('lúc tải thì tiêu đề hiện ngay, hàng là khối xám cho tới khi có danh sách', async () => {
  let finish!: (value: api.AgentDevices) => void;
  vi.mocked(api.listAgentDevices).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const { container } = render(<AgentDevices open onUnauthorized={vi.fn()} />);
  expect(screen.getByRole('heading', { name: 'Máy chạy Peto Agent' })).toBeTruthy();
  expect(screen.getByRole('status', { name: 'Đang tải danh sách máy' })).toBeTruthy();
  expect(container.querySelectorAll('[data-state="waiting"]').length).toBeGreaterThan(0);
  finish(devices);
  expect(await screen.findByText('LAPTOP-TRUONG')).toBeTruthy();
  expect(container.querySelector('[data-state="waiting"]')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});

it('ngày giờ theo trình duyệt, thêm năm khi khác năm nay', () => {
  const at = (...parts: [number, number, number, number, number]) => dayTimeLabel(new Date(...parts).getTime() / 1000, NOW);
  expect(at(2026, 11, 11, 0, 1)).toBe('Hôm nay lúc 00:01');
  expect(at(2026, 11, 10, 23, 59)).toBe('Hôm qua lúc 23:59');
  expect(at(2026, 0, 5, 7, 3)).toBe('5/1 lúc 07:03');
  expect(at(2024, 11, 31, 23, 59)).toBe('31/12/2024 lúc 23:59');
});
