/**
 * 長そでで広がるドレス（v0.78.0）: 腕を開いた型紙と、できた そでを ドールの腕に戻す加工
 *
 * 長そでで、スカートやよろいが広がるドレスを、いまの型紙（腕は体から約 30 度）で描かせると、
 * AI は、そでを腕より外へ開いて描く（着せると、ドールの腕が、そでの横に見える）。
 * そこで、描かせるときだけ腕を開いた型紙にして（spreadArms）、できた そでを、肩を軸に曲げて、ドールの腕に戻す（foldSleeves）。
 * 試しの記録: docs/superpowers/specs/2026-12-09-spread-arms-spike/README.md
 */
import { estimateBodyParts } from '../../src/pipeline/bodyParts.ts';
import type { BodyParts } from '../../src/pipeline/bodyParts.ts';
import type { DollTemplate } from './processGenerated.ts';

export const SPREAD_DEG = 32; // 型紙で、腕をさらに開く角度（度）
const MIN_DEG = 15; // これより小さくしか開けないドールでは、使わない
const EDGE_MARGIN = 0.03; // 開いた腕が、キャンバスの端から、この割合（幅に対して）より近ければ、角度を減らす

export const SPREAD_NOTE =
  'About the arms: the mannequin holds its arms spread wide on purpose. Draw each sleeve along the arm exactly as it is posed, from the shoulder to the wrist. The sleeves and the skirt must not touch or overlap each other: keep clear background between each arm and the skirt. Leave the hands uncovered.';

export interface ArmJoint {
  mask: Uint8Array; // 腕（肩から指先）のドールの画素
  pivot: { x: number; y: number }; // 肩（回す軸）
  dir: { x: number; y: number }; // 肩 → 指先 の向き
  sign: -1 | 1; // 外へ開く向き（+1 = 画面の右の腕）
  thick: number; // 肩の切り口の長さ
  length: number; // 肩から、腕のいちばん遠い画素まで
}

export interface SpreadTemplate {
  template: DollTemplate; // 腕を開いた型紙
  arms: [ArmJoint, ArmJoint]; // いまのドールの腕（左・右）
  deg: number; // 開いた角度
  parts: BodyParts; // 開いた型紙の部位
}

/**
 * 腕 = わきの下（胴と腕のあいだに、すき間ができる最初の行）から外・下のドール。
 * 向きは、わきより下の腕の画素の広がり（主成分）から。わきより上は、腕の向きに直角な線で切る。肩 = その切り口の真ん中。
 * わきが見つからなければ null
 */
export function findArm(doll: DollTemplate, centreX: number, sign: -1 | 1): ArmJoint | null {
  const { canvasW: W, canvasH: H } = doll;
  const m = doll.mask;
  const cx = Math.round(centreX);
  if (cx < 1 || cx >= W - 1) return null;
  // 各行で、中心線から外へたどって、胴の端と、その外のドールを探す
  const edge = (y: number): number => {
    let x = cx;
    while (x > 0 && x < W - 1 && m[y * W + x + sign]) x += sign;
    return x;
  };
  const armBeyond = (y: number, from: number): boolean => {
    for (let x = from + sign * 2; x > 0 && x < W - 1; x += sign) if (m[y * W + x]) return true;
    return false;
  };
  let pitY = -1, pitX = -1;
  for (let y = Math.round(H * 0.2); y < H * 0.6; y++) {
    if (!m[y * W + cx]) continue;
    const e = edge(y);
    if (armBeyond(y, e)) { pitY = y; pitX = e + sign; break; }
  }
  if (pitY < 0) return null;
  // わきより下の腕。股より下は、最後に見た胴の端のまま（手は、腰より外にある）
  const mask = new Uint8Array(W * H);
  let n = 0, sx = 0, sy = 0;
  let e = pitX;
  for (let y = pitY; y < Math.min(H, pitY + H * 0.3); y++) {
    if (m[y * W + cx]) e = edge(y);
    for (let x = e + sign * 2; x > 0 && x < W - 1; x += sign) if (m[y * W + x]) { mask[y * W + x] = 1; n++; sx += x; sy += y; }
  }
  if (n < 50) return null;
  const mx = sx / n, my = sy / n;
  let xx = 0, xy = 0, yy = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const dx = (p % W) - mx, dy = Math.floor(p / W) - my;
    xx += dx * dx; xy += dx * dy; yy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  let dir = { x: Math.cos(angle), y: Math.sin(angle) };
  if (dir.y < 0) dir = { x: -dir.x, y: -dir.y }; // 下向きに
  if (dir.x * sign <= 0) return null; // 腕が、外へ向いていない
  // わきより上: 腕の向きに直角な線（わきを通る）より先
  let thick = 0;
  for (let y = 0; y < pitY; y++) {
    for (let x = 0; x < W; x++) {
      if (!m[y * W + x] || (x - pitX) * sign < 0) continue;
      const dx = x - pitX, dy = y - pitY;
      const t = dx * dir.x + dy * dir.y;
      if (t <= 0) continue;
      mask[y * W + x] = 1;
      if (t < 2) thick = Math.max(thick, Math.hypot(dx, dy));
    }
  }
  if (thick < 2) return null;
  const pivot = { x: pitX + sign * Math.abs(dir.y) * thick * 0.5, y: pitY - Math.abs(dir.x) * thick * 0.5 };
  let length = 0;
  for (let p = 0; p < mask.length; p++) if (mask[p]) length = Math.max(length, Math.hypot((p % W) - pivot.x, Math.floor(p / W) - pivot.y));
  return { mask, pivot, dir, sign, thick, length };
}

// 絵（RGBA）の、pick が立っている画素だけを、pivot を軸に deg 度（画面の座標で、時計まわりが正）回した絵
function rotate(rgba: Uint8ClampedArray, W: number, H: number, pick: Uint8Array, pivot: { x: number; y: number }, deg: number): Uint8ClampedArray {
  const c = Math.cos((-deg * Math.PI) / 180), s = Math.sin((-deg * Math.PI) / 180);
  return resample(rgba, W, H, pick, (x, y) => {
    const dx = x - pivot.x, dy = y - pivot.y;
    return [pivot.x + dx * c - dy * s, pivot.y + dx * s + dy * c];
  });
}

// 行き先の画素ごとに、もとの位置（from。無ければ null）を聞いて、pick の立っている画素から、なめらかに写す
function resample(rgba: Uint8ClampedArray, W: number, H: number, pick: Uint8Array, from: (x: number, y: number) => [number, number] | null): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4);
  const alpha = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H || !pick[y * W + x] ? 0 : rgba[(y * W + x) * 4 + 3]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const f = from(x, y);
      if (!f) continue;
      const x0 = Math.floor(f[0]), y0 = Math.floor(f[1]), u = f[0] - x0, v = f[1] - y0;
      const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
      const a = [alpha(x0, y0), alpha(x0 + 1, y0), alpha(x0, y0 + 1), alpha(x0 + 1, y0 + 1)];
      const total = a[0] * w[0] + a[1] * w[1] + a[2] * w[2] + a[3] * w[3];
      if (total < 1) continue;
      const o = (y * W + x) * 4;
      const at = [(y0 * W + x0) * 4, (y0 * W + x0 + 1) * 4, ((y0 + 1) * W + x0) * 4, ((y0 + 1) * W + x0 + 1) * 4];
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) if (a[k]) sum += rgba[at[k] + ch] * a[k] * w[k];
        out[o + ch] = sum / total;
      }
      out[o + 3] = total;
    }
  }
  return out;
}

// under の上に top を重ねる
function over(under: Uint8ClampedArray, top: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(under);
  for (let p = 0; p < out.length; p += 4) {
    const a = top[p + 3] / 255;
    if (a <= 0) continue;
    const b = (under[p + 3] / 255) * (1 - a), o = a + b;
    for (let ch = 0; ch < 3; ch++) out[p + ch] = (top[p + ch] * a + under[p + ch] * b) / o;
    out[p + 3] = o * 255;
  }
  return out;
}

// 二値の形を r px 太らせる
function grow(mask: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const tmp = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 0; for (let k = Math.max(0, x - r); k <= Math.min(W - 1, x + r) && !m; k++) m = mask[y * W + k]; tmp[y * W + x] = m; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 0; for (let k = Math.max(0, y - r); k <= Math.min(H - 1, y + r) && !m; k++) m = tmp[k * W + x]; out[y * W + x] = m; }
  return out;
}

// 腕を消して、肩を軸に deg 度 開いた腕を足した型紙
function build(doll: DollTemplate, arms: ArmJoint[], deg: number): DollTemplate {
  const { canvasW: W, canvasH: H } = doll;
  let rgba = new Uint8ClampedArray(doll.rgba);
  for (const arm of arms) {
    // 腕のふちの、半透明の画素も消す
    const wide = grow(arm.mask, W, H, 3);
    for (let p = 0; p < wide.length; p++) if (wide[p] && (arm.mask[p] || doll.rgba[p * 4 + 3] < 250)) rgba[p * 4 + 3] = 0;
  }
  for (const arm of arms) {
    // 肩の丸み: 回す前の腕の、肩のまわりは残す（付け根に、すき間を作らない）
    const stay = new Uint8ClampedArray(W * H * 4);
    const r = arm.thick * 0.6;
    for (let p = 0; p < arm.mask.length; p++) {
      if (arm.mask[p] && Math.hypot((p % W) - arm.pivot.x, Math.floor(p / W) - arm.pivot.y) <= r) stay.set(doll.rgba.subarray(p * 4, p * 4 + 4), p * 4);
    }
    rgba = over(over(rgba, stay), rotate(doll.rgba, W, H, arm.mask, arm.pivot, -arm.sign * deg));
  }
  const mask = new Uint8Array(W * H);
  for (let p = 0; p < mask.length; p++) if (rgba[p * 4 + 3] >= 128) mask[p] = 1;
  return { rgba, mask, canvasW: W, canvasH: H };
}

// 型紙が、キャンバスの左右・上の端に近すぎるか
function nearEdge(t: DollTemplate): boolean {
  const { mask, canvasW: W, canvasH: H } = t;
  const margin = Math.max(2, Math.round(W * EDGE_MARGIN));
  for (let y = 0; y < H; y++) {
    for (let k = 0; k < margin; k++) if (mask[y * W + k] || mask[y * W + W - 1 - k]) return true;
  }
  for (let y = 0; y < Math.min(H, margin); y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) return true;
  return false;
}

/**
 * 腕を、肩を軸に、さらに deg 度 開いた型紙。開いた腕がキャンバスの端に近すぎるときは、角度を減らす。
 * わきが見つからない・ほとんど開けないドールでは null（いままでどおりの型紙で描く）
 */
export function spreadArms(doll: DollTemplate, parts: BodyParts, deg = SPREAD_DEG): SpreadTemplate | null {
  const mid = parts.torso.x + parts.torso.w / 2;
  const left = findArm(doll, mid, -1);
  const right = findArm(doll, mid, 1);
  if (!left || !right) return null;
  for (let d = deg; d >= MIN_DEG; d -= 4) {
    const template = build(doll, [left, right], d);
    if (nearEdge(template)) continue;
    const spreadParts = estimateBodyParts(template.mask, template.canvasW, template.canvasH);
    return spreadParts ? { template, arms: [left, right], deg: d, parts: spreadParts } : null;
  }
  return null;
}
