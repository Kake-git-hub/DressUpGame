/**
 * 調整画面の計算（純粋関数）: 枠のつまみ（回す・大きさ）
 */

// 回すつまみで、まっすぐ（0 度）に吸い付く幅（度）
export const SNAP_DEG = 4;
// 服の大きさの範囲
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.5;

// -180〜180 度にそろえる
export function normalizeDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

// 回すつまみ: つかんだときの向き（startRotation）に、中心から見た指の角度の差を足す。0 度の近くでは 0 に吸い付く
export function rotateBy(startRotation: number, startAngle: number, angle: number): number {
  const next = normalizeDeg(startRotation + angle - startAngle);
  return Math.abs(next) <= SNAP_DEG ? 0 : next;
}

// 大きさのつまみ: 中心からの距離の比だけ大きく・小さく（向きは変えない）
export function scaleBy(startScale: number, startDistance: number, distance: number, min = MIN_SCALE, max = MAX_SCALE): number {
  return Math.max(min, Math.min(max, startScale * (distance / Math.max(1, startDistance))));
}

// 中心（cx, cy）から見た点の角度（度）と距離
export const angleFrom = (cx: number, cy: number, x: number, y: number): number => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
export const distanceFrom = (cx: number, cy: number, x: number, y: number): number => Math.hypot(x - cx, y - cy);
