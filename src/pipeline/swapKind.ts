/**
 * カテゴリを変えたときの「入れ替え」（着ているあいだ、ドールのその部分を隠す）を決める純粋関数
 *
 * 利用者がクローゼットで服のカテゴリを変えると、移した先のカテゴリに合わせて、隠す所を自動で付け外しする
 * （利用者の画面に、付け外しのチェックは出さない）。
 *   かお → ドールの頭（首から上）、くつ → 足の先、てぶくろ → 手の先、ほか → 隠さない
 * くつした・タイツは、足を隠さない（PC のスタジオと同じく、全身の図で作る服の扱い）。
 */
import type { BodyParts } from './bodyParts';
import { frameKind, swapZones } from './frames';
import { headHide, isFaceCategory } from './headHide';

export type SwapKind = 'head' | 'hands' | 'feet';

// カテゴリの名前から、入れ替える部分を決める。入れ替えないカテゴリは null
export function swapKind(label: string): SwapKind | null {
  if (isFaceCategory(label)) return 'head';
  const frame = frameKind(label);
  return frame === 'feet' || frame === 'hands' ? frame : null;
}

/**
 * 隠す所の不透明度（0〜255、ドールのキャンバス大）。
 * 頭は headHide と同じ。手・足は、型紙の手・足の箱の中の、ドールのある所を全部（ふちの半透明も）。
 */
export function swapHide(dollAlpha: ArrayLike<number>, parts: BodyParts, kind: SwapKind, width: number, height: number): Uint8Array {
  if (kind === 'head') return headHide(dollAlpha, parts.head, width, height);
  const out = new Uint8Array(width * height);
  for (const zone of swapZones(kind, parts)) {
    const x0 = Math.max(0, Math.round(zone.x));
    const y0 = Math.max(0, Math.round(zone.y));
    const x1 = Math.min(width, Math.round(zone.x + zone.w));
    const y1 = Math.min(height, Math.round(zone.y + zone.h));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) if (dollAlpha[y * width + x] > 0) out[y * width + x] = 255;
    }
  }
  return out;
}
