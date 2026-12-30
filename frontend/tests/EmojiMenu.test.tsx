import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import EmojiMenu from '../src/shared/emoji/EmojiMenu';

const sent = vi.fn();
function Box() {
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  return <div>
    <EmojiMenu area={area} />
    <textarea ref={area} aria-label="Ô nhắn" value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === 'Escape') sent(event.key); }} />
  </div>;
}
const box = () => screen.getByLabelText<HTMLTextAreaElement>('Ô nhắn');
const rows = () => screen.queryAllByRole('option').map(row => row.textContent);
const active = () => screen.getByRole('option', { selected: true }).textContent;
/** Gõ từng chữ như bàn phím. */
async function type(text: string) {
  for (const char of text) fireEvent.input(box(), { target: { value: box().value + char }, inputType: 'insertText' });
  await act(async () => { await new Promise(done => setTimeout(done, 90)); });
}
async function start(text: string) {
  sent.mockClear();
  render(<Box />);
  box().focus();
  await type(':');
  await vi.waitFor(async () => { await import('../src/shared/emoji/emojiList.txt?raw'); });
  await type(text);
}

describe('bảng gợi ý emoji', () => {
  it('hiện từ hai chữ sau dấu ":", ↑ ↓ xoay vòng, Enter chèn chứ không gửi', async () => {
    await start('s');
    expect(rows()).toEqual([]);
    await type('o');
    expect(rows()).toHaveLength(8);
    expect(active()).toBe('😭:sob:');
    expect(box().getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { selected: true }).id);
    fireEvent.keyDown(box(), { key: 'ArrowUp' });
    expect(active()).toBe('🆘:sos:');
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'ArrowDown' });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(box().value).toBe('⚽');
    expect(rows()).toEqual([]);
    expect(sent).not.toHaveBeenCalled();
    expect(box().hasAttribute('aria-activedescendant')).toBe(false);
    // Bảng đóng rồi thì Enter là gửi như thường.
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(sent).toHaveBeenCalledWith('Enter');
  });

  it('Esc đóng bảng, không lọt ra ngoài, gõ tiếp mã đó không mở lại', async () => {
    await start('so');
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(rows()).toEqual([]);
    expect(sent).not.toHaveBeenCalled();
    await type('b');
    expect(rows()).toEqual([]);
    await type(': :la');
    expect(box().value).toBe(':sob: :la');
    expect(rows()[0]).toBe('😆:laughing:');
  });

  it('gõ đủ :sob: thì tự đổi; dán vào thì để yên', async () => {
    await start('sob');
    await type(':');
    expect(box().value).toBe('😭');
    fireEvent.input(box(), { target: { value: 'dán :fire:' }, inputType: 'insertFromPaste' });
    expect(box().value).toBe('dán :fire:');
  });

  it('bấm vào hàng thì chèn đúng chỗ, giữ chữ hai bên', async () => {
    await start('so');
    fireEvent.input(box(), { target: { value: 'ôi  trời' } });
    box().setSelectionRange(3, 3);
    fireEvent.input(box(), { target: { value: 'ôi :fir trời' }, inputType: 'insertText' });
    box().setSelectionRange(7, 7);
    fireEvent.input(box(), { inputType: 'insertText' });
    await type('');
    const fire = screen.getAllByRole('option').find(row => row.textContent?.includes(':fire:'))!;
    fireEvent.click(fire);
    expect(box().value).toBe('ôi 🔥 trời');
    expect(box().selectionStart).toBe(5);
  });

  it('đang ghép chữ bằng bộ gõ thì phím Enter thuộc về bộ gõ', async () => {
    await start('so');
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 });
    expect(box().value).toBe(':so');
    expect(rows()).toHaveLength(8);
  });

  it('không có emoji khớp hay rời ô chữ thì không có bảng', async () => {
    await start('zzq');
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.input(box(), { target: { value: ':so' }, inputType: 'insertText' });
    expect(rows()).toHaveLength(8);
    fireEvent.blur(box());
    expect(rows()).toEqual([]);
  });
});
