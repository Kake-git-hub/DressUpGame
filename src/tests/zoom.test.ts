/**
 * アルバムのズーム（v0.69.0）の計算
 */
import { describe, expect, it } from 'vitest';
import { clampZoom, NO_ZOOM, ZOOM_MAX, ZOOM_TAP, zoomAt } from '../album/zoom';

describe('ズームの計算', () => {
  it('決まり: 4 倍まで。ダブルタップは 2.5 倍', () => {
    expect([ZOOM_MAX, ZOOM_TAP, NO_ZOOM]).toEqual([4, 2.5, { scale: 1, x: 0, y: 0 }]);
  });
  it('等倍（より小さい・数でない）は、ずれも 0 にもどる', () => {
    expect(clampZoom({ scale: 1, x: 50, y: -20 }, 400, 300)).toEqual(NO_ZOOM);
    expect(clampZoom({ scale: 0.4, x: 50, y: 0 }, 400, 300)).toEqual(NO_ZOOM);
    expect(clampZoom({ scale: NaN, x: 0, y: 0 }, 400, 300)).toEqual(NO_ZOOM);
  });
  it('ずれは、絵のはしが窓の内側に来ない所まで（2 倍なら、幅の半分・高さの半分）。倍率は 4 まで', () => {
    expect(clampZoom({ scale: 2, x: 999, y: -999 }, 400, 300)).toEqual({ scale: 2, x: 200, y: -150 });
    expect(clampZoom({ scale: 9, x: 0, y: 0 }, 400, 300)).toEqual({ scale: 4, x: 0, y: 0 });
  });
  it('窓の中心で拡大すると、ずれない。中心から外れた点で拡大すると、その点の下の絵が動かない', () => {
    expect(zoomAt(NO_ZOOM, 2, 0, 0, 400, 300)).toEqual({ scale: 2, x: 0, y: 0 });
    // (100, 50) の下の絵の点は、拡大の前は絵の (100, 50)。2 倍のあとも、同じ所に見える: 100 = x + 2 * 100 → x = -100
    expect(zoomAt(NO_ZOOM, 2, 100, 50, 400, 300)).toEqual({ scale: 2, x: -100, y: -50 });
    // もう拡大しているときも、同じ
    const again = zoomAt({ scale: 2, x: -100, y: -50 }, 4, 100, 50, 400, 300);
    expect(again).toEqual({ scale: 4, x: -300, y: -150 });
  });
  it('はしで拡大しても、範囲に収まる。1 より小さくは、ならない', () => {
    expect(zoomAt(NO_ZOOM, 2, 200, 150, 400, 300)).toEqual({ scale: 2, x: -200, y: -150 });
    expect(zoomAt({ scale: 2, x: -200, y: -150 }, 0.5, 0, 0, 400, 300)).toEqual(NO_ZOOM);
  });
});
