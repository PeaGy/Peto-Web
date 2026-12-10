import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountTetris, tetrisEngine, tetrisFrame } from '../src/features/chat/indicator/tetrisMark';

// Ô Tetris ở dòng "Đang làm" (11/12/2026): chủ web thấy vệt trắng nét đứt ở mép phải và dưới, và thấy cả lưới "nổ"
// khi chưa đủ hàng (thật ra là thua ván). Giờ mỗi khung xóa cả canvas theo điểm ảnh thật, và thua ván thì mờ dần.

const N = 6;

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'devicePixelRatio');
});

/** Math.random lặp lại được, để ván chơi giống nhau mỗi lần chạy test. */
function seeded(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

describe('tự chơi', () => {
  it('chỉ hàng đầy mới chớp; thua ván thì các khối mờ dần, không chớp cả lưới', () => {
    vi.spyOn(Math, 'random').mockImplementation(seeded(7));
    const engine = tetrisEngine('autoplay');
    let cleared = 0, fading = 0;
    for (let i = 0; i < 20000; i++) {
      engine.update(0.05);
      const frame = tetrisFrame();
      engine.render(frame);
      const rows = new Set<number>();
      frame.flash.forEach((value, k) => { if (value > 0) rows.add(Math.floor(k / N)); });
      for (const y of rows) {
        for (let x = 0; x < N; x++) expect(frame.cells[y * N + x], `hàng ${y} chớp mà chưa đầy`).toBeGreaterThan(0);
      }
      if (rows.size) cleared++;
      if (frame.fade < 1) {
        fading++;
        expect(rows.size).toBe(0);
        expect(frame.fade).toBeGreaterThanOrEqual(0);
      }
    }
    // Ván 6×6 vừa xóa được hàng vừa hay thua, nên cả hai cảnh đều phải xuất hiện.
    expect(cleared).toBeGreaterThan(0);
    expect(fading).toBeGreaterThan(0);
  });
});

describe('vẽ lên canvas', () => {
  it('tỉ lệ 137,5%: canvas 28px, mỗi khung xóa cả 28×28 điểm ảnh thật rồi mới phóng 1,4 lần để vẽ', () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.375 });
    const calls: string[] = [];
    const ctx = {
      fillStyle: '', globalAlpha: 1,
      setTransform: (...args: number[]) => calls.push(`setTransform ${args.join(',')}`),
      clearRect: (...args: number[]) => calls.push(`clearRect ${args.join(',')}`),
      beginPath: () => {}, roundRect: () => {}, fill: () => {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    let frames = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      if (frames++ < 3) callback(frames * 16);
      return frames;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const canvas = document.createElement('canvas');
    const stop = mountTetris(canvas, 'autoplay', 20, false);
    expect(canvas.width).toBe(28);
    expect(canvas.height).toBe(28);
    const clears = calls.filter(call => call.startsWith('clearRect'));
    expect(clears.length).toBeGreaterThanOrEqual(3);
    expect(new Set(clears)).toEqual(new Set(['clearRect 0,0,28,28']));
    const first = calls.indexOf('clearRect 0,0,28,28');
    expect(calls[first - 1]).toBe('setTransform 1,0,0,1,0,0');
    expect(calls[first + 1]).toBe('setTransform 1.4,0,0,1.4,0,0');
    stop();
  });
});
