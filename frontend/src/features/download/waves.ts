/**
 * Nền sóng của trang tải, vẽ bằng WebGL thuần (không thêm thư viện).
 *
 * @license Shader chuyển thể từ LineWaves của React Bits, Copyright (c) 2026 David Haz, giấy phép MIT + Commons Clause
 * (toàn văn ở waves.LICENSE.md): được dùng làm một phần của trang web, không được bán hay phát lại riêng thành phần này.
 * Trang Terax (crynta/Terax-website) dùng cùng thành phần đó và là mẫu chủ dự án chọn ngày 1/12/2026.
 * Peto đã sửa: bỏ OGL, vẽ thẳng bằng WebGL 1; hai màu chuyển ngang thay cho ba màu trộn đều; độ trong suốt lấy theo bình
 * phương độ sáng (nét sáng trên nền tối, nét mực trên nền sáng đều rõ); pow của số âm được giữ dấu để mọi GPU vẽ giống nhau.
 *
 * Mỗi lần gắn tạo một canvas mới trong host (canvas đã nhả WebGL không dùng lại được, mà StrictMode gắn hai lần). Không
 * được chuyển động thì vẽ một khung đứng yên. Đang chạy thì dừng khi tab bị ẩn; con trỏ chuột đẩy sóng lệch nhẹ.
 */
export type WaveOptions = {
  /** Màu bên trái và bên phải, dạng #rrggbb. */
  colorA: string;
  colorB: string;
  brightness: number;
  /** Góc nghiêng của sóng, độ. */
  rotation: number;
  inner: number;
  outer: number;
  warp: number;
  speed: number;
  mouse: number;
};

const VERTEX = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform float uTime;
uniform vec2 uResolution;
uniform float uSpeed;
uniform float uInner;
uniform float uOuter;
uniform float uWarp;
uniform float uRotation;
uniform float uBrightness;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec2 uMouse;
uniform float uMouseInfluence;
#define HALF_PI 1.5707963

float hashF(float n) { return fract(sin(n * 127.1) * 43758.5453123); }
float smoothNoise(float x) {
  float i = floor(x); float f = fract(x); float u = f * f * (3.0 - 2.0 * f);
  return mix(hashF(i), hashF(i + 1.0), u);
}
float displaceA(float c, float t) { return sin(c * 2.123) * 0.2 + sin(c * 3.234 + t * 4.345) * 0.1 + sin(c * 0.589 + t * 0.934) * 0.5; }
float displaceB(float c, float t) { return sin(c * 1.345) * 0.3 + sin(c * 2.734 + t * 3.345) * 0.2 + sin(c * 0.189 + t * 0.934) * 0.3; }
vec2 rotate2D(vec2 p, float a) { float c = cos(a); float s = sin(a); return vec2(p.x * c - p.y * s, p.x * s + p.y * c); }

void main() {
  vec2 coords = rotate2D(gl_FragCoord.xy / uResolution.xy * 2.0 - 1.0, uRotation);
  float halfT = uTime * uSpeed * 0.5;
  float fullT = uTime * uSpeed;
  vec2 mPos = rotate2D(uMouse * 2.0 - 1.0, uRotation);
  float mDist = length(coords - mPos);
  float mouseWarp = uMouseInfluence * exp(-mDist * mDist * 4.0);
  vec2 fieldA = vec2(coords.x + displaceA(coords.y, halfT) * uWarp + mouseWarp,
                     coords.y - displaceA(coords.x * cos(fullT) * 1.235, halfT) * uWarp);
  vec2 fieldB = vec2(coords.x + displaceB(coords.y, halfT) * uWarp + mouseWarp,
                     coords.y - displaceB(coords.x * sin(fullT) * 1.235, halfT) * uWarp);
  vec2 blended = mix(fieldA, fieldB, mix(fieldA, fieldB, 0.5));
  float vMask = 1.0 - max(smoothstep(0.0, 0.4, blended.y), smoothstep(0.0, -0.4, blended.y));
  float scaledY = blended.y * mix(uOuter, uInner, vMask);
  float nY = smoothNoise(abs(scaledY));
  float ridgeBase = step(abs(nY - blended.x) * 2.0, HALF_PI) * cos(2.0 * (nY - blended.x));
  float ridge = sign(ridgeBase) * pow(abs(ridgeBase), 5.0);
  float lines = 0.0;
  for (float i = 1.0; i < 3.0; i += 1.0) { lines += pow(max(fract(scaledY), fract(-scaledY)), i * 2.0); }
  float level = (vMask * lines + lines * ridge) * (cos(blended.y) * 0.5 + 1.0) * uBrightness;
  float alpha = clamp(1.732 * level * level, 0.0, 1.0);
  vec3 color = mix(uColorA, uColorB, smoothstep(-0.9, 0.9, coords.x));
  gl_FragColor = vec4(color * alpha, alpha);
}
`;

function rgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16) / 255) as [number, number, number];
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

/** Gắn sóng vào host; trả về hàm gỡ. Trình duyệt không có WebGL thì host để trống, trang vẫn đọc được. */
export function mountWaves(host: HTMLElement, options: WaveOptions, animate: boolean): () => void {
  if (typeof WebGLRenderingContext === 'undefined' || typeof ResizeObserver === 'undefined') return () => {};
  const canvas = document.createElement('canvas');
  host.prepend(canvas);
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
  const vertex = gl && compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = gl && compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl?.createProgram();
  if (!gl || !vertex || !fragment || !program) { canvas.remove(); return () => {}; }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { canvas.remove(); return () => {}; }
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1f(at('uSpeed'), options.speed);
  gl.uniform1f(at('uInner'), options.inner);
  gl.uniform1f(at('uOuter'), options.outer);
  gl.uniform1f(at('uWarp'), options.warp);
  gl.uniform1f(at('uRotation'), (options.rotation * Math.PI) / 180);
  gl.uniform1f(at('uBrightness'), options.brightness);
  gl.uniform3fv(at('uColorA'), rgb(options.colorA));
  gl.uniform3fv(at('uColorB'), rgb(options.colorB));
  gl.uniform1f(at('uMouseInfluence'), animate ? options.mouse : 0);
  const time = at('uTime');
  const resolution = at('uResolution');
  const mouseAt = at('uMouse');
  gl.clearColor(0, 0, 0, 0);

  const mouse = [0.5, 0.5];
  let target = [0.5, 0.5];
  const draw = (seconds: number) => {
    gl.uniform1f(time, seconds);
    gl.uniform2f(mouseAt, mouse[0], mouse[1]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  // Nét sóng vốn mềm, nên vẽ ở mật độ điểm ảnh 1 cho nhẹ máy: sóng phủ cả màn hình và chạy suốt lúc trang mở.
  const resize = () => {
    const width = Math.max(1, Math.round(canvas.clientWidth));
    const height = Math.max(1, Math.round(canvas.clientHeight));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(resolution, width, height);
    }
    if (!animate) draw(14);
  };
  const sizes = new ResizeObserver(resize);
  sizes.observe(canvas);
  resize();
  const release = () => {
    sizes.disconnect();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  };
  if (!animate) return release;

  const move = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    target = [(event.clientX - box.left) / box.width, 1 - (event.clientY - box.top) / box.height];
  };
  const leave = () => { target = [0.5, 0.5]; };
  window.addEventListener('pointermove', move, { passive: true });
  document.documentElement.addEventListener('pointerleave', leave);

  let frame = 0;
  const tick = (now: number) => {
    frame = 0;
    if (document.hidden) return;
    mouse[0] += 0.05 * (target[0] - mouse[0]);
    mouse[1] += 0.05 * (target[1] - mouse[1]);
    draw(now / 1000 + 14);
    frame = requestAnimationFrame(tick);
  };
  const wake = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(tick); };
  document.addEventListener('visibilitychange', wake);
  wake();

  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    document.documentElement.removeEventListener('pointerleave', leave);
    document.removeEventListener('visibilitychange', wake);
    release();
  };
}
