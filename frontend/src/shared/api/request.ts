/**
 * Mất mạng thì `fetch` ném TypeError chữ tiếng Anh ("Failed to fetch"), và nhiều chỗ đưa thẳng err.message ra màn hình
 * (27/12/2026). Mọi lời gọi máy chủ Peto đi qua `apiFetch` để lỗi đó luôn là một câu tiếng Việt. Vẫn là TypeError, nên các
 * chỗ đang tự phân biệt `instanceof TypeError` không đổi.
 */
export class NetworkError extends TypeError {
  constructor() {
    super('Mất kết nối. Bạn kiểm tra lại mạng nhé.');
    this.name = 'NetworkError';
  }
}

export const apiFetch: typeof fetch = async (...args) => {
  try {
    return await fetch(...args);
  } catch (err) {
    throw err instanceof TypeError ? new NetworkError() : err;
  }
};

/** Câu báo khi máy chủ trả lỗi mà không kèm lời giải thích. 5xx thường là lúc Peto đang khởi động lại. */
export function statusMessage(status: number): string {
  return status >= 500 ? 'Máy chủ Peto đang bận. Bạn thử lại sau ít phút nhé.' : `Yêu cầu không hợp lệ (${status}).`;
}
