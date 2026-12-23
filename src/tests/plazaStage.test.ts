/**
 * ひろばの背景と、歩く場所: 絵の地平線が、画面のどこに来るか
 */
import { describe, expect, it } from 'vitest';
import { backdropBox, screenHorizon } from '../plaza/stage';
import { HORIZON, newWalker, placeWalker } from '../plaza/walk';

describe('ひろばの背景', () => {
  it('backdropBox: 画面いっぱいに敷いて、下をそろえる', () => {
    expect(backdropBox(1000, 1000, 800, 400)).toEqual({ x: 0, y: -400, w: 800, h: 800 }); // 横長の画面
    expect(backdropBox(1000, 1000, 400, 800)).toEqual({ x: -200, y: 0, w: 800, h: 800 }); // 縦長の画面
  });

  it('screenHorizon: 絵の地平線が、画面の上から どれだけの所に来るか（0.3〜0.85 に収める）', () => {
    // 縦長: 絵の高さが そのまま見える
    expect(screenHorizon(1000, 1000, 400, 800, 0.5)).toBeCloseTo(0.5);
    expect(screenHorizon(1000, 1000, 400, 800, 0.75)).toBeCloseTo(0.75);
    // 横長（2:1）: 絵の下半分だけが見える → まんなかの地平線は、画面の上の端（0.3 に収める）
    expect(screenHorizon(1000, 1000, 800, 400, 0.5)).toBeCloseTo(0.3);
    expect(screenHorizon(1000, 1000, 800, 400, 0.75)).toBeCloseTo(0.5);
    expect(screenHorizon(1000, 1000, 400, 800, 0.95)).toBeCloseTo(0.85);
    expect(screenHorizon(0, 0, 400, 800, 0.5)).toBe(HORIZON); // 絵の大きさが分からなければ、いつもの位置
  });

  it('placeWalker: 地平線を渡すと、歩く場所の奥の端が、その すぐ下になる。ただし、画面の半分の高さより下げない（v0.99.4）', () => {
    const walker = { ...newWalker(() => 0.5), v: 0 };
    const usual = placeWalker(walker, 400, 800, 0);
    const low = placeWalker(walker, 400, 800, 0, 0.75);
    const high = placeWalker(walker, 400, 800, 0, 0.4);
    expect(usual.y).toBeCloseTo(800 * HORIZON + 800 * (1 - HORIZON) * 0.04);
    expect(high.y).toBeCloseTo(800 * 0.4 + 800 * 0.6 * 0.04);
    expect(low.y).toBeCloseTo(400);
    expect(low.y).toBeGreaterThan(usual.y);
  });
});
