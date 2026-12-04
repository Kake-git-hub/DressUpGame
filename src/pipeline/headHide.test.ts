import { describe, expect, it } from 'vitest';
import { headHide, isFaceCategory } from './headHide';

describe('headHide（顔を入れ替えるとき、ドールの頭を隠す所）', () => {
  // 10 × 20 のキャンバス。ドールは x 2〜7 の柱（y 0〜19）
  const W = 10;
  const H = 20;
  const doll = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 2; x < 8; x++) doll[y * W + x] = 255;
  const head = { x: 3, y: 1, w: 4, h: 9 }; // 首は y = 10

  it('首から上の、ドールのある所を隠す（頭の箱より横にはみ出した耳なども）。首から下は隠さない', () => {
    const mask = headHide(doll, head, W, H, 0);
    expect(mask[5 * W + 2]).toBe(255); // 箱の外（x = 2）でも、首より上なら隠す
    expect(mask[0 * W + 5]).toBe(255); // 箱より上も
    expect(mask[9 * W + 5]).toBe(255);
    expect(mask[10 * W + 5]).toBe(0);
    expect(mask[5 * W + 0]).toBe(0); // ドールの無い所は隠さない
  });
  it('ドールのふちの半透明な所も、全部隠す（ふちの線を残さない）', () => {
    const soft = Uint8Array.from(doll);
    soft[5 * W + 2] = 90;
    expect(headHide(soft, head, W, H, 0)[5 * W + 2]).toBe(255);
  });
  it('首の境目は、だんだん薄くする（線が出ないように）', () => {
    const mask = headHide(doll, head, W, H, 4);
    expect(mask[5 * W + 5]).toBe(255);
    const edge = [6, 7, 8, 9].map((y) => mask[y * W + 5]);
    expect(edge[0]).toBeGreaterThan(edge[1]);
    expect(edge[1]).toBeGreaterThan(edge[2]);
    expect(edge[2]).toBeGreaterThan(edge[3]);
    expect(edge[3]).toBeGreaterThan(0);
    expect(mask[10 * W + 5]).toBe(0);
  });
  it('顔のカテゴリを、名前で見分ける（髪は顔ではない）', () => {
    expect(isFaceCategory('かお')).toBe(true);
    expect(isFaceCategory('メイク')).toBe(true);
    expect(isFaceCategory('まえがみ')).toBe(false);
    expect(isFaceCategory('アクセサリー')).toBe(false);
  });
});
