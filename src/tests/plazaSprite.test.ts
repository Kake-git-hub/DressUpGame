/**
 * ひろばに出す絵: 透明の余白を落として、高さ PLAZA_SPRITE_HEIGHT までに縮める
 */
import { describe, expect, it } from 'vitest';
import { PLAZA_SPRITE_HEIGHT } from '../cloud/wire';
import { SPRITE_HEIGHTS, dataUrlBytes, spriteSize, trimBox } from '../plaza/sprite';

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

  it('高さは、384 から順に下げる', () => {
    expect(SPRITE_HEIGHTS).toEqual([PLAZA_SPRITE_HEIGHT, 320, 256]);
  });

  it('dataUrlBytes: base64 を戻したときの大きさ', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1);
  });
});
