/**
 * Ba chấm trên nút xuống cuối (27/12/2026), theo chuyển động đo từng khung trên claude.ai: ba chấm nằm trên một vòng tròn
 * nhìn gần như ngang mắt, chấm ở gần thì to, vòng ra sau thì nhỏ, và vòng chao lên rồi chao xuống. Hết hai vòng thì chụm
 * thành một chấm nhỏ, bung ra, thở một nhịp rồi xoay tiếp. Tính sẵn các khung rồi giao cho Web Animations để vẫn mượt lúc
 * chữ đang chạy.
 */
const SPIN = 3667, GATHER = 500, OPEN = 533, BREATHE = 1333;
export const DOTS_LOOP = SPIN + GATHER + OPEN + BREATHE;

const RADIUS = 7.2, SIZE = 3.25, DEPTH = 0.25, TURN = 1650, RAMP = 500;
/** Lúc nghỉ: hai chấm hai bên ở phía gần, chấm giữa ở phía xa. */
const REST = [5 / 6, 3 / 2, 1 / 6].map(turns => turns * Math.PI);

const smooth = (value: number) => value * value * (3 - 2 * value);
/** Góc đã xoay sau `time` ms: lấy đà trong RAMP rồi đều. */
const spun = (time: number) => (2 * Math.PI / TURN) * (time < RAMP ? RAMP * ((time / RAMP) ** 3 - (time / RAMP) ** 4 / 2) : time - RAMP / 2);

/** Chỗ đứng (px, tính từ giữa nút) và đường kính của chấm `dot` (0 trái, 1 giữa, 2 phải) ở mốc `time` của vòng lặp. */
export function dotAt(dot: number, time: number) {
  let angle = REST[dot], radius = RADIUS, tilt = 0, scale = 1;
  if (time < SPIN + GATHER) {
    angle -= spun(time);
    const wave = Math.sin(2 * Math.PI * Math.min(1, time / SPIN));
    tilt = 0.5 * wave * Math.abs(wave);
    const near = Math.max(0, time - SPIN) / GATHER;
    radius *= 1 - smooth(near);
    scale = 1 + 0.35 * Math.sin(Math.PI * near) - 0.5 * near ** 3;
  } else if (time < SPIN + GATHER + OPEN) {
    const open = (time - SPIN - GATHER) / OPEN;
    radius *= 1 - (1 - Math.max(0, open - 0.4) / 0.6) ** 3;
    scale = open < 0.4 ? 0.5 + smooth(open / 0.4) : 1 + 0.5 * (1 - (open - 0.4) / 0.6) ** 3;
  } else {
    const breath = (1 - Math.cos(2 * Math.PI * (time - SPIN - GATHER - OPEN) / BREATHE)) / 2;
    radius -= 2.2 * breath;
    scale = dot === 1 ? 1 + 0.42 * breath : 1 - 0.22 * breath;
  }
  const depth = Math.sin(angle), zoom = 1 + DEPTH * depth * radius / RADIUS;
  return { x: radius * Math.cos(angle) * zoom, y: radius * depth * tilt * zoom, size: SIZE * zoom * scale };
}

/** Một khung mỗi 1/30 giây; trình duyệt nội suy phần giữa. `base` là đường kính chấm trong CSS. */
export function dotFrames(dot: number, base: number): Keyframe[] {
  const count = Math.round(DOTS_LOOP / (1000 / 30));
  return Array.from({ length: count + 1 }, (_, at) => {
    const { x, y, size } = dotAt(dot, at === count ? 0 : at * DOTS_LOOP / count);
    return { transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(size / base).toFixed(3)})` };
  });
}
