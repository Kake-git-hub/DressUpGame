// @vitest-environment node
// 集合写真（v0.54.0）: 印と版、頼みの文、始める（startJob）、作る（runJob）、守り
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { albumFull, ALBUM_FULL, ALBUM_MAX, ALBUM_MORE_API, ALBUM_STEP, ASIS_API, ASIS_NAME, GROUP_API, GROUP_STYLE_API, GROUP_POSE_PRESETS, GROUP_THEME_PRESETS, GROUP_FILE, GROUP_MAX, GROUP_MIN, GROUP_NAME, SERVER_API } from '../../src/cloud/wire.ts';
import type { PoseId } from '../../src/cloud/wire.ts';
import { GROUP_ASPECT, GROUP_INSPECT_SCHEMA, GROUP_POSE_PROMPTS, GROUP_OMAKASE, GROUP_THEME_PROMPTS, groupOmakaseLine, groupPrompt, pickGroupVariant, recentGroupVariants } from './group.ts';
import { ContentStore } from '../content/manifestEdit.ts';
import { AiError } from '../studio/ai.ts';
import type { ImageAi, TextAi } from '../studio/ai.ts';
import { DollAssets } from '../studio/dollAssets.ts';
import { kindOf } from './analytics.ts';
import { handleCall } from './api.ts';
import { LOOK_INSPECT_LINES, lookInspectLines, lookLines } from './photoLook.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CloudError } from './store.ts';
import { albumMore, deleteItem, groupStyle, groupStyleLines, isGroup, PHOTO_MAX_BYTES, runJob, savePhoto, signIn, startJob, tradeOpen } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import type { ItemDoc } from './store.ts';

describe('集合写真の印と頼みの文', () => {
  it('版と数', () => {
    expect([SERVER_API, GROUP_API, GROUP_MIN, GROUP_MAX, GROUP_FILE, GROUP_NAME, GROUP_ASPECT]).toEqual([35, 12, 2, 4, 'files/group.webp', 'しゅうごうしゃしん', '4:3']);
    expect([ASIS_API, ALBUM_MAX, ASIS_NAME]).toEqual([13, 20, 'そのまま']);
  });
  it('頼みの文: 人数ちょうど・同じ子と同じ服・取り違えない・背景は 1 枚めだけで決める・看板に文字なし・1 つの場面・子ども向け。作り直しでは、理由を足す', () => {
    const p = groupPrompt(3);
    for (const part of ['3 pictures are attached', 'all three characters pose together', 'exactly three characters', 'Do NOT mix up or blend the characters', 'Do not add or remove any clothing', 'look ONLY at picture 1', 'use a plain white background', 'never writing', 'one single scene', 'young children']) expect(p).toContain(part);
    expect(p).not.toContain('previous attempt');
    expect(groupPrompt(2, '- Remove the extra arm.')).toContain('The previous attempt was rejected. Fix this:\n- Remove the extra arm.');
    expect(groupPrompt(4)).toContain('exactly four characters');
    expect(p).not.toMatch(/\b(she|her|skirt)\b/i);
  });
});

let dir: string;
let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let dollId: string;
let imageCalls: number;
let textCalls: number;
let imagePrompts: string[];
let imageInputs: Buffer[][];
let imageAspects: (string | undefined)[];
let textInputs: unknown[];
let clock: number;
let ids: number;
let rand: number;
// 偽の AI のつまみ
let verdicts: { ok: boolean; safe?: boolean; reason?: string; fix?: string }[]; // 点検の答え（先頭から 1 つずつ使う。空なら ok）
let failText: boolean;
let blockImages: number; // この回数だけ、内容の決まりで断られる
let failImages: boolean;

const png = (w: number, h: number, alpha = 1) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: 40, b: 90, alpha } } }).png().toBuffer();
const fakeImage: ImageAi = {
  async generate(input) {
    imageCalls++;
    imagePrompts.push(input.prompt);
    imageInputs.push((input.images ?? []) as Buffer[]);
    imageAspects.push(input.aspect);
    if (blockImages > 0) {
      blockImages--;
      throw new AiError('内容の決まりで断られました', 422, false, true);
    }
    if (failImages) throw new AiError('Gemini API のエラー（500）: boom');
    return png(1600, 1200);
  },
};
const fakeText: TextAi = {
  async json<T>(input: { prompt: string }): Promise<T> {
    textCalls++;
    textInputs.push(input);
    if (failText) throw new AiError('Claude API のエラー（500）: boom');
    const v = verdicts.shift() ?? { ok: true };
    return { ok: v.ok, ...(v.safe !== undefined ? { safe: v.safe } : {}), reason: v.reason ?? '', fix: v.fix ?? '' } as T;
  },
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-group-'));
  const content = new ContentStore(dir);
  await content.init();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="1000"><circle cx="250" cy="80" r="70" fill="#f0c8a8"/><rect x="170" y="175" width="160" height="700" fill="#f0c8a8"/></svg>`;
  dollId = (await content.addDoll({ name: 'テスト', data: await sharp(Buffer.from(svg)).png().toBuffer() })).id;
  store = new MemoryStore();
  files = new MemoryFiles();
  imageCalls = 0;
  textCalls = 0;
  imagePrompts = [];
  imageInputs = [];
  imageAspects = [];
  textInputs = [];
  clock = 1_000_000;
  ids = 0;
  rand = 0;
  verdicts = [];
  failText = false;
  blockImages = 0;
  failImages = false;
  deps = {
    store,
    files,
    ai: { text: fakeText, image: fakeImage },
    content: {
      manifest: () => content.read(),
      assets: new DollAssets({ readFile: (file) => fs.readFile(path.join(dir, file)).catch(() => null), readTemplates: async () => ({}) }),
    },
    adminCodes: [],
    limits: { perDay: 20, maxAttempts: 1 },
    now: () => clock,
    newId: () => `job${++ids}`,
    newWord: () => `word${ids}`,
    enqueue: async () => undefined,
    random: () => rand,
  };
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const code = (e: unknown) => (e instanceof CloudError ? e.code : `not a CloudError: ${String(e)}`);
async function userWith(uid: string, tickets: number) {
  await signIn(deps, uid);
  if (tickets > 0) await store.addTickets(uid, tickets, 'test', clock);
}
const tickets = async (uid: string) => (await signIn(deps, uid)).tickets;
let PNG_SMALL: Buffer;
beforeEach(async () => {
  PNG_SMALL = await png(300, 300);
});
const pose = async (poseId = 'peace') => ({ dollId, theme: '', styleId: '', target: { kind: 'pose' as const, poseId: poseId as PoseId }, picture: await png(600, 600) });
// ポーズの絵（アルバムの写真）を 1 枚、作って返す
async function photo(uid: string): Promise<ItemDoc> {
  clock += 1000;
  const { jobId } = await startJob(deps, uid, await pose());
  expect(await runJob(deps, uid, jobId)).toBe('done');
  return (await store.getItem(uid, (await store.getJob(uid, jobId))!.candidates[0].itemId!))!;
}
const group = (itemIds: unknown, more: Record<string, unknown> = {}) => ({ dollId: '', theme: '', styleId: '', target: { kind: 'group' as const, itemIds: itemIds as string[] }, ...more });
// 写真 n 枚とチケット left 枚を持つ利用者。AI の数えは 0 に戻す
async function ready(uid: string, n: number, left: number): Promise<string[]> {
  await userWith(uid, n + left);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await photo(uid)).id);
  imageCalls = 0;
  textCalls = 0;
  imagePrompts = [];
  imageInputs = [];
  imageAspects = [];
  textInputs = [];
  return ids;
}
const refunds = () => store.ledger.filter((l) => l.reason.startsWith('refund'));
const refusedAll = async (inputs: unknown[]) => { for (const input of inputs) expect(code(await startJob(deps, 'u1', input as never).catch((e) => e))).toBe('refused'); };

describe('集合写真を始める（startJob）', () => {
  it('写真 2 枚で通る。チケットを 1 枚引いて、品目 1 つ（__pose・しゅうごうしゃしん）の順番待ちの仕事ができる。AI は呼ばない・絵は預からない', async () => {
    const ids = await ready('u1', 2, 2);
    const before = files.files.size;
    const started = await startJob(deps, 'u1', group(ids));
    const job = (await store.getJob('u1', started.jobId))!;
    expect([started.cost, await tickets('u1'), textCalls, imageCalls, files.files.size]).toEqual([1, 1, 0, 0, before]);
    expect(job.candidates).toEqual([expect.objectContaining({ index: 0, categoryId: '__pose', name: 'しゅうごうしゃしん', status: 'waiting' })]);
    expect([job.group, job.pose, job.photo, job.dollId, kindOf(job)]).toEqual([{ itemIds: ids }, undefined, undefined, dollId, 'group']);
  });
  it('4 枚まで通る。1 枚・5 枚・同じ写真 2 回・配列でない・文字でない ID、は断る（引かない）', async () => {
    const ids = await ready('u1', 5, 2);
    expect((await startJob(deps, 'u1', group(ids.slice(0, 4)))).cost).toBe(1);
    await refusedAll([group([ids[0]]), group(ids), group([ids[0], ids[0]]), group('x'), group(null), group([ids[0], 5]), group([])]);
    expect(await tickets('u1')).toBe(1);
  });
  it('自分のものでない・無い・服や背景・集合写真、は選べない。絵（picture）・写真（photo）・文（poseText）つきも断る', async () => {
    const ids = await ready('u1', 2, 3);
    const other = await ready('u2', 1, 0);
    const made = await startJob(deps, 'u1', group(ids));
    await runJob(deps, 'u1', made.jobId);
    const groupId = (await store.getJob('u1', made.jobId))!.candidates[0].itemId!;
    const cloth: ItemDoc = { ...(await store.getItem('u1', ids[0]))!, id: 'my:cloth', item: { ...(await store.getItem('u1', ids[0]))!.item, id: 'my:cloth', category: 'トップス' } };
    await store.putItem('u1', cloth);
    await refusedAll([group([ids[0], other[0]]), group([ids[0], 'my:none']), group([ids[0], 'my:cloth']), group([ids[0], groupId]), group(ids, { picture: await png(10, 10) }), group(ids, { photo: await png(10, 10) }), group(ids, { poseText: 'ねこ' })]);
    expect(await tickets('u1')).toBe(2);
  });
  it('チケットが足りないときは、AI を呼ばない・何も引かない', async () => {
    const ids = await ready('u1', 2, 0);
    expect(code(await startJob(deps, 'u1', group(ids)).catch((e) => e))).toBe('no-tickets');
    expect([imageCalls, textCalls, (await store.listJobs('u1')).length]).toEqual([0, 0, 2]);
  });
  it('断った頼みは、できなかった記録に残る（stage = start。理由の前に、断った印。v0.82.0）。通った頼みは、残さない', async () => {
    const ids = await ready('u1', 2, 1);
    await startJob(deps, 'u1', group([ids[0], 'my:none'], { target: { kind: 'group', itemIds: [ids[0], 'my:none'], pose: 'jump', look: 'crayon' } } as never)).catch(() => undefined);
    await startJob(deps, 'u1', group(ids));
    expect(code(await startJob(deps, 'u1', group(ids)).catch((e) => e))).toBe('no-tickets');
    const failures = await store.listFailures(10);
    expect(failures.map((f) => [f.uid, f.kind, f.stage, f.jobId, f.error, f.calls]).sort()).toEqual([
      ['u1', 'group', 'start', '', '[no-tickets] チケットが足りません（のこり 0 枚、必要 1 枚）', []],
      ['u1', 'group', 'start', '', '[refused] しゃしんを えらびなおしてください', []],
    ]);
    expect(failures.find((f) => f.error.startsWith('[refused]'))!.group).toEqual({ count: 2, pose: { id: 'jump' }, look: 'crayon' });
    expect(new Set(failures.map((f) => f.id)).size).toBe(2);
  });
  it('管理者は、引かずに台帳（admin:job:…）に残す', async () => {
    const ids = await ready('u1', 2, 0);
    deps.adminCodes = [(await signIn(deps, 'u1')).userCode];
    const { jobId } = await startJob(deps, 'u1', group(ids));
    expect(await tickets('u1')).toBe(0);
    expect(store.ledger.some((l) => l.reason === `admin:job:${jobId}` && l.count === -1)).toBe(true);
  });
  it('関数の入口（handleCall）: 形が正しければ通る。itemIds が配列でない・21 個以上は断る', async () => {
    const ids = await ready('u1', 2, 1);
    const call = (target: unknown) => handleCall(deps, 'u1', { op: 'startJob', dollId: dollId, theme: '', styleId: '', target });
    expect(code(await call({ kind: 'group', itemIds: 'x' }).catch((e) => e))).toBe('refused');
    expect(code(await call({ kind: 'group', itemIds: Array.from({ length: 21 }, (_, i) => `my:${i}`) }).catch((e) => e))).toBe('refused');
    // アプリは、dollId を空で送る（集合写真は、ドールを選ばない）
    expect(await handleCall(deps, 'u1', { op: 'startJob', dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: ids } })).toMatchObject({ cost: 1 });
  });
});

describe('集合写真を作る（runJob）', () => {
  it('できた絵は、__pose の品目で、絵の名前が集合写真の印（横長のまま 1024 の WebP と 256 のサムネイル）。AI には、選んだ写真を順番どおり・横長で頼む。点検には、もとの絵たちと、できた絵', async () => {
    const ids = await ready('u1', 3, 1);
    // 見分けられるように、写真ごとに幅を変える（100・200・300）
    for (const [i, id] of ids.entries()) {
      const item = (await store.getItem('u1', id))!;
      await files.put(item.paths[item.item.image.file], await sharp(await png(100 * (i + 1), 80)).webp().toBuffer(), 'image/webp');
    }
    const { jobId } = await startJob(deps, 'u1', group([ids[2], ids[0], ids[1]]));
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const item = (await store.getItem('u1', (await store.getJob('u1', jobId))!.candidates[0].itemId!))!;
    expect(item).toMatchObject({ dollId, hue: 0, item: { name: 'しゅうごうしゃしん', category: '__pose', image: { file: GROUP_FILE, canvasW: 1024, canvasH: 768 }, thumb: 'files/group-thumb.webp' } });
    expect(isGroup(item)).toBe(true);
    expect(isGroup((await store.getItem('u1', ids[0]))!)).toBe(false);
    const main = await sharp((await files.get(item.paths[GROUP_FILE]))!).metadata();
    expect([main.format, main.width, main.height]).toEqual(['webp', 1024, 768]);
    expect(imagePrompts).toEqual([groupPrompt(3)]);
    expect(imageAspects).toEqual([GROUP_ASPECT]);
    expect(imageInputs[0]).toHaveLength(3);
    // 選んだ順（3 枚め → 1 枚め → 2 枚め）で渡る: 写真ごとに幅を変えてある
    expect(await Promise.all(imageInputs[0].map(async (input) => (await sharp(input).metadata()).width))).toEqual([300, 100, 200]);
    for (const input of imageInputs[0]) expect((await sharp(input).metadata()).format).toBe('png');
    const inspect = textInputs[0] as { images: Buffer[]; schema: unknown; prompt: string };
    expect([inspect.images.length, inspect.schema, inspect.images.slice(0, 3)]).toEqual([4, GROUP_INSPECT_SCHEMA, imageInputs[0]]);
    expect(inspect.prompt).toContain('exactly three characters');
    expect([await tickets('u1'), refunds().length, (await store.listItems('u1')).length]).toEqual([0, 0, 4]); // もとの写真は、そのまま残る
  });
  it('点検で落ちたら、理由を足して 1 回だけ作り直す', async () => {
    const ids = await ready('u1', 2, 1);
    verdicts = [{ ok: false, reason: '腕が 3 本', fix: 'Remove the extra arm.' }, { ok: true }];
    const { jobId } = await startJob(deps, 'u1', group(ids));
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(imagePrompts).toEqual([groupPrompt(2), groupPrompt(2, 'Remove the extra arm.')]);
    expect(refunds().length).toBe(0);
  });
  // できなかったときの形: 品目は failed・refunded、チケットは戻る、品目は増えない
  const failsWith = async (setup: (ids: string[]) => void | Promise<void>, calls: { image: number; text?: number }) => {
    const ids = await ready('u1', 2, 1);
    const { jobId } = await startJob(deps, 'u1', group(ids));
    await setup(ids);
    await runJob(deps, 'u1', jobId);
    await runJob(deps, 'u1', jobId);
    const c = (await store.getJob('u1', jobId))!.candidates[0];
    expect(c).toMatchObject({ status: 'failed', refunded: true });
    expect(c.notes[0]).toMatch(/^作れませんでした（.*）。チケットは戻しました$/);
    expect([await tickets('u1'), refunds().length]).toEqual([1, 1]);
    expect((await store.listItems('u1')).every((i) => !isGroup(i))).toBe(true);
    expect(imageCalls).toBe(calls.image);
    if (calls.text !== undefined) expect(textCalls).toBe(calls.text);
  };
  it('2 回とも点検で落ちたら、できなかった（払い戻し）', () => failsWith(() => { verdicts = [{ ok: false, reason: '1 人足りない' }, { ok: false, reason: '1 人足りない' }]; }, { image: 2 }));
  it('2 回とも点検で落ちても、子ども向けとして だいじょうぶ（safe）なら、2 枚めの絵を残す（v0.96.9）', async () => {
    const ids = await ready('u1', 2, 1);
    verdicts = [{ ok: false, safe: true, reason: '服の色が少しちがう', fix: 'Fix the colour.' }, { ok: false, safe: true, reason: '服の色が少しちがう' }];
    const { jobId } = await startJob(deps, 'u1', group(ids));
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect([(await store.getJob('u1', jobId))!.candidates[0].status, imageCalls, refunds().length]).toEqual(['kept', 2, 0]);
  });
  it('2 回めが safe でなければ、できなかった（1 回めが safe でも）', () => failsWith(() => { verdicts = [{ ok: false, safe: true, reason: 'x' }, { ok: false, safe: false, reason: '肌が出すぎ' }]; }, { image: 2 }));
  it('点検の頼みは、迷ったら通す・safe も聞く', async () => {
    const ids = await ready('u1', 2, 1);
    const { jobId } = await startJob(deps, 'u1', group(ids));
    await runJob(deps, 'u1', jobId);
    const inspect = textInputs[0] as { prompt: string; system: string };
    expect([inspect.prompt.includes('If you are not sure, set ok to true.'), inspect.prompt.includes('safe: set safe to false only if'), inspect.system.includes('when in doubt, you accept')]).toEqual([true, true, true]);
  });
  it('内容の決まりで 2 回断られたら、できなかった（点検は呼ばない）', () => failsWith(() => { blockImages = 2; }, { image: 2, text: 0 }));
  it('その日の上限に達していたら、絵を作らない', () => failsWith(() => { deps.limits.perDay = 0; }, { image: 0 }));
  it('頼んだあとに、選んだ写真が消されていたら、できなかった（AI を呼ばない・払い戻し）', () => failsWith(async (ids) => { await deleteItem(deps, 'u1', ids[1]); }, { image: 0, text: 0 }));
  it('頼んだあとに、アカウントへ移した（匿名だった）利用者の写真は、移った先から読んで、作れる', async () => {
    const ids = await ready('u1', 2, 1);
    const { jobId } = await startJob(deps, 'u1', group(ids));
    await signIn(deps, 'g1');
    // 写真だけ、移った先へ（仕事は、もとの利用者に残る）
    for (const id of ids) {
      await store.putItem('g1', (await store.getItem('u1', id))!);
      await store.deleteItem('u1', id);
    }
    await store.markUser('u1', { movedTo: 'g1' });
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect((await store.getJob('u1', jobId))!.candidates[0].status).toBe('kept');
  });
  it('集合写真は、交換に出せない', async () => {
    const ids = await ready('u1', 2, 1);
    const { jobId } = await startJob(deps, 'u1', group(ids));
    await runJob(deps, 'u1', jobId);
    const id = (await store.getJob('u1', jobId))!.candidates[0].itemId!;
    expect(code(await tradeOpen(deps, 'u1', id).catch((e) => e))).toBe('refused');
  });
});

// ここから: v0.56.0 の「そのまま」をアルバムへ・アルバムの上限
// アルバムを n 枚にする（置き場には書かない、品目だけ）
async function fill(uid: string, n: number) {
  await signIn(deps, uid);
  for (let i = 0; i < n; i++) {
    const id = `my:fill-${i}`;
    await store.putItem(uid, { id, dollId, item: { id, name: 'x', category: '__pose', image: { file: 'files/pose.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 10, h: 10 } }, thumb: 'files/pose-thumb.webp' }, paths: {}, createdAt: i });
  }
}
describe('「そのまま」をアルバムに入れる（savePhoto）', () => {
  it('AI を呼ばず、チケットも引かずに、そのドールの __pose の品目になる（名前「そのまま」。長い辺 1024 の WebP と 256 のサムネイル。透明は白）。仕事は作らない', async () => {
    await userWith('u1', 2);
    const item = await savePhoto(deps, 'u1', { dollId, picture: await png(2048, 1536, 0) });
    expect(item).toMatchObject({ dollId, hue: 0, item: { name: 'そのまま', category: '__pose', image: { file: 'files/pose.webp', canvasW: 1024, canvasH: 768 }, thumb: 'files/pose-thumb.webp' } });
    expect(item.id).toMatch(/^my:photo-/);
    expect(isGroup(item)).toBe(false);
    const main = await sharp((await files.get(item.paths['files/pose.webp']))!).raw().toBuffer({ resolveWithObject: true });
    expect([main.info.width, main.info.height, main.data[0], main.data[1], main.data[2]]).toEqual([1024, 768, 255, 255, 255]);
    expect([imageCalls, textCalls, await tickets('u1'), (await store.listJobs('u1')).length, store.ledger.filter((l) => l.count < 0).length]).toEqual([0, 0, 2, 0, 0]);
    expect((await store.getItem('u1', item.id))!.id).toBe(item.id);
  });
  it('チケットが 0 枚でも入る。2 枚入れると、別の ID', async () => {
    await userWith('u1', 0);
    const a = await savePhoto(deps, 'u1', { dollId, picture: await png(300, 300) });
    const b = await savePhoto(deps, 'u1', { dollId, picture: await png(300, 300) });
    expect([a.id === b.id, (await store.listItems('u1')).length]).toEqual([false, 2]);
  });
  it('絵が無い・画像でない・4MB 超・知らないドール、は断る（何も置かない）', async () => {
    await userWith('u1', 0);
    for (const input of [{ dollId, picture: null }, { dollId, picture: Buffer.from('not an image') }, { dollId, picture: Buffer.alloc(PHOTO_MAX_BYTES + 1) }, { dollId: 'いない', picture: await png(10, 10) }]) {
      expect(code(await savePhoto(deps, 'u1', input).catch((e) => e))).toBe('refused');
    }
    expect([(await store.listItems('u1')).length, files.files.size]).toEqual([0, 0]);
  });
  it('そのままの写真も、集合写真に選べる。交換には出せない', async () => {
    await userWith('u1', 1);
    const a = await savePhoto(deps, 'u1', { dollId, picture: await png(300, 300) });
    const b = await savePhoto(deps, 'u1', { dollId, picture: await png(300, 300) });
    const { jobId } = await startJob(deps, 'u1', group([a.id, b.id]));
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(code(await tradeOpen(deps, 'u1', a.id).catch((e) => e))).toBe('refused');
  });
  it('関数の入口（handleCall）: op savePhoto。絵は base64。返事は、品目（絵は、あとから取る）', async () => {
    await userWith('u1', 0);
    const answer = (await handleCall(deps, 'u1', { op: 'savePhoto', dollId, picture: (await png(300, 300)).toString('base64') })) as { item: { id: string; item: { name: string } }; files?: unknown };
    expect([answer.item.item.name, answer.files]).toEqual(['そのまま', undefined]);
    for (const bad of [{ op: 'savePhoto', dollId }, { op: 'savePhoto', dollId, picture: 5 }, { op: 'savePhoto', picture: 'AAAA' }]) expect(code(await handleCall(deps, 'u1', bad).catch((e) => e))).toBe('refused');
  });
});

describe('アルバムの上限（そのまま・ポーズ・集合写真を合わせて 20 枚）', () => {
  it('19 枚なら、そのまま は入る。20 枚になったら、そのまま・ポーズ・集合写真のどれも断る（決まった文。チケットは引かない・絵も預からない・AI も呼ばない）', async () => {
    await fill('u1', 19);
    await store.addTickets('u1', 3, 'test', clock);
    const last = await savePhoto(deps, 'u1', { dollId, picture: await png(300, 300) });
    const before = files.files.size;
    const full = async (run: () => Promise<unknown>) => {
      const e = (await run().catch((x) => x)) as CloudError;
      expect([code(e), e.message]).toEqual(['refused', ALBUM_FULL]);
    };
    await full(() => savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL }));
    await full(async () => startJob(deps, 'u1', await pose()));
    await full(() => startJob(deps, 'u1', group(['my:fill-0', 'my:fill-1'])));
    expect([await tickets('u1'), files.files.size, imageCalls, (await store.listJobs('u1')).length]).toEqual([3, before, 0, 0]);
    // 1 枚消すと、また入る
    await deleteItem(deps, 'u1', last.id);
    expect((await savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL })).item.name).toBe('そのまま');
  });
  it('作っている途中のポーズ・集合写真も、数に入れる。服と背景は、数えない', async () => {
    await fill('u1', 18);
    await store.addTickets('u1', 5, 'test', clock);
    const top: ItemDoc = { ...(await store.getItem('u1', 'my:fill-0'))!, id: 'my:top', item: { ...(await store.getItem('u1', 'my:fill-0'))!.item, id: 'my:top', category: 'トップス' } };
    await store.putItem('u1', top);
    await startJob(deps, 'u1', await pose()); // 19 枚め（作っている途中）
    await startJob(deps, 'u1', group(['my:fill-0', 'my:fill-1'])); // 20 枚め（作っている途中）
    expect(code(await savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL }).catch((e) => e))).toBe('refused');
    expect(code(await startJob(deps, 'u1', await pose()).catch((e) => e))).toBe('refused');
    expect(await tickets('u1')).toBe(3);
  });
  it('できなかったポーズは、数から外れる（また頼める）', async () => {
    await fill('u1', 19);
    await store.addTickets('u1', 1, 'test', clock);
    failImages = true;
    const { jobId } = await startJob(deps, 'u1', await pose());
    await runJob(deps, 'u1', jobId);
    failImages = false;
    expect(await tickets('u1')).toBe(1);
    expect((await startJob(deps, 'u1', await pose())).cost).toBe(1);
  });
});

describe('集合写真のポーズ・テーマ（v0.58.0）', () => {
  const style = (target: Record<string, unknown>) => groupStyle(target as never, () => 0.99);
  const refused = (target: Record<string, unknown>) => expect(code((() => { try { return style(target); } catch (e) { return e; } })())).toBe('refused');
  it('版 14。ポーズは 7 つ + おまかせ・じゆうに、テーマは 9 つ + じゆうに。頼みの文は、どれにもある', () => {
    expect([SERVER_API, GROUP_STYLE_API]).toEqual([35, 14]);
    expect(Object.keys(GROUP_POSE_PROMPTS).sort()).toEqual([...GROUP_POSE_PRESETS].sort());
    expect(Object.keys(GROUP_THEME_PROMPTS).sort()).toEqual(GROUP_THEME_PRESETS.filter((id) => id !== 'first').sort());
  });
  it('何も無い・なかよく・1まいめの ばしょ は、いままでと同じ（何も付けない = 頼みの文も同じ）', () => {
    expect([style({}), style({ pose: 'friends', theme: 'first' })]).toEqual([{}, {}]);
    expect(groupPrompt(2, null, groupStyleLines({ itemIds: [], ...style({ pose: 'friends', theme: 'first' }) }))).toBe(groupPrompt(2));
  });
  it('ポーズ・テーマを選ぶと、頼みの文に、そのポーズとばしょ（1 枚めの背景の決まりは使わない）', () => {
    const lines = groupStyleLines({ itemIds: [], ...style({ pose: 'jump', theme: 'beach' }) });
    const p = groupPrompt(3, null, lines);
    expect(p).toContain(GROUP_POSE_PROMPTS.jump);
    expect(p).toContain(GROUP_THEME_PROMPTS.beach);
    expect(p).not.toContain('look ONLY at picture 1');
    for (const part of ['exactly three characters', 'Do NOT mix up or blend the characters', 'never writing', 'young children']) expect(p).toContain(part);
  });
  it('じゆうに: 文は「」の中だけ（ポーズ・ばしょの説明として）。前後の空白と制御文字は落とす', () => {
    const got = style({ pose: 'custom', poseText: '  てを\nつなぐ ', theme: 'custom', themeText: 'ハロウィン' });
    expect(got).toEqual({ pose: { id: 'custom', text: 'てを つなぐ' }, theme: { id: 'custom', text: 'ハロウィン' } });
    const p = groupPrompt(2, null, groupStyleLines({ itemIds: [], ...got }));
    expect(p).toContain('«てを つなぐ»');
    expect(p).toContain('«ハロウィン»');
  });
  it('じゆうに（アプリの集合写真の札）: 1 つの文で、ポーズも場所も。文に場所があればそこで描き、無ければ 1 枚めの背景の決まり', () => {
    const lines = groupStyleLines({ itemIds: [], ...style({ pose: 'custom', poseText: 'うみで ジャンプ' }) });
    expect(lines.free).toBe(true);
    const p = groupPrompt(2, null, lines);
    expect(p).toContain('«うみで ジャンプ»');
    expect(p).toContain('the place, event, season or mood of the scene');
    expect(p).toContain('if the quoted user text above mentions a place');
    expect(p).toContain('look ONLY at picture 1'); // 場所が無いときの決まり
    // 書かれたとおりに: 「なかよく寄りそう記念写真」の決まり文句は入れない（むかいあう と書いても、肩を組む絵になっていた）
    expect(p).toContain("The user's description matters most");
    expect(p).toContain('Do NOT turn it into a usual friendly group photo');
    expect(p).not.toMatch(/commemorative group photo|like good friends|smiling at the camera|cute, cheerful/);
    for (const part of ['exactly two characters', 'Do NOT mix up or blend the characters', 'young children: keep it modest']) expect(p).toContain(part);
  });
  it('おまかせ: 動きのある集合ポーズ（指先だけのしぐさは無い）から、くじの番号で覚える。最近の番号・直近 2 回と同じ組は引かない', () => {
    expect(style({ pose: 'random' })).toEqual({ pose: { id: 'random', variant: GROUP_OMAKASE.length - 1 } });
    expect(groupStyle({ pose: 'random' } as never, () => 0, [0, 2])).toEqual({ pose: { id: 'random', variant: 4 } }); // ジャンプ・はしる の組を避ける
    expect(GROUP_OMAKASE.map((p) => p.line).join(' ')).not.toMatch(/peace sign|heart shape/i);
    expect(groupStyleLines({ itemIds: [], pose: { id: 'random', variant: 3 } }).pose).toBe(groupOmakaseLine(3));
    expect(groupOmakaseLine(3)).toContain('whole body must be in clear, lively motion');
    const fam = (i: number) => GROUP_OMAKASE[i].family;
    const picks: number[] = [];
    let seed = 0.11;
    for (let i = 0; i < 30; i++) {
      seed = (seed * 9301 + 0.49297) % 1;
      picks.unshift(pickGroupVariant(picks.slice(0, 5), () => seed));
      if (picks.length > 1) expect(fam(picks[0])).not.toBe(fam(picks[1]));
    }
    const job = (variant: number) => ({ group: { pose: { id: 'random', variant } } });
    expect(recentGroupVariants([job(1), {}, { group: { pose: { id: 'jump' } } }, job(4), job(5), job(6), job(7), job(8)])).toEqual([1, 4, 5, 6, 7]);
  });
  it('知らない ID・じゆうに の文が無い・長すぎる・じゆうに でないのに文がある、は断る', () => {
    refused({ pose: 'nope' });
    refused({ theme: 'mars' });
    refused({ pose: 'custom' });
    refused({ pose: 'custom', poseText: 'あ'.repeat(61) });
    refused({ theme: 'custom', themeText: '   ' });
    refused({ pose: 'peace', poseText: 'ねこ' });
    refused({ theme: 'park', themeText: 'うみ' });
  });
  it('始める: ポーズ・テーマを仕事に覚えて、品目の名前はポーズの呼び名。作るときの頼みの文に入る', async () => {
    const ids = await ready('u1', 2, 2);
    const { jobId } = await startJob(deps, 'u1', { dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: ids, pose: 'heart', theme: 'castle' } });
    const job = (await store.getJob('u1', jobId))!;
    expect(job.group).toEqual({ itemIds: ids, pose: { id: 'heart' }, theme: { id: 'castle' } });
    expect(job.candidates[0].name).toBe('ハート');
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(imagePrompts[0]).toContain(GROUP_POSE_PROMPTS.heart);
    expect(imagePrompts[0]).toContain(GROUP_THEME_PROMPTS.castle);
  });
  it('関数の入口（handleCall）: pose・theme・文を受け取る。文字でないものは断る', async () => {
    const ids = await ready('u1', 2, 2);
    const call = (target: unknown) => handleCall(deps, 'u1', { op: 'startJob', dollId: '', theme: '', styleId: '', target });
    expect(code(await call({ kind: 'group', itemIds: ids, pose: 5 }).catch((e) => e))).toBe('refused');
    const { jobId } = (await call({ kind: 'group', itemIds: ids, pose: 'custom', poseText: 'ねこの まね', theme: 'space' })) as { jobId: string };
    expect((await store.getJob('u1', jobId))!.group).toEqual({ itemIds: ids, pose: { id: 'custom', text: 'ねこの まね' }, theme: { id: 'space' } });
  });

  it('写真の画風（v0.64.0）: そのまま・無しは、いままでの頼みの文と 1 字も変わらない', () => {
    for (const lines of [{}, { free: true, pose: 'x' }, { pose: 'y', scene: 'z' }]) {
      expect(groupPrompt(3, 'fb', { ...lines, look: 'same' })).toBe(groupPrompt(3, 'fb', lines));
      expect(groupPrompt(3, null, lines)).toContain('the anime style of the attached pictures');
      expect(groupPrompt(3, null, lines)).not.toContain('new style');
    }
  });
  it('写真の画風: えらぶと、画風・顔・目の行が入り、「アニメ調で」「同じ顔のデザイン」が消える。まざりの決まりは残る', () => {
    for (const lines of [{}, { free: true, pose: 'x' }, { pose: 'y', scene: 'z' }]) {
      const p = groupPrompt(3, 'fb', { ...lines, look: 'felt' });
      for (const line of lookLines('felt', true)) expect(p).toContain(line);
      expect(p).toContain('Draw everyone in the one new art style, at a consistent scale');
      expect(p).toContain('The background is drawn in the new style too.');
      expect(p).not.toContain('anime style of the attached');
      expect(p).not.toContain('the same face design');
      expect(p).toContain('Do NOT mix up or blend the characters');
      expect(p).toContain('exactly three characters');
      expect(p).toContain('The previous attempt was rejected. Fix this:\nfb');
    }
  });
  it('写真の画風: 始める → look を仕事に覚える（そのまま・知らない id は覚えない）。作るときの頼みの文と検品に入り、作り直しにも入る', async () => {
    const ids = await ready('u1', 2, 5);
    const start = async (look?: unknown) => (await startJob(deps, 'u1', { dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: ids, pose: 'heart', ...(look === undefined ? {} : { look }) } as never })).jobId;
    for (const none of [undefined, 'same', 'toString', '__proto__']) expect((await store.getJob('u1', await start(none)))!.group).toEqual({ itemIds: ids, pose: { id: 'heart' } });
    const jobId = await start('papercut');
    expect((await store.getJob('u1', jobId))!.group).toEqual({ itemIds: ids, pose: { id: 'heart' }, look: 'papercut' });
    expect(groupStyleLines((await store.getJob('u1', jobId))!.group!)).toEqual({ pose: GROUP_POSE_PROMPTS.heart, look: 'papercut' });
    imagePrompts = [];
    textInputs = [];
    verdicts = [{ ok: false, fix: 'Redraw the faces.' }, { ok: true }];
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const lines = { pose: GROUP_POSE_PROMPTS.heart, look: 'papercut' as const };
    expect(imagePrompts).toEqual([groupPrompt(2, null, lines), groupPrompt(2, 'Redraw the faces.', lines)]);
    for (const input of textInputs as { prompt: string }[]) {
      expect(input.prompt).toContain('MEANT to differ');
      for (const line of lookInspectLines('papercut')) expect(input.prompt).toContain(line); // おりがみ は、顔が描き直されていないことでは落とさない
    }
  });
  it('写真の画風: そのまま の検品は、いままでの文', async () => {
    const ids = await ready('u1', 2, 2);
    const { jobId } = await startJob(deps, 'u1', group(ids));
    textInputs = [];
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const prompt = (textInputs[0] as { prompt: string }).prompt;
    expect(prompt).not.toContain('MEANT to differ');
    for (const line of LOOK_INSPECT_LINES) expect(prompt).not.toContain(line);
  });
  it('写真の画風: 関数の入口（handleCall）。look が文字でなければ断る', async () => {
    const ids = await ready('u1', 2, 2);
    const call = (target: unknown) => handleCall(deps, 'u1', { op: 'startJob', dollId: '', theme: '', styleId: '', target });
    expect(code(await call({ kind: 'group', itemIds: ids, look: 5 }).catch((e) => e))).toBe('refused');
    const { jobId } = (await call({ kind: 'group', itemIds: ids, look: 'crayon' })) as { jobId: string };
    expect((await store.getJob('u1', jobId))!.group).toEqual({ itemIds: ids, look: 'crayon' });
  });
});

describe('アルバムの枚数をふやす（albumMore。チケット 1 枚で 5 枚）', () => {
  it('版と数。ふやしていない人の上限は 20', async () => {
    expect([ALBUM_MORE_API, ALBUM_STEP]).toEqual([19, 5]);
    await userWith('u1', 0);
    expect((await signIn(deps, 'u1')).albumMax).toBe(20);
  });
  it('20 枚でいっぱい → ふやすと、チケットが 1 枚減って上限 25。25 枚で、また断る（文は 25 まい）', async () => {
    await fill('u1', 20);
    await store.addTickets('u1', 2, 'test', clock);
    expect(code(await savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL }).catch((e) => e))).toBe('refused');
    const after = await albumMore(deps, 'u1', 0);
    expect([after.albumMax, after.tickets, store.ledger.filter((l) => l.reason === 'album:1').map((l) => l.count)]).toEqual([25, 1, [-1]]);
    for (let i = 0; i < 5; i++) await savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL });
    const e = (await savePhoto(deps, 'u1', { dollId, picture: PNG_SMALL }).catch((x) => x)) as CloudError;
    expect([code(e), e.message, ALBUM_FULL === albumFull(20)]).toEqual(['refused', albumFull(25), true]);
  });
  it('同じ have でもう一度呼ばれても（返事が届かなかったやり直し）、2 枚めは引かない。次の have なら、また 1 枚', async () => {
    await userWith('u1', 3);
    await albumMore(deps, 'u1', 0);
    const again = await albumMore(deps, 'u1', 0);
    expect([again.albumMax, again.tickets]).toEqual([25, 2]);
    const more = await albumMore(deps, 'u1', 1);
    expect([more.albumMax, more.tickets]).toEqual([30, 1]);
  });
  it('チケットが無ければ、断る（上限は変わらない）。管理者は、引かずにふやせる（台帳には残す）', async () => {
    await userWith('u1', 0);
    expect(code(await albumMore(deps, 'u1', 0).catch((e) => e))).toBe('no-tickets');
    expect((await signIn(deps, 'u1')).albumMax).toBe(20);
    deps.adminCodes = [(await signIn(deps, 'u1')).userCode];
    const after = await albumMore(deps, 'u1', 0);
    expect([after.albumMax, after.tickets, store.ledger.filter((l) => l.reason === 'admin:album:1').length]).toEqual([25, 0, 1]);
  });
  it('関数の入口（handleCall）: op albumMore。have が数でなければ断る', async () => {
    await userWith('u1', 1);
    const answer = (await handleCall(deps, 'u1', { op: 'albumMore', have: 0 })) as { user: { albumMax: number; tickets: number } };
    expect([answer.user.albumMax, answer.user.tickets]).toEqual([25, 0]);
    for (const bad of [{ op: 'albumMore' }, { op: 'albumMore', have: -1 }, { op: 'albumMore', have: 0.5 }, { op: 'albumMore', have: '0' }]) expect(code(await handleCall(deps, 'u1', bad).catch((e) => e))).toBe('refused');
  });
  it('引き継ぎ（moveTickets）で、ふやした回数も移る（チケットが 0 枚でも。元は 0 に）', async () => {
    await userWith('u1', 1);
    await userWith('u2', 1);
    await albumMore(deps, 'u1', 0);
    await albumMore(deps, 'u2', 0);
    expect(await store.moveTickets('u1', 'u2', clock)).toBe(0);
    expect([(await signIn(deps, 'u1')).albumMax, (await signIn(deps, 'u2')).albumMax]).toEqual([20, 30]);
  });
});
