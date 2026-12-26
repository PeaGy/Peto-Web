import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, NetworkError, statusMessage } from '../src/shared/api/request';

afterEach(() => vi.restoreAllMocks());

describe('gọi máy chủ Peto', () => {
  it('mất mạng thì báo bằng tiếng Việt, vẫn là TypeError cho các chỗ đang phân biệt', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const err = await apiFetch('/api/x').catch(reason => reason);
    expect(err).toBeInstanceOf(NetworkError);
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).toBe('Mất kết nối. Bạn kiểm tra lại mạng nhé.');
  });

  it('chủ động hủy thì giữ nguyên lý do hủy', async () => {
    const stop = new DOMException('Dừng', 'AbortError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(stop);
    await expect(apiFetch('/api/x')).rejects.toBe(stop);
  });

  it('máy chủ đang khởi động lại không bị gọi là yêu cầu không hợp lệ', () => {
    expect(statusMessage(502)).toContain('Máy chủ Peto đang bận');
    expect(statusMessage(400)).toContain('400');
  });
});
