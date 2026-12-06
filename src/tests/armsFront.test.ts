/**
 * 手の前後（v0.72.0）: ひじから先の無い型紙で描いた服（armsFree）は、手を前に出すとき、腕の形に消して描く
 */
import { describe, expect, it } from 'vitest';
import { armPixels } from '../engine/armMask';
import { armClip, hidesFor } from '../engine/hides';
import { cutOut } from '../components/placement';
import { fromSavedOutfit, toSavedOutfit } from '../services/outfitStorage';
import { normalizeOutfit } from '../cloud/wire';
import { estimateBodyParts } from '../pipeline/bodyParts';
import type { ClothingItemData, EquippedItem } from '../types';

const DOLL = { w: 1024, h: 1024 };
const ARM = { url: 'arm.png', box: { x: 282, y: 27, w: 462, h: 978 } };
let order = 0;
function item(id: string, layer: number, extra: Partial<EquippedItem> = {}): EquippedItem {
  return { id, name: id, type: id, imageUrl: `${id}.webp`, position: { x: 0, y: 0 }, baseZIndex: layer, layerOrder: layer, canvasW: 1228, canvasH: 1228, box: { x: 0, y: 0, w: 10, h: 10 }, equipOrder: ++order, ...extra };
}

describe('armClip: 手を前に出す服から消す形', () => {
  it('armsFree の服は、腕の形で消す（位置は、服のキャンバスの余白の分だけずらす）', () => {
    expect(armClip(item('ドレス', 3, { armsFree: true }), DOLL, ARM)).toEqual([{ url: 'arm.png', box: { x: 282 + 102, y: 27 + 102, w: 462, h: 978 } }]);
  });
  it('印の無い服・「手を後ろ」にした服・ドールの後ろの服・動かした服・形が無いときは、消さない', () => {
    expect(armClip(item('ドレス', 3), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true, handsBack: 1 }), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true, layerAdjust: -9 }), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true, adjustOffsetX: 4 }), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true, adjustScale: 1.1 }), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true, adjustRotation: 5 }), DOLL, ARM)).toEqual([]);
    expect(armClip(item('ドレス', 3, { armsFree: true }), DOLL, null)).toEqual([]);
  });
  it('hidesFor: 着ている服のうち、手を前に出す服だけに付く。調整中の服には付けない（調整画面が、自分で消して見せる）', () => {
    const dress = item('ドレス', 3, { armsFree: true });
    const top = item('トップス', 2);
    expect([...hidesFor([dress, top], null, DOLL, ARM).items.keys()]).toEqual(['ドレス']);
    expect(hidesFor([dress, top], 'ドレス', DOLL, ARM).items.size).toBe(0);
    expect(hidesFor([dress, top], null, DOLL).items.size).toBe(0);
    expect(hidesFor([{ ...dress, handsBack: 1 }, top], null, DOLL, ARM).items.size).toBe(0);
  });
});

describe('armPixels: ドールの絵から、ひじから先の形を作る', () => {
  // 頭・首・胴・両腕（体から離れて、ななめ下へ）・脚の、かんたんなドール
  const W = 120, H = 240;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba[(y * W + x) * 4 + 3] = 255;
  };
  fill(48, 4, 72, 34); // 頭
  fill(54, 34, 66, 44); // 首
  fill(40, 44, 80, 130); // 胴
  for (let i = 0; i < 80; i++) {
    fill(38 - Math.round(i * 0.35) - 8, 46 + i, 38 - Math.round(i * 0.35), 47 + i); // 左腕
    fill(82 + Math.round(i * 0.35), 46 + i, 82 + Math.round(i * 0.35) + 8, 47 + i); // 右腕
  }
  fill(42, 130, 58, 236); // 左脚
  fill(62, 130, 78, 236); // 右脚
  it('腕・手の箱の中のドールだけが、白で不透明になる', () => {
    const mask = new Uint8Array(W * H);
    for (let p = 0; p < mask.length; p++) mask[p] = rgba[p * 4 + 3] ? 1 : 0;
    const parts = estimateBodyParts(mask, W, H)!;
    const arms = armPixels(rgba, W, H)!;
    const alpha = (x: number, y: number) => arms[(y * W + x) * 4 + 3];
    const hand = parts.handLeft;
    let inHand = 0;
    for (let y = hand.y; y < hand.y + hand.h; y++) for (let x = hand.x; x < hand.x + hand.w; x++) if (alpha(x, y)) inHand++;
    expect(inHand).toBeGreaterThan(0);
    expect(alpha(60, 20)).toBe(0); // 頭
    expect(alpha(60, 90)).toBe(0); // 胴
    expect(alpha(50, 200)).toBe(0); // 脚
    // 形の外（ドールの無い所）は、透明
    expect(alpha(2, 2)).toBe(0);
  });
  it('ドールが写っていなければ null', () => {
    expect(armPixels(new Uint8ClampedArray(16 * 16 * 4), 16, 16)).toBeNull();
  });
});

describe('手の前後を覚える', () => {
  const dress: ClothingItemData = { id: 'ドレス', name: 'ドレス', type: 'ドレス', imageUrl: 'd.webp', position: { x: 0, y: 0 }, baseZIndex: 3, canvasW: 1228, canvasH: 1228, box: { x: 0, y: 0, w: 10, h: 10 }, armsFree: true } as ClothingItemData;
  it('着ている服の保存に handsBack が入り、読み戻せる', () => {
    const saved = toSavedOutfit([{ ...dress, equipOrder: 1, handsBack: 1 }]);
    expect(saved).toEqual([{ id: 'ドレス', equipOrder: 1, handsBack: 1 }]);
    expect(fromSavedOutfit(saved, [dress])[0]).toMatchObject({ armsFree: true, handsBack: 1 });
  });
  it('じぶんのセット（アカウント）にも入る', () => {
    const outfit = normalizeOutfit({ id: 'uset:1', dollId: 'd', name: 'a', entries: [{ id: 'ドレス', equipOrder: 1, handsBack: 1 }] });
    expect(outfit?.entries[0]).toEqual({ id: 'ドレス', equipOrder: 1, handsBack: 1 });
  });
});

describe('cutOut: 色を変えて描く絵から消す CSS', () => {
  it('消す所が無ければ、何も付けない', () => {
    expect(cutOut(undefined, { x: 0, y: 0, w: 10, h: 10 }, 1)).toEqual({});
    expect(cutOut([], { x: 0, y: 0, w: 10, h: 10 }, 1)).toEqual({});
  });
  it('全体から、消す所（絵の箱からの位置・大きさ）を引くマスクになる', () => {
    const css = cutOut([{ url: 'arm.png', box: { x: 120, y: 60, w: 40, h: 80 } }], { x: 100, y: 50, w: 200, h: 300 }, 0.5);
    expect(css.maskImage).toBe('linear-gradient(#000, #000), url("arm.png")');
    expect(css.maskPosition).toBe('0 0, 10px 5px');
    expect(css.maskSize).toBe('100% 100%, 20px 40px');
    expect(css.maskComposite).toBe('subtract, add');
  });
});
