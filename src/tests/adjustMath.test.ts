import { describe, expect, it } from 'vitest';
import { angleFrom, distanceFrom, normalizeDeg, rotateBy, scaleBy } from '../components/adjustMath';

describe('つまみの計算', () => {
  it('角度は -180〜180 にそろう', () => {
    expect(normalizeDeg(190)).toBe(-170);
    expect(normalizeDeg(-190)).toBe(170);
    expect(normalizeDeg(540)).toBe(180);
  });

  it('回す: 指の角度の差だけ回り、0 度の近く（4 度まで）は 0 に吸い付く', () => {
    expect(rotateBy(10, 0, 30)).toBe(40);
    expect(rotateBy(10, 0, -7)).toBe(0);
    expect(rotateBy(0, -90, -85)).toBe(5);
    expect(rotateBy(170, 0, 20)).toBe(-170);
  });

  it('大きさ: 距離の比だけ。0.3〜2.5 に収まる', () => {
    expect(scaleBy(1, 100, 150)).toBe(1.5);
    expect(scaleBy(1, 100, 10)).toBe(0.3);
    expect(scaleBy(2, 100, 200)).toBe(2.5);
    expect(scaleBy(1, 0, 0.5)).toBe(0.5); // つかんだ所が中心でも、0 で割らない
  });

  it('中心から見た角度と距離', () => {
    expect(angleFrom(0, 0, 0, 10)).toBe(90);
    expect(distanceFrom(0, 0, 3, 4)).toBe(5);
  });
});
