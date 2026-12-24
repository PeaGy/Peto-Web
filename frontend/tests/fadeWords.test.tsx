import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../src/features/chat/ChatMessage';

const message = (content: string, writing: boolean) => <ChatMessage message={{ role: 'assistant', content }} live={writing}
  writing={writing} onPreview={() => {}} />;
const words = (box: ParentNode) => [...box.querySelectorAll('.fade-word')].map(item => item.textContent);

describe('chữ trả lời hiện dần từng từ', () => {
  it('từ đã có giữ nguyên phần tử nên chỉ từ mới hiện dần; xong lượt không còn thẻ thừa', async () => {
    const { container, rerender } = render(message('Pagani **thiên về', true));
    const before = [...container.querySelectorAll('.fade-word')];
    expect(words(container)).toEqual(['Pagani ', 'thiên ', 'về']);
    rerender(message('Pagani **thiên về nghệ thuật** hơn', true));
    // Chữ đang chạy có thể vẽ trễ một nhịp (useStreamingText).
    await waitFor(() => expect(words(container).map(word => word!.trim())).toEqual(['Pagani', 'thiên', 'về', 'nghệ', 'thuật', 'hơn']));
    const after = [...container.querySelectorAll('.fade-word')];
    expect(before.every((item, index) => item === after[index])).toBe(true);
    rerender(message('Pagani **thiên về nghệ thuật** hơn', false));
    expect(container.querySelector('.fade-word')).toBeNull();
    expect(container.querySelector('[data-message-content]')!.textContent).toBe('Pagani thiên về nghệ thuật hơn');
  });

  it('không đụng code và chỉ dùng cho hai khối cuối', () => {
    const { container } = render(message('Khối một\n\nKhối hai\n\nDùng `npm run dev` nhé', true));
    const blocks = [...container.querySelectorAll('[data-message-content] > p')];
    expect(blocks.map(block => words(block).length)).toEqual([0, 2, 2]);
    expect(container.querySelector('code')!.innerHTML).toBe('npm run dev');
    expect(words(render(message('từ '.repeat(1400), true)).container)).toEqual([]);
  });
});
