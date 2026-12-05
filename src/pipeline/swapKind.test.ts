import { describe, expect, it } from 'vitest';
import type { BodyParts } from './bodyParts';
import { swapHide, swapKind } from './swapKind';

describe('swapKind（カテゴリを変えたときの入れ替え）', () => {
  it('かお → 頭、くつ → 足、てぶくろ → 手。ほかは入れ替えない（くつした・髪も）', () => {
    expect(swapKind('かお')).toBe('head');
    expect(swapKind('くつ')).toBe('feet');
    expect(swapKind('ブーツ')).toBe('feet');
    expect(swapKind('てぶくろ')).toBe('hands');
    for (const label of ['ソックス', 'くつした', 'タイツ', 'トップス', 'ぼうし', 'かみ', 'アクセサリー']) expect(swapKind(label)).toBeNull();
  });

  it('手・足: 型紙の箱の中の、ドールのある所だけを、全部隠す', () => {
    const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
    const parts = { head: box(3, 0, 4, 3), feet: box(2, 8, 6, 2), handLeft: box(0, 5, 2, 2), handRight: box(8, 5, 2, 2) } as BodyParts;
    const alpha = new Uint8Array(100);
    alpha[8 * 10 + 3] = 255; // 足の箱の中
    alpha[9 * 10 + 7] = 40; // 足の箱の中（半透明）
    alpha[7 * 10 + 3] = 255; // 足の箱の外（すね）
    alpha[5 * 10 + 1] = 255; // 左手
    alpha[6 * 10 + 9] = 255; // 右手
    const feet = swapHide(alpha, parts, 'feet', 10, 10);
    expect([...feet].map((v, p) => (v ? p : -1)).filter((p) => p >= 0)).toEqual([83, 97]);
    expect(feet[83]).toBe(255);
    expect(feet[97]).toBe(255);
    const hands = swapHide(alpha, parts, 'hands', 10, 10);
    expect([...hands].map((v, p) => (v ? p : -1)).filter((p) => p >= 0)).toEqual([51, 69]);
  });

  it('頭: 首から上の、ドールのある所', () => {
    const parts = { head: { x: 3, y: 0, w: 4, h: 3 } } as BodyParts;
    const alpha = new Uint8Array(100);
    alpha[4] = 255;
    alpha[5 * 10 + 4] = 255;
    const head = swapHide(alpha, parts, 'head', 10, 10);
    expect(head[4]).toBe(255);
    expect(head[54]).toBe(0);
  });
});
