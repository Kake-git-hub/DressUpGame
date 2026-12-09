// 長そでで広がるドレス（v0.78.0）: どの服を、腕を開いた型紙で描くか／generateCandidate へのつなぎ
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ManifestDoll } from '../../src/content/manifest.ts';
import { estimateBodyParts } from '../../src/pipeline/bodyParts.ts';
import type { BodyParts } from '../../src/pipeline/bodyParts.ts';
import type { ImageAi, TextAi } from './ai.ts';
import { Budget } from './budget.ts';
import { decideArms, generateCandidate } from './generate.ts';
import type { Candidate, GenerateContext } from './generate.ts';
import { dollTemplateFromImage, padTemplate, workPad } from './processGenerated.ts';
import type { DollTemplate } from './processGenerated.ts';
import { FOLD_MESSAGE, SPREAD_NOTE, spreadArms } from './spreadArms.ts';

vi.setConfig({ testTimeout: 60_000 }); // 絵を 1 枚まるごと扱うので、ほかのテストと並ぶと、5 秒を超える

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const DOLL_IMAGE = { file: 'doll-anime.webp', canvasW: 1024, canvasH: 1024, box: { x: 282, y: 27, w: 462, h: 978 } };
const category = (id: string) => ({ id, label: id, layer: 1, menuOrder: 0, overlap: false, movable: false });
const manifestDoll = { id: 'd', name: 'd', image: DOLL_IMAGE, categories: ['ドレス'].map(category), items: [], backgrounds: [] } as ManifestDoll;
const LONG_WIDE = 'A pink princess ball gown with long sleeves down to the wrists and a very wide skirt.';
const GOWN_COLORS = ['#ff8fb8', '#ffffff', '#ffd1e3'];
const KIMONO_COLORS = ['#d8323c', '#ffffff', '#e0b040'];

let doll: DollTemplate;
let parts: BodyParts;
let dir: string;
beforeAll(async () => {
  const base = await dollTemplateFromImage(await fs.readFile(path.join(FIXTURES, 'doll-anime.webp')), DOLL_IMAGE);
  doll = padTemplate(base, workPad(base.canvasW));
  parts = estimateBodyParts(doll.mask, doll.canvasW, doll.canvasH)!;
  dir = await fs.mkdtemp(path.join(import.meta.dirname, '../../node_modules/.tmp-spread-'));
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

// 文の AI: そでの問いには answer を、検品には「よい」を返す
function textAi(answer: unknown | Error, verdicts: boolean[] = []) {
  const asked: string[] = [];
  const ai: TextAi = {
    json: async <T>(input: { prompt: string }) => {
      if (!input.prompt.includes('Description of the dress')) return (verdicts.shift() ?? true ? { ok: true, reason: 'よい', fix: '' } : { ok: false, reason: 'リボンが無い', fix: 'Add the ribbon.' }) as T;
      asked.push(input.prompt);
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
  };
  return { ai, asked };
}
const WIDE = { long: true, wide: true, hanging: false };

describe('decideArms: どの型紙で描くか', () => {
  it('言葉で決まるもの（スカート・そでなし・垂れるそで・ドレスでない服）は、聞かない', async () => {
    const { ai, asked } = textAi(WIDE);
    expect(await decideArms(ai, 'スカート', 'A long pleated piece.')).toBe('free');
    expect(await decideArms(ai, 'ドレス', 'A sleeveless gown with a wide skirt.')).toBe('free');
    expect(await decideArms(ai, 'ドレス', 'A red kimono with long sleeves and a wide skirt.')).toBe('keep');
    expect(await decideArms(ai, 'ドレス', 'A gown with long bell sleeves and a very wide skirt.')).toBe('keep');
    expect(await decideArms(ai, 'ドレス', 'A wide gown with long sleeves and a cape.')).toBe('keep');
    expect(await decideArms(ai, 'トップス', 'A blouse with long sleeves.')).toBe('keep');
    expect(await decideArms(ai, 'ボトムス', 'Blue denim shorts.')).toBe('keep');
    expect(asked).toHaveLength(0);
  });
  it('長そでのドレスは、1 回聞く。広がる + 腕に沿う → 開いた型紙', async () => {
    const { ai, asked } = textAi(WIDE);
    expect(await decideArms(ai, 'ドレス', LONG_WIDE)).toBe('spread');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(LONG_WIDE);
    expect(asked[0]).toContain('wide:');
    expect(asked[0]).toContain('hanging:');
  });
  it('広がらない・垂れる・答えが足りない・聞けない → いままでどおり', async () => {
    expect(await decideArms(textAi({ long: true, wide: false, hanging: false }).ai, 'ドレス', LONG_WIDE)).toBe('keep');
    expect(await decideArms(textAi({ long: true, wide: true, hanging: true }).ai, 'ドレス', LONG_WIDE)).toBe('keep');
    expect(await decideArms(textAi({ long: true }).ai, 'ドレス', LONG_WIDE)).toBe('keep');
    expect(await decideArms(textAi({ long: true, wide: 'yes', hanging: false }).ai, 'ドレス', LONG_WIDE)).toBe('keep');
    expect(await decideArms(textAi(new Error('down')).ai, 'ドレス', LONG_WIDE)).toBe('keep');
  });
  it('そでを書いていないドレス: 短ければ、ひじから先の無い型紙。長くて広がれば、開いた型紙（どちらも 1 回だけ聞く）', async () => {
    const short = textAi({ long: false, wide: true, hanging: false });
    expect(await decideArms(short.ai, 'ドレス', 'A pink gown with a wide skirt.')).toBe('free');
    expect(short.asked).toHaveLength(1);
    expect(await decideArms(textAi(WIDE).ai, 'ドレス', 'ピンクの ふわふわの おひめさまドレス')).toBe('spread');
    // 長そでと書いてあるのに、AI が短いと答えても、ひじから先の無い型紙にはしない
    expect(await decideArms(textAi({ long: false, wide: true, hanging: false }).ai, 'ドレス', LONG_WIDE)).toBe('keep');
  });
});

// 絵の AI: fixture の絵（開いた型紙に描いた本物の絵）を、開いた型紙のときに返す。いまの型紙のときは、胴に四角い服
function imageAi(...fixtures: (string | Error)[]) {
  const calls: { prompt: string; images: Buffer[] }[] = [];
  const ai: ImageAi = {
    async generate(input) {
      calls.push(input);
      const fixture = fixtures[Math.min(calls.length - 1, fixtures.length - 1)];
      if (fixture instanceof Error) throw fixture;
      // 'bare' = そでの無い絵（下の、胴だけの服）
      if (input.prompt.includes(SPREAD_NOTE) && fixture !== 'bare') return sharp(await fs.readFile(path.join(FIXTURES, 'spread', `${fixture}.webp`))).png().toBuffer();
      const size = (await sharp(input.images[0]).metadata()).width!;
      const k = size / doll.canvasW;
      const body = `<rect x="${(parts.torso.x + 20) * k}" y="${parts.torso.y * k}" width="${(parts.torso.w - 40) * k}" height="${(parts.torso.h + parts.hips.h) * k}" fill="#7a1fa2"/>`;
      return sharp(input.images[0]).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${body}</svg>`) }]).png().toBuffer();
    },
  };
  return { ai, calls };
}

let runs = 0;
async function run(fixture: string | (string | Error)[], colors: string[], more: Partial<GenerateContext> = {}, answer: unknown = WIDE, verdicts: boolean[] = []) {
  const image = imageAi(...[fixture].flat());
  const text = textAi(answer, verdicts);
  const candidate: Candidate = { item: { category: 'ドレス', name: 'てすと', description: LONG_WIDE, colors }, status: 'waiting', attempts: 0, warnings: [], notes: [] };
  await generateCandidate(
    { text: text.ai, image: image.ai, budget: new Budget(path.join(dir, `budget-${runs++}.json`), { perDay: 9, perRun: 9 }), doll: manifestDoll, template: doll, data: { parts, regions: {} }, style: '', maxAttempts: 2, spreadArms: true, ...more },
    candidate,
  );
  return { calls: image.calls, asked: text.asked, candidate };
}

// できた服が、ドールの腕（肩のまわりと、手を除く）を おおっている割合
async function armCover(png: Buffer): Promise<number> {
  const out = await sharp(png).ensureAlpha().raw().toBuffer();
  const spread = spreadArms(doll, parts)!;
  const W = doll.canvasW;
  const inBox = (x: number, y: number, b: { x: number; y: number; w: number; h: number }) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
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
}
const same = (a: Buffer, b: Buffer) => a.length === b.length && a.equals(b);

describe('generateCandidate: 長そでで広がるドレス', () => {
  it('開いた型紙と、腕についての頼みで描かせ、そでを戻した絵が候補になる', async () => {
    const { calls, asked, candidate } = await run('gown', GOWN_COLORS);
    expect(asked).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toContain(SPREAD_NOTE);
    const plain = await run('gown', GOWN_COLORS, { spreadArms: false });
    expect(same(calls[0].images[0], plain.calls[0].images[0])).toBe(false); // 型紙の絵が、いまの型紙と違う
    expect(candidate.status).toBe('passed');
    expect(candidate.armsFree).toBeUndefined();
    expect(candidate.shape).toBeUndefined();
    expect(await armCover(candidate.png!)).toBeGreaterThan(0.75);
    expect(same(candidate.source!, candidate.png!)).toBe(true); // 手直しの「元の絵」も、戻したあとの絵
  }, 120_000);

  it('そでを戻せなかった絵（ふりそで）は、不合格にして、いままでの型紙で描き直す。戻しそこねた絵は、候補に残さない', async () => {
    const { calls, candidate } = await run('kimono', KIMONO_COLORS);
    expect(calls).toHaveLength(2);
    expect(calls[0].prompt).toContain(SPREAD_NOTE);
    expect(calls[1].prompt).not.toContain(SPREAD_NOTE);
    expect(candidate.notes.join('\n')).toContain(FOLD_MESSAGE.joined);
    expect(candidate.status).toBe('passed'); // 2 回めの、いままでの型紙の絵
  }, 120_000);

  it('1 回しか描けないときに戻せなかったら、できなかった扱い（戻す前の、そでが開いた絵は、候補にしない）', async () => {
    const { calls, candidate } = await run('kimono', KIMONO_COLORS, { maxAttempts: 1 });
    expect(calls).toHaveLength(1);
    expect(candidate.status).toBe('failed');
    expect(candidate.png).toBeUndefined();
    expect(candidate.notes.join('\n')).toContain(FOLD_MESSAGE.joined);
  }, 120_000);

  it('戻せなかったあとの描き直しが失敗したら、できなかった扱い（戻す前の絵は、残さない）', async () => {
    const { AiError } = await import('./ai.ts');
    const { calls, candidate } = await run(['kimono', new AiError('こわれた')], KIMONO_COLORS);
    expect(calls).toHaveLength(2);
    expect(candidate.status).toBe('failed');
    expect(candidate.png).toBeUndefined();
  }, 120_000);

  it('1 回めは戻せたが検品に落ち、2 回めは戻せなかったら、1 回めの絵を残す', async () => {
    const { calls, candidate } = await run(['gown', 'bare'], GOWN_COLORS, {}, WIDE, [false]);
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt).toContain(SPREAD_NOTE); // 1 回めは戻せたので、2 回めも開いた型紙
    expect(candidate.status).toBe('flagged');
    expect(await armCover(candidate.png!)).toBeGreaterThan(0.75); // 1 回めの、戻した絵
    expect(candidate.notes.join('\n')).toContain(FOLD_MESSAGE['no-sleeve']);
  }, 120_000);

  it('旗が無い・リメイク・広がらないドレス・わきの無いドールは、いままでどおり', async () => {
    expect((await run('gown', GOWN_COLORS, { spreadArms: false })).calls[0].prompt).not.toContain(SPREAD_NOTE);
    expect((await run('gown', GOWN_COLORS, { spreadArms: false })).asked).toHaveLength(0);
    expect((await run('gown', GOWN_COLORS, { base: await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer() })).calls[0].prompt).not.toContain(SPREAD_NOTE);
    expect((await run('gown', GOWN_COLORS, {}, { long: true, wide: false, hanging: false })).calls[0].prompt).not.toContain(SPREAD_NOTE);
    // 四角い板のドール
    const W = 600, H = 600;
    const rgba = new Uint8ClampedArray(W * H * 4);
    const mask = new Uint8Array(W * H);
    for (let y = 60; y < 540; y++) for (let x = 240; x < 360; x++) { mask[y * W + x] = 1; rgba.set([200, 150, 120, 255], (y * W + x) * 4); }
    const plank: DollTemplate = { rgba, mask, canvasW: W, canvasH: H };
    const plankParts = estimateBodyParts(mask, W, H)!;
    const image = imageAi('gown');
    const candidate: Candidate = { item: { category: 'ドレス', name: 'てすと', description: LONG_WIDE, colors: GOWN_COLORS }, status: 'waiting', attempts: 0, warnings: [], notes: [] };
    await generateCandidate({ text: textAi(WIDE).ai, image: { generate: async (input) => { image.calls.push(input); return input.images[0]; } }, budget: new Budget(path.join(dir, 'budget-plank.json'), { perDay: 9, perRun: 9 }), doll: manifestDoll, template: plank, data: { parts: plankParts, regions: {} }, style: '', maxAttempts: 1, spreadArms: true }, candidate);
    expect(image.calls[0].prompt).not.toContain(SPREAD_NOTE);
  }, 120_000);
});
