// 腕・手の形に欠けない服（v0.72.0）: そでの短いドレス・スカートは、ひじから先の無い型紙で描かせる
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ManifestDoll } from '../../src/content/manifest.ts';
import { estimateBodyParts } from '../../src/pipeline/bodyParts.ts';
import type { BodyParts } from '../../src/pipeline/bodyParts.ts';
import type { ImageAi, TextAi } from './ai.ts';
import { Budget } from './budget.ts';
import { NO_ARMS_NOTE, armsChoice, armsFree, decideArmsFree, generateCandidate, withoutForearms } from './generate.ts';
import type { Candidate } from './generate.ts';
import { dollTemplateFromImage } from './processGenerated.ts';
import type { DollTemplate } from './processGenerated.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const DOLL_IMAGE = { file: 'doll-anime.webp', canvasW: 1024, canvasH: 1024, box: { x: 282, y: 27, w: 462, h: 978 } };
const category = (id: string) => ({ id, label: id, layer: 1, menuOrder: 0, overlap: false, movable: false });
const manifestDoll = { id: 'd', name: 'd', image: DOLL_IMAGE, categories: ['ドレス', 'トップス'].map(category), items: [], backgrounds: [] } as ManifestDoll;
const text: TextAi = { json: async <T>() => ({ ok: true, reason: 'よい', fix: '' }) as T };

let doll: DollTemplate;
let parts: BodyParts;
let dir: string;
let hand: { x: number; y: number }; // 左手の中の、ドールのある 1 点
beforeAll(async () => {
  doll = await dollTemplateFromImage(await fs.readFile(path.join(FIXTURES, 'doll-anime.webp')), DOLL_IMAGE);
  parts = estimateBodyParts(doll.mask, doll.canvasW, doll.canvasH)!;
  dir = await fs.mkdtemp(path.join(import.meta.dirname, '../../node_modules/.tmp-arms-'));
  const b = parts.handLeft;
  hand = { x: 0, y: 0 };
  for (let y = b.y; y < b.y + b.h && !hand.x; y++) for (let x = b.x; x < b.x + b.w; x++) if (doll.mask[y * doll.canvasW + x] && doll.mask[y * doll.canvasW + x + 3] && doll.mask[(y + 3) * doll.canvasW + x]) { hand = { x: x + 1, y: y + 1 }; break; }
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

describe('armsFree: どの服を、ひじから先の無い型紙で描くか', () => {
  it('スカートは、いつも。ボトムスは、スカートのときだけ', () => {
    expect(armsFree('スカート', 'A long pleated piece.')).toBe(true);
    expect(armsFree('ボトムス', 'A short frilly skirt with a ribbon.')).toBe(true);
    expect(armsFree('ボトムス', 'Blue denim shorts.')).toBe(false);
  });
  it('ドレスは、そでが短いと書いてあるときだけ（長そで・書いていないものは、いままでどおり）', () => {
    expect(armsFree('ドレス', 'A sleeveless pink ball gown with a wide skirt.')).toBe(true);
    expect(armsFree('ワンピース', 'A sundress with puff sleeves and a full skirt.')).toBe(true);
    expect(armsFree('ドレス', 'A velvet gown with long sleeves down to the wrists.')).toBe(false);
    expect(armsFree('ドレス', 'A pink gown with a wide skirt.')).toBe(false);
    // 作り直しのコメント（日本語）で長そでを頼んだら、腕のある型紙に戻す
    expect(armsFree('ドレス', 'A sleeveless pink gown.\nRequested changes:\n- ながそでにして')).toBe(false);
    expect(armsFree('トップス', 'A sleeveless top.')).toBe(false);
  });
});

describe('decideArmsFree: そでの長さが書いていないドレスは、文の AI に聞く', () => {
  const answering = (long: unknown) => {
    const prompts: string[] = [];
    const ai: TextAi = { json: async <T>(input: { prompt: string }) => (prompts.push(input.prompt), { long }) as T };
    return { ai, prompts };
  };
  it('言葉で決まるもの（スカート・そでなし・長そで・ドレスでない服）は、聞かない', async () => {
    const { ai, prompts } = answering(false);
    expect(await decideArmsFree(ai, 'スカート', 'A long pleated piece.')).toBe(true);
    expect(await decideArmsFree(ai, 'ドレス', 'A sleeveless gown.')).toBe(true);
    expect(await decideArmsFree(ai, 'ドレス', 'A gown with long sleeves.')).toBe(false);
    expect(await decideArmsFree(ai, 'トップス', 'A red top.')).toBe(false);
    expect(prompts).toHaveLength(0);
  });
  it('書いていない・日本語で書いたドレスは、聞いて決める（ひじより長くなければ、腕の無い型紙）', async () => {
    expect(armsChoice('ドレス', 'ピンクの ふわふわの おひめさまドレス')).toBe('ask');
    const short = answering(false);
    expect(await decideArmsFree(short.ai, 'ドレス', 'ピンクの ふわふわの おひめさまドレス')).toBe(true);
    expect(short.prompts[0]).toContain('ピンクの ふわふわの おひめさまドレス');
    expect(await decideArmsFree(answering(true).ai, 'ドレス', 'A warm winter dress.')).toBe(false);
  });
  it('聞けなかった・答えが変なら、いままでどおり（腕のある型紙）', async () => {
    expect(await decideArmsFree(answering(undefined).ai, 'ドレス', 'A pink gown.')).toBe(false);
    expect(await decideArmsFree({ json: async () => { throw new Error('down'); } }, 'ドレス', 'A pink gown.')).toBe(false);
  });
});

describe('withoutForearms', () => {
  it('腕の箱・手の箱の中のドールだけを消す（体・頭・足は、そのまま）', () => {
    const cut = withoutForearms(doll, parts);
    const at = (t: DollTemplate, x: number, y: number) => t.mask[y * t.canvasW + x];
    expect(at(doll, hand.x, hand.y)).toBe(1);
    expect(at(cut, hand.x, hand.y)).toBe(0);
    expect(cut.rgba[(hand.y * cut.canvasW + hand.x) * 4 + 3]).toBe(0);
    const chest = { x: Math.round(parts.torso.x + parts.torso.w / 2), y: Math.round(parts.torso.y + parts.torso.h / 2) };
    expect(at(cut, chest.x, chest.y)).toBe(1);
    // もとの型紙は、変えない
    expect(at(doll, hand.x, hand.y)).toBe(1);
  });
});

async function run(description: string, freeArms = true) {
  const calls: { prompt: string; images: Buffer[] }[] = [];
  const image: ImageAi = {
    async generate(input) {
      calls.push(input);
      const size = (await sharp(input.images[0]).metadata()).width!;
      const k = size / 1024;
      // 胸から足首まで、手にもかかる広いドレス
      const body = `<rect x="${300 * k}" y="${260 * k}" width="${424 * k}" height="${600 * k}" fill="#d81b60"/>`;
      return sharp(input.images[0]).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${body}</svg>`) }]).png().toBuffer();
    },
  };
  const candidate: Candidate = { item: { category: 'ドレス', name: 'てすと', description, colors: ['#d81b60'] }, status: 'waiting', attempts: 0, warnings: [], notes: [] };
  await generateCandidate(
    { text, image, budget: new Budget(path.join(dir, `budget-${calls.length}-${description.length}.json`), { perDay: 9, perRun: 9 }), doll: manifestDoll, template: doll, data: { parts, regions: {} }, style: '', maxAttempts: 1, freeArms },
    candidate,
  );
  return { calls, candidate };
}
// 型紙の絵（AI に渡した 1 枚）の、手の所の色が、すみ（背景）と同じか
async function handIsBackground(ref: Buffer): Promise<boolean> {
  const { data, info } = await sharp(ref).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const k = info.width / 1024;
  const i = (Math.round(hand.y * k) * info.width + Math.round(hand.x * k)) * 3;
  return [0, 1, 2].every((c) => Math.abs(data[i + c] - data[c]) < 8);
}

describe('generateCandidate: ドレス', () => {
  it('freeArms を立てていない所（PC のスタジオ）は、そでなしでも、いままでどおり', async () => {
    const { calls, candidate } = await run('A sleeveless pink ball gown with a very wide skirt.', false);
    expect(await handIsBackground(calls[0].images[0])).toBe(false);
    expect(candidate.armsFree).toBeUndefined();
  }, 30_000);
  it('そでなしのドレスは、ひじから先の無い型紙と、腕を描かない頼みで描かせ、候補に armsFree の印が付く', async () => {
    const { calls, candidate } = await run('A sleeveless pink ball gown with a very wide skirt.');
    expect(calls).toHaveLength(1);
    expect(await handIsBackground(calls[0].images[0])).toBe(true);
    expect(calls[0].prompt).toContain(NO_ARMS_NOTE);
    expect(candidate.png).toBeDefined();
    expect(candidate.armsFree).toBe(true);
  }, 30_000);
  it('長そでのドレスは、いままでどおり（腕のある型紙・印なし）', async () => {
    const { calls, candidate } = await run('A pink gown with long sleeves and a very wide skirt.');
    expect(await handIsBackground(calls[0].images[0])).toBe(false);
    expect(calls[0].prompt).not.toContain(NO_ARMS_NOTE);
    expect(candidate.png).toBeDefined();
    expect(candidate.armsFree).toBeUndefined();
  }, 30_000);
});
