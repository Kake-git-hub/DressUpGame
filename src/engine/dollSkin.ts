/**
 * ドールの肌の色（顔の色変えで、肌を残すための手がかり）
 *
 * 顔（かお）の絵には、髪が付いているものがある（黒髪・茶髪・金髪）。絵だけを見ると、髪を肌と取り違えるので、
 * ドール本体の絵（ほとんどが肌）から肌の色を読み、顔の絵の中で、それに近い色を肌とする。
 * 素材を読んだときに、ドールの絵の場所を覚える（loadContent.ts）。読めなければ null（絵だけを見て決める）
 */
import { skinTone } from '../pipeline/recolor';
import type { Rgb } from '../pipeline/recolor';

const imageUrls = new Map<string, string>(); // ドールの ID → 体の絵の URL
const skins = new Map<string, Promise<Rgb | null>>(); // 体の絵の URL → 肌の色
const READ_SIDE = 256; // 肌の色を読むときの、絵の長い辺（px）

export function registerDolls(dolls: { id: string; bodyImageUrl: string }[]): void {
  for (const doll of dolls) imageUrls.set(doll.id, doll.bodyImageUrl);
}

function readSkin(url: string): Promise<Rgb | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') return resolve(null);
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      try {
        const k = Math.min(1, READ_SIDE / Math.max(image.naturalWidth, image.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * k));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * k));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(skinTone(ctx.getImageData(0, 0, canvas.width, canvas.height).data)?.color ?? null);
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

// ドールの肌の色。知らないドール・読めない絵は null
export function dollSkin(dollId: string | undefined): Promise<Rgb | null> {
  const url = dollId === undefined ? undefined : imageUrls.get(dollId);
  if (!url) return Promise.resolve(null);
  let skin = skins.get(url);
  if (!skin) {
    skin = readSkin(url);
    skins.set(url, skin);
  }
  return skin;
}
