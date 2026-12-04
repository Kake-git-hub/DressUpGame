/**
 * 単体で描かせた品目（アクセサリー）: AI が作った画像 1 枚 → ドールのキャンバスの真ん中に置いた品目
 *
 * アクセサリーは、着せ替えの画面で位置・大きさ・向きを直しやすい（作者の指示、2026-12-04）。
 * そこで、ドールの形に合わせて描かせるのをやめ、無地の背景の真ん中に、その物だけを大きく描かせる
 *（シルエットに合わせると、小さくつぶれたり、無理に背中に背負わせた絵になったりする）。
 * ここでは、背景を消し、決まった大きさにそろえて、胴の真ん中に置く。位置合わせはしない。
 */
import sharp from 'sharp';
import { alphaBBox } from '../../src/pipeline/alpha.ts';
import type { Box } from '../../src/pipeline/alpha.ts';
import { closeColorRatio, cutOutClothing } from '../../src/pipeline/cutout.ts';
import type { Rgb } from '../../src/pipeline/keyColors.ts';
import { removeCornerSpeck } from '../../src/pipeline/removeCornerSpeck.ts';
import type { DollTemplate, ProcessResult, ProcessWarning } from './processGenerated.ts';

// 置いたときの大きさ: 品目の長い辺を、キャンバスの幅のこの割合にする（ドールの肩幅より少し大きいくらい）
export const STANDALONE_SIZE = 0.4;
const CLOSE_COLOR_LIMIT = 0.05;

// centre: 置く場所の中心（胴の真ん中）
export async function processStandalone(input: Buffer, doll: DollTemplate, background: Rgb, centre: { x: number; y: number }): Promise<ProcessResult> {
  let decoded: { data: Buffer; info: sharp.OutputInfo };
  try {
    decoded = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw new Error(`画像を読めませんでした（${(error as Error).message}）`);
  }
  const { width, height } = decoded.info;
  const original = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  const cut = new Uint8ClampedArray(original);
  const keyColors = { background, silhouette: null };
  cutOutClothing(cut, width, height, keyColors);
  removeCornerSpeck(cut, width, height); // 右下の透かし
  const ratio = closeColorRatio(cut, width, height, keyColors);

  const { canvasW, canvasH } = doll;
  const warnings: ProcessWarning[] = [];
  const empty = new Uint8ClampedArray(canvasW * canvasH * 4);
  const none = { scale: 1, dx: 0, dy: 0, score: 0 };
  const box = alphaBBox(cut, width, height);
  if (!box) {
    warnings.push({ code: 'empty', message: '品目が見つかりません（全部が背景でした）' });
    return { rgba: empty, source: new Uint8ClampedArray(empty), width: canvasW, height: canvasH, keyColors, alignment: none, anchorShift: null, partShifts: [], shape: null, closeColorRatio: ratio, warnings };
  }
  if (box.x === 0 || box.y === 0 || box.x + box.w === width || box.y + box.h === height) {
    warnings.push({ code: 'touches-edge', message: '品目が画像の端まで届いています。切れているかもしれません' });
  }
  if (ratio > CLOSE_COLOR_LIMIT) warnings.push({ code: 'color-too-close', message: '品目の色が背景の色に近く、一部が欠けているかもしれません' });

  // 品目の箱だけを切り出し、長い辺を決まった大きさにして、中心に置く（キャンバスからはみ出すなら、内側へずらす）
  const scale = (canvasW * STANDALONE_SIZE) / Math.max(box.w, box.h);
  const w = Math.max(1, Math.round(box.w * scale));
  const h = Math.max(1, Math.round(box.h * scale));
  const to: Box = { x: Math.max(0, Math.min(canvasW - w, Math.round(centre.x - w / 2))), y: Math.max(0, Math.min(canvasH - h, Math.round(centre.y - h / 2))), w, h };
  const place = async (px: Uint8ClampedArray): Promise<Uint8ClampedArray> => {
    const part = await sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), { raw: { width, height, channels: 4 } })
      .extract({ left: box.x, top: box.y, width: box.w, height: box.h })
      .resize(to.w, to.h, { fit: 'fill', kernel: 'lanczos3' })
      .raw()
      .toBuffer();
    const out = new Uint8ClampedArray(canvasW * canvasH * 4);
    for (let y = 0; y < to.h; y++) out.set(part.subarray(y * to.w * 4, (y + 1) * to.w * 4), ((to.y + y) * canvasW + to.x) * 4);
    return out;
  };
  const alignment = { scale, dx: to.x - box.x * scale, dy: to.y - box.y * scale, score: 0 };
  return { rgba: await place(cut), source: await place(original), width: canvasW, height: canvasH, keyColors, alignment, anchorShift: null, partShifts: [], shape: null, closeColorRatio: ratio, warnings };
}
