/**
 * 試し（捨てる前提）: 長そでで広がるドレスを「腕を大きく開いた型紙」で描かせ、そでを肩で回して、ドールの腕に戻す。
 *   リポジトリの上で:
 *     npx tsx docs/superpowers/specs/2026-12-09-spread-arms-spike/spike.mts template          … 型紙だけ作る（画像 0 枚）
 *     NODE_USE_ENV_PROXY=1 npx tsx …/spike.mts gen <名前> <spread|now>                        … 1 枚描かせて raw-*.png に残す
 *     npx tsx …/spike.mts process <名前>                                                      … raw から、切り抜き・回して戻す・着せた絵
 *   （GEMINI のキーは、この作業環境では中継が差し込む。ほかの環境では 'dummy' を本物のキーに）
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createGemini, GEMINI_IMAGE_MODEL } from '../../../../tools/studio/ai.ts';
import { itemPrompt } from '../../../../tools/studio/generate.ts';
import { dollTemplateFromImage, padTemplate, processGenerated, workPad } from '../../../../tools/studio/processGenerated.ts';
import type { DollTemplate } from '../../../../tools/studio/processGenerated.ts';
import { renderPreview, renderSilhouette } from '../../../../tools/studio/silhouette.ts';
import { estimateBodyParts } from '../../../../src/pipeline/bodyParts.ts';
import type { BodyParts } from '../../../../src/pipeline/bodyParts.ts';
import { chooseKeyColors } from '../../../../src/pipeline/keyColors.ts';
import type { Rgb } from '../../../../src/pipeline/keyColors.ts';
import { findStyle } from '../../../../src/studio/stylePresets.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const ROOT = path.resolve(HERE, '../../../..');
const DOLL_IMAGE = { file: 'doll-anime.webp', canvasW: 1024, canvasH: 1024, box: { x: 282, y: 27, w: 462, h: 978 } };
const EXTRA = Number(process.env.SPREAD_DEG ?? 32); // 型紙で、腕をさらに開く角度（度）

const ITEMS: Record<string, { description: string; colors: string[] }> = {
  mecha: {
    description:
      'A futuristic armoured battle dress in white and royal blue with glowing cyan lines: a fitted armoured bodice with a high collar, large shoulder armour, long armoured sleeves that cover the arms down to the wrists with big forearm guards, and a very wide, floor-length bell-shaped skirt made of layered armour plates.',
    colors: ['#ffffff', '#3f55c4', '#38d6d6'],
  },
  gown: {
    description:
      'A pink princess ball gown with long sleeves: a fitted bodice with a ribbon bow at the chest, long puffy sleeves gathered at the wrists with lace cuffs, and a very wide, floor-length puffy skirt with layers of frills.',
    colors: ['#ff8fb8', '#ffffff', '#ffd1e3'],
  },
  kimono: {
    description:
      'A red furisode kimono with a pattern of white and gold flowers: very long, wide hanging sleeves that reach down to the knees, a gold obi sash tied at the waist, and a long straight skirt down to the ankles.',
    colors: ['#d8323c', '#ffffff', '#e0b040'],
  },
};

const SPREAD_NOTE =
  'About the arms: the mannequin holds its arms spread wide on purpose. Draw each sleeve along the arm exactly as it is posed, from the shoulder to the wrist. The sleeves and the skirt must not touch or overlap each other: keep clear background between each arm and the skirt. Leave the hands uncovered.';

interface Arm {
  mask: Uint8Array; // 腕（肩から指先）のドールの画素
  pivot: { x: number; y: number }; // 肩（回す軸）
  dir: { x: number; y: number }; // 肩 → 指先 の向き
  sign: number; // 外へ開く向き（+1 = 画面の右の腕）
  thick: number; // 肩の切り口の長さ
}

// 腕 = わきの下（胴と腕のあいだに、すき間ができる最初の行）から外・下のドール。
// 向きは、わきより下の腕の画素の広がり（主成分）から。わきより上は、腕の向きに直角な線で切る。肩 = その切り口の真ん中
function findArm(doll: DollTemplate, cx: number, sign: number): Arm {
  const { canvasW: W, canvasH: H } = doll;
  const m = doll.mask;
  // 各行で、中心線から外へたどって、胴の端と、その外のすき間を探す
  const edge = (y: number): number => { let x = cx; while (x > 0 && x < W - 1 && m[y * W + x + sign]) x += sign; return x; };
  const armBeyond = (y: number, from: number): boolean => { for (let x = from + sign * 2; x > 0 && x < W - 1; x += sign) if (m[y * W + x]) return true; return false; };
  let pitY = -1, pitX = -1;
  for (let y = Math.round(H * 0.2); y < H * 0.6; y++) {
    if (!m[y * W + cx]) continue;
    const e = edge(y);
    if (armBeyond(y, e)) { pitY = y; pitX = e + sign; break; }
  }
  if (pitY < 0) throw new Error('わきが見つからない');
  // わきより下の腕
  const low = new Uint8Array(W * H);
  let n = 0, sx = 0, sy = 0;
  let e = pitX;
  for (let y = pitY; y < pitY + H * 0.3; y++) {
    if (m[y * W + cx]) e = edge(y); // 股より下は、最後に見た胴の端のまま（手は、腰より外にある）
    for (let x = e + sign * 2; x > 0 && x < W - 1; x += sign) if (m[y * W + x]) { low[y * W + x] = 1; n++; sx += x; sy += y; }
  }
  const mx = sx / n, my = sy / n;
  let xx = 0, xy = 0, yy = 0;
  for (let p = 0; p < low.length; p++) {
    if (!low[p]) continue;
    const dx = (p % W) - mx, dy = Math.floor(p / W) - my;
    xx += dx * dx; xy += dx * dy; yy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  let dir = { x: Math.cos(angle), y: Math.sin(angle) };
  if (dir.y < 0) dir = { x: -dir.x, y: -dir.y };
  // わきより上: 腕の向きに直角な線（わきを通る）より先
  const mask = new Uint8Array(low);
  let far = 0; // 切り口の長さ（わきから、外の輪郭まで）
  for (let y = 0; y < pitY; y++) {
    for (let x = 0; x < W; x++) {
      if (!m[y * W + x] || (x - pitX) * sign < 0) continue;
      const dx = x - pitX, dy = y - pitY;
      const t = dx * dir.x + dy * dir.y;
      if (t <= 0) continue;
      mask[y * W + x] = 1;
      if (t < 2) far = Math.max(far, Math.hypot(dx, dy));
    }
  }
  const nx = sign * Math.abs(dir.y), ny = -Math.abs(dir.x); // 外・上向き（腕の向きに直角）
  return { mask, pivot: { x: pitX + nx * far * 0.5, y: pitY + ny * far * 0.5 }, dir, sign, thick: far };
}

// 絵（RGBA）の、pick が立っている画素だけを、pivot を軸に deg 度（時計まわりが正。画面の座標で）回した絵
function rotate(rgba: Uint8ClampedArray, W: number, H: number, pick: Uint8Array, pivot: { x: number; y: number }, deg: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(W * H * 4);
  const c = Math.cos((-deg * Math.PI) / 180), s = Math.sin((-deg * Math.PI) / 180);
  const at = (x: number, y: number, ch: number) => (x < 0 || y < 0 || x >= W || y >= H || !pick[y * W + x] ? 0 : ch === 3 ? rgba[(y * W + x) * 4 + 3] : rgba[(y * W + x) * 4 + ch] * rgba[(y * W + x) * 4 + 3]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x - pivot.x, dy = y - pivot.y;
      const fx = pivot.x + dx * c - dy * s, fy = pivot.y + dx * s + dy * c;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
      const mix = (ch: number) => at(x0, y0, ch) * (1 - u) * (1 - v) + at(x0 + 1, y0, ch) * u * (1 - v) + at(x0, y0 + 1, ch) * (1 - u) * v + at(x0 + 1, y0 + 1, ch) * u * v;
      const a = mix(3);
      if (a < 1) continue;
      const p = (y * W + x) * 4;
      out[p] = mix(0) / a; out[p + 1] = mix(1) / a; out[p + 2] = mix(2) / a; out[p + 3] = a;
    }
  }
  return out;
}

function over(under: Uint8ClampedArray, top: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(under);
  for (let p = 0; p < out.length; p += 4) {
    const a = top[p + 3] / 255, b = (under[p + 3] / 255) * (1 - a), o = a + b;
    if (o <= 0) continue;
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

interface Setup {
  doll: DollTemplate; // いまのドール（余白つき）
  spread: DollTemplate; // 腕を開いた型紙
  parts: BodyParts;
  spreadParts: BodyParts;
  arms: Arm[];
}

async function setup(): Promise<Setup> {
  const base = await dollTemplateFromImage(readFileSync(path.join(ROOT, 'tools/studio/fixtures', DOLL_IMAGE.file)), DOLL_IMAGE);
  const doll = padTemplate(base, workPad(base.canvasW));
  const { canvasW: W, canvasH: H } = doll;
  const parts = estimateBodyParts(doll.mask, W, H)!;
  const mid = Math.round(parts.torso.x + parts.torso.w / 2);
  const arms = [findArm(doll, mid, -1), findArm(doll, mid, 1)];
  // 腕を消して、開いた腕を足す
  let rgba = new Uint8ClampedArray(doll.rgba);
  const body = new Uint8ClampedArray(doll.rgba);
  for (const arm of arms) { const wide = grow(arm.mask, W, H, 3); for (let p = 0; p < wide.length; p++) if (wide[p] && (arm.mask[p] || doll.rgba[p * 4 + 3] < 250)) body[p * 4 + 3] = 0; } // 腕のふちの、半透明の画素も消す
  rgba = body;
  for (const arm of arms) {
    // 肩の丸み: 回す前の腕の、肩のまわりは残す（付け根にすき間を作らない）
    const keep = new Uint8Array(W * H);
    const r = arm.thick * 0.6;
    for (let p = 0; p < keep.length; p++) if (arm.mask[p] && Math.hypot((p % W) - arm.pivot.x, Math.floor(p / W) - arm.pivot.y) <= r) keep[p] = 1;
    const stay = new Uint8ClampedArray(W * H * 4);
    for (let p = 0; p < keep.length; p++) if (keep[p]) stay.set(doll.rgba.subarray(p * 4, p * 4 + 4), p * 4);
    rgba = over(over(rgba, stay), rotate(doll.rgba, W, H, arm.mask, arm.pivot, -arm.sign * EXTRA));
  }
  const mask = new Uint8Array(W * H);
  for (let p = 0; p < mask.length; p++) if (rgba[p * 4 + 3] >= 128) mask[p] = 1;
  const spread: DollTemplate = { rgba, mask, canvasW: W, canvasH: H };
  return { doll, spread, parts, spreadParts: estimateBodyParts(mask, W, H)!, arms };
}

const png = (rgba: Uint8ClampedArray, W: number, H: number) => sharp(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
const keysFor = (name: string) => chooseKeyColors(ITEMS[name].colors.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb));

async function main() {
  const [mode, name, kind = 'spread'] = process.argv.slice(2);
  mkdirSync(OUT, { recursive: true });
  const s = await setup();
  const { canvasW: W, canvasH: H } = s.doll;
  if (mode === 'template') {
    const keys = chooseKeyColors([]);
    const cx = s.parts.torso.x + s.parts.torso.w / 2;
    writeFileSync(path.join(OUT, 'template-now.png'), await renderSilhouette(s.doll, keys.silhouette, keys.background, 1024, cx));
    writeFileSync(path.join(OUT, 'template-spread.png'), await renderSilhouette(s.spread, keys.silhouette, keys.background, 1024, cx));
    console.log(JSON.stringify({ W, H, arms: s.arms.map((a) => ({ pivot: a.pivot, thick: a.thick, deg: (Math.atan2(Math.abs(a.dir.x), a.dir.y) * 180) / Math.PI })), parts: s.spreadParts }, null, 1));
    return;
  }
  const item = ITEMS[name];
  if (!item) throw new Error(`名前は ${Object.keys(ITEMS).join(' / ')}`);
  const template = kind === 'spread' ? s.spread : s.doll;
  const keys = keysFor(name);
  const raw = path.join(HERE, 'raw', `raw-${name}-${kind}.png`);
  if (mode === 'gen') {
    if (existsSync(raw)) throw new Error(`${raw} は、もうある（描き直すなら消す）`);
    const cx = s.parts.torso.x + s.parts.torso.w / 2;
    const silhouette = await renderSilhouette(template, keys.silhouette, keys.background, undefined, cx);
    const prompt = itemPrompt({ category: 'dress', name, description: item.description, colors: item.colors }, 'ドレス', findStyle('anime').prompt, keys.silhouette, keys.background, null, false, true);
    const image = createGemini(process.env.GEMINI_API_KEY ?? 'dummy', GEMINI_IMAGE_MODEL);
    const generated = await image.generate({ prompt: kind === 'spread' ? `${prompt}\n${SPREAD_NOTE}` : prompt, images: [silhouette] });
    writeFileSync(raw, generated);
    console.log('描いた:', raw);
    return;
  }
  if (mode === 'process') {
    const p = kind === 'spread' ? s.spreadParts : s.parts;
    const result = await processGenerated(readFileSync(raw), template, { silhouetteColor: keys.silhouette, parts: Object.values(p) });
    console.log(name, kind, 'score', result.alignment, result.warnings.map((w) => w.code));
    writeFileSync(path.join(OUT, `cut-${name}-${kind}.png`), await png(result.rgba, W, H));
    // そのまま、いまのドールに着せた絵
    writeFileSync(path.join(OUT, `worn-${name}-${kind}-asis.png`), await renderPreview(s.doll, [result.rgba]));
    if (kind !== 'spread') return;
    // そでを、肩を軸に「曲げて」戻す（肩のまわりの角度を付け替える。腕に沿った所は、そのまま回り、わきの側は縮み、肩の上の側は伸びる。切れ目ができない）
    const CONE = Number(process.env.SLEEVE_CONE ?? 26); // 腕の向きから、この角度までは、形を変えずに回す（度）
    const CUT = Number(process.env.SLEEVE_CUT ?? 20); // 開いた絵で、この角度（真下から外へ）より外を「そで」の側とみなす
    const CUT_TO = -12; // その境目が、戻したあとに来る角度
    let bodyLayer = new Uint8ClampedArray(result.rgba);
    let sleeves = new Uint8ClampedArray(W * H * 4);
    for (const arm of s.arms) {
      const A0 = (Math.atan2(Math.abs(arm.dir.x), arm.dir.y) * 180) / Math.PI; // いまのドールの腕の角度
      const A1 = A0 + EXTRA; // 型紙の腕の角度
      const phi = (x: number, y: number) => (Math.atan2(arm.sign * (x - arm.pivot.x), y - arm.pivot.y) * 180) / Math.PI;
      // 開いた腕の形と、その長さ
      const moved = rotate(s.doll.rgba, W, H, arm.mask, arm.pivot, -arm.sign * EXTRA);
      let len = 0;
      const seeds: number[] = [];
      for (let q = 0; q < W * H; q++) {
        if (moved[q * 4 + 3] < 128) continue;
        const r = Math.hypot((q % W) - arm.pivot.x, Math.floor(q / W) - arm.pivot.y);
        len = Math.max(len, r);
        if (r > arm.thick && result.rgba[q * 4 + 3]) seeds.push(q);
      }
      // そで = 境目より外で、腕の上の服から、服づたいに届く所（スカートとは、背景で離れている）
      const pick = new Uint8Array(W * H);
      const inside = (q: number) => {
        const x = q % W, y = Math.floor(q / W);
        if (!result.rgba[q * 4 + 3]) return false;
        const f = phi(x, y);
        return f >= CUT && Math.hypot(x - arm.pivot.x, y - arm.pivot.y) <= len * 1.5;
      };
      const stack = seeds.filter(inside);
      for (const q of stack) pick[q] = 1;
      while (stack.length) {
        const q = stack.pop()!;
        const x = q % W, y = Math.floor(q / W);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const n = ny * W + nx;
          if (pick[n] || !inside(n)) continue;
          pick[n] = 1;
          stack.push(n);
        }
      }
      for (let q = 0; q < pick.length; q++) if (pick[q] && Math.hypot((q % W) - arm.pivot.x, Math.floor(q / W) - arm.pivot.y) > arm.thick * 0.5) bodyLayer[q * 4 + 3] = 0;
      // 戻したあとの角度 → 開いた絵での角度
      const back = (f: number): number | null => {
        if (f < CUT_TO || f > 180) return null;
        if (f < A0 - CONE) return CUT + ((f - CUT_TO) * (A1 - CONE - CUT)) / (A0 - CONE - CUT_TO);
        if (f <= A0 + CONE) return f + EXTRA;
        return A1 + CONE + ((f - A0 - CONE) * (180 - A1 - CONE)) / (180 - A0 - CONE);
      };
      const at = (x: number, y: number, ch: number) => (x < 0 || y < 0 || x >= W || y >= H || !pick[y * W + x] ? 0 : ch === 3 ? result.rgba[(y * W + x) * 4 + 3] : result.rgba[(y * W + x) * 4 + ch] * result.rgba[(y * W + x) * 4 + 3]);
      const layer = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const from = back(phi(x, y));
          if (from === null) continue;
          const r = Math.hypot(x - arm.pivot.x, y - arm.pivot.y);
          const fx = arm.pivot.x + arm.sign * r * Math.sin((from * Math.PI) / 180), fy = arm.pivot.y + r * Math.cos((from * Math.PI) / 180);
          const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
          const mix = (ch: number) => at(x0, y0, ch) * (1 - u) * (1 - v) + at(x0 + 1, y0, ch) * u * (1 - v) + at(x0, y0 + 1, ch) * (1 - u) * v + at(x0 + 1, y0 + 1, ch) * u * v;
          const al = mix(3);
          if (al < 1) continue;
          const o = (y * W + x) * 4;
          layer[o] = mix(0) / al; layer[o + 1] = mix(1) / al; layer[o + 2] = mix(2) / al; layer[o + 3] = al;
        }
      }
      sleeves = over(sleeves, layer);
    }
    writeFileSync(path.join(OUT, `layer-${name}-body.png`), await png(bodyLayer, W, H));
    writeFileSync(path.join(OUT, `layer-${name}-sleeves.png`), await png(sleeves, W, H));
    writeFileSync(path.join(OUT, `worn-${name}-front.png`), await renderPreview(s.doll, [bodyLayer, sleeves]));
    writeFileSync(path.join(OUT, `worn-${name}-back.png`), await renderPreview(s.doll, [sleeves, bodyLayer]));
    return;
  }
  throw new Error('template / gen / process');
}

main().catch((e) => { console.error(e); process.exit(1); });
