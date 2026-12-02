import { describe, expect, it } from 'vitest';
import { NO_NUDGE, applyMatrix, invert, multiply, normalizeAngle, nudgeMatrix, relativeMatrix, rotateAbout, scaleAbout } from './nudge';

const W = 1000;
const H = 800;
const near = (p: { x: number; y: number }, x: number, y: number, tolerance = 1e-6) => {
  expect(Math.abs(p.x - x)).toBeLessThan(tolerance);
  expect(Math.abs(p.y - y)).toBeLessThan(tolerance);
};

describe('微調整の計算', () => {
  it('回転なしは、いままでと同じ（中心を軸に拡大して、動かす）', () => {
    const m = nudgeMatrix({ scale: 2, angle: 0, dx: 10, dy: -5 }, W, H);
    expect(m).toEqual([2, 0, -0, 2, 10 + (1 - 2) * 500, -5 + (1 - 2) * 400]);
    near(applyMatrix(m, 500, 400), 510, 395);
  });

  it('90 度は、時計まわり（右の点が下へ）', () => {
    const m = nudgeMatrix({ scale: 1, angle: 90, dx: 0, dy: 0 }, W, H);
    near(applyMatrix(m, 600, 400), 500, 500);
  });

  it('逆行列で元に戻る', () => {
    const m = nudgeMatrix({ scale: 1.3, angle: 37, dx: 12, dy: -40 }, W, H);
    near(applyMatrix(multiply(invert(m), m), 123, 456), 123, 456);
  });

  it('同じ微調整どうしの relativeMatrix は、何もしない', () => {
    const n = { scale: 0.8, angle: -20, dx: 5, dy: 9 };
    near(applyMatrix(relativeMatrix(n, n, W, H), 77, 88), 77, 88);
    near(applyMatrix(relativeMatrix(n, NO_NUDGE, W, H), 77, 88), applyMatrix(nudgeMatrix(n, W, H), 77, 88).x, applyMatrix(nudgeMatrix(n, W, H), 77, 88).y);
  });

  it('rotateAbout: 軸にした点は動かず、角度が足される', () => {
    const start = { scale: 1.2, angle: 10, dx: 30, dy: -20 };
    // 元の絵の (300, 200) が、いま画面のどこにあるか。そこを軸にまわす
    const axis = applyMatrix(nudgeMatrix(start, W, H), 300, 200);
    const turned = rotateAbout(start, 25, axis.x, axis.y, W, H);
    expect(turned.angle).toBe(35);
    expect(turned.scale).toBe(1.2);
    near(applyMatrix(nudgeMatrix(turned, W, H), 300, 200), axis.x, axis.y, 1); // ずれは整数に丸める
  });

  it('scaleAbout: 軸にした点は動かず、倍率が掛かる（回転していても）', () => {
    const start = { scale: 1, angle: 40, dx: 0, dy: 0 };
    const axis = applyMatrix(nudgeMatrix(start, W, H), 650, 300);
    const scaled = scaleAbout(start, 1.5, axis.x, axis.y, W, H);
    expect(scaled.scale).toBe(1.5);
    expect(scaled.angle).toBe(40);
    near(applyMatrix(nudgeMatrix(scaled, W, H), 650, 300), axis.x, axis.y, 1);
  });

  it('角度は −180〜180 度に収める', () => {
    expect(normalizeAngle(190)).toBe(-170);
    expect(normalizeAngle(-190)).toBe(170);
    expect(normalizeAngle(360)).toBe(0);
    expect(normalizeAngle(-180)).toBe(180);
    expect(normalizeAngle(0.04)).toBe(0);
  });
});
