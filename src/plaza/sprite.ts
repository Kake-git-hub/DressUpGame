/**
 * ひろばに出す絵を作る: 背景なしの写真から、透明の余白を落として、高さ PLAZA_SPRITE_HEIGHT までに縮める。
 * WebP で書き出せる端末は WebP、書き出せない端末（Safari の一部）は PNG。大きさの上限に収まるまで、高さを下げる
 */
import { PLAZA_SPRITE_BYTES, PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH } from '../cloud/wire';

export const SPRITE_HEIGHTS = [PLAZA_SPRITE_HEIGHT, 320, 256];

// 透明でない所を囲む箱（アルファが min 未満は、透明とみなす）。全部透明なら null
export function trimBox(alpha: (x: number, y: number) => number, w: number, h: number, min = 8): { x: number; y: number; w: number; h: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha(x, y) < min) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// 高さを height 以下にしたときの大きさ（大きくはしない。どちらも 1px 以上）
export function spriteSize(w: number, h: number, height: number): { w: number; h: number } {
  const scale = Math.min(1, height / h, PLAZA_SPRITE_WIDTH / w);
  if (scale >= 1) return { w, h };
  return { w: Math.min(PLAZA_SPRITE_WIDTH, Math.max(1, Math.round(w * scale))), h: Math.min(height, Math.max(1, Math.round(h * scale))) };
}

// ひろばで描いてよい絵か（上限より大きい絵は、端末を止めうるので、描かない。裏側でも断っている）
export function fitsPlaza(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= PLAZA_SPRITE_WIDTH && height <= PLAZA_SPRITE_HEIGHT;
}

// data URL の中身（base64 を戻したとき）の大きさ
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - pad;
}

const load = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('えを よめなかったよ'));
    image.src = src;
  });

// 背景なしの写真（data URL）→ ひろばに出す絵（data URL）。作れなければ null（絵が読めない・全部透明・上限に収まらない）
export async function makePlazaSprite(dataUrl: string): Promise<string | null> {
  try {
    const image = await load(dataUrl);
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    const full = document.createElement('canvas');
    full.width = w;
    full.height = h;
    const fullCtx = full.getContext('2d', { willReadFrequently: true });
    if (!fullCtx || w === 0 || h === 0) return null;
    fullCtx.drawImage(image, 0, 0);
    const pixels = fullCtx.getImageData(0, 0, w, h).data;
    const box = trimBox((x, y) => pixels[(y * w + x) * 4 + 3], w, h);
    if (!box) return null;
    for (const height of SPRITE_HEIGHTS) {
      const size = spriteSize(box.w, box.h, height);
      const out = document.createElement('canvas');
      out.width = size.w;
      out.height = size.h;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, size.w, size.h);
      const webp = out.toDataURL('image/webp', 0.85);
      const picture = webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/png');
      if (dataUrlBytes(picture) <= PLAZA_SPRITE_BYTES) return picture;
    }
    return null;
  } catch {
    return null;
  }
}
