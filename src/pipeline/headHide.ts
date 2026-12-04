/**
 * 顔を入れ替える（着ているあいだ、ドールの頭を隠す）ための純粋関数
 *
 * 顔の絵は、ふつうドールの頭にぴったり重なる「お面」なので、ドールの頭は隠さなくてよい。
 * ほかのカテゴリから移した絵・輪郭のちがう顔では、ドールの頭が下からはみ出す。そのときに、首から上のドールを隠す。
 */
import type { Box } from './alpha';

// 顔として扱うカテゴリ（名前で決める）。髪は含めない
export const isFaceCategory = (label: string): boolean => /かお|顔|face|メイク|おけしょう|化粧/i.test(label) && !/かみ|髪|ヘア|hair/i.test(label);

// 首の境目を、頭の高さのこの割合だけ、だんだん薄くする
export const HEAD_FADE = 0.06;

/**
 * 隠す所の不透明度（0〜255、キャンバス大）。首（頭の箱の下の端）から上の、ドールのある所。
 * ドールのふちの半透明な所も、全部隠す（ドールの不透明度のままだと、ふちがうすく残って、頭の形の線が見える）。
 *  dollAlpha: ドールの不透明度、head: 型紙の「あたま」、fade: 首の境目を薄くする行数
 */
export function headHide(dollAlpha: ArrayLike<number>, head: Box, width: number, height: number, fade = Math.round(head.h * HEAD_FADE)): Uint8Array {
  const out = new Uint8Array(width * height);
  const neck = Math.min(height, Math.round(head.y + head.h));
  for (let y = 0; y < neck; y++) {
    const factor = Math.min(1, (neck - y) / (fade + 1));
    for (let x = 0; x < width; x++) if (dollAlpha[y * width + x] > 0) out[y * width + x] = Math.round(255 * factor);
  }
  return out;
}
