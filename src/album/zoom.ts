/**
 * アルバムの大きい画面のズーム（純粋関数）。
 * x・y = 絵のずれ（px。窓の中心が 0,0）。scale = 倍率（1 = 等倍）。絵は、窓の中心を軸に拡大してから、ずらす。
 */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}
export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
export const ZOOM_MAX = 4;
// ダブルタップで、この倍率に
export const ZOOM_TAP = 2.5;

const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

// 倍率を 1〜ZOOM_MAX に、ずれを「窓のはしより内側に、絵のはしが来ない」範囲に収める（w・h = 窓の大きさ）
export function clampZoom(zoom: Zoom, w: number, h: number): Zoom {
  const scale = Math.min(ZOOM_MAX, Math.max(1, Number.isFinite(zoom.scale) ? zoom.scale : 1));
  if (scale === 1) return NO_ZOOM;
  return { scale, x: within(zoom.x, ((scale - 1) * w) / 2), y: within(zoom.y, ((scale - 1) * h) / 2) };
}

// (px, py)（窓の中心からの位置）の下にある絵の点が動かないように、倍率を scale にする
export function zoomAt(zoom: Zoom, scale: number, px: number, py: number, w: number, h: number): Zoom {
  const next = Math.min(ZOOM_MAX, Math.max(1, scale));
  const ratio = next / zoom.scale;
  return clampZoom({ scale: next, x: px - (px - zoom.x) * ratio, y: py - (py - zoom.y) * ratio }, w, h);
}
