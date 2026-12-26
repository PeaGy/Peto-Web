import { describe, expect, it } from 'vitest';
import { DOTS_LOOP, dotAt, dotFrames } from '../src/features/chat/jumpDots';

const FRAME = 1000 / 60;
const times = Array.from({ length: Math.floor(DOTS_LOOP / FRAME) }, (_, at) => at * FRAME);

describe('ba chấm trên nút xuống cuối', () => {
  it('xoay vòng: mỗi chấm đi hết bề ngang, ở gần thì to, ở xa thì nhỏ', () => {
    for (const dot of [0, 1, 2]) {
      const spin = times.filter(time => time < 3667).map(time => dotAt(dot, time));
      expect(Math.min(...spin.map(at => at.x))).toBeLessThan(-7);
      expect(Math.max(...spin.map(at => at.x))).toBeGreaterThan(7);
      expect(Math.max(...spin.map(at => at.size))).toBeGreaterThan(4);
      expect(Math.min(...spin.map(at => at.size))).toBeLessThan(2.5);
      // Vòng chao cả lên lẫn xuống, và không ra khỏi nút 36px.
      expect(Math.max(...spin.map(at => at.y))).toBeGreaterThan(1.5);
      expect(Math.min(...spin.map(at => at.y))).toBeLessThan(-1.5);
      expect(Math.max(...spin.map(at => Math.hypot(at.x, at.y) + at.size / 2))).toBeLessThan(15);
    }
  });

  it('liền mạch cả lúc lặp lại: không có khung nào nhảy xa', () => {
    for (const dot of [0, 1, 2]) for (const time of times) {
      const a = dotAt(dot, time), b = dotAt(dot, (time + FRAME) % DOTS_LOOP);
      expect(Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(a.size - b.size)).toBeLessThan(1.2);
    }
    const frames = dotFrames(0, 4);
    expect(frames.at(-1)).toEqual(frames[0]);
  });
});
