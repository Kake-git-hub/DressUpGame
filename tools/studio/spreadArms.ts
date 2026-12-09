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
const MIN_ARM_LENGTH = 0.2; // 腕の長さが、ドールの高さの この割合より短ければ、腕とみなさない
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
  // 腕らしいか: 長さが、ドールの高さの 2 割より長く、向きが、真下から 5〜60 度（肩の突起・耳・髪のはねを、腕にしない）
  let top = -1, bottom = -1;
  for (let p = 0; p < m.length; p++) if (m[p]) { if (top < 0) top = Math.floor(p / W); bottom = Math.floor(p / W); }
  const deg = (Math.atan2(Math.abs(dir.x), dir.y) * 180) / Math.PI;
  if (length < (bottom - top + 1) * MIN_ARM_LENGTH || deg < 5 || deg > 60) return null;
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
  let rgba: Uint8ClampedArray = new Uint8ClampedArray(doll.rgba);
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

export type FoldProblem = 'no-sleeve' | 'joined' | 'uncovered';
// 戻せなかったあとの描き直し（いままでの型紙で描く）のときに、画像 AI へ伝える文
export const FOLD_FIX = 'The sleeves did not follow the arms of the mannequin. Draw each sleeve exactly along the arm as it is posed, covering the arm from the shoulder to the wrist.';
// 候補の注記
export const FOLD_MESSAGE: Record<FoldProblem, string> = {
  joined: 'そでが、スカートに つながっていて、腕に合わせられませんでした',
  'no-sleeve': 'そでが、腕の上に見つかりませんでした',
  uncovered: 'そでを腕に合わせても、ドールの腕が大きく見えています',
};

const CUT = 20; // 開いた絵で、肩から見て、この角度（真下から外へ。度）より外を「そで」の側とみなす
const CUT_TO = -12; // その境目が、戻したあとに来る角度
const CONE = 26; // 腕の向きから、この角度までは、形を変えずに回す
const REACH = 1.5; // そでを、服づたいにたどる半径の上限（腕の長さに対して）
const JOINED = 1.45; // そでが、この半径（腕の長さに対して）より外まで続いていたら、スカートや垂れたそでに つながっている
const DEBRIS = 20; // 開いた腕の先から、この距離（px）までにある、そででない小さなかけらは、消す
const DEBRIS_MAX = 1500; // かけらとみなす大きさの上限（画素）
const NEAR_SHOULDER = 0.45; // 肩から、この半径（腕の長さに対して）までは、そでと胴の境目があってよい（わき）
const MAX_CROSSING = 6; // それより外で、境目をまたぐ服の画素が、これより多ければ、つながっている
const MIN_SLEEVE = 0.3; // そでの画素が、腕の画素の この割合より少なければ、そでが無い
const MIN_COVER = 0.6; // 戻したあと、ドールの腕の この割合より少ししか おおっていなければ、合っていない

const inBox = (x: number, y: number, b: { x: number; y: number; w: number; h: number }) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

/**
 * 開いた型紙で切り抜いた服の そでを、肩を軸に曲げて、ドールの腕に戻す。
 *
 * そで = 肩から見て CUT より外にあり、開いた腕の上の服から、服づたいに届く所（スカートとは、背景で離れている）。
 * 戻し方 = 肩のまわりの角度を付け替える: 腕に沿った所（±CONE）は、そのまま回り、わきの側は縮み、肩の上の側は伸びる（切れ目ができない）。
 * 胴・スカートは動かさない。ドールの手の形に消してから（手が、スカートの前に見える）、そでを上に重ねる。
 *
 * rgba: 開いた型紙（spread.template）に合わせて切り抜いた服。doll・parts: いまのドール。
 * problem: 戻せなかった理由（そのときの rgba は、できた所までの絵。使わない）
 */
export function foldSleeves(rgba: Uint8ClampedArray, doll: DollTemplate, parts: BodyParts, spread: SpreadTemplate): { rgba: Uint8ClampedArray; problem: FoldProblem | null } {
  const { canvasW: W, canvasH: H } = doll;
  const body = new Uint8ClampedArray(rgba);
  let sleeves: Uint8ClampedArray = new Uint8ClampedArray(W * H * 4);
  let problem: FoldProblem | null = null;
  const note = (p: FoldProblem) => { problem ??= p; };
  for (const arm of spread.arms) {
    const A0 = (Math.atan2(Math.abs(arm.dir.x), arm.dir.y) * 180) / Math.PI; // いまのドールの腕の角度
    const A1 = A0 + spread.deg; // 型紙の腕の角度
    const cone = Math.max(1, Math.min(CONE, A0 - CUT_TO - 2, 178 - A1, A1 - CUT - 2)); // 少ししか開いていない型紙・細い・広い腕でも、付け替えが裏返らないように
    const radius = (x: number, y: number) => Math.hypot(x - arm.pivot.x, y - arm.pivot.y);
    const phi = (x: number, y: number) => (Math.atan2(arm.sign * (x - arm.pivot.x), y - arm.pivot.y) * 180) / Math.PI; // 真下 = 0、外 = 90、真上 = 180
    // 開いた腕の上の服
    const moved = rotate(doll.rgba, W, H, arm.mask, arm.pivot, -arm.sign * spread.deg);
    const inside = (q: number) => {
      if (rgba[q * 4 + 3] < 128) return false;
      const x = q % W, y = Math.floor(q / W);
      return phi(x, y) >= CUT && radius(x, y) <= arm.length * REACH;
    };
    const pick = new Uint8Array(W * H);
    const stack: number[] = [];
    let armPixels = 0;
    for (let q = 0; q < W * H; q++) {
      if (arm.mask[q]) armPixels++;
      if (moved[q * 4 + 3] < 128 || radius(q % W, Math.floor(q / W)) <= arm.thick || !inside(q)) continue;
      pick[q] = 1;
      stack.push(q);
    }
    // 服づたいに広げる
    let picked = stack.length;
    let far = 0;
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % W, y = Math.floor(q / W);
      far = Math.max(far, radius(x, y));
      for (const n of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, y > 0 ? q - W : -1, y < H - 1 ? q + W : -1]) {
        if (n < 0 || pick[n] || !inside(n)) continue;
        pick[n] = 1;
        picked++;
        stack.push(n);
      }
    }
    // そでの側と、そうでない服の境目（CUT の線・たどる半径の上限）は、わきの近くにしか無いはず。
    // 肩から離れた所で、服が境目をまたいでいたら、そでが、スカートや垂れたそでに つながっている（そのまま回すと、スカートが ちぎれる）
    let crossing = 0;
    for (let q = 0; q < pick.length && crossing <= MAX_CROSSING; q++) {
      if (!pick[q]) continue;
      const x = q % W, y = Math.floor(q / W);
      if (radius(x, y) <= arm.length * NEAR_SHOULDER) continue;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (pick[n] || rgba[n * 4 + 3] < 128) continue;
        const f = phi(nx, ny);
        if ((f < CUT && f > -90) || radius(nx, ny) > arm.length * REACH) { crossing++; break; }
      }
    }
    if (picked < armPixels * MIN_SLEEVE) note('no-sleeve');
    else if (far > arm.length * JOINED || crossing > MAX_CROSSING) note('joined');
    // ふちの半透明の画素も、そでの側へ（胴の層に、そでの輪郭が残らないように）
    const edge = grow(pick, W, H, 2);
    for (let q = 0; q < pick.length; q++) {
      if (!edge[q] || !rgba[q * 4 + 3]) continue;
      const x = q % W, y = Math.floor(q / W);
      if (!pick[q] && (rgba[q * 4 + 3] >= 128 || phi(x, y) < CUT)) continue;
      pick[q] = 1;
      if (radius(x, y) > arm.thick * 0.5) body[q * 4 + 3] = 0; // 肩のまわりは、胴の側にも残す（つなぎ目に、すき間を作らない）
    }
    // 開いた腕の先のまわりに残った、そででない小さなかけら（AI が手のそばに描いた線・手の輪郭の切り残し）は、消す。
    // 大きな服（そでのすぐ下まで来ているスカート）に つながっている所は、消さない
    const armNow = new Uint8Array(W * H);
    for (let q = 0; q < armNow.length; q++) if (moved[q * 4 + 3] >= 128 && radius(q % W, Math.floor(q / W)) > arm.length * 0.5) armNow[q] = 1;
    const around = grow(armNow, W, H, DEBRIS);
    const seen = new Uint8Array(W * H);
    for (let q = 0; q < around.length; q++) {
      if (!around[q] || pick[q] || seen[q] || !body[q * 4 + 3]) continue;
      // q から、服づたいに（うすい画素も）たどる。DEBRIS_MAX より大きければ、かけらではない
      const piece = [q];
      seen[q] = 1;
      let big = false;
      for (let i = 0; i < piece.length && !big; i++) {
        const c = piece[i], x = c % W, y = Math.floor(c / W);
        for (const n of [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, y > 0 ? c - W : -1, y < H - 1 ? c + W : -1]) {
          if (n < 0 || seen[n] || pick[n] || !body[n * 4 + 3]) continue;
          seen[n] = 1;
          piece.push(n);
          if (piece.length > DEBRIS_MAX) { big = true; break; }
        }
      }
      if (!big) for (const c of piece) body[c * 4 + 3] = 0;
    }
    // 戻したあとの角度 → 開いた絵での角度
    const back = (f: number): number | null => {
      if (f < CUT_TO || f > 180) return null;
      if (f < A0 - cone) return CUT + ((f - CUT_TO) * (A1 - cone - CUT)) / (A0 - cone - CUT_TO);
      if (f <= A0 + cone) return f + spread.deg;
      return A1 + cone + ((f - A0 - cone) * (180 - A1 - cone)) / (180 - A0 - cone);
    };
    const reach = arm.length * REACH + 2;
    const layer = resample(rgba, W, H, pick, (x, y) => {
      const r = radius(x, y);
      if (r > reach) return null;
      const from = back(phi(x, y));
      if (from === null) return null;
      const rad = (from * Math.PI) / 180;
      return [arm.pivot.x + arm.sign * r * Math.sin(rad), arm.pivot.y + r * Math.cos(rad)];
    });
    sleeves = over(sleeves, layer);
  }
  // 手を、スカートの前に見せる: 胴・スカートを、ドールの手の形に消す
  for (const b of [parts.handLeft, parts.handRight]) {
    for (let y = Math.max(0, Math.round(b.y)); y < Math.min(H, Math.round(b.y + b.h)); y++) {
      for (let x = Math.max(0, Math.round(b.x)); x < Math.min(W, Math.round(b.x + b.w)); x++) if (doll.mask[y * W + x]) body[(y * W + x) * 4 + 3] = 0;
    }
  }
  const out = over(body, sleeves);
  // 戻した そでが、ドールの腕を おおっているか（肩のまわりと、手は見ない）
  let all = 0, covered = 0;
  for (const arm of spread.arms) {
    for (let q = 0; q < arm.mask.length; q++) {
      if (!arm.mask[q]) continue;
      const x = q % W, y = Math.floor(q / W);
      if (Math.hypot(x - arm.pivot.x, y - arm.pivot.y) <= arm.thick || inBox(x, y, parts.handLeft) || inBox(x, y, parts.handRight)) continue;
      all++;
      if (out[q * 4 + 3] >= 128) covered++;
    }
  }
  if (all > 0 && covered / all < MIN_COVER) note('uncovered');
  return { rgba: out, problem };
}
