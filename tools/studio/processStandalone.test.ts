import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { alphaBBox } from '../../src/pipeline/alpha.ts';
import type { DollTemplate } from './processGenerated.ts';
import { STANDALONE_SIZE, processStandalone } from './processStandalone.ts';
import { drawCentreGuide, guideColor, GUIDE_DISTANCE } from './silhouette.ts';
import { SILHOUETTE_TOLERANCE, colorDistance } from '../../src/pipeline/keyColors.ts';
import type { Rgb } from '../../src/pipeline/keyColors.ts';

const doll: DollTemplate = { rgba: new Uint8ClampedArray(400 * 400 * 4), mask: new Uint8Array(400 * 400), canvasW: 400, canvasH: 400 };

// 緑の背景に、赤い四角（x0..x1, y0..y1）を描いた絵
async function picture(size: number, box: [number, number, number, number] | null): Promise<Buffer> {
  const rgb = Buffer.alloc(size * size * 3);
  for (let p = 0; p < size * size; p++) rgb.set([0, 255, 0], p * 3);
  if (box) for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) rgb.set([200, 30, 30], (y * size + x) * 3);
  return sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

describe('processStandalone（単体で描いたアクセサリー）', () => {
  it('背景を消し、長い辺を決まった大きさにして、渡した中心に置く（絵のどこに描かれていても）', async () => {
    // 絵の左上寄りに、横長（300×150）の品目
    const result = await processStandalone(await picture(800, [100, 80, 400, 230]), doll, [0, 255, 0], { x: 200, y: 150 });
    const box = alphaBBox(result.rgba, 400, 400)!;
    expect(Math.abs(box.w - 400 * STANDALONE_SIZE)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.h - (400 * STANDALONE_SIZE) / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.x + box.w / 2 - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.y + box.h / 2 - 150)).toBeLessThanOrEqual(2);
    expect(result.warnings).toEqual([]);
    expect(result.shape).toBeNull(); // ドールの手足を隠す形は、無い
    const mid = (150 * 400 + 200) * 4;
    expect(Array.from(result.rgba.subarray(mid, mid + 4))).toEqual([200, 30, 30, 255]);
  });
  it('中心がキャンバスの端に近くても、はみ出さないように内側へずらす', async () => {
    const result = await processStandalone(await picture(800, [300, 300, 500, 500]), doll, [0, 255, 0], { x: 390, y: 5 });
    const box = alphaBBox(result.rgba, 400, 400)!;
    expect(box.x + box.w).toBeLessThanOrEqual(400);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(Math.abs(box.w - 160)).toBeLessThanOrEqual(2);
  });
  it('何も描かれていなければ empty、絵の端まで届いていれば touches-edge', async () => {
    expect((await processStandalone(await picture(400, null), doll, [0, 255, 0], { x: 200, y: 200 })).warnings.map((w) => w.code)).toEqual(['empty']);
    expect((await processStandalone(await picture(400, [0, 100, 200, 300]), doll, [0, 255, 0], { x: 200, y: 200 })).warnings.map((w) => w.code)).toContain('touches-edge');
  });
});

describe('体の中心線（drawCentreGuide）', () => {
  it('線の色は、切り抜きがシルエットとみなす範囲の内側（服に覆われずに残った線は、シルエットと一緒に消える）', () => {
    const keys: Rgb[] = [[0, 255, 0], [255, 0, 255], [0, 255, 255], [255, 255, 0], [0, 0, 255], [255, 0, 0], [255, 128, 0], [255, 255, 255]];
    for (const c of keys) {
      const d = colorDistance(guideColor(c), c);
      expect(d).toBeGreaterThan(GUIDE_DISTANCE - 4);
      expect(d).toBeLessThan(SILHOUETTE_TOLERANCE);
    }
  });
  it('体の内側にだけ、縦の細い線を描く（ふち・体の外には描かない）', () => {
    const W = 200, H = 100;
    const rgb = Buffer.alloc(W * H * 3, 255);
    const alpha = new Uint8Array(W * H);
    for (let y = 20; y < 80; y++) for (let x = 60; x < 140; x++) alpha[y * W + x] = 255;
    drawCentreGuide(rgb, alpha, W, H, 100, [0, 255, 0]);
    const at = (x: number, y: number) => Array.from(rgb.subarray((y * W + x) * 3, (y * W + x) * 3 + 3));
    expect(at(100, 50)).toEqual(guideColor([0, 255, 0]));
    expect(at(100, 10)).toEqual([255, 255, 255]);
    expect(at(90, 50)).toEqual([255, 255, 255]);
  });
});
