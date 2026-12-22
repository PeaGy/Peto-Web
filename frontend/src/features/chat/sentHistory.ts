import type { Message } from '../../shared/api/api';

/** Các tin người dùng đã gửi trong hội thoại đang mở, mới nhất trước; bỏ tin chỉ có tệp và tin lặp liền nhau. */
export function sentTexts(messages: Message[]): string[] {
  const texts: string[] = [];
  for (let index = messages.length - 1; index >= 0; index--) {
    const { role, content } = messages[index];
    if (role === 'user' && content.trim() && content !== texts[texts.length - 1]) texts.push(content);
  }
  return texts;
}

/**
 * Phím ↑ và ↓ trong ô nhắn gọi lại tin cũ (22/12/2026, theo Peto Harness). Bắt đầu từ ô trống và chỉ đi tiếp khi chữ
 * trong ô còn đúng là tin vừa gọi lại, nên không bao giờ đè lên chữ đang viết. Trả null thì để phím chạy như thường.
 */
export function recallSent(texts: string[], draft: string, at: number, older: boolean): { at: number; text: string } | null {
  const from = draft === '' ? -1 : texts[at] === draft ? at : null;
  if (from === null) return null;
  const next = from + (older ? 1 : -1);
  if (next < -1 || next >= texts.length) return null;
  return { at: next, text: next < 0 ? '' : texts[next] };
}
