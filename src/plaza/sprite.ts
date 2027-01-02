/**
 * ひろばに出す絵を作る: 背景なしの写真から、透明の余白を落として、高さ PLAZA_SPRITE_HEIGHT までに縮める。
 * v0.94.0: アルバムの写真（白い紙の上の絵）から、ドールを切り抜く（makePhotoSprite）。
 * WebP で書き出せる端末は WebP、書き出せない端末（Safari の一部）は PNG。大きさの上限に収まるまで、高さを下げる
 */
import { PLAZA_BIG_BYTES, PLAZA_BIG_HEIGHT, PLAZA_BIG_WIDTH, PLAZA_SPRITE_BYTES, PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH } from '../cloud/wire';
import { t } from '../i18n/core';

export const SPRITE_HEIGHTS = [PLAZA_SPRITE_HEIGHT, 320, 256];
// 大きい絵（v0.95.0。ドールを押したときに見せる）の高さ。上限に収まるまで、下げる
export const BIG_HEIGHTS = [PLAZA_BIG_HEIGHT, 768, 512];
// 大きい絵を付ける意味があるか（歩く絵より、はっきり大きいときだけ）
export const worthBig = (smallHeight: number, bigHeight: number) => bigHeight >= smallHeight * 1.25;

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
export function spriteSize(w: number, h: number, height: number, width = PLAZA_SPRITE_WIDTH): { w: number; h: number } {
  const scale = Math.min(1, height / h, width / w);
  if (scale >= 1) return { w, h };
  return { w: Math.min(width, Math.max(1, Math.round(w * scale))), h: Math.min(height, Math.max(1, Math.round(h * scale))) };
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
    image.onerror = () => reject(new Error(t('えを よめなかったよ')));
    image.src = src;
  });

// 透明の余白を落として、上限に収まる大きさの絵（data URL）にする。作れなければ null
type Limit = { heights: number[]; width: number; bytes: number };
const SMALL: Limit = { heights: SPRITE_HEIGHTS, width: PLAZA_SPRITE_WIDTH, bytes: PLAZA_SPRITE_BYTES };
const BIG: Limit = { heights: BIG_HEIGHTS, width: PLAZA_BIG_WIDTH, bytes: PLAZA_BIG_BYTES };
function spriteFromCanvas(full: HTMLCanvasElement, pixels: Uint8ClampedArray, limit: Limit = SMALL): { picture: string; height: number } | null {
  const w = full.width;
  const h = full.height;
  const box = trimBox((x, y) => pixels[(y * w + x) * 4 + 3], w, h);
  if (!box) return null;
  for (const height of limit.heights) {
    const size = spriteSize(box.w, box.h, height, limit.width);
    const out = document.createElement('canvas');
    out.width = size.w;
    out.height = size.h;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, size.w, size.h);
    const webp = out.toDataURL('image/webp', 0.85);
    const picture = webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/png');
    if (dataUrlBytes(picture) <= limit.bytes) return { picture, height: size.h };
  }
  return null;
}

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
    return spriteFromCanvas(full, fullCtx.getImageData(0, 0, w, h).data)?.picture ?? null;
  } catch {
    return null;
  }
}

// ── アルバムの写真から、ドールを切り抜く（v0.94.0）──
// アルバムの写真は、白い紙の上に描いた 1 枚の絵（透明の所が無い）。まわりが白い写真だけ、ふちから つながる白を透明にして、ドールを残す。
// 景色の写った写真（まわりが白くない）は、切り抜けない
export const PAPER_MIN = 236; // これ以上の明るさ（R・G・B のいちばん暗い色）を、白い紙とみなす
export const PAPER_EDGE = 0.8; // 写真のふちの、これだけの割合が白ければ、白い紙の写真
export const CUT_MIN = 0.02; // 切り抜いたあと、残る所の割合（これより少ない・CUT_MAX より多い写真は、切り抜けなかったとみなす）
export const CUT_MAX = 0.9;
const CUT_SIDE = 1280; // 切り抜くときの、長い辺（これより大きい写真は、縮めてから。v0.95.0: 大きい絵のために、768 から上げた）

const paper = (rgba: Uint8ClampedArray, i: number) => rgba[i + 3] < 8 || Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) >= PAPER_MIN;

// ふちが白い紙か（ふちの 1 周のうち、白い所の割合で決める）
export function plainEdge(rgba: Uint8ClampedArray, w: number, h: number): boolean {
  let white = 0;
  let all = 0;
  const look = (x: number, y: number) => {
    all++;
    if (paper(rgba, (y * w + x) * 4)) white++;
  };
  for (let x = 0; x < w; x++) {
    look(x, 0);
    look(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    look(0, y);
    look(w - 1, y);
  }
  return all > 0 && white / all >= PAPER_EDGE;
}

// ── 色に囲まれた「紙の白」（かみの毛と体の すきま など。v0.95.1）──
// ふちから つながらない白のうち、次の 3 つが そろう物だけ、紙（すきま）とみなして透明にする。白い服・くつした・目の白は、残す:
//   大きさが GAP_MIN_AREA 以上 ／ 中に もよう（囲まれた、白でない所）が ほとんど無い ／ まわり 3 px が、濃い色（線や かみの毛）
// 本物の AI の写真 25 枚で決めた数（すきまは、まわりの暗さ 50〜120・もよう 0。白い くつしたは、暗さ 160〜210・もよう 2〜5%）
export const GAP_MIN_AREA = 300; // px。これより小さい白は、さわらない
export const GAP_MIN_PART = 0.0005; // 写真の広さに対する割合（これより小さい白は、さわらない）
export const GAP_MAX_ISLANDS = 0.005; // 中の もよう の割合
export const GAP_MAX_RING = 120; // まわりの明るさ（R・G・B の いちばん暗い色の平均）。これより暗ければ、すきま
const GAP_RING = 3; // まわりを見る幅（px）

function cutGaps(rgba: Uint8ClampedArray, w: number, h: number, out: Uint8Array): void {
  const n = w * h;
  const minArea = Math.max(GAP_MIN_AREA, n * GAP_MIN_PART);
  const seen = new Uint8Array(n); // 調べた白
  const mark = new Int32Array(n); // いま調べている かたまり の印（かたまりごとに、ちがう数）
  let stamp = 0;
  const near = (p: number, each: (q: number) => void) => {
    const x = p % w;
    if (x > 0) each(p - 1);
    if (x < w - 1) each(p + 1);
    if (p >= w) each(p - w);
    if (p < n - w) each(p + w);
  };
  for (let start = 0; start < n; start++) {
    if (seen[start] || out[start] || !paper(rgba, start * 4)) continue;
    // 1 つの かたまり を集める
    stamp++;
    const inside = stamp;
    const region: number[] = [start];
    seen[start] = 1;
    mark[start] = inside;
    let x0 = start % w;
    let x1 = x0;
    let y0 = Math.floor(start / w);
    let y1 = y0;
    for (let k = 0; k < region.length; k++) {
      const p = region[k];
      const x = p % w;
      const y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      near(p, (q) => {
        if (seen[q] || out[q] || !paper(rgba, q * 4)) return;
        seen[q] = 1;
        mark[q] = inside;
        region.push(q);
      });
    }
    if (region.length < minArea) continue;
    // まわり GAP_RING px の明るさ
    stamp++;
    const ringMark = stamp;
    let front = region;
    let sum = 0;
    let count = 0;
    for (let step = 0; step < GAP_RING; step++) {
      const next: number[] = [];
      for (const p of front) {
        near(p, (q) => {
          if (mark[q] === inside || mark[q] === ringMark) return;
          mark[q] = ringMark;
          next.push(q);
          const i = q * 4;
          sum += Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
          count++;
        });
      }
      front = next;
    }
    if (count === 0 || sum / count >= GAP_MAX_RING) continue;
    // 中の もよう: かたまり を囲む箱の外から たどれない、かたまり でない所
    stamp++;
    const outside = stamp;
    const bx0 = Math.max(0, x0 - 1);
    const bx1 = Math.min(w - 1, x1 + 1);
    const by0 = Math.max(0, y0 - 1);
    const by1 = Math.min(h - 1, y1 + 1);
    const stack: number[] = [];
    const reach = (q: number) => {
      if (mark[q] === inside || mark[q] === outside) return;
      const x = q % w;
      const y = (q - x) / w;
      if (x < bx0 || x > bx1 || y < by0 || y > by1) return;
      mark[q] = outside;
      stack.push(q);
    };
    for (let x = bx0; x <= bx1; x++) {
      reach(by0 * w + x);
      reach(by1 * w + x);
    }
    for (let y = by0; y <= by1; y++) {
      reach(y * w + bx0);
      reach(y * w + bx1);
    }
    while (stack.length > 0) near(stack.pop()!, reach);
    let islands = 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) if (mark[y * w + x] !== inside && mark[y * w + x] !== outside) islands++;
    if (islands / region.length > GAP_MAX_ISLANDS) continue;
    for (const p of region) out[p] = 1;
  }
}

// ふちから つながる白を、透明にする（rgba を書きかえる）。色に囲まれた すきま の白も（cutGaps）。白い所と となり合う ふちの 1 px は、白さに合わせて うすくする（白い ふちどりを残さない）。
// 返り値は、残った所の割合（0〜1）。服の中の白（ふちから つながらない白）は、残る
export function cutPaper(rgba: Uint8ClampedArray, w: number, h: number): number {
  const out = new Uint8Array(w * h); // 1 = 透明にする
  const stack: number[] = [];
  const visit = (p: number) => {
    if (out[p] || !paper(rgba, p * 4)) return;
    out[p] = 1;
    stack.push(p);
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (stack.length > 0) {
    const p = stack.pop()!;
    const x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < w * (h - 1)) visit(p + w);
  }
  cutGaps(rgba, w, h, out);
  let kept = 0;
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (out[p]) {
      rgba[i + 3] = 0;
      continue;
    }
    kept++;
    const x = p % w;
    const beside = (x > 0 && out[p - 1]) || (x < w - 1 && out[p + 1]) || (p >= w && out[p - w]) || (p < w * (h - 1) && out[p + w]);
    if (!beside) continue;
    // 白と まざった ふちの色: 白に近いほど、うすく
    const dark = 255 - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    rgba[i + 3] = Math.min(rgba[i + 3], Math.round(Math.min(1, dark / 96) * 255));
  }
  return kept / (w * h);
}

export type PhotoSprite = { status: 'ok'; picture: string; big?: string } | { status: 'scene' } | { status: 'failed' };
// アルバムの写真（Blob）→ ひろばに出す絵。scene = 景色の写った写真（切り抜けない）。failed = 絵が読めない・上限に収まらない
export async function makePhotoSprite(photo: Blob): Promise<PhotoSprite> {
  const url = URL.createObjectURL(photo);
  try {
    const image = await load(url);
    const scale = Math.min(1, CUT_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.max(1, Math.round(image.naturalWidth * scale));
    const h = Math.max(1, Math.round(image.naturalHeight * scale));
    const full = document.createElement('canvas');
    full.width = w;
    full.height = h;
    const ctx = full.getContext('2d', { willReadFrequently: true });
    if (!ctx || image.naturalWidth === 0 || image.naturalHeight === 0) return { status: 'failed' };
    ctx.drawImage(image, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    if (!plainEdge(data.data, w, h)) return { status: 'scene' };
    const kept = cutPaper(data.data, w, h);
    if (kept < CUT_MIN || kept > CUT_MAX) return { status: 'scene' };
    ctx.putImageData(data, 0, 0);
    const small = spriteFromCanvas(full, data.data);
    if (!small) return { status: 'failed' };
    // 大きい絵（作れなくても、出せる）
    const big = spriteFromCanvas(full, data.data, BIG);
    return { status: 'ok', picture: small.picture, ...(big && worthBig(small.height, big.height) ? { big: big.picture } : {}) };
  } catch {
    return { status: 'failed' };
  } finally {
    URL.revokeObjectURL(url);
  }
}
