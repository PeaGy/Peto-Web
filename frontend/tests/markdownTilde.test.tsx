import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../src/features/chat/ChatMessage';

const draw = (content: string) => render(<ChatMessage message={{ role: 'assistant', content }} live={false} writing={false}
  onPreview={() => {}} onEdit={() => {}} />).container.querySelector('[data-message-content]')!;

describe('dấu ngã trong câu trả lời', () => {
  it('"~" cuối câu không gạch ngang cả đoạn ở giữa, đúng câu bị báo ngày 2/12/2026', () => {
    const el = draw("Mình thì không có tay để xoay hộ cậu đâu, đừng mơ ♡~. Nhưng đưa trạng thái (màu từng mặt, hoặc ký hiệu WCA) "
      + "thì mình chỉ nước được, kiểu R U R' U' cho tới khi cậu chóng mặt~.");
    expect(el.querySelector('del')).toBeNull();
    expect(el.textContent).toContain('đừng mơ ♡~. Nhưng');
    expect(el.textContent).toContain('chóng mặt~.');
  });

  it('gạch ngang thật bằng hai dấu ngã, bảng và danh sách việc vẫn như cũ', () => {
    const el = draw('Giá ~~500k~~ còn 300k.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] xong');
    expect(el.querySelector('del')?.textContent).toBe('500k');
    expect(el.querySelector('table')).toBeTruthy();
    expect(el.querySelector('input[type="checkbox"]')).toBeTruthy();
  });
});
