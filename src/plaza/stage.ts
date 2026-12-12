/**
 * ひろばの背景（v0.90.0）: 絵を、画面いっぱいに敷く場所と、絵の地平線が 画面のどこに来るか
 */
import { HORIZON } from './walk';

// 背景の絵を敷く箱（はみ出す分は切る。下をそろえる = 地面が見える側を残す）
export function backdropBox(imageW: number, imageH: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.max(w / imageW, h / imageH);
  const bw = imageW * scale;
  const bh = imageH * scale;
  return { x: (w - bw) / 2, y: h - bh, w: bw, h: bh };
}

// 歩く場所の上の端（画面の高さに対して）。f = 絵の高さに対する、地平線の位置。
// 高すぎ・低すぎは、0.3〜0.85 に収める（横長の画面では、絵の上が切れて、地平線が画面の外へ出ることがある）
export const HORIZON_MIN = 0.3;
export const HORIZON_MAX = 0.85;
export function screenHorizon(imageW: number, imageH: number, w: number, h: number, f: number): number {
  if (!(imageW > 0 && imageH > 0 && w > 0 && h > 0)) return HORIZON;
  const box = backdropBox(imageW, imageH, w, h);
  return Math.min(HORIZON_MAX, Math.max(HORIZON_MIN, (box.y + box.h * f) / h));
}
