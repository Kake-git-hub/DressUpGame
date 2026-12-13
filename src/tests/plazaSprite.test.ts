/**
 * ひろばに出す絵: 透明の余白を落として、高さ PLAZA_SPRITE_HEIGHT までに縮める
 */
import { describe, expect, it } from 'vitest';
import { PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH } from '../cloud/wire';
import { BIG_HEIGHTS, worthBig, SPRITE_HEIGHTS, cutPaper, dataUrlBytes, fitsPlaza, plainEdge, spriteSize, trimBox } from '../plaza/sprite';

// 10×10 の絵で、(x0,y0)〜(x1,y1) だけ、アルファが value
const alphaOf = (x0: number, y0: number, x1: number, y1: number, value = 255) => (x: number, y: number) => (x >= x0 && x <= x1 && y >= y0 && y <= y1 ? value : 0);

describe('ひろばに出す絵', () => {
  it('trimBox: 透明の余白を落とした箱を返す', () => {
    expect(trimBox(alphaOf(3, 2, 6, 8), 10, 10)).toEqual({ x: 3, y: 2, w: 4, h: 7 });
    expect(trimBox(alphaOf(0, 0, 9, 9), 10, 10)).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });

  it('trimBox: アルファが 8 未満は透明とみなす', () => {
    expect(trimBox(alphaOf(3, 2, 6, 8, 7), 10, 10)).toBeNull();
    expect(trimBox(alphaOf(3, 2, 6, 8, 8), 10, 10)).toEqual({ x: 3, y: 2, w: 4, h: 7 });
  });

  it('trimBox: 全部透明なら null', () => {
    expect(trimBox(() => 0, 10, 10)).toBeNull();
  });

  it('spriteSize: 高さを上限までに縮める。拡大しない。1px 以上', () => {
    expect(spriteSize(820, 820, 384)).toEqual({ w: 384, h: 384 });
    expect(spriteSize(100, 200, 384)).toEqual({ w: 100, h: 200 });
    expect(spriteSize(10, 2000, 384)).toEqual({ w: 2, h: 384 });
    expect(spriteSize(1, 4000, 384)).toEqual({ w: 1, h: 384 });
  });

  it('spriteSize: 横に広い絵は、幅も上限までに縮める（裏側が受け取る大きさに収める）', () => {
    expect(spriteSize(2000, 500, 384)).toEqual({ w: PLAZA_SPRITE_WIDTH, h: 192 });
    expect(spriteSize(4000, 384, 384)).toEqual({ w: PLAZA_SPRITE_WIDTH, h: 74 });
    expect(spriteSize(5000, 1, 384)).toEqual({ w: PLAZA_SPRITE_WIDTH, h: 1 });
    expect(spriteSize(PLAZA_SPRITE_WIDTH, 384, 384)).toEqual({ w: PLAZA_SPRITE_WIDTH, h: 384 });
  });

  it('fitsPlaza: ひろばで描いてよい絵は、上限の中の大きさだけ', () => {
    expect(fitsPlaza(PLAZA_SPRITE_WIDTH, PLAZA_SPRITE_HEIGHT)).toBe(true);
    expect(fitsPlaza(1, 1)).toBe(true);
    expect(fitsPlaza(PLAZA_SPRITE_WIDTH + 1, 10)).toBe(false);
    expect(fitsPlaza(10, PLAZA_SPRITE_HEIGHT + 1)).toBe(false);
    expect(fitsPlaza(6000, 6000)).toBe(false);
    expect(fitsPlaza(0, 10)).toBe(false);
  });

  it('高さは、384 から順に下げる', () => {
    expect(SPRITE_HEIGHTS).toEqual([PLAZA_SPRITE_HEIGHT, 320, 256]);
    // 大きい絵（v0.95.0）: 高さ 1024 から。歩く絵と ほぼ同じ大きさなら、付けない
    expect(BIG_HEIGHTS).toEqual([1024, 768, 512]);
    expect(spriteSize(3000, 1500, 1024, 2048)).toEqual({ w: 2048, h: 1024 });
    expect([worthBig(384, 1024), worthBig(384, 480), worthBig(384, 400), worthBig(200, 200)]).toEqual([true, true, false, false]);
  });

  it('dataUrlBytes: base64 を戻したときの大きさ', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1);
  });
});

// w×h の白い紙に、色の箱を描いた絵（RGBA）
function sheet(w: number, h: number, boxes: { x0: number; y0: number; x1: number; y1: number; color: [number, number, number] }[], paper: [number, number, number] = [255, 255, 255]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) rgba.set([...paper, 255], p * 4);
  for (const b of boxes) for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) rgba.set([...b.color, 255], (y * w + x) * 4);
  return rgba;
}
const alphaAt = (rgba: Uint8ClampedArray, w: number, x: number, y: number) => rgba[(y * w + x) * 4 + 3];

describe('アルバムの写真から、ドールを切り抜く（v0.94.0）', () => {
  it('plainEdge: まわりが白い写真だけ、切り抜ける（景色の写った写真は、切り抜けない）', () => {
    expect(plainEdge(sheet(20, 20, [{ x0: 6, y0: 4, x1: 13, y1: 19, color: [200, 60, 90] }]), 20, 20)).toBe(true); // 足が下の端に届いていても
    expect(plainEdge(sheet(20, 20, [], [250, 248, 246]), 20, 20)).toBe(true); // 少し色の付いた白
    expect(plainEdge(sheet(20, 20, [], [120, 190, 240]), 20, 20)).toBe(false); // 空の色
    expect(plainEdge(sheet(20, 20, [{ x0: 0, y0: 10, x1: 19, y1: 19, color: [90, 170, 90] }]), 20, 20)).toBe(false); // 下半分が しばふ
  });

  it('cutPaper: ふちから つながる白だけ、透明にする。服の中の白は、残す', () => {
    const w = 20;
    // 濃い色の わくの中に、白い服
    const rgba = sheet(w, 20, [
      { x0: 5, y0: 5, x1: 14, y1: 14, color: [60, 40, 80] },
      { x0: 7, y0: 7, x1: 12, y1: 12, color: [255, 255, 255] },
    ]);
    const kept = cutPaper(rgba, w, 20);
    expect(kept).toBeCloseTo(100 / 400);
    expect(alphaAt(rgba, w, 0, 0)).toBe(0);
    expect(alphaAt(rgba, w, 4, 10)).toBe(0);
    expect(alphaAt(rgba, w, 5, 10)).toBe(255); // わく（濃い色）は、ふちでも うすくならない
    expect(alphaAt(rgba, w, 9, 9)).toBe(255); // 中の白
    expect(trimBox((x, y) => alphaAt(rgba, w, x, y), w, 20)).toEqual({ x: 5, y: 5, w: 10, h: 10 });
  });

  it('cutPaper: 白と まざった ふちの色は、うすくする（白い ふちどりを残さない）', () => {
    const w = 12;
    const rgba = sheet(w, 12, [
      { x0: 3, y0: 3, x1: 8, y1: 8, color: [225, 215, 220] }, // 白に近い、にじんだ ふち
      { x0: 4, y0: 4, x1: 7, y1: 7, color: [200, 60, 90] },
    ]);
    cutPaper(rgba, w, 12);
    expect(alphaAt(rgba, w, 3, 5)).toBeGreaterThan(0);
    expect(alphaAt(rgba, w, 3, 5)).toBeLessThan(140);
    expect(alphaAt(rgba, w, 5, 5)).toBe(255);
  });

  // v0.95.1: かみの毛と体の すきま など、色に囲まれた「紙の白」
  const dark: [number, number, number] = [200, 60, 110];
  const frame = { x0: 20, y0: 20, x1: 99, y1: 99, color: dark };
  const hole = { x0: 40, y0: 40, x1: 79, y1: 79, color: [255, 254, 253] as [number, number, number] };
  it('cutPaper: 濃い色に囲まれた、もようの無い白（すきま）は、透明にする。ふちも うすくなる', () => {
    const rgba = sheet(120, 120, [frame, hole]);
    cutPaper(rgba, 120, 120);
    expect(alphaAt(rgba, 120, 60, 60)).toBe(0);
    expect(alphaAt(rgba, 120, 40, 40)).toBe(0);
    expect(alphaAt(rgba, 120, 30, 60)).toBe(255); // まわりの色は、残る
  });
  it('cutPaper: 中に もようのある白（白い くつした・服）は、残す', () => {
    const dots = [0, 1, 2, 3].map((i) => ({ x0: 46 + i * 8, y0: 58, x1: 48 + i * 8, y1: 60, color: [230, 190, 60] as [number, number, number] }));
    const rgba = sheet(120, 120, [frame, hole, ...dots]);
    cutPaper(rgba, 120, 120);
    expect(alphaAt(rgba, 120, 42, 42)).toBe(255);
  });
  it('cutPaper: うすい色の線に囲まれた白（白い服）は、残す。小さな白（目の白）も、残す', () => {
    const line = { x0: 37, y0: 37, x1: 82, y1: 82, color: [205, 205, 215] as [number, number, number] };
    const rgba = sheet(120, 120, [frame, line, hole]);
    cutPaper(rgba, 120, 120);
    expect(alphaAt(rgba, 120, 60, 60)).toBe(255);
    const small = sheet(120, 120, [frame, { x0: 50, y0: 50, x1: 59, y1: 59, color: [255, 255, 255] }]);
    cutPaper(small, 120, 120);
    expect(alphaAt(small, 120, 55, 55)).toBe(255);
  });

  it('cutPaper: 全部が白なら、何も残らない', () => {
    expect(cutPaper(sheet(8, 8, []), 8, 8)).toBe(0);
  });
});
