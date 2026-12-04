/**
 * ドールの形を単色で塗った画像（AI に渡す基準画像）を作る
 */
import sharp from 'sharp';
import type { Rgb } from '../../src/pipeline/keyColors.ts';
import type { DollTemplate } from './processGenerated.ts';

export const SILHOUETTE_SIZE = 2048;

// 体の中心線（案内の線）の色: シルエットの色を、少しだけ暗くした色。
// 切り抜きがシルエットとみなす距離（SILHOUETTE_TOLERANCE = 28）の内側なので、服に覆われずに残った線は、シルエットと一緒に消える
export const GUIDE_DISTANCE = 24;
export function guideColor(color: Rgb): Rgb {
  const length = Math.hypot(color[0], color[1], color[2]);
  // 黒に近いシルエット色は無い（切り抜きやすい原色から選ぶ）が、念のため、暗くできないときは明るくする
  const k = length > GUIDE_DISTANCE * 2 ? 1 - GUIDE_DISTANCE / length : 1;
  return k < 1 ? [Math.round(color[0] * k), Math.round(color[1] * k), Math.round(color[2] * k)] : [Math.min(255, color[0] + 14), Math.min(255, color[1] + 14), Math.min(255, color[2] + 14)];
}

/**
 * シルエットに、体の中心線（縦の細い線）を描く。
 * 画像生成 AI は、シルエットを動かさずに、服だけを「ななめ前から見た絵」に描くことがある（前立て・ファスナーが体の中心からずれる）。
 * 言葉で頼むだけでは 8 点中 2〜3 点が直らなかったが、中心線を見せて「服の中心をこの線に」と頼むと、8 点とも合った（2026-12-04）。
 * rgb: 塗ったあとの絵（3 チャンネル）。alpha: 体の不透明度（0〜255）。x: 中心線の位置。体のふちには描かない
 */
export function drawCentreGuide(rgb: Buffer, alpha: Uint8Array | Uint8ClampedArray, width: number, height: number, x: number, color: Rgb): void {
  const half = Math.max(1, Math.round((width * 1.5) / 1024));
  const cx = Math.round(x);
  const x0 = cx - half - 2;
  const x1 = cx + half + 2;
  if (x0 < 0 || x1 >= width) return;
  const line = guideColor(color);
  for (let y = 0; y < height; y++) {
    let solid = true;
    for (let k = x0; k <= x1 && solid; k++) solid = alpha[y * width + k] >= 250;
    if (!solid) continue;
    for (let k = cx - half; k <= cx + half; k++) rgb.set(line, (y * width + k) * 3);
  }
}

// 背景色の上に、ドールの形をシルエット色で塗る。ふちはドールの透明度でなめらかにする。
// guideX（キャンバスの x）を渡すと、そこに体の中心線を描く
export async function renderSilhouette(doll: DollTemplate, color: Rgb, background: Rgb, size = SILHOUETTE_SIZE, guideX?: number): Promise<Buffer> {
  const { canvasW, canvasH } = doll;
  const rgb = Buffer.alloc(canvasW * canvasH * 3);
  for (let p = 0; p < canvasW * canvasH; p++) {
    const a = doll.rgba[p * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = Math.round(color[c] * a + background[c] * (1 - a));
  }
  if (guideX !== undefined) {
    const alpha = new Uint8Array(canvasW * canvasH);
    for (let p = 0; p < alpha.length; p++) alpha[p] = doll.rgba[p * 4 + 3];
    drawCentreGuide(rgb, alpha, canvasW, canvasH, guideX, color);
  }
  return sharp(rgb, { raw: { width: canvasW, height: canvasH, channels: 3 } })
    .resize({ width: size, height: Math.round((size * canvasH) / canvasW), kernel: 'lanczos3' })
    .png()
    .toBuffer();
}

// 服（キャンバス大の RGBA）をドールに着せた確認用の画像
// behind は、ドールの後ろに描く分（うしろがみ）
export async function renderPreview(doll: DollTemplate, layers: Uint8ClampedArray[], background = '#e9e6f2', behind: Uint8ClampedArray[] = []): Promise<Buffer> {
  const { canvasW: width, canvasH: height } = doll;
  const raw = (px: Uint8ClampedArray) => ({ input: Buffer.from(px.buffer, px.byteOffset, px.byteLength), raw: { width, height, channels: 4 as const } });
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([...behind.map(raw), raw(doll.rgba), ...layers.map(raw)])
    .png()
    .toBuffer();
}

// 不透明度だけの画像（白）。AI が描いた体の形などを画面に渡すのに使う
export function alphaToPng(alpha: Uint8Array, width: number, height: number): Promise<Buffer> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    rgba[p * 4] = 255;
    rgba[p * 4 + 1] = 255;
    rgba[p * 4 + 2] = 255;
    rgba[p * 4 + 3] = alpha[p];
  }
  return rgbaToPng(rgba, width, height);
}

export function rgbaToPng(rgba: Uint8ClampedArray, width: number, height: number): Promise<Buffer> {
  return sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width, height, channels: 4 } }).png().toBuffer();
}

export async function pngToRgba(png: Buffer): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgba: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}
