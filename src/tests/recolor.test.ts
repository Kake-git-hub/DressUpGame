import { describe, it, expect } from 'vitest';
import { applyHue } from '../pipeline/hue';
import { isDarkImage, isFaceLabel, recolor, skinTone } from '../pipeline/recolor';

const pixels = (...list: number[][]) => new Uint8ClampedArray(list.flat());
const chroma = (p: ArrayLike<number>, i = 0) => Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]);
const luma = (p: ArrayLike<number>, i = 0) => 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
// 色相（度）
const hueOf = (p: ArrayLike<number>, i = 0) => {
  const [r, g, b] = [p[i], p[i + 1], p[i + 2]];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

describe('isDarkImage（黒っぽい絵か）', () => {
  it('不透明な画素の半分以上が、暗くて色味のない画素なら true', () => {
    expect(isDarkImage(pixels([20, 20, 24, 255], [40, 40, 44, 255], [200, 200, 200, 255]))).toBe(true);
    expect(isDarkImage(pixels([20, 20, 24, 255], [200, 60, 60, 255], [200, 200, 200, 255]))).toBe(false);
  });
  it('色のついた絵（暗い赤・こい青）は false', () => {
    expect(isDarkImage(pixels([90, 10, 10, 255], [20, 20, 110, 255]))).toBe(false);
  });
  it('透明な画素は数えない。全部透明なら false', () => {
    expect(isDarkImage(pixels([255, 255, 255, 0], [255, 0, 0, 0], [10, 10, 10, 255]))).toBe(true);
    expect(isDarkImage(pixels([10, 10, 10, 0]))).toBe(false);
  });
});

describe('recolor', () => {
  it('黒っぽくない絵は、色相の回転と同じ', () => {
    const source = pixels([255, 100, 150, 255], [10, 10, 10, 200], [0, 0, 255, 128]);
    const a = new Uint8ClampedArray(source.length);
    const b = new Uint8ClampedArray(source.length);
    recolor(source, a, 75, false);
    applyHue(source, b, 75);
    expect([...a]).toEqual([...b]);
  });

  it('黒っぽい絵: 0 度なら元のまま', () => {
    const source = pixels([20, 20, 24, 255], [230, 230, 235, 255]);
    const out = new Uint8ClampedArray(source.length);
    recolor(source, out, 0, true);
    expect([...out]).toEqual([...source]);
  });

  it('黒っぽい絵: 黒い所に、はっきり色が付いて明るくなる。角度で色が変わる', () => {
    const source = pixels([28, 28, 32, 255]);
    const out = new Uint8ClampedArray(4);
    const hues: number[] = [];
    for (const degrees of [-120, -60, 60, 120, 180]) {
      recolor(source, out, degrees, true);
      expect(chroma(out)).toBeGreaterThan(60);
      expect(luma(out)).toBeGreaterThan(luma(source) + 30);
      expect(out[3]).toBe(255);
      hues.push(hueOf(out));
    }
    // どの 2 つも、色相が 40 度以上はなれている
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        const d = Math.abs(hues[i] - hues[j]);
        expect(Math.min(d, 360 - d)).toBeGreaterThan(40);
      }
    }
  });

  it('黒っぽい絵: 線（もっと暗い所）は地より暗く、つや（明るい所）は白に近いまま', () => {
    const source = pixels([6, 6, 8, 255], [34, 34, 38, 255], [235, 235, 240, 255]);
    const out = new Uint8ClampedArray(source.length);
    recolor(source, out, 90, true);
    expect(luma(out, 0)).toBeLessThan(luma(out, 4) - 15);
    expect(luma(out, 8)).toBeGreaterThan(215);
  });

  it('黒っぽい絵: 色のはっきりした所（赤いヘアピンなど）は、いままでどおり色相だけが回る', () => {
    const source = pixels([220, 30, 40, 255]);
    const a = new Uint8ClampedArray(4);
    const b = new Uint8ClampedArray(4);
    recolor(source, a, 90, true);
    applyHue(source, b, 90);
    expect([...a]).toEqual([...b]);
  });

  it('黒っぽい絵: スライダーを少し動かしただけでは、色が急に変わらない', () => {
    const source = pixels([28, 28, 32, 255]);
    const out = new Uint8ClampedArray(4);
    recolor(source, out, 2, true);
    for (let c = 0; c < 3; c++) expect(Math.abs(out[c] - source[c])).toBeLessThan(10);
  });

  it('不透明度は変えない。透明な画素はそのまま', () => {
    const source = pixels([28, 28, 32, 120], [9, 9, 9, 0]);
    const out = new Uint8ClampedArray(source.length);
    recolor(source, out, 90, true);
    expect(out[3]).toBe(120);
    expect([...out.subarray(4)]).toEqual([9, 9, 9, 0]);
  });

  it('同じ配列に書いてもよい', () => {
    const source = pixels([28, 28, 32, 255]);
    const expected = new Uint8ClampedArray(4);
    recolor(source, expected, 90, true);
    recolor(source, source, 90, true);
    expect([...source]).toEqual([...expected]);
  });
});

describe('顔（かお）: 肌の色は変えない', () => {
  const SKIN: [number, number, number] = [240, 200, 180];
  // 顔の絵: 肌がいちばん広く、目（青）・くち（赤）・まゆ（こげ茶）・白目がある
  const face = () =>
    pixels(
      ...Array.from({ length: 20 }, () => [...SKIN, 255]),
      [225, 170, 152, 255], // 肌の影
      [250, 180, 168, 255], // ほお の赤み
      [60, 120, 220, 255], // 目
      [225, 70, 90, 255], // くち
      [90, 55, 35, 255], // まゆ
      [250, 250, 250, 255], // 白目
      [0, 0, 0, 0],
    );
  const at = (n: number) => n * 4;

  it('isFaceLabel: かお・顔・メイクは顔。服は違う', () => {
    expect(isFaceLabel('かお')).toBe(true);
    expect(isFaceLabel('顔パーツ')).toBe(true);
    expect(isFaceLabel('メイク')).toBe(true);
    expect(isFaceLabel('ドレス')).toBe(false);
    expect(isFaceLabel(undefined)).toBe(false);
  });

  it('skinTone: 顔の絵から、肌の色を見つける', () => {
    expect(skinTone(face())).toEqual({ color: SKIN, blush: true });
  });
  it('skinTone: こい肌でも見つける', () => {
    const dark = pixels(...Array.from({ length: 10 }, () => [140, 95, 70, 255]), [40, 25, 20, 255], [250, 250, 250, 255]);
    expect(skinTone(dark)?.color).toEqual([140, 95, 70]);
  });
  it('skinTone: 肌の無い絵（青い仮面・あざやかな だいだいの仮面）は null', () => {
    expect(skinTone(pixels(...Array.from({ length: 10 }, () => [60, 120, 220, 255])))).toBeNull();
    expect(skinTone(pixels(...Array.from({ length: 10 }, () => [250, 140, 30, 255])))).toBeNull();
    expect(skinTone(pixels([0, 0, 0, 0]))).toBeNull();
  });

  it('肌・肌の影・ほお は元の色のまま。目・くち・まゆ は、色相の回転と同じに変わる', () => {
    const source = face();
    for (const degrees of [-150, -60, 45, 120, 180]) {
      const out = new Uint8ClampedArray(source.length);
      const turned = new Uint8ClampedArray(source.length);
      recolor(source, out, degrees, false, skinTone(source));
      applyHue(source, turned, degrees);
      for (const n of [0, 19, 20, 21]) expect([...out.slice(at(n), at(n) + 4)]).toEqual([...source.slice(at(n), at(n) + 4)]);
      for (const n of [22, 23, 24]) expect([...out.slice(at(n), at(n) + 4)]).toEqual([...turned.slice(at(n), at(n) + 4)]);
      expect(out[at(26) + 3]).toBe(0);
    }
  });
  it('こい肌の顔でも、肌は変わらず、こげ茶の目は変わる', () => {
    const source = pixels(...Array.from({ length: 10 }, () => [140, 95, 70, 255]), [60, 35, 25, 255], [40, 110, 60, 255]);
    const out = new Uint8ClampedArray(source.length);
    const turned = new Uint8ClampedArray(source.length);
    recolor(source, out, 120, false, skinTone(source));
    applyHue(source, turned, 120);
    expect([...out.slice(0, 4)]).toEqual([140, 95, 70, 255]);
    expect([...out.slice(40)]).toEqual([...turned.slice(40)]);
  });
  it('肌を渡さなければ、いままでどおり（全部の色が回る）', () => {
    const source = face();
    const out = new Uint8ClampedArray(source.length);
    const turned = new Uint8ClampedArray(source.length);
    recolor(source, out, 120, false, null);
    applyHue(source, turned, 120);
    expect([...out]).toEqual([...turned]);
  });
  it('0 度は、元の絵のまま', () => {
    const source = face();
    const out = new Uint8ClampedArray(source.length);
    recolor(source, out, 0, false, skinTone(source));
    expect([...out]).toEqual([...source]);
  });
});

describe('顔（かお）: 髪の付いた顔・ほお の赤み', () => {
  const DOLL: [number, number, number] = [246, 213, 185];
  const many = (n: number, color: number[]) => Array.from({ length: n }, () => [...color, 255]);
  const out = (source: Uint8ClampedArray, degrees: number, skin: ReturnType<typeof skinTone>) => {
    const target = new Uint8ClampedArray(source.length);
    recolor(source, target, degrees, false, skin);
    return target;
  };
  const moved = (a: ArrayLike<number>, b: ArrayLike<number>, n: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(a[n * 4 + c] - b[n * 4 + c])));

  it('茶色の髪が肌より広い顔: 絵だけを見ると髪を肌と取り違えるが、ドールの肌の色を渡すと、肌を見つける', () => {
    const picture = pixels(...many(60, [203, 155, 120]), ...many(25, [245, 213, 187]));
    expect(skinTone(picture)?.color).toEqual([203, 155, 120]);
    expect(skinTone(picture, DOLL)?.color).toEqual([245, 213, 187]);
  });
  it('ドールの肌に近い色が無い顔（肌の色が違う顔）は、絵だけを見て決める', () => {
    const picture = pixels(...many(30, [140, 95, 70]), ...many(5, [40, 25, 20]));
    expect(skinTone(picture, DOLL)?.color).toEqual([140, 95, 70]);
  });
  it('こい茶色の髪・金色の髪は、色が変わる（肌は変わらない）', () => {
    const picture = pixels(...many(30, [245, 213, 187]), ...many(40, [150, 100, 70]), ...many(40, [246, 211, 137]));
    const skin = skinTone(picture, DOLL);
    const result = out(picture, 120, skin);
    expect(moved(result, picture, 0)).toBe(0);
    expect(moved(result, picture, 30)).toBeGreaterThan(40);
    expect(moved(result, picture, 70)).toBeGreaterThan(40);
  });
  it('ほお の赤み（狭い）は、肌として残す', () => {
    const picture = pixels(...many(90, [253, 213, 183]), ...many(6, [250, 175, 170]), ...many(4, [60, 120, 220]));
    const skin = skinTone(picture, DOLL);
    expect(skin?.blush).toBe(true);
    const result = out(picture, 120, skin);
    expect(moved(result, picture, 90)).toBeLessThanOrEqual(2);
    expect(moved(result, picture, 96)).toBeGreaterThan(40);
  });
  it('同じ色でも、広ければ髪（ピンクの髪）: 色が変わる', () => {
    const picture = pixels(...many(40, [244, 214, 199]), ...many(60, [250, 175, 170]));
    const skin = skinTone(picture, DOLL);
    expect(skin?.blush).toBe(false);
    const result = out(picture, 120, skin);
    expect(moved(result, picture, 0)).toBe(0);
    expect(moved(result, picture, 40)).toBeGreaterThan(25);
  });
});
