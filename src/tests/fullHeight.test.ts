/**
 * 画面の下の白い帯（iPhone のホーム画面から開いたとき、端末が教える高さが 時計の分だけ低い）
 */
import { describe, expect, it } from 'vitest';
import { shortBy } from '../fullHeight';

const phone = { standalone: true, screenW: 393, screenH: 852, innerW: 393, innerH: 793, insetTop: 59 };

describe('足りない高さ', () => {
  it('時計の分だけ低いとき、その分', () => {
    expect(shortBy(phone)).toBe(59);
  });
  it('正しい高さ・ふつうのブラウザ・時計の分が無いときは 0', () => {
    expect(shortBy({ ...phone, innerH: 852 })).toBe(0);
    expect(shortBy({ ...phone, standalone: false })).toBe(0);
    expect(shortBy({ ...phone, insetTop: 0 })).toBe(0);
  });
  it('ほかの理由で低い（キーボード・iPad の小さい窓・横に持った）ときは、さわらない', () => {
    expect(shortBy({ ...phone, innerH: 500 })).toBe(0);
    expect(shortBy({ standalone: true, screenW: 820, screenH: 1180, innerW: 500, innerH: 1156, insetTop: 24 })).toBe(0);
    expect(shortBy({ ...phone, innerW: 852, innerH: 393, insetTop: 0 })).toBe(0);
  });
  it('iPad を横に持って、時計の分だけ低いとき', () => {
    expect(shortBy({ standalone: true, screenW: 820, screenH: 1180, innerW: 1180, innerH: 796, insetTop: 24 })).toBe(24);
  });
});
