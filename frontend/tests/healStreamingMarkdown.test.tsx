import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../src/features/chat/ChatMessage';
import { healStreamingMarkdown } from '../src/features/chat/healStreamingMarkdown';

// Vá Markdown viết dở của câu trả lời đang chạy (5/12/2026, remend).
describe('healStreamingMarkdown', () => {
  it.each([
    ['Đây là **chữ đậm', 'Đây là **chữ đậm**'],
    ['Một *nghiêng', 'Một *nghiêng*'],
    ['Gọi hàm `print(', 'Gọi hàm `print(`'],
    ['~~gạch', '~~gạch~~'],
    ['- mục một\n- mục **hai', '- mục một\n- mục **hai**'],
    // Khoảng trắng cuối giữ nguyên (remend tự cắt nó).
    ['**đậm ', '**đậm** '],
  ])('đóng dấu còn mở: %j', (input, output) => {
    expect(healStreamingMarkdown(input)).toBe(output);
  });

  // Thấy trên Grok thật 5/12/2026: "…hiểu.\n\n**" lộ dấu sao trước khi tên tin kế tiếp tới.
  it.each([
    ['**', ''],
    ['Tin 1: **', 'Tin 1: '],
    ['- **', '- '],
    ['*', ''],
    ['Câu ~~', 'Câu '],
    ['Gọi `', 'Gọi '],
  ])('tạm ẩn dấu mở chưa có chữ: %j', (input, output) => {
    expect(healStreamingMarkdown(input)).toBe(output);
  });

  it('không ẩn dấu đóng hay dấu nằm trong code', () => {
    expect(healStreamingMarkdown('**Tin a**')).toBe('**Tin a**');
    expect(healStreamingMarkdown('```python\nx = 2 **')).toBe('```python\nx = 2 **');
  });

  it('link còn dở chỉ hiện chữ, ảnh còn dở chưa hiện', () => {
    expect(healStreamingMarkdown('Xem [trang này](https://vi.wikipedia.org/wi')).toBe('Xem trang này');
    expect(healStreamingMarkdown('**Xem [trang](https://x')).toBe('**Xem trang**');
    expect(healStreamingMarkdown('Ảnh ![mèo](https://a.b/c')).toBe('Ảnh ');
  });

  it('để nguyên dấu trích nguồn còn dở ở cuối cho plugin trích dẫn ẩn', () => {
    expect(healStreamingMarkdown('Theo nguồn [web:1')).toBe('Theo nguồn [web:1');
    expect(healStreamingMarkdown('*nghiêng [web:1')).toBe('*nghiêng* [web:1');
    expect(healStreamingMarkdown('Theo [[3]](https://example.com/a')).toBe('Theo [[3]](https://example.com/a');
    expect(healStreamingMarkdown('Đúng vậy citeturn0')).toBe('Đúng vậy citeturn0');
  });

  it('không đụng vào khối code, code một dòng hay công thức đang viết', () => {
    const fence = '```js\nconst a = b[0](x';
    expect(healStreamingMarkdown(fence)).toBe(fence);
    expect(healStreamingMarkdown('```python\nprint("**")')).toBe('```python\nprint("**")');
    expect(healStreamingMarkdown('Gọi `a[b](c')).toBe('Gọi `a[b](c`');
    expect(healStreamingMarkdown('$$\n\\frac{a}{')).toBe('$$\n\\frac{a}{');
  });

  it('chữ đã trọn vẹn thì giữ nguyên', () => {
    for (const text of ['Đoạn **đậm** và *nghiêng* với [link](https://example.com).', 'mảng a[0', 'Ký hiệu 2 * 3 = 6',
      'Theo nguồn [web:1] rồi.']) {
      expect(healStreamingMarkdown(text)).toBe(text);
    }
  });
});

describe('câu trả lời đang chạy hiện Markdown viết dở', () => {
  const show = (content: string, writing: boolean) => render(<ChatMessage message={{ role: 'assistant', content }}
    live={writing} writing={writing} onPreview={() => {}} onEdit={() => {}} />).container;

  it('đoạn mới mới có dấu ** thì chưa hiện gì', () => {
    const box = show('Đoạn trước xong rồi.\n\n**', true);
    expect(box.textContent).toContain('Đoạn trước xong rồi.');
    expect(box.textContent).not.toContain('*');
  });

  it('chữ đậm chưa đóng hiện đậm ngay, không có dấu sao thô', () => {
    const box = show('Mở đầu.\n\nĐây là **chữ đậm', true);
    expect(screen.getByText('chữ đậm').tagName).toBe('STRONG');
    expect(box.textContent).not.toContain('**');
  });

  it('link còn dở hiện chữ thường, dấu trích nguồn còn dở vẫn ẩn', () => {
    const box = show('Xem [trang này](https://vi.wikipedia.org/wi', true);
    expect(box.querySelector('a')).toBeNull();
    expect(box.textContent).toContain('Xem trang này');
    expect(box.textContent).not.toContain('](');
    expect(show('Theo nguồn [web:1', true).textContent).not.toContain('[web');
  });

  it('câu trả lời đã dừng giữa chừng giữ đúng chữ đã viết', () => {
    const box = show('Đây là **chữ đậm', false);
    expect(box.textContent).toContain('**chữ đậm');
    expect(box.querySelector('strong')).toBeNull();
  });
});
