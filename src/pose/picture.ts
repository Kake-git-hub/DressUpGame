/**
 * AI に送る絵（ドールの絵）を、長い辺 POSE_PICTURE_SIDE 以下に縮める。透明のままの PNG
 */
import { POSE_PICTURE_SIDE } from '../cloud/wire';
import { t } from '../i18n/core';

// 長い辺が side 以下なら、そのまま（大きくしない）
export function fitInside(w: number, h: number, side: number): { w: number; h: number } {
  const longest = Math.max(w, h);
  if (longest <= side) return { w, h };
  const scale = side / longest;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

const load = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('えを よめなかったよ')));
    image.src = src;
  });

// 縮めた PNG の base64（data: の前置きなし）
export async function shrinkPicture(dataUrl: string, side: number = POSE_PICTURE_SIDE): Promise<string> {
  const image = await load(dataUrl);
  const size = fitInside(image.naturalWidth, image.naturalHeight, side);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('えを ちいさく できなかったよ'));
  ctx.drawImage(image, 0, 0, size.w, size.h);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}
