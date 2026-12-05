import { render, waitFor } from '@testing-library/react';
import katex from 'katex';
import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../src/features/chat/ChatMessage';
import { balanceTex, closePendingFormula, findPendingFormula, partialFormula } from '../src/features/chat/growingFormula';
import { loadMarkdownExtra } from '../src/shared/markdown/markdownExtras';

// Vẽ dần công thức đang viết (chủ web chọn mẫu "Vẽ dần" ngày 5/12/2026).
const renders = (tex: string, display: boolean) => {
  try { katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore' }); return true; }
  catch { return false; }
};
const close = (text: string) => closePendingFormula(text, findPendingFormula(text), renders);

describe('tìm công thức chưa đóng', () => {
  it.each([
    ['Ta có:\n\n$$x^{2}+\\frac{b}{', 8],
    ['Cộng $\\frac{b^{2}}{4a', 5],
    ['Ta có $$x+1$$ và $$y', 17],
    // Thấy trên Grok thật 5/12/2026: công thức trong câu bắt đầu bằng số, và `$` vừa mở chưa có chữ.
    ['Ví dụ $2x^2-7x+', 6],
    ['Mẫu chung là $4a^', 13],
    ['Chia được vì $a \\neq 0$. $', 25],
  ])('%j', (text, start) => {
    expect(findPendingFormula(text)?.start).toBe(start);
  });

  it.each([
    'Công thức $$x$$ đã xong và $y$ cũng xong.',
    'Giá là $5 mỗi tháng',
    'Giá $2.50 một ly',
    'Khoảng $20 USD',
    'Khoảng $ 20',
    '```bash\necho $$PID\n',
    'Gọi `echo $HOME',
    'Dấu \\$ được escape',
  ])('không phải công thức đang viết: %j', text => {
    expect(findPendingFormula(text)).toBeNull();
  });
});

describe('đóng tạm công thức', () => {
  it('đóng ngoặc nhọn, \\left và môi trường theo thứ tự lồng nhau', () => {
    expect(balanceTex('\\frac{b}{')).toBe('\\frac{b}{}');
    expect(balanceTex('\\left(x+\\frac{b}{2a')).toBe('\\left(x+\\frac{b}{2a}\\right.');
    expect(balanceTex('\\begin{aligned} x &= \\sqrt{a')).toBe('\\begin{aligned} x &= \\sqrt{a}\\end{aligned}');
    expect(balanceTex('\\{a, b')).toBe('\\{a, b');
  });

  it('lùi về phần dài nhất KaTeX dựng được', () => {
    expect(partialFormula('x^{2}+\\frac{b}{a}x+\\fr', true, renders)).toBe('x^{2}+\\frac{b}{a}x+');
    expect(partialFormula('x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2', true, renders)).toBe('x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2}');
    expect(partialFormula('\\frac{b}', true, renders)).toBe('');
  });

  it('công thức riêng dòng thành khối, công thức trong câu giữ trong dòng', () => {
    expect(close('Ta có:\n\n$$x^{2}+\\frac{b}{')).toEqual({ text: 'Ta có:\n\n$$\nx^{2}+\\frac{b}{}\n$$', growing: true });
    expect(close('Cộng $\\frac{b^{2}}{4a')).toEqual({ text: 'Cộng $\\frac{b^{2}}{4a}$', growing: true });
  });

  it('công thức trong câu bắt đầu bằng số cũng vẽ dần, `$` trơ trọi thì tạm ẩn', () => {
    expect(close('Ví dụ $2x^2-7x+')).toEqual({ text: 'Ví dụ $2x^2-7x+$', growing: true });
    expect(close('Mẫu chung là $4a^')).toEqual({ text: 'Mẫu chung là $4a$', growing: true });
    expect(close('cho cả hai dấu của $')).toEqual({ text: 'cho cả hai dấu của ', growing: false });
    // Chỉ có số ở cuối: chưa biết là `$3x^2` hay `$3 mỗi tháng`, tạm ẩn chứ không vẽ thành công thức.
    expect(close('Phương trình cần giải là $3')).toEqual({ text: 'Phương trình cần giải là ', growing: false });
    expect(close('Giá $2.50')).toEqual({ text: 'Giá ', growing: false });
    expect(close('Gói A giá $5 mỗi tháng')).toEqual({ text: 'Gói A giá $5 mỗi tháng', growing: false });
  });

  it('chưa có KaTeX hay chưa dựng được gì thì tạm ẩn', () => {
    const text = 'Ta có:\n\n$$x^{2}+1';
    expect(closePendingFormula(text, findPendingFormula(text), undefined)).toEqual({ text: 'Ta có:\n\n', growing: false });
    expect(close('Ta có $\\frac')).toEqual({ text: 'Ta có ', growing: false });
  });

  it('chữ không có công thức dở thì giữ nguyên', () => {
    expect(close('Giá là $5 mỗi tháng')).toEqual({ text: 'Giá là $5 mỗi tháng', growing: false });
  });
});

describe('tin nhắn đang chạy vẽ dần công thức', () => {
  const show = (content: string, writing: boolean) => render(<ChatMessage message={{ role: 'assistant', content }}
    live={writing} writing={writing} onPreview={() => {}} onEdit={() => {}} />).container;

  it('công thức đang viết hiện mờ, không còn $$ thô; xong thì rõ hẳn', async () => {
    loadMarkdownExtra('math');
    const box = show('Đưa về dạng:\n\n$$\\left(x+\\frac{b}{2a}\\right)^{2}=\\frac{b^{2}-4ac}{4a', true);
    await waitFor(() => expect(box.querySelector('.katex.math-growing')).not.toBeNull());
    expect(box.querySelector('[data-message-content]')!.textContent).not.toContain('$$');
    expect(box.querySelector('.katex-error')).toBeNull();
    expect(box.querySelector('.katex-display .math-growing')).not.toBeNull();

    const done = show('Đưa về dạng:\n\n$$\\left(x+\\frac{b}{2a}\\right)^{2}=\\frac{b^{2}-4ac}{4a^{2}}$$', false);
    await waitFor(() => expect(done.querySelector('.katex-display')).not.toBeNull());
    expect(done.querySelector('.math-growing')).toBeNull();
  });

  it('câu trả lời đã dừng giữ đúng chữ đã viết', async () => {
    loadMarkdownExtra('math');
    const box = show('Ta có $$x^{2}+1', false);
    expect(box.querySelector('.math-growing')).toBeNull();
    expect(box.textContent).toContain('x^{2}+1');
  });
});
