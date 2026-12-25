// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import JumpButton from '../src/features/chat/JumpButton';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const button = () => document.querySelector<HTMLButtonElement>('.jump-latest');

it('đang trả lời thì báo ba chấm, xong thì về mũi tên', () => {
  const view = render(<JumpButton show busy onJump={() => {}} />);
  expect(screen.getByRole('button', { name: 'Tin mới nhất' }).dataset.busy).toBe('true');
  view.rerender(<JumpButton show busy={false} onJump={() => {}} />);
  expect(button()!.dataset.busy).toBeUndefined();
});

it('ẩn thì không bấm được nữa, mờ đi rồi mới rời trang; hiện lại giữa chừng thì ở lại', () => {
  const view = render(<JumpButton show={false} busy={false} onJump={() => {}} />);
  expect(button()).toBeNull();
  view.rerender(<JumpButton show busy={false} onJump={() => {}} />);
  view.rerender(<JumpButton show={false} busy={false} onJump={() => {}} />);
  expect(button()!.dataset.leaving).toBe('true');
  expect(screen.queryByRole('button')).toBeNull();
  act(() => { vi.advanceTimersByTime(100); });
  view.rerender(<JumpButton show busy={false} onJump={() => {}} />);
  act(() => { vi.advanceTimersByTime(500); });
  expect(screen.getByRole('button', { name: 'Tin mới nhất' }).dataset.leaving).toBeUndefined();
  view.rerender(<JumpButton show={false} busy={false} onJump={() => {}} />);
  act(() => { vi.advanceTimersByTime(200); });
  expect(button()).toBeNull();
});

it('phân biệt bấm chuột với bấm bằng bàn phím, và chỉ lần bấm mới có mũi tên rơi', () => {
  const onJump = vi.fn();
  const view = render(<JumpButton show busy={false} onJump={onJump} />);
  fireEvent.click(button()!, { detail: 1 });
  view.rerender(<JumpButton show={false} busy={false} onJump={onJump} />);
  expect(button()!.dataset.pressed).toBe('true');
  act(() => { vi.advanceTimersByTime(200); });
  view.rerender(<JumpButton show busy={false} onJump={onJump} />);
  view.rerender(<JumpButton show={false} busy={false} onJump={onJump} />);
  expect(button()!.dataset.pressed).toBeUndefined();
  view.rerender(<JumpButton show busy={false} onJump={onJump} />);
  fireEvent.click(button()!, { detail: 0 });
  expect(onJump.mock.calls).toEqual([[false], [true]]);
});
