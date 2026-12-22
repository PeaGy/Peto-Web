import { useRef, useState } from 'react';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Composer from '../src/features/chat/Composer';
import { recallSent, sentTexts } from '../src/features/chat/sentHistory';
import { singleImageFit } from '../src/features/chat/sentImageSize';
import { joinDraft } from '../src/features/chat/draftLinks';
import type { DraftFile } from '../src/features/chat/files';

const image = (id: string): DraftFile => ({ id, file: new File(['x'], `${id}.png`, { type: 'image/png' }), previewUrl: `blob:${id}` });

function Harness({ initial = '', texts = [], start = [], streaming = false }: { initial?: string; texts?: string[]; start?: DraftFile[]; streaming?: boolean }) {
  const [draft, setDraft] = useState(initial), [files, setFiles] = useState(start);
  return <Composer draft={draft} onDraftChange={setDraft} files={files} onAddFiles={vi.fn()} onRemoveFile={id => setFiles(now => now.filter(file => file.id !== id))}
    streaming={streaming} stopping={false} canSend onSubmit={vi.fn()} onStop={vi.fn()} effort="low" efforts={[{ value: 'low', label: 'Thấp', hint: '' }]}
    onEffortChange={vi.fn()} webSearch="auto" onToggleWeb={vi.fn()} menuDisabled={false} model="peto" models={[]} onModelChange={vi.fn()}
    formRef={useRef(null)} boxRef={useRef(null)} textareaRef={useRef(null)} fileRef={useRef(null)} contextKey="A" sentTexts={() => texts} />;
}
const area = () => screen.getByRole('textbox', { name: 'Nhắn cho Peto' }) as HTMLTextAreaElement;
/** Bấm phím với con trỏ ở cuối như lúc đang gõ; trả về true nếu ô nhắn đã nhận phím. */
function press(key: string, options = {}) {
  const event = createEvent.keyDown(area(), { key, ...options });
  fireEvent(area(), event);
  return event.defaultPrevented;
}
const end = () => area().setSelectionRange(area().value.length, area().value.length);

beforeEach(() => { vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; }); });
afterEach(() => vi.unstubAllGlobals());

describe('gọi lại tin đã gửi', () => {
  it('lấy tin của người dùng, mới nhất trước, bỏ tin chỉ có tệp và tin lặp liền nhau', () => {
    expect(sentTexts([{ role: 'user', content: 'một' }, { role: 'assistant', content: 'đáp' }, { role: 'user', content: 'hai' },
      { role: 'user', content: 'hai' }, { role: 'user', content: '  ' }])).toEqual(['hai', 'một']);
  });
  it('không đè lên chữ đang viết và dừng ở tin cũ nhất', () => {
    expect(recallSent(['hai', 'một'], 'đang viết', -1, true)).toBeNull();
    expect(recallSent(['hai', 'một'], '', 1, true)).toEqual({ at: 0, text: 'hai' });
    expect(recallSent(['hai', 'một'], 'một', 1, true)).toBeNull();
    expect(recallSent([], '', -1, true)).toBeNull();
    expect(recallSent(['hai'], '', -1, false)).toBeNull();
  });
  it('↑ đi về tin cũ hơn, ↓ quay lại rồi trả ô trống', () => {
    render(<Harness texts={['hai\ndòng hai', 'một']} />);
    expect(press('ArrowUp')).toBe(true); expect(area().value).toBe('hai\ndòng hai');
    end(); expect(press('ArrowUp')).toBe(true); expect(area().value).toBe('một');
    end(); expect(press('ArrowUp')).toBe(false);
    end(); press('ArrowDown'); expect(area().value).toBe('hai\ndòng hai');
    end(); press('ArrowDown'); expect(area().value).toBe('');
    expect(press('ArrowDown')).toBe(false);
  });
  it('sửa tin vừa gọi lại, đưa con trỏ vào giữa hoặc giữ phím phụ thì mũi tên chạy như thường', () => {
    render(<Harness texts={['hai', 'một']} />);
    expect(press('ArrowUp', { shiftKey: true })).toBe(false);
    press('ArrowUp'); area().setSelectionRange(1, 1); expect(press('ArrowUp')).toBe(false);
    fireEvent.change(area(), { target: { value: 'hai thêm' } }); end();
    expect(press('ArrowUp')).toBe(false); expect(area().value).toBe('hai thêm');
  });
  it('đã có thẻ link thì không gọi lại, để link không bị mất', () => {
    render(<Harness texts={['một']} initial={joinDraft('', ['https://example.com/a'])} />);
    expect(press('ArrowUp')).toBe(false);
    expect(screen.getByRole('button', { name: 'Gỡ link example.com › a' })).toBeTruthy();
  });
});

describe('ảnh trong ô nhắn', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  });
  it('bấm ảnh để xem to, chuyển được giữa các ảnh nháp, khung xem nằm ngoài form', () => {
    render(<Harness start={[image('a'), image('b')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem b.png' }));
    const viewer = screen.getByRole('dialog', { name: 'Xem ảnh đính kèm' });
    expect(viewer.closest('form')).toBeNull();
    expect(viewer.querySelector('img')?.getAttribute('src')).toBe('blob:b');
    fireEvent.click(screen.getByRole('button', { name: 'Ảnh trước' }));
    expect(viewer.querySelector('img')?.getAttribute('src')).toBe('blob:a');
    fireEvent.click(screen.getByRole('button', { name: 'Đóng ảnh' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('gỡ đúng ảnh; đang trả lời thì chưa gỡ được', () => {
    const view = render(<Harness start={[image('a'), image('b')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ a.png' }));
    expect(screen.queryByRole('button', { name: 'Xem a.png' })).toBeNull();
    view.rerender(<Harness streaming />);
    expect((screen.getByRole('button', { name: 'Gỡ b.png' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('cỡ ảnh duy nhất trong tin đã gửi', () => {
  it.each([
    [undefined, 240, 240, 'center'], [{ width: 960, height: 600 }, 240, 150, 'center'], [{ width: 540, height: 1080 }, 120, 240, 'center'],
    [{ width: 400, height: 4000 }, 60, 240, 'center top'], [{ width: 4000, height: 400 }, 240, 60, 'left center'],
    [{ width: 100, height: 80 }, 100, 80, 'center'], [{ width: 1, height: 1 }, 48, 48, 'center'],
  ])('%o', (dimensions, width, height, objectPosition) => {
    expect(singleImageFit(dimensions)).toEqual({ width, height, objectPosition });
  });
});
