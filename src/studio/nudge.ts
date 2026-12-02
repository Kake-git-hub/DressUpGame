/**
 * 候補カードの微調整（位置・大きさ・回転）の計算
 *
 * 点 p を、キャンバスの中心 C のまわりで angle 度まわして scale 倍し、(dx, dy) 動かす:
 *   p → scale × R(angle) × (p − C) + C + (dx, dy)
 * angle は度。画面の上で、時計まわりが正。
 */
export interface Nudge {
  scale: number;
  angle: number;
  dx: number;
  dy: number;
}
export const NO_NUDGE: Nudge = { scale: 1, angle: 0, dx: 0, dy: 0 };

// キャンバスの setTransform(a, b, c, d, e, f) と同じ並び: x' = a·x + c·y + e、y' = b·x + d·y + f
export type Matrix = [number, number, number, number, number, number];

export function nudgeMatrix(n: Nudge, w: number, h: number): Matrix {
  const r = (n.angle * Math.PI) / 180;
  const a = n.scale * Math.cos(r);
  const b = n.scale * Math.sin(r);
  const cx = w / 2;
  const cy = h / 2;
  return [a, b, -b, a, cx + n.dx - (a * cx - b * cy), cy + n.dy - (b * cx + a * cy)];
}

// m1 ∘ m2（先に m2、次に m1）
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

export function applyMatrix(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

// base の微調整で描いた絵を、now の微調整の位置へ移す行列（base が「なし」なら、now そのもの）
export function relativeMatrix(now: Nudge, base: Nudge, w: number, h: number): Matrix {
  return multiply(nudgeMatrix(now, w, h), invert(nudgeMatrix(base, w, h)));
}

// 角度を −180〜180 度に収めて、0.1 度に丸める
export function normalizeAngle(angle: number): number {
  const a = ((((angle + 180) % 360) + 360) % 360) - 180;
  const rounded = Math.round(a * 10) / 10;
  return rounded === -180 ? 180 : rounded === 0 ? 0 : rounded;
}

// 点 (cx, cy) を軸に factor 倍する
export function scaleAbout(n: Nudge, factor: number, cx: number, cy: number, w: number, h: number): Nudge {
  return {
    scale: Math.round(n.scale * factor * 1000) / 1000,
    angle: n.angle,
    dx: Math.round(factor * (w / 2 + n.dx - cx) + cx - w / 2),
    dy: Math.round(factor * (h / 2 + n.dy - cy) + cy - h / 2),
  };
}

// 点 (cx, cy) を軸に degrees 度まわす
export function rotateAbout(n: Nudge, degrees: number, cx: number, cy: number, w: number, h: number): Nudge {
  const angle = normalizeAngle(n.angle + degrees);
  const r = ((angle - n.angle) * Math.PI) / 180;
  const vx = w / 2 + n.dx - cx;
  const vy = h / 2 + n.dy - cy;
  return {
    scale: n.scale,
    angle,
    dx: Math.round(Math.cos(r) * vx - Math.sin(r) * vy + cx - w / 2),
    dy: Math.round(Math.sin(r) * vx + Math.cos(r) * vy + cy - h / 2),
  };
}
