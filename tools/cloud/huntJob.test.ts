// @vitest-environment node
// さがしものの絵（v0.63.0）: 「つくる」の target { kind: 'hunt' }。頼むのは、さがしものゲーム。きせかえのアプリには見せない
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HUNT_API, HUNT_CATEGORY, HUNT_FILE, HUNT_MAX, HUNT_TARGETS, HUNT_THUMB, SERVER_API } from '../../src/cloud/wire.ts';
import type { WireItem, WireJob } from '../../src/cloud/wire.ts';
import { ContentStore } from '../content/manifestEdit.ts';
import type { ImageAi, TextAi } from '../studio/ai.ts';
import { AiError } from '../studio/ai.ts';
import { DollAssets } from '../studio/dollAssets.ts';
import { kindOf } from './aiUsage.ts';
import { handleCall } from './api.ts';
import { HUNT_STYLES, HUNT_THEMES } from './huntLots.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CloudError } from './store.ts';
import type { ItemDoc } from './store.ts';
import { isHunt, listItems, runJob, signIn, startJob, tradeClaim, tradeJoin, tradeOpen } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

let dir: string;
let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let imageCalls: number;
let textCalls: number;
let imagePrompts: string[];
let aspects: (string | undefined)[];
let failImages: boolean;
let targetCount: number; // 文の AI が返すお題の数
let clock: number;
let ids: number;
let random: number;

const TITLES = ['ねこ', 'いぬ', 'かさ', 'ながぐつ', 'やかん', 'ロボット', 'サボテン', 'ギター', 'たからばこ', 'ティーポット', 'とけい', 'たこ'];
const fakeImage: ImageAi = {
  async generate(input) {
    imageCalls++;
    imagePrompts.push(input.prompt);
    aspects.push(input.aspect);
    if (failImages) throw new AiError('Gemini API のエラー（500）: boom');
    return sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#40a0e0' } }).jpeg().toBuffer();
  },
};
const fakeText: TextAi = {
  async json<T>(): Promise<T> {
    textCalls++;
    return { name: 'うみの そこ', safe: true, hasText: false, targets: TITLES.slice(0, targetCount).map((title, i) => ({ title, boxes: [{ xmin: i * 80, ymin: 100, xmax: i * 80 + 60, ymax: 180 }] })) } as T;
  },
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-hunt-'));
  const content = new ContentStore(dir);
  await content.init();
  store = new MemoryStore();
  files = new MemoryFiles();
  imageCalls = 0;
  textCalls = 0;
  imagePrompts = [];
  aspects = [];
  failImages = false;
  targetCount = 12;
  clock = 1_000_000;
  ids = 0;
  random = 0;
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
    newWord: () => 'word',
    enqueue: async () => undefined,
    random: () => random,
  };
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const hunt = (theme = 'うみのなか') => ({ dollId: '', theme, styleId: '', target: { kind: 'hunt' as const } });
const code = (e: unknown) => (e instanceof CloudError ? e.code : `not a CloudError: ${String(e)}`);
async function userWith(uid: string, tickets: number) {
  await signIn(deps, uid);
  if (tickets > 0) await store.addTickets(uid, tickets, 'test', clock);
}
const tickets = async (uid: string) => (await signIn(deps, uid)).tickets;
async function make(uid: string, theme?: string): Promise<ItemDoc> {
  const { jobId } = await startJob(deps, uid, hunt(theme));
  await runJob(deps, uid, jobId);
  const job = await store.getJob(uid, jobId);
  const item = await store.getItem(uid, job!.candidates[0].itemId ?? '');
  if (!item) throw new Error(`できていません: ${job!.candidates[0].notes.join(' ')}`);
  return item;
}

describe('さがしものの絵を始める', () => {
  it('版は 15', () => {
    expect([SERVER_API, HUNT_API, HUNT_CATEGORY, HUNT_MAX, HUNT_TARGETS]).toEqual([20, 15, '__hunt', 30, 10]);
  });
  it('チケットが無ければ、断る（AI を呼ばない）', async () => {
    await userWith('u1', 0);
    await expect(startJob(deps, 'u1', hunt())).rejects.toSatisfy((e) => code(e) === 'no-tickets');
    expect([imageCalls, textCalls]).toEqual([0, 0]);
  });
  it('1 枚引いて、順番待ちの仕事を作る（AI は、まだ呼ばない）。くじを書いておく', async () => {
    await userWith('u1', 3);
    const started = await startJob(deps, 'u1', hunt('  うみの\nなか '));
    expect(started.cost).toBe(1);
    expect(await tickets('u1')).toBe(2);
    expect([imageCalls, textCalls]).toEqual([0, 0]);
    const job = (await store.getJob('u1', started.jobId))!;
    expect(job.hunt?.theme).toBe('うみの なか');
    expect(job.hunt?.lots.style).toBe(HUNT_STYLES[0].id);
    expect(job.hunt?.lots.extras).toHaveLength(4);
    expect(job.candidates.map((c) => [c.categoryId, c.status])).toEqual([[HUNT_CATEGORY, 'waiting']]);
    expect(job.dollId).toBe('');
    expect(kindOf(job)).toBe('hunt');
  });
  it('テーマが空なら、おまかせ（用意したテーマから、くじ）', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', hunt(''));
    expect(HUNT_THEMES).toContain((await store.getJob('u1', jobId))!.hunt!.theme);
  });
  it('テーマは、60 文字で切る', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', hunt('あ'.repeat(200)));
    expect((await store.getJob('u1', jobId))!.hunt!.theme).toHaveLength(60);
  });
  it('直前 3 枚の絵柄は、引かない', async () => {
    await userWith('u1', 4);
    const styles: string[] = [];
    for (let i = 0; i < 4; i++) {
      clock += 1000;
      const { jobId } = await startJob(deps, 'u1', hunt());
      styles.push((await store.getJob('u1', jobId))!.hunt!.lots.style);
    }
    expect(styles).toEqual(HUNT_STYLES.slice(0, 4).map((s) => s.id));
  });
  it('30 枚あれば、断る（引かない）。作りかけも数える', async () => {
    await userWith('u1', 5);
    const one = await make('u1');
    for (let i = 1; i < HUNT_MAX - 1; i++) await store.putItem('u1', { ...one, id: `my:copy-${i}` });
    await startJob(deps, 'u1', hunt()); // 30 枚め（作りかけ）
    const before = await tickets('u1');
    await expect(startJob(deps, 'u1', hunt())).rejects.toSatisfy((e) => code(e) === 'refused');
    expect(await tickets('u1')).toBe(before);
  });
  it('管理者は、引かない', async () => {
    const me = await signIn(deps, 'admin');
    deps.adminCodes = [me.userCode];
    await make('admin');
    expect(await tickets('admin')).toBe(0);
  });
});

describe('さがしものの絵を作る', () => {
  it('絵（4:3）を作り、お題 10 個つきの品目にする（ドールは要らない）', async () => {
    await userWith('u1', 1);
    const item = await make('u1');
    expect(isHunt(item)).toBe(true);
    expect(item.dollId).toBe('');
    expect(item.item.category).toBe(HUNT_CATEGORY);
    expect(item.item.name).toBe('うみの そこ');
    expect(item.hunt?.targets).toHaveLength(10);
    expect(item.hunt?.targets[0]).toEqual({ title: 'ねこ', boxes: [{ x: 0, y: 100, w: 60, h: 80 }] });
    expect(aspects).toEqual(['4:3']);
    expect(imagePrompts[0]).toContain('«うみのなか»');
    expect(imagePrompts[0]).toContain(HUNT_STYLES[0].prompt);
    expect([imageCalls, textCalls]).toEqual([1, 1]);
  });
  it('絵は、長い辺 1600 までの WebP と、256 までのサムネイル', async () => {
    await userWith('u1', 1);
    const item = await make('u1');
    expect(Object.keys(item.paths).sort()).toEqual([HUNT_THUMB, HUNT_FILE].sort());
    const main = await sharp((await files.get(item.paths[HUNT_FILE]))!).metadata();
    const thumb = await sharp((await files.get(item.paths[HUNT_THUMB]))!).metadata();
    expect([main.format, main.width, main.height]).toEqual(['webp', 1600, 1200]);
    expect([thumb.format, thumb.width]).toEqual(['webp', 256]);
    expect([item.item.image.canvasW, item.item.image.canvasH]).toEqual([1600, 1200]);
  });
  it('お題が 10 個そろわなければ、できなかったにして、チケットを戻す（品目は残らない）', async () => {
    await userWith('u1', 1);
    targetCount = 9;
    const { jobId } = await startJob(deps, 'u1', hunt());
    await runJob(deps, 'u1', jobId);
    const job = (await store.getJob('u1', jobId))!;
    expect([job.done, job.candidates[0].status]).toEqual([true, 'failed']);
    expect(await tickets('u1')).toBe(1);
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect([imageCalls, textCalls]).toEqual([1, 3]);
  });
  it('絵を作れなければ、できなかったにして、チケットを戻す', async () => {
    await userWith('u1', 1);
    failImages = true;
    const { jobId } = await startJob(deps, 'u1', hunt());
    await runJob(deps, 'u1', jobId);
    expect((await store.getJob('u1', jobId))!.candidates[0].status).toBe('failed');
    expect(await tickets('u1')).toBe(1);
  });
  it('1 日の上限は、絵の枚数で数える', async () => {
    deps.limits = { perDay: 1, maxAttempts: 1 };
    await userWith('u1', 2);
    await make('u1');
    const { jobId } = await startJob(deps, 'u1', hunt());
    await runJob(deps, 'u1', jobId);
    expect((await store.getJob('u1', jobId))!.candidates[0].status).toBe('failed');
    expect(imageCalls).toBe(1);
    expect(await tickets('u1')).toBe(1);
  });
});

describe('受け口（さがしものゲームにだけ見せる）', () => {
  const call = <T>(uid: string, data: Record<string, unknown>) => handleCall(deps, uid, data) as Promise<T>;
  it('startJob は、dollId 無しで通る', async () => {
    await userWith('u1', 1);
    const started = await call<{ jobId: string; cost: number; user: { tickets: number } }>('u1', { op: 'startJob', theme: 'うみ', target: { kind: 'hunt' } });
    expect([started.cost, started.user.tickets]).toEqual([1, 0]);
  });
  it('items には出ない。huntItems にだけ、お題つきで出る。絵は itemFiles で取れる', async () => {
    await userWith('u1', 1);
    const item = await make('u1');
    expect((await call<{ items: WireItem[] }>('u1', { op: 'items' })).items).toEqual([]);
    const { items } = await call<{ items: WireItem[] }>('u1', { op: 'huntItems' });
    expect(items.map((i) => [i.id, i.item.category, i.hunt?.targets.length])).toEqual([[item.id, HUNT_CATEGORY, 10]]);
    const got = await call<{ files: Record<string, string> }>('u1', { op: 'itemFiles', id: item.id });
    expect(Buffer.from(got.files[HUNT_FILE], 'base64').subarray(0, 4).toString()).toBe('RIFF');
  });
  it('jobs には出ない。{ jobs, hunt: true } にだけ出る（きせかえの仕事は、そちらには出ない）', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', hunt());
    expect((await call<{ jobs: WireJob[] }>('u1', { op: 'jobs' })).jobs).toEqual([]);
    expect((await call<{ jobs: WireJob[] }>('u1', { op: 'jobs', hunt: true })).jobs.map((j) => j.id)).toEqual([jobId]);
    // 進み具合と、見た印は、いつもの op
    expect((await call<{ job: WireJob }>('u1', { op: 'job', jobId })).job.candidates[0].categoryId).toBe(HUNT_CATEGORY);
    await runJob(deps, 'u1', jobId);
    await call('u1', { op: 'ack', jobId });
    expect((await call<{ jobs: WireJob[] }>('u1', { op: 'jobs', hunt: true })).jobs).toEqual([]);
  });
  it('消せる', async () => {
    await userWith('u1', 1);
    const item = await make('u1');
    await call('u1', { op: 'deleteItem', id: item.id });
    expect((await call<{ items: WireItem[] }>('u1', { op: 'huntItems' })).items).toEqual([]);
    expect(await files.get(item.paths[HUNT_FILE])).toBeNull();
  });
  it('交換には、出せない', async () => {
    await userWith('u1', 1);
    await userWith('u2', 1);
    const mine = await make('u1');
    const theirs = await make('u2');
    await expect(tradeOpen(deps, 'u1', mine.id)).rejects.toSatisfy((e) => code(e) === 'refused');
    // 相手が、ふつうの服で始めた交換にも、出せない
    await store.putItem('u1', { ...mine, id: 'my:shirt', item: { ...mine.item, id: 'my:shirt', category: 'tops' } });
    const { code: word, tradeId } = await tradeOpen(deps, 'u1', 'my:shirt');
    expect((await tradeClaim(deps, 'u2', word)).tradeId).toBe(tradeId);
    await expect(tradeJoin(deps, 'u2', tradeId, theirs.id)).rejects.toSatisfy((e) => code(e) === 'refused');
  });
});
