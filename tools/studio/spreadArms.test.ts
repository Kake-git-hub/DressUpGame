// 長そでで広がるドレス（v0.78.0）: 腕を開いた型紙で描かせ、できた そでを、肩で曲げて、ドールの腕に戻す
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { estimateBodyParts } from '../../src/pipeline/bodyParts.ts';
import type { BodyParts } from '../../src/pipeline/bodyParts.ts';
import { chooseKeyColors } from '../../src/pipeline/keyColors.ts';
import type { Rgb } from '../../src/pipeline/keyColors.ts';
import { dollTemplateFromImage, padTemplate, processGenerated, workPad } from './processGenerated.ts';
import type { DollTemplate } from './processGenerated.ts';
import { renderPreview } from './silhouette.ts';
import { SPREAD_DEG, findArm, foldSleeves, spreadArms } from './spreadArms.ts';
import type { SpreadTemplate } from './spreadArms.ts';

vi.setConfig({ testTimeout: 60_000 }); // 絵を 1 枚まるごと扱うので、ほかのテストと並ぶと、5 秒を超える

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const DOLL_IMAGE = { file: 'doll-anime.webp', canvasW: 1024, canvasH: 1024, box: { x: 282, y: 27, w: 462, h: 978 } };

let doll: DollTemplate;
let parts: BodyParts;
beforeAll(async () => {
  const base = await dollTemplateFromImage(await fs.readFile(path.join(FIXTURES, 'doll-anime.webp')), DOLL_IMAGE);
  doll = padTemplate(base, workPad(base.canvasW));
  parts = estimateBodyParts(doll.mask, doll.canvasW, doll.canvasH)!;
});

// 四角い板のドール（腕が無い）
function plank(): DollTemplate {
  const W = 400, H = 400;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const mask = new Uint8Array(W * H);
  for (let y = 40; y < 360; y++) for (let x = 150; x < 250; x++) { mask[y * W + x] = 1; rgba.set([200, 150, 120, 255], (y * W + x) * 4); }
  return { rgba, mask, canvasW: W, canvasH: H };
}

// ドールを、左右 margin px の余白だけ残して切る
function cropSides(d: DollTemplate, margin: number): DollTemplate {
  let x0 = d.canvasW, x1 = -1;
  for (let p = 0; p < d.mask.length; p++) if (d.mask[p]) { x0 = Math.min(x0, p % d.canvasW); x1 = Math.max(x1, p % d.canvasW); }
  const from = x0 - margin, W = x1 - x0 + 1 + margin * 2, H = d.canvasH;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    rgba.set(d.rgba.subarray((y * d.canvasW + from) * 4, (y * d.canvasW + from + W) * 4), y * W * 4);
    mask.set(d.mask.subarray(y * d.canvasW + from, y * d.canvasW + from + W), y * W);
  }
  return { rgba, mask, canvasW: W, canvasH: H };
}

describe('spreadArms: 腕を開いた型紙', () => {
  it('腕が開く（手が、外・上へ動く）', () => {
    const s = spreadArms(doll, parts)!;
    expect(s).not.toBeNull();
    expect(s.deg).toBe(SPREAD_DEG);
    const centre = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    expect(centre(parts.handLeft).x - centre(s.parts.handLeft).x).toBeGreaterThan(60);
    expect(centre(s.parts.handRight).x - centre(parts.handRight).x).toBeGreaterThan(60);
    expect(centre(s.parts.handLeft).y).toBeLessThan(centre(parts.handLeft).y);
  });

  it('胴は変わらない', () => {
    const s = spreadArms(doll, parts)!;
    const W = doll.canvasW;
    const cx = parts.torso.x + parts.torso.w / 2;
    const half = parts.torso.w * 0.3;
    let differ = 0;
    for (let y = parts.head.y; y < parts.legs.y + parts.legs.h; y++) {
      for (let x = Math.round(cx - half); x <= Math.round(cx + half); x++) if (s.template.mask[y * W + x] !== doll.mask[y * W + x]) differ++;
    }
    expect(differ).toBe(0);
  });

  it('肩に すき間が無い（型紙が、ひと続き）', () => {
    const s = spreadArms(doll, parts)!;
    const { mask, canvasW: W, canvasH: H } = s.template;
    const start = Math.round(parts.torso.y + parts.torso.h / 2) * W + Math.round(parts.torso.x + parts.torso.w / 2);
    expect(mask[start]).toBe(1);
    const seen = new Uint8Array(W * H);
    const stack = [start];
    seen[start] = 1;
    let reached = 0;
    while (stack.length) {
      const p = stack.pop()!;
      reached++;
      const x = p % W, y = Math.floor(p / W);
      for (const n of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) if (n >= 0 && mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
    }
    let total = 0;
    for (let p = 0; p < mask.length; p++) total += mask[p];
    expect(reached / total).toBeGreaterThan(0.995);
  });

  it('腕の向き: 真下から 20〜32 度。左右で、ほぼ同じ', () => {
    const cx = Math.round(parts.torso.x + parts.torso.w / 2);
    const degs = ([-1, 1] as const).map((sign) => {
      const arm = findArm(doll, cx, sign)!;
      expect(arm).not.toBeNull();
      expect(arm.dir.x * sign).toBeGreaterThan(0); // 外向き
      expect(arm.length).toBeGreaterThan(arm.thick * 3);
      return (Math.atan2(Math.abs(arm.dir.x), arm.dir.y) * 180) / Math.PI;
    });
    for (const d of degs) { expect(d).toBeGreaterThan(20); expect(d).toBeLessThan(32); }
    expect(Math.abs(degs[0] - degs[1])).toBeLessThan(2);
  });

  it('わきが無いドール（四角い板）は、null', () => {
    const d = plank();
    const p = estimateBodyParts(d.mask, d.canvasW, d.canvasH)!;
    expect(spreadArms(d, p)).toBeNull();
  });

  it('開いた手がキャンバスの外に出るなら、角度を減らす（だめなら null）。端には触れない', () => {
    const d = cropSides(doll, 20);
    const p = estimateBodyParts(d.mask, d.canvasW, d.canvasH)!;
    const s = spreadArms(d, p);
    if (s === null) return;
    expect(s.deg).toBeLessThan(SPREAD_DEG);
    expect(s.deg).toBeGreaterThanOrEqual(15);
    const { mask, canvasW: W, canvasH: H } = s.template;
    for (let y = 0; y < H; y++) for (const x of [0, 1, W - 2, W - 1]) expect(mask[y * W + x]).toBe(0);
  });
});

// 試し（docs/superpowers/specs/2026-12-09-spread-arms-spike）で、本物の画像 AI が、開いた型紙に描いた絵。色は、そのときの企画の色
const PICTURES: Record<string, string[]> = {
  mecha: ['#ffffff', '#3f55c4', '#38d6d6'],
  gown: ['#ff8fb8', '#ffffff', '#ffd1e3'],
  kimono: ['#d8323c', '#ffffff', '#e0b040'],
};
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;

describe('foldSleeves: そでを、肩で曲げて、ドールの腕に戻す', () => {
  let spread: SpreadTemplate;
  const cut: Record<string, Uint8ClampedArray> = {};
  beforeAll(async () => {
    spread = spreadArms(doll, parts)!;
    for (const [name, colors] of Object.entries(PICTURES)) {
      const keys = chooseKeyColors(colors.map(rgb));
      const result = await processGenerated(await fs.readFile(path.join(FIXTURES, 'spread', `${name}.webp`)), spread.template, { silhouetteColor: keys.silhouette, parts: Object.values(spread.parts) });
      cut[name] = result.rgba;
    }
  }, 120_000);

  const inBox = (x: number, y: number, b: { x: number; y: number; w: number; h: number }) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  // ドールの腕（肩のまわりと、手を除く）のうち、服が おおっている割合
  const armCover = (out: Uint8ClampedArray): number => {
    const W = doll.canvasW;
    let all = 0, covered = 0;
    for (const arm of spread.arms) {
      for (let p = 0; p < arm.mask.length; p++) {
        if (!arm.mask[p]) continue;
        const x = p % W, y = Math.floor(p / W);
        if (Math.hypot(x - arm.pivot.x, y - arm.pivot.y) <= arm.thick || inBox(x, y, parts.handLeft) || inBox(x, y, parts.handRight)) continue;
        all++;
        if (out[p * 4 + 3] >= 128) covered++;
      }
    }
    return covered / all;
  };
  // 開いた型紙の腕（ひじから手首のあたり。いまのドールと重ならない所）のうち、服が残っている割合
  const leftOnSpreadArm = (out: Uint8ClampedArray): number => {
    const W = doll.canvasW;
    let all = 0, left = 0;
    for (const arm of spread.arms) {
      for (let p = 0; p < doll.mask.length; p++) {
        if (!spread.template.mask[p] || doll.mask[p]) continue;
        const x = p % W, y = Math.floor(p / W);
        const r = Math.hypot(x - arm.pivot.x, y - arm.pivot.y);
        if ((x - arm.pivot.x) * arm.sign <= 0 || r < arm.length * 0.5 || r > arm.length * 0.8) continue;
        all++;
        if (out[p * 4 + 3] >= 128) left++;
      }
    }
    return left / all;
  };
  const save = async (name: string, out: Uint8ClampedArray) => {
    const dir = path.join(import.meta.dirname, '../../node_modules/.tmp-spread');
    await fs.mkdir(dir, { recursive: true });
    await sharp(await renderPreview(doll, [out])).toFile(path.join(dir, `${name}.png`));
  };

  it.each(['mecha', 'gown'])('%s: そでが、ドールの腕に重なる', async (name) => {
    const before = armCover(cut[name]);
    expect(leftOnSpreadArm(cut[name])).toBeGreaterThan(0.8);
    const { rgba, problem } = foldSleeves(cut[name], doll, parts, spread);
    await save(name, rgba);
    expect(problem).toBeNull();
    expect(armCover(rgba)).toBeGreaterThan(0.75);
    expect(armCover(rgba)).toBeGreaterThan(before + 0.2); // 戻す前（二の腕だけが重なっている）より、ずっと重なる
    if (name === 'gown') expect(leftOnSpreadArm(rgba)).toBeLessThan(0.02);
  });

  it('開いた手のまわりに、かす（AI が手のそばに描いた線・切り抜きの残り）が残らない', () => {
    const { rgba } = foldSleeves(cut.gown, doll, parts, spread);
    const W = doll.canvasW;
    const count = (px: Uint8ClampedArray) => {
      let n = 0;
      for (const arm of spread.arms) {
        const b = arm.sign < 0 ? spread.parts.handLeft : spread.parts.handRight;
        // 手の箱の、外がわの半分（内がわは、戻した そでの そで口に近い）
        const from = arm.sign < 0 ? b.x - 12 : Math.round(b.x + b.w / 2), to = arm.sign < 0 ? Math.round(b.x + b.w / 2) : b.x + b.w + 12;
        for (let y = b.y - 12; y < b.y + b.h + 12; y++) for (let x = from; x < to; x++) if (px[(y * W + x) * 4 + 3] >= 16) n++; // うすい線も数える
      }
      return n;
    };
    expect(count(cut.gown)).toBeGreaterThan(0); // 入力には、ある
    expect(count(rgba)).toBe(0);
  });

  it('スカートは動かない（手より下は、入力と同じ）', () => {
    const { rgba } = foldSleeves(cut.gown, doll, parts, spread);
    const W = doll.canvasW;
    const from = Math.round(parts.legs.y + parts.legs.h * 0.3) * W * 4;
    let differ = 0;
    for (let i = from; i < rgba.length; i++) if (rgba[i] !== cut.gown[i]) differ++;
    expect(differ).toBe(0);
  });

  it('手が前に見える（服を、ドールの手の形に消してある）', () => {
    const { rgba } = foldSleeves(cut.gown, doll, parts, spread);
    const W = doll.canvasW;
    let all = 0, open = 0;
    for (const b of [parts.handLeft, parts.handRight]) {
      for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
        if (!doll.mask[y * W + x]) continue;
        all++;
        if (rgba[(y * W + x) * 4 + 3] < 128) open++;
      }
    }
    expect(open / all).toBeGreaterThan(0.5);
  });

  it('ふりそで（そでが垂れて、スカートに触れている）は、不合格', async () => {
    const { rgba, problem } = foldSleeves(cut.kimono, doll, parts, spread);
    await save('kimono', rgba);
    expect(problem).toBe('joined');
  });

  it('そでの無い絵は、不合格', () => {
    const W = doll.canvasW;
    const bare = new Uint8ClampedArray(cut.gown);
    for (let y = 0; y < parts.hips.y + parts.hips.h; y++) for (let x = 0; x < W; x++) if (x < parts.torso.x || x >= parts.torso.x + parts.torso.w) bare[(y * W + x) * 4 + 3] = 0;
    expect(foldSleeves(bare, doll, parts, spread).problem).toBe('no-sleeve');
  });
});

// 見直しで見つかった場合（作った絵で確かめる）
describe('foldSleeves: 作った絵', () => {
  const RED = [220, 40, 40], BLUE = [40, 60, 200], GREEN = [40, 170, 80];
  const dilate = (mask: Uint8Array, W: number, H: number, r: number) => {
    const tmp = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 0; for (let k = Math.max(0, x - r); k <= Math.min(W - 1, x + r) && !m; k++) m = mask[y * W + k]; tmp[y * W + x] = m; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let m = 0; for (let k = Math.max(0, y - r); k <= Math.min(H - 1, y + r) && !m; k++) m = tmp[k * W + x]; out[y * W + x] = m; }
    return out;
  };
  // 開いた型紙に着せた服: 赤い長そで + 青い身ごろ + 緑のスカート（hem まで。clear > 0 なら、そでから clear px 離す）
  function garment(spread: SpreadTemplate, hem: number | null, clear = 0, thick = 8, maxHalf = Infinity): Uint8ClampedArray {
    const W = doll.canvasW, H = doll.canvasH;
    const out = new Uint8ClampedArray(W * H * 4);
    const put = (p: number, c: number[]) => out.set([...c, 255], p * 4);
    const t = parts.torso, cx = t.x + t.w / 2, waist = parts.hips.y;
    const armOuter = new Uint8Array(W * H);
    for (let p = 0; p < armOuter.length; p++) {
      const x = p % W, y = Math.floor(p / W);
      if (spread.template.mask[p] && (x < t.x - 2 || x > t.x + t.w + 2) && y < parts.legs.y) armOuter[p] = 1;
    }
    const sleeve = dilate(armOuter, W, H, thick);
    const off = clear > 0 ? dilate(sleeve, W, H, clear) : null;
    if (hem !== null) {
      for (let y = waist; y < hem; y++) {
        const half = Math.min(maxHalf, t.w / 2 + (y - waist) * 2.2);
        for (let x = Math.max(0, Math.round(cx - half)); x < Math.min(W, Math.round(cx + half)); x++) if (!off || !off[y * W + x]) put(y * W + x, GREEN);
      }
    }
    for (let y = t.y + 20; y < parts.hips.y + parts.hips.h; y++) for (let x = t.x; x < t.x + t.w; x++) put(y * W + x, BLUE);
    for (let p = 0; p < sleeve.length; p++) if (sleeve[p]) put(p, RED);
    return out;
  }
  const isColor = (px: Uint8ClampedArray, p: number, c: number[]) => px[p * 4 + 3] >= 128 && Math.abs(px[p * 4] - c[0]) < 40 && Math.abs(px[p * 4 + 1] - c[1]) < 40 && Math.abs(px[p * 4 + 2] - c[2]) < 40;

  it('そでだけの服（スカートなし）は、戻せる', () => {
    const spread = spreadArms(doll, parts)!;
    expect(foldSleeves(garment(spread, null), doll, parts, spread).problem).toBeNull();
  });

  it('そでが、短いスカート（ももまで）に触れている絵も、不合格（スカートを、そでとして回さない）', () => {
    const spread = spreadArms(doll, parts)!;
    // すそが、開いた手に届くくらいの幅（300px）で止まる、つりがね形のスカート
    for (const hem of [640, 700, 760, 1020]) expect(foldSleeves(garment(spread, hem, 0, 8, 300), doll, parts, spread).problem).toBe('joined');
  });

  it('そでから 14px 離れた、床までのスカートは、削らない（消えるのは、ドールの手の形だけ）', () => {
    const spread = spreadArms(doll, parts)!;
    const input = garment(spread, 1020, 14, 3);
    const { rgba, problem } = foldSleeves(input, doll, parts, spread);
    expect(problem).toBeNull();
    const W = doll.canvasW;
    const inBox = (x: number, y: number, b: { x: number; y: number; w: number; h: number }) => x >= b.x - 4 && x < b.x + b.w + 4 && y >= b.y - 4 && y < b.y + b.h + 4;
    let lost = 0;
    for (let p = 0; p < W * doll.canvasH; p++) {
      if (!isColor(input, p, GREEN) || rgba[p * 4 + 3] >= 128) continue;
      const x = p % W, y = Math.floor(p / W);
      if (!inBox(x, y, parts.handLeft) && !inBox(x, y, parts.handRight)) lost++;
    }
    expect(lost).toBe(0);
  });
});

describe('findArm: 腕でないものを、腕にしない', () => {
  it('肩に、短い突起があるだけのドールは、null', () => {
    const W = 400, H = 400;
    const rgba = new Uint8ClampedArray(W * H * 4);
    const mask = new Uint8Array(W * H);
    const fill = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { mask[y * W + x] = 1; rgba.set([200, 150, 120, 255], (y * W + x) * 4); } };
    fill(150, 40, 250, 360);
    // 肩から ななめに出た、短い突起（長さは、ドールの高さの 2 割より短い）
    for (let y = 95; y < 125; y++) { fill(140 - (y - 95), y, 150 - (y - 95) + (y < 100 ? 10 : 0), y + 1); fill(250 + (y - 95) - (y < 100 ? 10 : 0), y, 260 + (y - 95), y + 1); }
    const d: DollTemplate = { rgba, mask, canvasW: W, canvasH: H };
    expect(findArm(d, 200, -1)).toBeNull();
    expect(spreadArms(d, estimateBodyParts(mask, W, H)!)).toBeNull();
  });
});
