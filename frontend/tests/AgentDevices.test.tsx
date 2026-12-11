import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AgentDevices, { deviceTime } from '../src/features/settings/AgentDevices';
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

it('bảng máy như của Claude: tên, lúc kết nối, lần dùng cuối; nút ⋯ ngắt từng máy', async () => {
  vi.mocked(api.listAgentDevices).mockResolvedValue(devices);
  vi.mocked(api.revokeAgentDevice).mockResolvedValue();
  render(<AgentDevices open onUnauthorized={vi.fn()} />);
  const table = await screen.findByRole('table');
  expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(
    ['Máy', 'Kết nối lúc', 'Dùng lần cuối', 'Thao tác']);
  const row = within(table).getByRole('row', { name: /DESKTOP-BINH/ });
  expect(row.textContent).toContain('13/11, 16:53');
  expect(row.textContent).toContain('11/12, 14:55');
  expect(within(table).getByRole('row', { name: /LAPTOP-TRUONG/ }).textContent).toContain('24/8/2025, 09:05');
  expect(screen.queryByText(/bước/)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Tùy chọn cho DESKTOP-BINH' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Ngắt kết nối' }));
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

it('giờ theo trình duyệt, thêm năm khi khác năm nay', () => {
  expect(deviceTime(new Date(2026, 0, 5, 7, 3).getTime() / 1000, NOW)).toBe('5/1, 07:03');
  expect(deviceTime(new Date(2024, 11, 31, 23, 59).getTime() / 1000, NOW)).toBe('31/12/2024, 23:59');
});
