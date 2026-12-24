import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as api from '../src/shared/api/api';
import UsageSettings, { percentLabel } from '../src/features/settings/UsageSettings';
import UsageNotice from '../src/features/settings/UsageNotice';
import { statusLine } from '../src/features/settings/usageView';

const NOW = 1_795_400_000;
const usage: api.WeeklyUsage = {
  measuring: false, unlimited: false, tier: 'basic', tier_label: 'Free',
  started_at: NOW - 4 * 86_400 - 3600, resets_at: NOW + 3 * 86_400 - 3600, used_percent: 47.4,
  groups: [
    { key: 'chat', label: 'Trò chuyện', percent: 24.2 }, { key: 'agent', label: 'Peto Agent', percent: 22.8 },
    { key: 'companion', label: 'Companion', percent: 0.4 }, { key: 'imagine', label: 'Tạo ảnh', percent: 0 },
  ],
  session: { hours: 5, share_percent: 30, started_at: NOW - 2 * 3600, resets_at: NOW + 3 * 3600, used_percent: 22 },
  blocked: null, resets: [], unpriced_calls: 0,
};

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW * 1000); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Cài đặt → Mức dùng (mẫu Hai thanh)', () => {
  it('hiện hai thanh Phiên hiện tại và Tuần này, vạch "Bây giờ" và từng mục', async () => {
    vi.spyOn(api, 'getUsage').mockResolvedValue(usage);
    const { container } = render(<UsageSettings open onUnauthorized={() => {}} />);
    expect(await screen.findByRole('img', { name: 'Tuần này: đã dùng 47%' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Phiên hiện tại: đã dùng 22%' })).toBeTruthy();
    expect(screen.getByText('Gói Free')).toBeTruthy();
    expect(screen.getByText('Bây giờ: ngày 5/7')).toBeTruthy();
    expect(screen.getByText('Bây giờ: 2 giờ 0 phút / 5 giờ')).toBeTruthy();
    expect(container.querySelector('.usage-groups')!.textContent).toContain('Companion <1%');
    expect(screen.getByText('Mỗi phiên 5 giờ dùng tối đa 30% mức tuần. Dùng hết thì chờ tới lúc đặt lại.')).toBeTruthy();
    expect(screen.getByText(/Chưa có lượt đặt lại nào/)).toBeTruthy();
    // Ngày 5/7 (khoảng 60% tuần) mà mới dùng 47%: đúng nhịp.
    expect(screen.getByText(/^Đúng nhịp\. Bạn sẽ tới lúc đặt lại vào .+ \d+\/\d+ mà vẫn còn dư\.$/)).toBeTruthy();
    // Dòng Tuần này luôn kèm ngày, vì ngày đặt lại có thể trùng thứ với hôm nay.
    expect(screen.getByText(/^Đặt lại \d\d:\d\d, .+ \d+\/\d+$/)).toBeTruthy();
  });

  it('đang tải thì hai thanh và các hàng đã có tên, không báo số giả cho trình đọc màn hình', () => {
    vi.spyOn(api, 'getUsage').mockReturnValue(new Promise(() => {}));
    const { container } = render(<UsageSettings open onUnauthorized={() => {}} />);
    expect(screen.getByRole('status', { name: 'Đang tải mức dùng' })).toBeTruthy();
    for (const name of ['Phiên hiện tại', 'Tuần này', 'Tuần này dùng vào đâu']) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    for (const node of screen.getAllByText('0%')) expect(node.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(container.querySelector('.usage-track-fill')).toBeNull();
  });

  it('dùng nhanh hơn nhịp tuần thì nói thẳng', () => {
    expect(statusLine({ ...usage, used_percent: 90 }, NOW)).toMatch(/^Đang dùng nhanh hơn nhịp tuần/);
    expect(statusLine({ ...usage, unlimited: true }, NOW)).toBe('Tài khoản chủ web không bị giới hạn; số dưới đây để đo.');
    expect(statusLine({ ...usage, measuring: true }, NOW)).toBe('Đang đo thử, chưa giới hạn.');
    expect(statusLine({ ...usage, started_at: null, resets_at: null }, NOW)).toBe('Tuần mới bắt đầu từ lần dùng tới.');
  });

  it('vượt 100% thì thanh vẫn vừa khung', async () => {
    vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, unlimited: true, used_percent: 150 });
    const { container } = render(<UsageSettings open onUnauthorized={() => {}} />);
    expect(await screen.findByRole('img', { name: 'Tuần này: đã dùng 150%' })).toBeTruthy();
    const fills = container.querySelectorAll<HTMLElement>('.usage-track-fill');
    expect(fills[1].style.width).toBe('100%');
  });

  it('bấm Dùng ngay thì dùng lượt đặt lại và hiện mức dùng mới', async () => {
    vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, used_percent: 100,
      blocked: { scope: 'week', resets_at: usage.resets_at!, message: 'Bạn đã dùng hết mức dùng tuần này.' },
      resets: [{ id: 7, granted_at: NOW - 3600, expires_at: NOW + 6 * 86_400 }] });
    const spend = vi.spyOn(api, 'applyUsageReset').mockResolvedValue({ ...usage, used_percent: 0, started_at: NOW, resets_at: NOW + 7 * 86_400,
      groups: usage.groups.map(group => ({ ...group, percent: 0 })), resets: [] });
    render(<UsageSettings open onUnauthorized={() => {}} />);
    expect(await screen.findByText(/^Đã hết mức tuần\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dùng ngay' }));
    expect(await screen.findByRole('img', { name: 'Tuần này: đã dùng 0%' })).toBeTruthy();
    expect(spend).toHaveBeenCalledWith(7);
    expect(screen.queryByRole('button', { name: 'Dùng ngay' })).toBeNull();
  });

  it('tài khoản chủ web không có mục lượt đặt lại', async () => {
    vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, unlimited: true });
    render(<UsageSettings open onUnauthorized={() => {}} />);
    expect(await screen.findByText('Tài khoản chủ web không bị giới hạn; số dưới đây để đo.')).toBeTruthy();
    expect(screen.queryByText('Lượt đặt lại')).toBeNull();
  });

  it('phần trăm làm tròn, phần lẻ dưới 1% không thành 0%', () => {
    expect(percentLabel(0)).toBe('0%');
    expect(percentLabel(0.3)).toBe('<1%');
    expect(percentLabel(47.4)).toBe('47%');
  });
});

describe('Lời báo mức dùng phía trên ô nhắn', () => {
  const props = { refreshKey: 0, onOpenUsage: () => {}, onUnauthorized: () => {} };

  it('nhắc ở 80%, ẩn được và không nhắc lại mốc đó trong tuần', async () => {
    const getter = vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, used_percent: 86 });
    const blocked = vi.fn();
    const { unmount } = render(<UsageNotice {...props} onBlockedChange={blocked} />);
    expect(await screen.findByText('86%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ẩn lời nhắc mức dùng' }));
    expect(screen.queryByText('86%')).toBeNull();
    unmount();
    getter.mockClear();
    render(<UsageNotice {...props} onBlockedChange={blocked} />);
    await vi.waitFor(() => expect(getter).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText('86%')).toBeNull();
    expect(blocked).toHaveBeenLastCalledWith(null);
  });

  it('bị chặn thì báo giờ đặt lại, báo lên App và có nút dùng lượt đặt lại', async () => {
    const message = 'Bạn đã dùng hết mức dùng tuần này. Mức dùng đặt lại lúc 13:00, Chủ nhật 13/12.';
    vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, used_percent: 100,
      blocked: { scope: 'week', resets_at: usage.resets_at!, message },
      resets: [{ id: 3, granted_at: NOW, expires_at: NOW + 86_400 }] });
    const spend = vi.spyOn(api, 'applyUsageReset').mockResolvedValue({ ...usage, used_percent: 0, blocked: null, resets: [] });
    const blocked = vi.fn();
    render(<UsageNotice {...props} onBlockedChange={blocked} />);
    expect(await screen.findByText('Hết mức dùng tuần này.')).toBeTruthy();
    expect(blocked).toHaveBeenCalledWith(message);
    fireEvent.click(screen.getByRole('button', { name: 'Dùng lượt đặt lại' }));
    await vi.waitFor(() => expect(blocked).toHaveBeenLastCalledWith(null));
    expect(spend).toHaveBeenCalledWith(3);
  });

  it('hết phiên thì chỉ mở được trang Mức dùng', async () => {
    vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage,
      blocked: { scope: 'session', resets_at: NOW + 3600, message: 'Bạn đã dùng hết mức của phiên 5 giờ này.' } });
    const open = vi.fn();
    render(<UsageNotice {...props} onOpenUsage={open} onBlockedChange={() => {}} />);
    expect(await screen.findByText('Hết mức của phiên 5 giờ.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Xem mức dùng' }));
    expect(open).toHaveBeenCalled();
  });

  it('tài khoản chủ web thì không hiện gì', async () => {
    const getter = vi.spyOn(api, 'getUsage').mockResolvedValue({ ...usage, used_percent: 150, unlimited: true });
    const { container } = render(<UsageNotice {...props} onBlockedChange={() => {}} />);
    await vi.waitFor(() => expect(getter).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe('');
  });
});
