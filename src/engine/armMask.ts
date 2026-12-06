/**
 * ドールの「ひじから先」（腕の箱・手の箱の中のドール）の形（v0.72.0）
 *
 * ひじから先の無い型紙で描いた服（ClothingItemData.armsFree。そでの短いドレス・スカート）は、腕・手の形に欠けていない。
 * 手を服の前に出すときは、服を、この形に消して描く（下にあるドールの腕・そで・てぶくろが見える）。
 * 形は、ドールの絵から、型紙と同じ見積もり（pipeline/bodyParts.ts）で作る。作れなければ null（服は、欠けずに前に出る）
 */
import { useEffect, useState } from 'react';
import { estimateBodyParts } from '../pipeline/bodyParts';
import type { Box, DollData } from '../types';
import type { Hide } from './hides';

const READ_SIDE = 512; // 形を作るときの、絵の長い辺（px）

/**
 * ドールの絵（RGBA）から、ひじから先の形（RGBA。白で、不透明な所が腕・手）を作る。ドールが写っていなければ null
 */
export function armPixels(rgba: ArrayLike<number>, width: number, height: number): Uint8ClampedArray | null {
  const mask = new Uint8Array(width * height);
  for (let p = 0; p < mask.length; p++) if (rgba[p * 4 + 3] >= 128) mask[p] = 1;
  const parts = estimateBodyParts(mask, width, height);
  if (!parts) return null;
  const out = new Uint8ClampedArray(width * height * 4);
  let found = false;
  for (const b of [parts.armLeft, parts.armRight, parts.handLeft, parts.handRight]) {
    const x1 = Math.min(width, Math.round(b.x + b.w));
    const y1 = Math.min(height, Math.round(b.y + b.h));
    for (let y = Math.max(0, Math.round(b.y)); y < y1; y++) {
      for (let x = Math.max(0, Math.round(b.x)); x < x1; x++) {
        const p = (y * width + x) * 4;
        if (!rgba[p + 3]) continue;
        out[p] = out[p + 1] = out[p + 2] = 255;
        out[p + 3] = rgba[p + 3];
        found = true;
      }
    }
  }
  return found ? out : null;
}

const masks = new Map<string, Promise<string | null>>(); // 体の絵の URL → 形の絵（data URL）

function readMask(url: string): Promise<string | null> {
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
        const picture = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const arms = armPixels(picture.data, canvas.width, canvas.height);
        if (!arms) return resolve(null);
        picture.data.set(arms);
        ctx.putImageData(picture, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

// ドールの、ひじから先の形（ドールのキャンバス上の位置つき）。作れなければ null
export async function armMaskOf(doll: Pick<DollData, 'bodyImageUrl'> & { box?: Box; canvasW?: number; canvasH?: number }): Promise<Hide | null> {
  if (!doll.bodyImageUrl || !doll.box) return null;
  let mask = masks.get(doll.bodyImageUrl);
  if (!mask) {
    mask = readMask(doll.bodyImageUrl);
    masks.set(doll.bodyImageUrl, mask);
  }
  const url = await mask;
  return url ? { url, box: doll.box } : null;
}

// 画面から使う形。ドールが変わったら、作り直す（作っているあいだ・作れないときは null）
export function useArmMask(doll: DollData | null | undefined, wanted: boolean): Hide | null {
  const [made, setMade] = useState<{ url: string; hide: Hide | null } | null>(null);
  const url = wanted ? (doll?.bodyImageUrl ?? '') : '';
  useEffect(() => {
    if (!url || !doll) return;
    let stale = false;
    void armMaskOf(doll).then((hide) => {
      if (!stale) setMade({ url, hide });
    });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ドールの絵が同じなら、作り直さない
  }, [url]);
  return made && made.url === url ? made.hide : null;
}
