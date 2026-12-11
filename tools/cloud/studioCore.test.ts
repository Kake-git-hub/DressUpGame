// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentStore } from '../content/manifestEdit.ts';
import type { ImageAi, TextAi } from '../studio/ai.ts';
import { AiError } from '../studio/ai.ts';
import { DollAssets } from '../studio/dollAssets.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CloudError } from './store.ts';
import { handleCall } from './api.ts';
import { ackJob, adoptUser, deleteItem, deleteOutfit, listOutfits, saveOutfit, drain, drainAdopted, EXPIRE_MS, QUEUE_WAIT_MS, REQUEUE_MS, listItems, normalizePhoto, offerHandoff, openJobs, orderItems, recentDescriptions, runJob, settleRefunds, signIn, startJob, sweep, tendJob, TRADE_CODE_MS, TRADE_CLAIMED_MS, TRADE_JOINED_MS, TRADE_OPEN_MS, TRADE_PER_DAY, tradeAccept, tradeCancel, tradeClaim, tradeCode, tradeJoin, tradeOpen, tradeView, updateItem, workJob, setNickname, shareOpen, shareTake, shareView, SHARE_PER_DAY, SHARE_TAKERS_MAX, SHARE_TAKE_PER_DAY } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import type { CandidateDoc, ItemDoc, JobDoc } from './store.ts';

let dir: string;
let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let dollId: string;
let imageCalls: number;
let textCalls: number;
let failImages: boolean;
let imageGate: Promise<void> | null; // 絵ができるのを、ここで待たせる（長くかかる生成のまね）
let clock: number;
let ids: number;
let words: number;
let enqueued: [string, string, number | undefined][]; // 列に入れた仕事（利用者・仕事・何秒あとか）
let enqueueFails: boolean;

// 人型（頭・胴・腕・脚）の透過画像
async function dollPng(): Promise<Buffer> {
  const skin = '#f0c8a8';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="1000">
    <circle cx="250" cy="80" r="70" fill="${skin}"/><rect x="225" y="140" width="50" height="40" fill="${skin}"/>
    <rect x="170" y="175" width="160" height="330" fill="${skin}"/>
    <rect x="60" y="180" width="60" height="330" fill="${skin}" transform="rotate(12 90 180)"/>
    <rect x="380" y="180" width="60" height="330" fill="${skin}" transform="rotate(-12 410 180)"/>
    <rect x="170" y="500" width="70" height="480" fill="${skin}"/><rect x="260" y="500" width="70" height="480" fill="${skin}"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
// 偽の画像生成: 渡されたシルエット画像の胴に、赤い服を描いて返す
// 偽の画像生成（単体のアクセサリー）: もとの絵が無いとき、頼まれた背景色の真ん中に、赤い物を描いて返す
const fakeStandalone = async (prompt: string): Promise<Buffer> => {
  const background = `#${/\(#([0-9A-F]{6})\) background/i.exec(prompt)?.[1] ?? '00FF00'}`;
  const thing = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c81e28' } }).png().toBuffer();
  return sharp({ create: { width: 800, height: 800, channels: 3, background } }).composite([{ input: thing }]).png().toBuffer();
};
const fakeImage: ImageAi = {
  async generate(input) {
    imageCalls++;
    if (imageGate) await imageGate;
    if (failImages) throw new AiError('Gemini API のエラー（500）: boom');
    if (!input.images[0]) return fakeStandalone(input.prompt);
    const meta = await sharp(input.images[0]).metadata();
    const w = meta.width!;
    const cloth = await sharp({ create: { width: Math.round(w * 0.24), height: Math.round(w * 0.2), channels: 3, background: '#c81e28' } }).png().toBuffer();
    return sharp(input.images[0]).composite([{ input: cloth, left: Math.round(w * 0.38), top: Math.round(w * 0.22) }]).png().toBuffer();
  },
};
// 偽の文章の AI: 企画（1 点・セット）と、検品（いつも合格）
const fakeText: TextAi = {
  async json<T>(input: { prompt: string; schema: Record<string, unknown> }): Promise<T> {
    textCalls++;
    const props = (input.schema.properties ?? {}) as Record<string, unknown>;
    if ('ok' in props) return { ok: true, reason: 'よくできています' } as T;
    const wanted = [...input.prompt.matchAll(/^- (\S+)/gm)].map((m) => m[1]).filter((id) => ['トップス', 'アクセサリー', 'ボトムス', 'くつ'].includes(id));
    const items = wanted.filter((id) => id !== 'ボトムス').map((category) => ({ category, name: `うみの${category}`, description: `A red ${category}.`, colors: ['#c81e28'] }));
    return ('name' in props ? { name: 'うみのセット', items } : { items }) as T;
  },
};

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-'));
  const content = new ContentStore(dir);
  await content.init();
  dollId = (await content.addDoll({ name: 'テスト', data: await dollPng() })).id;
  store = new MemoryStore();
  files = new MemoryFiles();
  imageCalls = 0;
  textCalls = 0;
  failImages = false;
  imageGate = null;
  clock = 1_000_000;
  ids = 0;
  words = 0;
  enqueued = [];
  enqueueFails = false;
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
    newWord: () => `word${++words}`,
    enqueue: async (uid, jobId, delaySeconds) => {
      if (enqueueFails) throw new Error('queue down');
      enqueued.push([uid, jobId, delaySeconds]);
    },
  };
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const oneTop = () => ({ dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'category' as const, categoryId: 'トップス' } });
const code = (e: unknown) => (e instanceof CloudError ? e.code : `not a CloudError: ${String(e)}`);
async function userWith(uid: string, tickets: number) {
  await signIn(deps, uid);
  if (tickets > 0) await store.addTickets(uid, tickets, 'test', clock);
}

describe('このアプリでの なまえ（v0.89.0）', () => {
  it('決める・直す・消す。空白・見えない文字は取り、12 文字で切る。形のおかしい値は断る', async () => {
    expect((await signIn(deps, 'u1')).nickname).toBeUndefined();
    expect((await setNickname(deps, 'u1', '  はな\u200bこ \n ')).nickname).toBe('はなこ');
    expect((await signIn(deps, 'u1')).nickname).toBe('はなこ');
    expect((await setNickname(deps, 'u1', 'あいうえおかきくけこさしすせそ')).nickname).toBe('あいうえおかきくけこさし');
    expect((await setNickname(deps, 'u1', '   ')).nickname).toBeUndefined();
    expect((await store.getUser('u1'))?.nickname).toBeUndefined();
    await expect(setNickname(deps, 'u1', 5)).rejects.toBeInstanceOf(CloudError);
  });
  it('op: setNickname（返事に利用者）。items の服には from が載る', async () => {
    const answer = (await handleCall(deps, 'u2', { op: 'setNickname', nickname: 'ゆうと' })) as { user: { nickname?: string } };
    expect(answer.user.nickname).toBe('ゆうと');
    expect(((await handleCall(deps, 'u2', { op: 'signIn' })) as { user: { nickname?: string } }).user.nickname).toBe('ゆうと');
    expect(((await handleCall(deps, 'u2', { op: 'setNickname' })) as { user: { nickname?: string } }).user.nickname).toBeUndefined();
  });
});

describe('利用者', () => {
  it('初めてなら作る（チケット 0 枚、8 文字の利用者コード）。2 回目は同じ利用者', async () => {
    const a = await signIn(deps, 'u1');
    expect(a).toMatchObject({ tickets: 0, admin: false });
    expect(a.userCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await signIn(deps, 'u1')).toEqual(a);
    expect((await signIn(deps, 'u2')).userCode).not.toBe(a.userCode);
  });
  it('管理者は、秘密の値にある利用者コードで決まる', async () => {
    const a = await signIn(deps, 'u1');
    deps.adminCodes = [a.userCode];
    expect((await signIn(deps, 'u1')).admin).toBe(true);
    expect((await signIn(deps, 'u2')).admin).toBe(false);
  });
});

describe('生成を始める', () => {
  it('チケットを 1 枚引いて、順番待ちの仕事ができる', async () => {
    await userWith('u1', 2);
    const { jobId, cost } = await startJob(deps, 'u1', oneTop());
    expect(cost).toBe(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    const job = (await store.getJob('u1', jobId))!;
    expect(job).toMatchObject({ dollId, done: false, tickets: 1 });
    expect(job.candidates).toHaveLength(1);
    // 企画は、まだ（名前は、カテゴリの名前）
    expect(job.planning).toBe(true);
    expect(job.candidates[0]).toMatchObject({ index: 0, categoryId: 'トップス', name: 'トップス', description: '', status: 'waiting' });
    expect(imageCalls).toBe(0); // 始めるだけでは、絵は作らない
    expect(textCalls).toBe(0); // 企画（文章の AI）も、呼ばない（待たせない）
  });
  it('企画は、チケットを引いたあと、絵の前に作る（名前・説明が入り、企画まちの印が消える）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.planning).toBeUndefined();
    expect(job.done).toBe(true);
    expect(job.candidates[0]).toMatchObject({ name: 'うみのトップス', description: 'A red トップス.', colors: ['#c81e28'], status: 'kept' });
    expect((await listItems(deps, 'u1'))[0].item.name).toBe('うみのトップス');
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  }, 60_000);
  it('企画を作れなかったら、絵は作らず、全部を払い戻して終わる', async () => {
    await userWith('u1', 3);
    deps.ai = { image: fakeImage, text: { json: async () => Promise.reject(new AiError('Gemini API のエラー（500）: boom')) } };
    const { jobId } = await startJob(deps, 'u1', { dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set', categoryIds: ['トップス', 'アクセサリー'] } });
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job).toMatchObject({ done: true, tickets: 0 });
    expect(job.planning).toBeUndefined();
    expect(job.candidates.map((c) => [c.status, c.refunded])).toEqual([['failed', true], ['failed', true]]);
    expect(job.candidates[0].notes[0]).toMatch(/企画を作れませんでした.*チケットは戻しました/);
    // 頼みの文と理由は、記録に残る（1 件）
    const failures = await store.listFailures(10);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ id: `${jobId}-plan`, kind: 'set', stage: 'plan', theme: 'うみ', error: expect.stringContaining('boom') });
    expect(failures[0].calls.at(-1)).toMatchObject({ step: 'text', ok: false });
    expect(failures[0].calls.at(-1)!.prompt).toContain('Theme: うみ');
    expect(imageCalls).toBe(0);
    expect((await signIn(deps, 'u1')).tickets).toBe(3);
    // もう一度呼んでも、二重には戻さない
    await runJob(deps, 'u1', jobId);
    expect((await signIn(deps, 'u1')).tickets).toBe(3);
  });
  it('同時に 2 回進めても、企画は 1 回しか作らない', async () => {
    await userWith('u1', 1);
    const plans: string[] = [];
    deps.ai = { image: fakeImage, text: { json: async (input) => (/Number of items to plan/.test(input.prompt) && plans.push(input.prompt), fakeText.json(input)) } };
    const { jobId } = await startJob(deps, 'u1', oneTop());
    const results = await Promise.all([runJob(deps, 'u1', jobId), runJob(deps, 'u1', jobId)]);
    expect(results.sort()).toEqual(['busy', 'done']);
    expect(plans).toHaveLength(1);
    expect(await listItems(deps, 'u1')).toHaveLength(1);
  }, 60_000);
  it('企画まちの印の無い仕事（前の版が作った、企画ずみの仕事）は、企画を作り直さない', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await store.updateJob('u1', jobId, (job) => {
      delete job.planning;
      job.candidates[0] = { ...job.candidates[0], name: 'まえのふく', description: 'An old plan.' };
      return job;
    });
    await runJob(deps, 'u1', jobId);
    expect((await store.getJob('u1', jobId))!.candidates[0]).toMatchObject({ name: 'まえのふく', status: 'kept' });
  }, 60_000);
  it('チケットが足りないときは断り、何も引かない・作らない', async () => {
    await userWith('u1', 0);
    expect(code(await startJob(deps, 'u1', oneTop()).catch((e) => e))).toBe('no-tickets');
    expect(await store.listJobs('u1')).toEqual([]);
  });
  it('チケットが足りないときは、文章の AI（企画）も呼ばない（作者の費用で、ただで呼ばせない）', async () => {
    await userWith('u1', 2);
    const before = textCalls;
    expect(code(await startJob(deps, 'u1', { dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set', categoryIds: ['トップス', 'ボトムス', 'アクセサリー'] } }).catch((e) => e))).toBe('no-tickets');
    expect(textCalls).toBe(before);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
  });
  it('セット: 頼んだ点数を引く。企画が落としたカテゴリの分は、企画のあとで払い戻す', async () => {
    await userWith('u1', 5);
    const { jobId, cost } = await startJob(deps, 'u1', { dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set', categoryIds: ['トップス', 'ボトムス', 'アクセサリー'] } });
    expect(cost).toBe(3);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    const before = (await store.getJob('u1', jobId))!;
    expect(before.set).toEqual({ id: `my:set-${jobId}`, name: 'うみのセット' }); // 企画ができるまでは、テーマから
    expect(before.candidates.map((c) => [c.categoryId, c.name])).toEqual([['トップス', 'トップス'], ['ボトムス', 'ボトムス'], ['アクセサリー', 'アクセサリー']]);
    await runJob(deps, 'u1', jobId);
    const job = (await store.getJob('u1', jobId))!;
    // 偽の企画は、ボトムスを返さない
    expect(job.candidates.map((c) => [c.categoryId, c.status])).toEqual([['トップス', 'kept'], ['ボトムス', 'failed'], ['アクセサリー', 'kept']]);
    expect(job.candidates[1]).toMatchObject({ refunded: true });
    expect(job).toMatchObject({ done: true, tickets: 2 });
    expect((await signIn(deps, 'u1')).tickets).toBe(3);
    expect((await listItems(deps, 'u1')).every((i) => i.set?.name === 'うみのセット')).toBe(true);
  }, 60_000);
  it('入力の確かめ: テーマ（1〜60 文字）、ドール、カテゴリ、セットの数（2〜6）', async () => {
    await userWith('u1', 9);
    const start = (change: object) => startJob(deps, 'u1', { ...oneTop(), ...change } as never).catch((e) => code(e));
    expect(await start({ theme: ' ' })).toBe('refused');
    expect(await start({ theme: 'あ'.repeat(61) })).toBe('refused');
    expect(await start({ dollId: 'ない' })).toBe('refused');
    expect(await start({ target: { kind: 'category', categoryId: 'ない' } })).toBe('refused');
    expect(await start({ target: { kind: 'set', categoryIds: ['トップス'] } })).toBe('refused');
    expect(await start({ target: { kind: 'set', categoryIds: ['トップス', 'アクセサリー', 'くつ', 'ボトムス', 'ぼうし', 'ソックス', 'インナー'] } })).toBe('refused');
    expect((await signIn(deps, 'u1')).tickets).toBe(9);
  });
  it('チケットの数が壊れている（数でない）利用者は、0 枚として扱う（ただで作れない）', async () => {
    await userWith('u1', 0);
    (store.users.get('u1') as unknown as { tickets: unknown }).tickets = '10';
    expect(code(await startJob(deps, 'u1', oneTop()).catch((e) => e))).toBe('no-tickets');
    expect(code(await store.charge('u1', 1, 'x', clock).catch((e) => e))).toBe('no-tickets');
    expect(textCalls).toBe(0);
  });
  it('1 枚しか無いのに、同時に 2 回始めても、1 回だけ通る', async () => {
    await userWith('u1', 1);
    const results = await Promise.all([startJob(deps, 'u1', oneTop()).catch((e) => code(e)), startJob(deps, 'u1', oneTop()).catch((e) => code(e))]);
    expect(results.filter((r) => r === 'no-tickets')).toHaveLength(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(0);
  });
  it('管理者は、チケットが無くても作れる（残りは変わらず、台帳には残る）', async () => {
    const a = await signIn(deps, 'u1');
    deps.adminCodes = [a.userCode];
    await startJob(deps, 'u1', oneTop());
    expect((await signIn(deps, 'u1')).tickets).toBe(0);
    expect(store.ledger.some((l) => l.uid === 'u1' && l.reason.startsWith('admin'))).toBe(true);
  });
  it('AI のキーが設定されていないときは、引かずに断る', async () => {
    await userWith('u1', 2);
    deps.ai = { text: null, image: null };
    expect(code(await startJob(deps, 'u1', oneTop()).catch((e) => e))).toBe('unknown');
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
  });
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const twoParts = () => ({ dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set' as const, categoryIds: ['トップス', 'アクセサリー'] } });
const candidateOf = async (uid: string, jobId: string, index = 0): Promise<CandidateDoc> => (await store.getJob(uid, jobId))!.candidates[index];
const setJob = (uid: string, jobId: string, change: (job: JobDoc) => JobDoc) => store.updateJob(uid, jobId, change);
const refunds = () => store.ledger.filter((l) => l.reason.startsWith('refund'));

describe('生成を始める（列）', () => {
  it('チケットを引き、仕事を作り、列に入れる', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect(enqueued).toEqual([['u1', jobId, undefined]]);
    const job = (await store.getJob('u1', jobId))!;
    expect(job.v).toBe(2);
    expect(job.queuedAt).toBe(clock);
    expect(store.ledger).toContainEqual({ uid: 'u1', count: -1, reason: `job:${jobId}`, at: clock, draws: [{ n: 1 }] });
  });
  it('列に入れられなくても、仕事はできている（あとの入れ直しが拾う）', async () => {
    await userWith('u1', 2);
    enqueueFails = true;
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect((await store.getJob('u1', jobId))!.done).toBe(false);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  });
});

describe('生成を進める', () => {
  it('できた品目は、その場で自分の服になる（my: の ID、WebP の絵、置き場のパス）。仕事が終わる', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    clock += 5000;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.done).toBe(true);
    expect(job.heartbeat).toBe(clock);
    const c = job.candidates[0];
    expect(c).toMatchObject({ status: 'kept', itemId: `my:${jobId}-0-1`, tries: 1 });
    const items = await listItems(deps, 'u1');
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item).toMatchObject({ id: `my:${jobId}-0-1`, dollId, createdAt: clock, order: clock, updatedAt: clock });
    expect(item.item).toMatchObject({ id: item.id, name: 'うみのトップス', category: 'トップス' });
    expect(item.item.image.canvasW).toBeGreaterThan(1024); // 余白つきの作業用のキャンバス
    expect(item.item.image.file).toMatch(/^files\/[0-9a-f]{16}\.webp$/);
    for (const name of [item.item.image.file, item.item.thumb]) {
      expect(item.paths[name]).toBe(`users/u1/items/my_${jobId}-0-1/${name.split('/').pop()}`); // 置き場のパスには、記号を使わない
      expect((await sharp((await files.get(item.paths[name]))!).metadata()).format).toBe('webp');
    }
    // 候補の絵は、もう置き場に残さない
    expect([...files.files.keys()].filter((k) => k.startsWith('users/u1/jobs/'))).toEqual([]);
    expect(imageCalls).toBe(1);
    expect(store.usage.get(new Date(clock).toISOString().slice(0, 10))).toBe(1);
    // もう一度呼んでも、作り直さない
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(imageCalls).toBe(1);
    expect(await listItems(deps, 'u1')).toHaveLength(1);
  }, 60_000);
  it('セットは、パーツの数だけ服になり、同じ set が付く', async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', twoParts());
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const items = await listItems(deps, 'u1');
    expect(items.map((i) => i.item.category).sort()).toEqual(['アクセサリー', 'トップス']);
    for (const item of items) expect(item.set).toEqual({ id: `my:set-${jobId}`, name: 'うみのセット' });
    expect((await store.getJob('u1', jobId))!.candidates.map((c) => c.status)).toEqual(['kept', 'kept']);
  }, 60_000);
  it('できなかった品目は、failed → 払い戻し → refunded: true。服はできない', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    failImages = true;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.done).toBe(true);
    expect(job.tickets).toBe(0);
    expect(job.candidates[0]).toMatchObject({ status: 'failed', refunded: true });
    expect(job.candidates[0].notes.join('')).toMatch(/チケットは戻しました/);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(await listItems(deps, 'u1')).toEqual([]);
  }, 60_000);
  it('failed と書いたあと、払い戻しの前に止まっても、次の呼び出しが戻す（1 回だけ）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    failImages = true;
    const real = store.refundOnce.bind(store);
    let broken = true;
    store.refundOnce = async (...args) => {
      if (broken) {
        broken = false;
        throw new Error('crashed before the refund');
      }
      return real(...args);
    };
    await expect(runJob(deps, 'u1', jobId)).rejects.toThrow('crashed'); // 列が、間をあけて呼び直す
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'failed', refunded: false });
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect((await candidateOf('u1', jobId)).refunded).toBe(true);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    await runJob(deps, 'u1', jobId);
    await settleRefunds(deps, 'u1', jobId);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(refunds()).toHaveLength(1);
  }, 60_000);
  it('前の版で払い戻しの済んだ failed（refunded の印なし）は、二重に戻さず、印だけ付ける', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await store.refundOnce('u1', `${jobId}:0`, 0, undefined, `refund:${jobId}:0`, clock);
    await setJob('u1', jobId, (job) => ({ ...job, done: true, tickets: 0, candidates: job.candidates.map((c) => ({ ...c, status: 'failed' as const })) }));
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    await settleRefunds(deps, 'u1', jobId);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect((await candidateOf('u1', jobId)).refunded).toBe(true);
  });
  it('3 回取りかかって止まった品目は、作らずに打ち切って、払い戻す', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 3 })) }));
    clock += 200_000;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.done).toBe(true);
    expect(job.candidates[0]).toMatchObject({ status: 'failed', refunded: true });
    expect(job.candidates[0].notes.join('')).toMatch(/途中で止まりました.*チケットは戻しました/);
    expect(imageCalls).toBe(0);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(refunds()).toHaveLength(1);
  }, 60_000);
  it('2 回止まった品目は、3 回目に取りかかる（上限の手前）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 2 })) }));
    clock += 200_000;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'kept', tries: 3, itemId: `my:${jobId}-0-3` });
  }, 60_000);
  it('その日の上限に達していたら、作らずに「できなかった」にして、チケットを戻す', async () => {
    await userWith('u1', 2);
    deps.limits = { perDay: 0, maxAttempts: 1 };
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', jobId);
    expect(imageCalls).toBe(0);
    expect((await candidateOf('u1', jobId)).notes.join('')).toMatch(/上限/);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
  }, 60_000);
  it('同時に 3 回呼んでも、絵は 1 回、服は 1 点', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    const results = await Promise.all([runJob(deps, 'u1', jobId), runJob(deps, 'u1', jobId), runJob(deps, 'u1', jobId)]);
    expect(results.filter((r) => r === 'done')).toHaveLength(1);
    expect(results.filter((r) => r === 'busy')).toHaveLength(2);
    expect(imageCalls).toBe(1);
    expect(await listItems(deps, 'u1')).toHaveLength(1);
  }, 60_000);
  it("ほかの呼び出しが進めていたら 'busy'（手を出さない）。1 点に長くかかっていても、合図で「動いている」と分かる", async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    let release = () => {};
    imageGate = new Promise((resolve) => (release = resolve));
    deps.heartbeatMs = 10;
    const first = runJob(deps, 'u1', jobId);
    while (imageCalls === 0) await wait(10);
    clock += 100_000;
    await wait(60); // この間に、合図が更新される
    clock += 100_000; // 始めてから 200 秒。合図が無ければ「止まっている」とみなされる長さ
    expect(await runJob(deps, 'u1', jobId)).toBe('busy');
    expect(imageCalls).toBe(1);
    release();
    expect(await first).toBe('done');
    expect((await candidateOf('u1', jobId)).status).toBe('kept');
    expect(imageCalls).toBe(1);
    // 終わったら、合図は止まる
    const beat = (await store.getJob('u1', jobId))!.heartbeat;
    clock += 5_000;
    await wait(40);
    expect((await store.getJob('u1', jobId))!.heartbeat).toBe(beat);
  }, 60_000);
  it('途中で止まっていた仕事（作成中のまま 3 分たった）は、呼び直すと続きを進める', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 1 })) }));
    clock += 60_000; // 1 分: まだ動いているかもしれない
    expect(await runJob(deps, 'u1', jobId)).toBe('busy');
    expect(imageCalls).toBe(0);
    clock += 180_000; // さらに 3 分: 止まっている
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(imageCalls).toBe(1);
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'kept', tries: 2, itemId: `my:${jobId}-0-2` });
  }, 60_000);
  it('同時に 3 回呼んで、失敗しても、チケットは 1 回しか戻らない', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    failImages = true;
    await Promise.all([runJob(deps, 'u1', jobId), runJob(deps, 'u1', jobId), runJob(deps, 'u1', jobId)]);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(refunds()).toHaveLength(1);
    expect((await store.getJob('u1', jobId))!.tickets).toBe(0);
  }, 60_000);
  it('追い越された古い処理が、あとから失敗しても、できた服を壊さない・チケットを戻さない', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    let release = () => {};
    imageGate = new Promise((resolve) => (release = resolve));
    deps.heartbeatMs = 3_600_000; // 合図が止まった古い処理
    const old = runJob(deps, 'u1', jobId);
    while (imageCalls === 0) await wait(10);
    clock += 200_000;
    imageGate = null;
    expect(await runJob(deps, 'u1', jobId)).toBe('done'); // 別の処理が引き継いで、作り終える
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'kept', itemId: `my:${jobId}-0-2` });
    failImages = true; // 古い処理は、このあと失敗する
    release();
    await old;
    const after = (await store.getJob('u1', jobId))!;
    expect(after.candidates[0]).toMatchObject({ status: 'kept', itemId: `my:${jobId}-0-2` });
    expect(after.tickets).toBe(1);
    expect((await listItems(deps, 'u1')).map((i) => i.id)).toEqual([`my:${jobId}-0-2`]);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  }, 60_000);
  it('追い越された古い処理が、あとからできあがっても、服は 1 点だけ（引き継いだほうの服）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    let release = () => {};
    imageGate = new Promise((resolve) => (release = resolve));
    deps.heartbeatMs = 3_600_000;
    const old = runJob(deps, 'u1', jobId);
    while (imageCalls === 0) await wait(10);
    clock += 200_000;
    imageGate = null;
    await runJob(deps, 'u1', jobId);
    release();
    await old;
    expect((await listItems(deps, 'u1')).map((i) => i.id)).toEqual([`my:${jobId}-0-2`]);
    expect([...files.files.keys()].filter((k) => k.includes(`my_${jobId}-0-1`))).toEqual([]);
  }, 60_000);
  it('服を保存している最中に追い越されたら、自分が保存した服を消す', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    const real = store.putItem.bind(store);
    store.putItem = async (uid, item) => {
      // 保存の直前に、ほかの呼び出しが引き継いだことにする
      await setJob(uid, jobId, (job) => ({ ...job, runner: 'someone-else' }));
      return real(uid, item);
    };
    expect(await runJob(deps, 'u1', jobId)).toBe('busy');
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect([...files.files.keys()].filter((k) => k.includes('/items/'))).toEqual([]);
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'working' });
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  }, 60_000);
  it("1 回の呼び出しで進めるのは、決めた時間まで。残りがあれば 'more'。呼び直すと続きを進める", async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', twoParts());
    deps.runBudgetMs = 0;
    expect(await runJob(deps, 'u1', jobId)).toBe('more');
    const half = (await store.getJob('u1', jobId))!;
    expect(half.candidates.map((c) => c.status)).toEqual(['kept', 'waiting']);
    expect(half.done).toBe(false);
    expect(await runJob(deps, 'u1', jobId)).toBe('done'); // すぐ呼び直しても、続きを進める（だれも作っていない）
    expect((await store.getJob('u1', jobId))!.candidates.map((c) => c.status)).toEqual(['kept', 'kept']);
    expect(imageCalls).toBe(2);
  }, 60_000);
  it('利用者ごとの 1 日の上限: 超えた分は作らずに「できなかった」にして、チケットを戻す。管理者には、かからない', async () => {
    await userWith('u1', 5);
    deps.limits = { perDay: 20, perUserDay: 1, maxAttempts: 1 };
    const { jobId } = await startJob(deps, 'u1', twoParts());
    await runJob(deps, 'u1', jobId);
    const job = (await store.getJob('u1', jobId))!;
    expect(job.candidates.map((c) => c.status)).toEqual(['kept', 'failed']);
    expect(job.candidates[1].notes.join('')).toMatch(/上限/);
    expect(imageCalls).toBe(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(4);
    // ほかの利用者は作れる
    await userWith('u2', 1);
    const other = await startJob(deps, 'u2', oneTop());
    await runJob(deps, 'u2', other.jobId);
    expect((await candidateOf('u2', other.jobId)).status).toBe('kept');
    // 管理者
    const boss = await signIn(deps, 'u3');
    deps.adminCodes = [boss.userCode];
    const a = await startJob(deps, 'u3', twoParts());
    await runJob(deps, 'u3', a.jobId);
    expect((await store.getJob('u3', a.jobId))!.candidates.map((c) => c.status)).toEqual(['kept', 'kept']);
  }, 60_000);
  it('管理者として始めた仕事は、途中で管理者でなくなっても、チケットを戻さない（引いていないので）', async () => {
    const boss = await signIn(deps, 'u1');
    deps.adminCodes = [boss.userCode];
    const { jobId } = await startJob(deps, 'u1', oneTop());
    deps.adminCodes = [];
    failImages = true;
    await runJob(deps, 'u1', jobId);
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'failed', refunded: true });
    expect((await signIn(deps, 'u1')).tickets).toBe(0);
  }, 60_000);
  it('ほかの利用者の仕事は進められない', async () => {
    await userWith('u1', 2);
    await signIn(deps, 'u2');
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect(code(await runJob(deps, 'u2', jobId).catch((e) => e))).toBe('refused');
    expect(imageCalls).toBe(0);
  });
  it('検品の注意は、服に残る', async () => {
    await userWith('u1', 2);
    deps.limits = { perDay: 20, maxAttempts: 1 };
    deps.ai = {
      image: fakeImage,
      text: {
        async json<T>(input: { system: string; prompt: string; schema: Record<string, unknown> }): Promise<T> {
          const props = (input.schema.properties ?? {}) as Record<string, unknown>;
          if ('ok' in props) return { ok: false, reason: 'そでが みじかい' } as T;
          return fakeText.json(input);
        },
      },
    };
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', jobId);
    const [item] = await listItems(deps, 'u1');
    expect(item.notes!.join(' ')).toMatch(/そでが みじかい/);
    expect((await candidateOf('u1', jobId)).notes).toEqual(item.notes);
  }, 60_000);
});

describe('財布（配った分と、買った分）', () => {
  const lot = (id: string, left: number, expiresAt: number) => ({ id, count: 3, left, boughtAt: 1, expiresAt });
  const putWallet = (uid: string, free: number, lots: ReturnType<typeof lot>[]) => {
    const user = store.users.get(uid)!;
    const n = free + lots.reduce((sum, l) => sum + l.left, 0);
    Object.assign(user, { free, lots, tickets: n, ticketsWritten: n });
  };
  it('signIn の返事に、free と lots（期限内で残りがあるものだけ、期限の早い順）が入り、tickets は使える枚数', async () => {
    await userWith('u1', 0);
    putWallet('u1', 1, [lot('b', 2, clock + 2000), lot('old', 3, clock - 1), lot('a', 1, clock + 1000), lot('empty', 0, clock + 500)]);
    expect(await signIn(deps, 'u1')).toMatchObject({
      tickets: 4,
      free: 1,
      lots: [
        { count: 3, left: 1, expiresAt: clock + 1000 },
        { count: 3, left: 2, expiresAt: clock + 2000 },
      ],
    });
  });
  it('古い形の利用者は、全部が配った分', async () => {
    await userWith('u1', 0);
    store.users.get('u1')!.tickets = 3;
    expect(await signIn(deps, 'u1')).toMatchObject({ tickets: 3, free: 3, lots: [] });
  });
  it('買った分から先に引き、品目が失敗したら、その lot に戻る', async () => {
    await userWith('u1', 1);
    putWallet('u1', 1, [lot('p1', 1, clock + 1000)]);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect((await store.getJob('u1', jobId))!.draws).toEqual([{ lot: 'p1', n: 1 }]);
    failImages = true;
    await runJob(deps, 'u1', jobId);
    expect(await store.getWallet('u1', clock)).toMatchObject({ free: 1, lots: [{ id: 'p1', left: 1 }] });
    expect(refunds()).toEqual([expect.objectContaining({ to: 'p1' })]);
  }, 60_000);
  it('取り引きのやり直しでも: 引くのも戻すのも 1 回（lot に戻る）', async () => {
    await userWith('u1', 0);
    putWallet('u1', 0, [lot('p1', 2, clock + 1000)]);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    const real = store.chargeAndCreateJob.bind(store);
    expect(await real('u1', (await store.getJob('u1', jobId))!, 1, `job:${jobId}`, clock)).toBe(1); // 2 回めの呼び出し
    expect(store.ledger.filter((l) => l.reason === `job:${jobId}`)).toHaveLength(1);
    const update = store.updateJob.bind(store);
    store.updateJob = async (uid, id, change) => {
      await update(uid, id, change);
      return update(uid, id, change);
    };
    failImages = true;
    await runJob(deps, 'u1', jobId);
    expect(await store.getWallet('u1', clock)).toMatchObject({ free: 0, lots: [{ id: 'p1', left: 2 }] });
    expect(refunds()).toHaveLength(1);
  }, 60_000);
});

describe('取り引きのやり直し・途中の失敗（服と払い戻しの、どちらか 1 つで終わる）', () => {
  // Firestore は、確定の返事が届かなかったとき（時間切れなど）、取り引きの中身をもう一度呼ぶ。そのとき、前の回は確定していることがある。
  // そのまね: どの書き換えも、確定したあとに、もう一度呼ぶ
  function replayTransactions() {
    const real = store.updateJob.bind(store);
    store.updateJob = async (uid, jobId, change) => {
      await real(uid, jobId, change);
      return real(uid, jobId, change);
    };
  }
  it('確定したあとに、もう一度呼ばれても、できた服は消えない（服 1 点・絵 1 回・チケット 1 枚）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    replayTransactions();
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'kept', itemId: `my:${jobId}-0-1`, tries: 1 });
    expect((await listItems(deps, 'u1')).map((i) => i.id)).toEqual([`my:${jobId}-0-1`]);
    expect(imageCalls).toBe(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    expect(refunds()).toEqual([]);
  }, 60_000);
  it('セットでも: どの品目も 1 回ずつ作り、全部が服になる', async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', twoParts());
    replayTransactions();
    enqueued.length = 0;
    await workJob(deps, 'u1', jobId);
    const job = (await store.getJob('u1', jobId))!;
    expect(job.done).toBe(true);
    expect(job.candidates.map((c) => [c.status, c.tries])).toEqual([['kept', 1], ['kept', 1]]);
    expect(await listItems(deps, 'u1')).toHaveLength(2);
    expect(imageCalls).toBe(2);
    expect(enqueued).toEqual([]);
  }, 60_000);
  it('できなかったときも: 払い戻しは 1 回', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    replayTransactions();
    failImages = true;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'failed', refunded: true });
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(refunds()).toHaveLength(1);
  }, 60_000);
  it('止まった仕事の入れ直しも: 列に入れるのは 1 回', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    clock += QUEUE_WAIT_MS + 1000;
    enqueued.length = 0;
    replayTransactions();
    await tendJob(deps, 'u1', (await store.getJob('u1', jobId))!);
    expect(enqueued).toEqual([['u1', jobId, undefined]]);
  });
  it('服を保存したあと、結果を書く所で失敗したら、保存した服は残さない。やり直しで、服は 1 点だけになる', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    const realPut = store.putItem.bind(store);
    const realUpdate = store.updateJob.bind(store);
    let failNext = false;
    let first = true;
    store.putItem = async (uid, item) => {
      await realPut(uid, item);
      // 1 回目だけ: このすぐあとの「結果を書く」が、失敗する
      if (first) failNext = true;
      first = false;
    };
    store.updateJob = async (uid, id, change) => {
      if (failNext) {
        failNext = false;
        throw new Error('store is down');
      }
      return realUpdate(uid, id, change);
    };
    await expect(runJob(deps, 'u1', jobId)).rejects.toThrow('store is down'); // 列が、間をあけて呼び直す
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect([...files.files.keys()].filter((k) => k.includes('/items/'))).toEqual([]);
    clock += 200_000; // 受け持ちの合図がとぎれたあと
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect((await listItems(deps, 'u1')).map((i) => i.id)).toEqual([`my:${jobId}-0-2`]);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    expect(refunds()).toEqual([]);
  }, 60_000);
  it('前の回が、服を保存したまま止まっていたら（落ちた、など）、取りかかり直すときに、その服を片付ける', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    // 1 回目: 服を保存した直後に落ちた、という状態を作る
    await store.putItem('u1', { id: `my:${jobId}-0-1`, dollId, item: { id: `my:${jobId}-0-1`, name: 'のこりもの', category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' }, paths: {}, createdAt: clock });
    await files.put(`users/u1/items/my_${jobId}-0-1/a.webp`, Buffer.from('x'), 'image/webp');
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, runner: 'dead', candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 1 })) }));
    clock += 200_000;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect((await listItems(deps, 'u1')).map((i) => i.id)).toEqual([`my:${jobId}-0-2`]);
    expect([...files.files.keys()].filter((k) => k.includes(`my_${jobId}-0-1`))).toEqual([]);
  }, 60_000);
  it('できなかった品目でも、前の回が残した服は片付ける（服と払い戻しの両方にならない）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await store.putItem('u1', { id: `my:${jobId}-0-1`, dollId, item: { id: `my:${jobId}-0-1`, name: 'のこりもの', category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' }, paths: {}, createdAt: clock });
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, runner: 'dead', candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 3 })) }));
    clock += 200_000;
    expect(await runJob(deps, 'u1', jobId)).toBe('done'); // 3 回止まったので、打ち切り
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'failed', refunded: true });
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
  }, 60_000);
  it('「作る」が、確定したあとにもう一度呼ばれても、チケットは 1 回しか引かない（仕事も 1 つ）', async () => {
    await userWith('u1', 2);
    const real = store.chargeAndCreateJob.bind(store);
    store.chargeAndCreateJob = async (uid, job, cost, reason, now) => {
      await real(uid, job, cost, reason, now);
      return real(uid, job, cost, reason, now);
    };
    const { jobId, cost } = await startJob(deps, 'u1', oneTop());
    expect(cost).toBe(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    expect(await store.listJobs('u1')).toHaveLength(1);
    expect(store.ledger.filter((l) => l.reason === `job:${jobId}`)).toHaveLength(1);
  });
});

describe('前の版の「できた」候補', () => {
  // 前の版は、できた絵を置き場に入れ、「使う」を待っていた。その絵から、服にする
  async function legacyDone(withPicture: boolean): Promise<string> {
    await userWith('u1', 5);
    const made = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', made.jobId);
    const [item] = await listItems(deps, 'u1');
    // できた服の絵を、作業用のキャンバスに置き直す（前の版の「保存用の絵」と同じ形）
    const { canvasW, canvasH, box } = item.item.image;
    const cut = await sharp((await files.get(item.paths[item.item.image.file]))!).resize(box.w, box.h, { fit: 'fill' }).png().toBuffer();
    const png = await sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: cut, left: box.x, top: box.y }]).png().toBuffer();
    await deleteItem(deps, 'u1', item.id);
    const jobId = 'old1';
    const path = `users/u1/jobs/${jobId}/0-png.png`;
    if (withPicture) await files.put(path, png, 'image/png');
    await store.createJob('u1', {
      id: jobId,
      dollId,
      theme: 'うみ',
      styleId: 'anime',
      done: true,
      tickets: 1,
      createdAt: clock,
      heartbeat: clock,
      candidates: [{ index: 0, name: 'むかしのふく', categoryId: 'トップス', description: 'A red top.', colors: [], status: 'done', notes: [], preview: { path: `users/u1/jobs/${jobId}/0-preview.png`, canvasW, canvasH, box }, layers: { png: path } }],
    });
    return jobId;
  }
  it('絵が残っていれば、自分の服になる（服の ID は、前の版と同じ形）', async () => {
    const jobId = await legacyDone(true);
    const before = imageCalls;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(imageCalls).toBe(before);
    const job = (await store.getJob('u1', jobId))!;
    expect(job.v).toBe(2);
    expect(job.candidates[0]).toMatchObject({ status: 'kept', itemId: `my:${jobId}-0` });
    const [item] = await listItems(deps, 'u1');
    expect(item).toMatchObject({ id: `my:${jobId}-0` });
    expect(item.item.name).toBe('むかしのふく');
    expect([...files.files.keys()].filter((k) => k.startsWith(`users/u1/jobs/${jobId}/`))).toEqual([]);
  }, 60_000);
  it('絵が無くなっていれば、できなかった扱い（チケットは、前の版で使った扱いのまま。戻さない）', async () => {
    const jobId = await legacyDone(false);
    const tickets = (await signIn(deps, 'u1')).tickets;
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    expect(await candidateOf('u1', jobId)).toMatchObject({ status: 'failed', refunded: true });
    expect((await signIn(deps, 'u1')).tickets).toBe(tickets);
    expect(await listItems(deps, 'u1')).toEqual([]);
  }, 60_000);
});

describe('列の関数の中身（workJob）', () => {
  it('終わったら、列に入れ直さない', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    enqueued.length = 0;
    await workJob(deps, 'u1', jobId);
    expect(enqueued).toEqual([]);
    expect((await store.getJob('u1', jobId))!.done).toBe(true);
  }, 60_000);
  it('ほかの呼び出しが進めていたら、60 秒あとに呼ばれるよう、列に入れ直す', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, runner: 'other', candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 1 })) }));
    enqueued.length = 0;
    await workJob(deps, 'u1', jobId);
    expect(enqueued).toEqual([['u1', jobId, 60]]);
    expect(imageCalls).toBe(0);
  });
  it('持ち時間切れで残りがあれば、すぐ列に入れ直す', async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', twoParts());
    enqueued.length = 0;
    deps.runBudgetMs = 0;
    await workJob(deps, 'u1', jobId);
    expect(enqueued).toEqual([['u1', jobId, 0]]);
  }, 60_000);
});

describe('自分の服を消す', () => {
  it('一覧からも置き場からも消える。ほかの利用者の服は、見えない・消せない', async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', jobId);
    const [item] = await listItems(deps, 'u1');
    await signIn(deps, 'u2');
    expect(await listItems(deps, 'u2')).toEqual([]);
    await deleteItem(deps, 'u2', item.id); // 何も起きない
    expect(await listItems(deps, 'u1')).toHaveLength(1);
    await deleteItem(deps, 'u1', item.id);
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect([...files.files.keys()].some((k) => k.includes('/items/'))).toBe(false);
  }, 60_000);
});

describe('止まった仕事の手当て（tendJob）', () => {
  const jobOf = async (uid: string, jobId: string) => (await store.getJob(uid, jobId))!;
  it('列に入れてあるはずの仕事（まだ始まっていないだけかもしれない）は、5 分たってから、念のため入れ直す', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    enqueued.length = 0;
    expect([REQUEUE_MS, QUEUE_WAIT_MS]).toEqual([30_000, 300_000]);
    // 列がこみあっていて、まだ呼ばれていないだけ、のことがある。何度も聞かれても、列に同じ仕事を積み上げない
    for (let i = 0; i < 20; i++) {
      clock += 14_000;
      await tendJob(deps, 'u1', await jobOf('u1', jobId));
    }
    expect(enqueued).toEqual([]);
    clock += 30_000; // 始めてから 5 分をこえた
    const tended = await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toEqual([['u1', jobId, undefined]]);
    expect(tended.queuedAt).toBe(clock);
    clock += 60_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toHaveLength(1);
  });
  it('進んでいる最中の仕事・終わった仕事は、入れ直さない', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    clock += QUEUE_WAIT_MS + 1000;
    await setJob('u1', jobId, (job) => ({ ...job, heartbeat: clock, runner: 'r', candidates: job.candidates.map((c) => ({ ...c, status: 'working' as const, tries: 1 })) }));
    enqueued.length = 0;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toEqual([]);
    // 合図がとぎれたら（150 秒より古い）、止まっている
    clock += 151_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toHaveLength(1);
    await setJob('u1', jobId, (job) => ({ ...job, done: true, candidates: job.candidates.map((c) => ({ ...c, status: 'kept' as const })) }));
    clock += QUEUE_WAIT_MS + 1000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toHaveLength(1);
  });
  it('列に入れられなかったと分かっている仕事は、30 秒おきに入れ直す（「作る」のとき・入れ直しのとき、どちらの失敗でも）', async () => {
    await userWith('u1', 2);
    enqueueFails = true;
    const { jobId } = await startJob(deps, 'u1', oneTop());
    expect((await jobOf('u1', jobId)).queueFailed).toBe(true);
    clock += 10_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId)); // まだ 30 秒たっていない
    clock += 21_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId)); // 入れ直そうとして、また失敗（落ちない）
    expect((await jobOf('u1', jobId)).queueFailed).toBe(true);
    enqueueFails = false;
    enqueued.length = 0;
    clock += 10_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toEqual([]);
    clock += 21_000;
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(enqueued).toEqual([['u1', jobId, undefined]]);
    expect((await jobOf('u1', jobId)).queueFailed).toBeUndefined();
  });
  it('24 時間たった仕事は、残りを failed にして払い戻し、終わりにする（できた服は、そのまま）', async () => {
    await userWith('u1', 5);
    const { jobId } = await startJob(deps, 'u1', twoParts());
    deps.runBudgetMs = 0;
    expect(await runJob(deps, 'u1', jobId)).toBe('more');
    expect((await signIn(deps, 'u1')).tickets).toBe(3);
    clock += EXPIRE_MS - 1000;
    expect((await tendJob(deps, 'u1', await jobOf('u1', jobId))).done).toBe(false);
    clock += 2000;
    enqueued.length = 0;
    const job = await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(job.done).toBe(true);
    expect(job.runner).toBeUndefined();
    expect(job.tickets).toBe(1);
    expect(job.candidates.map((c) => c.status)).toEqual(['kept', 'failed']);
    expect(job.candidates[1]).toMatchObject({ refunded: true, notes: ['時間内に作れませんでした。チケットは戻しました'] });
    expect((await signIn(deps, 'u1')).tickets).toBe(4);
    expect(await listItems(deps, 'u1')).toHaveLength(1);
    expect(enqueued).toEqual([]); // 終わったので、もう列には入れない
    // もう一度手当てしても、二重に戻さない
    await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect((await signIn(deps, 'u1')).tickets).toBe(4);
  }, 60_000);
  it('打ち切ったあとに、古い呼び出しができあがっても、服は残らない（払い戻しと服の両方は起きない）', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    let release = () => {};
    imageGate = new Promise((resolve) => (release = resolve));
    deps.heartbeatMs = 3_600_000;
    const old = runJob(deps, 'u1', jobId);
    while (imageCalls === 0) await wait(10);
    clock += EXPIRE_MS + 1;
    const job = await tendJob(deps, 'u1', await jobOf('u1', jobId));
    expect(job.candidates[0]).toMatchObject({ status: 'failed', refunded: true });
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    release();
    expect(await old).toBe('busy');
    expect(await listItems(deps, 'u1')).toEqual([]);
    expect([...files.files.keys()].filter((k) => k.includes('/items/'))).toEqual([]);
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(refunds()).toHaveLength(1);
  }, 60_000);
});

describe('見回り（sweep）', () => {
  it('終わっていない仕事だけを手当てする（どの利用者の分も）', async () => {
    await userWith('u1', 2);
    await userWith('u2', 2);
    const a = await startJob(deps, 'u1', oneTop());
    const b = await startJob(deps, 'u2', oneTop());
    await setJob('u2', b.jobId, (job) => ({ ...job, done: true, candidates: job.candidates.map((c) => ({ ...c, status: 'kept' as const })) }));
    clock += QUEUE_WAIT_MS + 1000;
    enqueued.length = 0;
    expect(await sweep(deps)).toBe(1);
    expect(enqueued).toEqual([['u1', a.jobId, undefined]]);
  });
});

describe('見ていない仕事（openJobs・ackJob）', () => {
  it('見た仕事は出ない。終わっていない仕事は、見た印を付けられない（出続ける）', async () => {
    await userWith('u1', 5);
    const first = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', first.jobId);
    clock += 1000;
    const second = await startJob(deps, 'u1', oneTop());
    expect((await openJobs(deps, 'u1')).map((j) => j.id)).toEqual([second.jobId, first.jobId]);
    await ackJob(deps, 'u1', second.jobId); // まだ終わっていない
    await ackJob(deps, 'u1', first.jobId);
    expect((await openJobs(deps, 'u1')).map((j) => j.id)).toEqual([second.jobId]);
    expect((await store.getJob('u1', second.jobId))!.seen).toBeUndefined();
    // ほかの利用者には見えない・付けられない
    await signIn(deps, 'u2');
    expect(await openJobs(deps, 'u2')).toEqual([]);
    expect(code(await ackJob(deps, 'u2', first.jobId).catch((e) => e))).toBe('refused');
  }, 60_000);
  it('聞かれたとき、止まっている仕事は列に入れ直す', async () => {
    await userWith('u1', 2);
    const { jobId } = await startJob(deps, 'u1', oneTop());
    clock += QUEUE_WAIT_MS + 1000;
    enqueued.length = 0;
    await openJobs(deps, 'u1');
    expect(enqueued).toEqual([['u1', jobId, undefined]]);
  });
  it('前の版の、全部決まった仕事（v なし）は出ない。「できた」の残っている仕事は出て、列に入る', async () => {
    await userWith('u1', 2);
    const old = (status: 'kept' | 'done', id: string): JobDoc => ({
      id,
      dollId,
      theme: 'うみ',
      styleId: 'anime',
      done: true,
      tickets: 1,
      createdAt: clock - 100_000,
      heartbeat: clock - 100_000,
      candidates: [{ index: 0, name: 'ふく', categoryId: 'トップス', description: 'A top.', colors: [], status, notes: [] }],
    });
    await store.createJob('u1', old('kept', 'decided'));
    await store.createJob('u1', old('done', 'pending'));
    expect((await openJobs(deps, 'u1')).map((j) => j.id)).toEqual(['pending']);
    expect(enqueued).toEqual([['u1', 'pending', undefined]]);
  });
});

describe('自分の服を直す', () => {
  const put = (uid: string, id: string, createdAt: number) =>
    store.putItem(uid, {
      id,
      dollId,
      item: { id, name: 'もとのなまえ', category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' },
      paths: {},
      createdAt,
      hue: 0,
      order: createdAt,
      updatedAt: createdAt,
    });
  it('カテゴリを変える: 同じドールのカテゴリへ。セットの印は外れ、並びは先頭に。かお・くつへ移すと、隠す所が付き、ほかへ移すと外れる', async () => {
    await put('u1', 'my:a', 100);
    await store.updateItem('u1', 'my:a', (item) => ({ ...item, set: { id: 's', name: 'セット' } }));
    clock += 5;
    // かお: ドールの頭を隠す
    const face = await updateItem(deps, 'u1', 'my:a', { category: 'かお' });
    expect(face.item.category).toBe('かお');
    expect(face.set).toBeUndefined();
    expect(face.order).toBe(clock);
    expect(face.updatedAt).toBe(clock);
    const headFile = face.item.hide!.file;
    expect(face.item.hideWhole).toBe(true);
    const canvasH = face.item.hide!.canvasH;
    expect(face.item.hide!.box.y + face.item.hide!.box.h).toBeLessThan(canvasH * 0.3); // 首から上だけ
    expect(files.files.has(face.paths[headFile])).toBe(true);
    // かお → かお: 何も変えない
    const before = face.updatedAt;
    clock += 5;
    expect((await updateItem(deps, 'u1', 'my:a', { category: 'かお' })).updatedAt).toBe(before);
    // くつ: 足の先を隠す（頭の隠す所は、名前ごと外れる）
    const shoes = await updateItem(deps, 'u1', 'my:a', { category: 'くつ' });
    expect(shoes.item.hide!.box.y).toBeGreaterThan(canvasH * 0.7);
    expect(shoes.paths[headFile]).toBeUndefined();
    expect(files.files.has(shoes.paths[shoes.item.hide!.file])).toBe(true);
    // ソックス・トップス: 隠さない
    const top = await updateItem(deps, 'u1', 'my:a', { category: 'トップス' });
    expect(top.item.hide).toBeUndefined();
    expect(top.item.hideWhole).toBeUndefined();
    expect(Object.keys(top.paths)).toEqual([]);
  });
  it('カテゴリを変える: もとから付いていた隠す所も、入れ替えないカテゴリへ移すと外れる。名前も一緒に変えられる', async () => {
    await put('u1', 'my:a', 100);
    const hide = { file: 'files/h.webp', canvasW: 500, canvasH: 1000, box: { x: 1, y: 2, w: 3, h: 4 } };
    await store.updateItem('u1', 'my:a', (item) => ({ ...item, item: { ...item.item, category: 'くつ', hide }, paths: { 'files/h.webp': 'users/u1/items/my_a/h.webp' } }));
    const socks = await updateItem(deps, 'u1', 'my:a', { category: 'ソックス', name: 'べつ' });
    expect(socks.item).toMatchObject({ category: 'ソックス', name: 'べつ' });
    expect(socks.item.hide).toBeUndefined();
    expect(socks.paths).toEqual({});
  });
  it('カテゴリを変える: 無いカテゴリ・背景・写真・ほかの人の服は断る', async () => {
    await put('u1', 'my:a', 100);
    expect(code(await updateItem(deps, 'u1', 'my:a', { category: 'ないもの' }).catch((e) => e))).toBe('refused');
    expect(code(await updateItem(deps, 'u1', 'my:a', { category: '__background' }).catch((e) => e))).toBe('refused');
    expect(code(await updateItem(deps, 'u2', 'my:a', { category: 'かお' }).catch((e) => e))).toBe('refused');
    await store.updateItem('u1', 'my:a', (item) => ({ ...item, item: { ...item.item, category: '__background' } }));
    expect(code(await updateItem(deps, 'u1', 'my:a', { category: 'かお' }).catch((e) => e))).toBe('refused');
    expect((await store.getItem('u1', 'my:a'))!.item.category).toBe('__background');
  });
  describe('べつのドールへ移す（v0.76.0）', () => {
    // 2 体め（形の違うドール: 横を縮めた、細いもの）
    const otherDoll = async (name = 'べつ') => {
      const content = new ContentStore(dir);
      const data = await sharp(await dollPng()).resize(300, 1000, { fit: 'fill' }).extend({ left: 100, right: 100, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      return content.addDoll({ name, data });
    };
    it('ドールが変わる。セットの印は外れ、並びは先頭に。色・名前・はじめの位置は、そのまま。もとの隠す所は外れる', async () => {
      const other = await otherDoll();
      await put('u1', 'my:a', 100);
      const hide = { file: 'files/h.webp', canvasW: 500, canvasH: 1000, box: { x: 1, y: 2, w: 3, h: 4 } };
      await store.updateItem('u1', 'my:a', (item) => ({ ...item, set: { id: 's', name: 'セット' }, hue: 30, fit: { x: 5, y: 6, scale: 1.2, rotation: 0 }, item: { ...item.item, hide }, paths: { 'files/h.webp': 'users/u1/items/my_a/h.webp' } }));
      clock += 5;
      const moved = await updateItem(deps, 'u1', 'my:a', { dollId: other.id });
      expect(moved).toMatchObject({ dollId: other.id, hue: 30, fit: { x: 5, y: 6, scale: 1.2, rotation: 0 }, order: clock, updatedAt: clock, item: { name: 'もとのなまえ', category: 'トップス' } });
      expect(moved.set).toBeUndefined();
      expect(moved.item.hide).toBeUndefined();
      expect(moved.paths).toEqual({});
      // 同じドールへ: 何も変えない
      clock += 5;
      expect((await updateItem(deps, 'u1', 'my:a', { dollId: other.id })).updatedAt).toBe(clock - 5);
    });
    it('くつ・かおは、隠す所を、移した先のドールの型紙から作り直す（動かしても隠したままの印つき）', async () => {
      const other = await otherDoll();
      await put('u1', 'my:a', 100);
      const here = await updateItem(deps, 'u1', 'my:a', { category: 'くつ' });
      const moved = await updateItem(deps, 'u1', 'my:a', { dollId: other.id });
      expect(moved.item.hideWhole).toBe(true);
      // 移した先のドールは、細い: 隠す所（足）も、細い
      expect(moved.item.hide!.box.w).toBeLessThan(here.item.hide!.box.w * 0.8);
      expect(files.files.has(moved.paths[moved.item.hide!.file])).toBe(true);
      expect(moved.paths[here.item.hide!.file]).toBeUndefined();
      expect(Object.keys(moved.paths)).toEqual([moved.item.hide!.file]);
    });
    it('無いドール・その しゅるいの無いドール・背景・写真・ほかの人の服は断る（何も変えない）', async () => {
      const other = await otherDoll();
      await new ContentStore(dir).deleteCategory(other.id, 'トップス');
      await put('u1', 'my:a', 100);
      expect(code(await updateItem(deps, 'u1', 'my:a', { dollId: 'ないドール' }).catch((e) => e))).toBe('refused');
      expect(code(await updateItem(deps, 'u1', 'my:a', { dollId: other.id }).catch((e) => e))).toBe('refused');
      expect(code(await updateItem(deps, 'u2', 'my:a', { dollId: other.id }).catch((e) => e))).toBe('refused');
      expect(await store.getItem('u1', 'my:a')).toMatchObject({ dollId, updatedAt: 100 });
      for (const category of ['__background', '__pose']) {
        await store.updateItem('u1', 'my:a', (item) => ({ ...item, item: { ...item.item, category } }));
        expect(code(await updateItem(deps, 'u1', 'my:a', { dollId: other.id }).catch((e) => e))).toBe('refused');
      }
      expect((await store.getItem('u1', 'my:a'))!.dollId).toBe(dollId);
    });
  });
  it('名前は 20 文字まで（空なら変えない）。色は -180〜180 の整数に収める。変えたら updatedAt が進む', async () => {
    await put('u1', 'my:a', 100);
    clock += 5;
    const renamed = await updateItem(deps, 'u1', 'my:a', { name: `  ${'あ'.repeat(30)}  ` });
    expect(renamed.item.name).toBe('あ'.repeat(20));
    expect(renamed.updatedAt).toBe(clock);
    expect((await updateItem(deps, 'u1', 'my:a', { name: '   ' })).item.name).toBe('あ'.repeat(20));
    expect((await updateItem(deps, 'u1', 'my:a', { hue: 45.6 })).hue).toBe(46);
    expect((await updateItem(deps, 'u1', 'my:a', { hue: 999 })).hue).toBe(180);
    expect((await updateItem(deps, 'u1', 'my:a', { hue: -999 })).hue).toBe(-180);
    expect((await updateItem(deps, 'u1', 'my:a', { hue: Number.NaN })).hue).toBe(-180);
    // 何も変わらなければ、updatedAt は進まない
    const before = (await store.getItem('u1', 'my:a'))!.updatedAt;
    clock += 5;
    expect((await updateItem(deps, 'u1', 'my:a', { hue: -180 })).updatedAt).toBe(before);
  });
  it('はじめの位置: 覚える・範囲に収める・null（またはもとの位置）で消す。変わらなければ updatedAt は進まない', async () => {
    await put('u1', 'my:a', 100);
    clock += 5;
    const fitted = await updateItem(deps, 'u1', 'my:a', { fit: { x: 12.345, y: -2000, scale: 9, rotation: 30 } });
    expect(fitted.fit).toEqual({ x: 12.35, y: -1024, scale: 2.5, rotation: 30 });
    expect(fitted.updatedAt).toBe(clock);
    const before = fitted.updatedAt;
    clock += 5;
    expect((await updateItem(deps, 'u1', 'my:a', { fit: { x: 12.35, y: -1024, scale: 2.5, rotation: 30 } })).updatedAt).toBe(before);
    expect((await updateItem(deps, 'u1', 'my:a', { fit: null })).fit).toBeUndefined();
    await updateItem(deps, 'u1', 'my:a', { fit: { x: 1, y: 1, scale: 1, rotation: 0 } });
    expect((await updateItem(deps, 'u1', 'my:a', { fit: { x: 0, y: 0, scale: 1, rotation: 0 } })).fit).toBeUndefined();
    // 名前だけ変えても、はじめの位置は残る
    await updateItem(deps, 'u1', 'my:a', { fit: { x: 5, y: 6, scale: 1.2, rotation: -10 } });
    expect((await updateItem(deps, 'u1', 'my:a', { name: 'べつ' })).fit).toEqual({ x: 5, y: 6, scale: 1.2, rotation: -10 });
  });
  it('ほかの利用者の服・無い服は refused', async () => {
    await put('u1', 'my:a', 100);
    expect(code(await updateItem(deps, 'u2', 'my:a', { name: 'x' }).catch((e) => e))).toBe('refused');
    expect(code(await updateItem(deps, 'u1', 'my:none', { hue: 1 }).catch((e) => e))).toBe('refused');
    expect((await store.getItem('u1', 'my:a'))!.item.name).toBe('もとのなまえ');
  });
  it('並び順: 先頭ほど order が大きい。あとから作った服は、その前に来る', async () => {
    await put('u1', 'my:a', 100);
    await put('u1', 'my:b', 200);
    await put('u1', 'my:c', 300);
    clock += 10;
    const ordered = await orderItems(deps, 'u1', ['my:a', 'my:c', 'my:b']);
    expect(ordered.map((i) => i.id)).toEqual(['my:a', 'my:c', 'my:b']);
    expect(ordered.map((i) => i.order)).toEqual([clock, clock - 1, clock - 2]);
    expect(ordered.every((i) => i.updatedAt === clock)).toBe(true);
    clock += 10;
    await put('u1', 'my:d', clock);
    const sorted = (await listItems(deps, 'u1')).sort((x, y) => (y.order ?? 0) - (x.order ?? 0)).map((i) => i.id);
    expect(sorted).toEqual(['my:d', 'my:a', 'my:c', 'my:b']);
  });
  it('並び順: 自分の服でない ID・同じ ID の重なり・空・多すぎは refused（何も変えない）', async () => {
    await put('u1', 'my:a', 100);
    await put('u1', 'my:b', 200);
    for (const ids of [['my:a', 'my:none'], ['my:a', 'my:a'], [], Array.from({ length: 501 }, (_, i) => `my:${i}`)]) {
      expect(code(await orderItems(deps, 'u1', ids).catch((e) => e))).toBe('refused');
    }
    expect((await store.getItem('u1', 'my:a'))!.order).toBe(100);
  });
});

describe('顔写真から顔を作る', () => {
  const photoJpeg = () => sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#d0a080' } }).jpeg().toBuffer();
  const face = (photo: Buffer | null, theme = '') => ({ dollId, theme, styleId: 'anime', target: { kind: 'category' as const, categoryId: 'かお' }, photo });
  // 企画・絵を作る AI に渡った画像の数と、指示文を控える
  let planImages: number[];
  let genImages: number[];
  let genPrompts: string[];
  beforeEach(() => {
    planImages = [];
    genImages = [];
    genPrompts = [];
    deps.ai = {
      text: {
        async json<T>(input: { prompt: string; images?: Buffer[]; schema: Record<string, unknown> }): Promise<T> {
          const props = (input.schema.properties ?? {}) as Record<string, unknown>;
          if ('ok' in props) return { ok: true, reason: 'よい' } as T;
          // テーマを測る呼び出し（v0.47.0）は、企画ではない。ここでは「測れなかった」にして、いままでどおりに企画させる
          if ('topics' in props) return {} as T;
          planImages.push(input.images?.length ?? 0);
          return { items: [{ category: 'かお', name: 'わたしのかお', description: 'Big round brown eyes and a small smile.', colors: ['#663300'] }] } as T;
        },
      },
      image: {
        async generate(input) {
          genImages.push(input.images.length);
          genPrompts.push(input.prompt);
          return fakeImage.generate(input);
        },
      },
    };
  });

  it('写真を小さな PNG にして預かり、企画と絵を作る AI に渡す。テーマは無くてもよい。終わったら写真を消す', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', face(await photoJpeg()));
    expect(planImages).toEqual([]); // 企画は、まだ
    const job = (await store.getJob('u1', jobId))!;
    expect(job.theme).toBe('写真の顔');
    expect(job.photo).toBe(`users/u1/jobs/${jobId}/photo.png`);
    const saved = (await files.get(job.photo!))!;
    const meta = await sharp(saved).metadata();
    expect(meta.format).toBe('png');
    expect(Math.max(meta.width!, meta.height!)).toBe(768);

    await runJob(deps, 'u1', jobId);
    expect(planImages).toEqual([1]);
    expect(genImages[0]).toBe(2);
    expect(genPrompts[0]).toMatch(/resemble the person in the photo/);
    expect((await store.getJob('u1', jobId))!.done).toBe(true);
    expect(await files.get(job.photo!)).toBeNull();
  });
  it('写真が無ければ、顔はいつもどおり（ドールの頭だけを渡す）', async () => {
    await userWith('u1', 1);
    const { jobId } = await startJob(deps, 'u1', face(null, 'にっこり'));
    expect((await store.getJob('u1', jobId))!.photo).toBeUndefined();
    await runJob(deps, 'u1', jobId);
    expect(planImages).toEqual([0]);
    expect(genImages[0]).toBe(1);
  });
  it('写真は顔のカテゴリ 1 点のときだけ。画像でない・大きすぎるものは断る。断ったときは、チケットを引かない', async () => {
    await userWith('u1', 3);
    const photo = await photoJpeg();
    expect(code(await startJob(deps, 'u1', { ...oneTop(), photo }).catch((e) => e))).toBe('refused');
    expect(code(await startJob(deps, 'u1', { dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set', categoryIds: ['かお', 'トップス'] }, photo }).catch((e) => e))).toBe('refused');
    expect(code(await startJob(deps, 'u1', face(Buffer.from('not an image'))).catch((e) => e))).toBe('refused');
    expect(code(await normalizePhoto(Buffer.alloc(4_000_001)).catch((e) => e))).toBe('refused');
    expect((await signIn(deps, 'u1')).tickets).toBe(3);
    expect(planImages).toEqual([]);
  });
});

describe('引き継ぎ（③-b）: 合い言葉で、匿名の利用者のチケットと服を、アカウントへ移す', () => {
  // 匿名の利用者 A の服（絵は、A の置き場にある）
  const ownItem = async (uid: string, id: string, createdAt: number, extra: Partial<ItemDoc> = {}): Promise<ItemDoc> => {
    const folder = `users/${uid}/items/${id.replace(/[^A-Za-z0-9_-]/g, '_')}/`;
    const doc: ItemDoc = {
      id,
      dollId,
      item: { id, name: `ふく${createdAt}`, category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' },
      paths: { 'files/a.webp': `${folder}a.webp`, 'files/t.webp': `${folder}t.webp` },
      createdAt,
      hue: 30,
      order: createdAt + 5,
      updatedAt: createdAt,
      ...extra,
    };
    await store.putItem(uid, doc);
    for (const path of Object.values(doc.paths)) await files.put(path, Buffer.from(path), 'image/webp');
    return doc;
  };
  const ids = async (uid: string) => (await listItems(deps, uid)).map((i) => i.id).sort();
  const tickets = async (uid: string) => (await store.getUser(uid))!.tickets;
  // A（匿名。チケット 3 枚・服 2 点）と、B（アカウント。チケット 5 枚・服 1 点）。A が合い言葉をもらう
  async function twoUsers(): Promise<{ word: string; mine: ItemDoc[] }> {
    await userWith('A', 3);
    await userWith('B', 5);
    const mine = [await ownItem('A', 'my:old1-0-1', 100), await ownItem('A', 'my:old2-0', 200)];
    await ownItem('B', 'my:b1-0-1', 300);
    return { word: await offerHandoff(deps, 'A'), mine };
  }

  it('offerHandoff: 同じ利用者には、使われるまで同じ合い言葉（乱数は deps.newWord）', async () => {
    await userWith('A', 0);
    const word = await offerHandoff(deps, 'A');
    expect(word).toBe('word1');
    expect(await offerHandoff(deps, 'A')).toBe(word);
    expect(await offerHandoff(deps, 'C')).toBe('word2'); // 初めての利用者でも、作ってから
  });

  it('adoptUser の答え: 知らない合い言葉 → unknown。ほかの人が使った → used。元が名前のある利用者 → refused（自分の合い言葉は、下のテスト）', async () => {
    const { word } = await twoUsers();
    expect(await adoptUser(deps, 'B', 'nope')).toEqual({ status: 'unknown', tickets: 0, items: 0 });
    await store.markUser('A', { named: true });
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'refused', tickets: 0, items: 0 });
    expect(await tickets('A')).toBe(3);
    expect(await ids('A')).toHaveLength(2);
    expect(await store.getUser('A')).not.toHaveProperty('movedTo');
    // 印を外して、B が使う → C が同じ合い言葉を出すと used
    store.users.get('A')!.named = undefined;
    expect((await adoptUser(deps, 'B', word)).status).toBe('done');
    await userWith('C', 0);
    expect(await adoptUser(deps, 'C', word)).toEqual({ status: 'used', tickets: 0, items: 0 });
    expect(await tickets('C')).toBe(0);
  });

  it('2 つのアカウントが、同じ合い言葉で同時に adoptUser → 1 つだけ done（全部を受け取る）、もう 1 つは used（何も受け取らない）', async () => {
    const { word } = await twoUsers();
    await userWith('C', 0);
    const [b, c] = await Promise.all([adoptUser(deps, 'B', word), adoptUser(deps, 'C', word)]);
    expect([b.status, c.status].sort()).toEqual(['done', 'used']);
    const [winner, loser] = b.status === 'done' ? ['B', 'C'] : ['C', 'B'];
    expect(b.status === 'done' ? b : c).toEqual({ status: 'done', tickets: 3, items: 2 });
    expect(b.status === 'done' ? c : b).toEqual({ status: 'used', tickets: 0, items: 0 });
    expect(await tickets('A')).toBe(0);
    expect(await ids('A')).toEqual([]);
    expect(await tickets('C')).toBe(winner === 'C' ? 3 : 0);
    expect(await ids(winner)).toEqual(expect.arrayContaining(['my:old1-0-1', 'my:old2-0']));
    expect(await ids(loser)).not.toContain('my:old1-0-1');
    expect(await store.getUser('A')).toMatchObject({ movedTo: winner });
    expect(await store.getUser(loser)).not.toHaveProperty('adopted');
  });

  it('押さえたあとで断る・何もしない（元が名前のある利用者・自分の合い言葉）: 合い言葉は押さえたまま。チケットと服は、元（本物のアカウント）に残る', async () => {
    const { word } = await twoUsers();
    await store.markUser('A', { named: true });
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'refused', tickets: 0, items: 0 });
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'refused', tickets: 0, items: 0 });
    expect(await store.getHandoff(word)).toMatchObject({ usedBy: 'B' });
    expect(await tickets('A')).toBe(3);
    expect(await ids('A')).toHaveLength(2);
    await userWith('C', 0);
    expect(await adoptUser(deps, 'C', word)).toEqual({ status: 'used', tickets: 0, items: 0 });
    // 自分の合い言葉（Google と結び付けたあとの 1 台め）: 何も移さない。ほかの人は、もう使えない
    const own = await offerHandoff(deps, 'C');
    expect(await adoptUser(deps, 'C', own)).toEqual({ status: 'done', tickets: 0, items: 0 });
    expect(await store.getUser('C')).not.toHaveProperty('movedTo');
    expect(await adoptUser(deps, 'B', own)).toEqual({ status: 'used', tickets: 0, items: 0 });
  });

  it('移す: チケットは足され、服は両方。ID・名前・色・並び順・作った時刻・絵のパスは、そのまま。印と覚えが残る', async () => {
    const { word, mine } = await twoUsers();
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'done', tickets: 3, items: 2 });
    expect(await tickets('A')).toBe(0);
    expect(await tickets('B')).toBe(8);
    expect(await ids('A')).toEqual([]);
    expect(await ids('B')).toEqual(['my:b1-0-1', 'my:old1-0-1', 'my:old2-0']);
    for (const doc of mine) expect(await store.getItem('B', doc.id)).toEqual(doc);
    expect(store.ledger.filter((l) => l.reason.startsWith('adopt:'))).toEqual([
      { uid: 'A', count: -3, reason: 'adopt:out:B', at: clock },
      { uid: 'B', count: 3, reason: 'adopt:in:A', at: clock },
    ]);
    expect(await store.getUser('A')).toMatchObject({ movedTo: 'B' });
    expect(await store.getUser('B')).toMatchObject({ adopted: ['A'] });
    expect(await store.getHandoff(word)).toMatchObject({ uid: 'A', usedBy: 'B' });
    // 絵は、動かさない（A の置き場のまま。B から取れる）
    for (const path of Object.values(mine[0].paths)) expect(await files.get(path)).not.toBeNull();
  });

  it('同じ合い言葉で、もう一度 adoptUser（返事が届かずに、アプリがもう一度呼んだ）→ 0・0。数は変わらない。残りがあれば、移る', async () => {
    const { word } = await twoUsers();
    await adoptUser(deps, 'B', word);
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'done', tickets: 0, items: 0 });
    expect(await tickets('B')).toBe(8);
    expect(await ids('B')).toHaveLength(3);
    // あとから A に入った分（作者が、古い利用者コードに配った）も、もう一度出せば移る
    await store.addTickets('A', 2, 'grant', clock);
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'done', tickets: 2, items: 0 });
    expect(await tickets('B')).toBe(10);
  });

  it('取り引きのやり直し: どの書き換えも、確定のあとにもう一度呼ばれる → チケットも服も、1 回ぶん', async () => {
    const { word } = await twoUsers();
    // 書き換えの操作を、どれも 2 回ずつ呼ぶ（Firestore が、確定の返事が届かなかった取り引きを、もう一度呼ぶのと同じ）
    for (const name of ['moveTickets', 'moveItem', 'markUser', 'addAdopted', 'offerHandoff', 'claimHandoff', 'updateJob', 'addTickets', 'refundOnce'] as const) {
      const real = (store[name] as (...args: unknown[]) => Promise<unknown>).bind(store);
      (store as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
        await real(...args);
        return real(...args);
      };
    }
    expect((await adoptUser(deps, 'B', word)).status).toBe('done');
    expect(await adoptUser(deps, 'B', word)).toMatchObject({ status: 'done' });
    expect(await tickets('A')).toBe(0);
    expect(await tickets('B')).toBe(8);
    expect(await ids('A')).toEqual([]);
    expect(await ids('B')).toEqual(['my:b1-0-1', 'my:old1-0-1', 'my:old2-0']);
    expect(store.ledger.filter((l) => l.reason.startsWith('adopt:'))).toHaveLength(2);
    expect((await store.getUser('B'))!.adopted).toEqual(['A']);
    // やり直しの中で、合い言葉がもう一度作られても、利用者の合い言葉は 1 つ
    expect(await offerHandoff(deps, 'A')).not.toBe(word);
  });

  it('元の利用者の仕事が、進んでいる途中: できた服は、まだ移さない。終わったら（workJob の終わり）移る。できなかった分の払い戻しも、移る', async () => {
    await userWith('A', 5);
    await userWith('B', 0);
    const { jobId } = await startJob(deps, 'A', twoParts());
    deps.runBudgetMs = 0;
    expect(await runJob(deps, 'A', jobId)).toBe('more'); // 1 点めは、もう服になった。2 点めは順番待ち
    const madeId = `my:${jobId}-0-1`;
    expect(await ids('A')).toEqual([madeId]);
    const word = await offerHandoff(deps, 'A');
    expect(await adoptUser(deps, 'B', word)).toEqual({ status: 'done', tickets: 3, items: 0 });
    expect(await ids('A')).toEqual([madeId]); // 進めている途中の仕事が、やり直しで消すことがあるので
    expect(await drain(deps, 'A', 'B')).toEqual({ tickets: 0, items: 0 });
    delete deps.runBudgetMs;
    failImages = true; // 2 点めは、できない → A に 1 枚戻る
    await workJob(deps, 'A', jobId);
    expect((await store.getJob('A', jobId))!.done).toBe(true);
    expect(await ids('A')).toEqual([]);
    expect(await ids('B')).toEqual([madeId]);
    expect(await tickets('A')).toBe(0);
    expect(await tickets('B')).toBe(4);
    expect(files.files.has((await store.getItem('B', madeId))!.paths[(await store.getItem('B', madeId))!.item.image.file])).toBe(true);
  }, 60_000);

  it('workJob が投げても、移す。移すのに失敗しても、仕事の結果は変えない', async () => {
    await userWith('A', 2);
    await userWith('B', 0);
    const { jobId } = await startJob(deps, 'A', oneTop());
    const word = await offerHandoff(deps, 'A');
    await adoptUser(deps, 'B', word);
    await store.addTickets('A', 1, 'grant', clock);
    // 仕事が見つからない（投げる）
    await expect(workJob(deps, 'A', 'none')).rejects.toThrow();
    expect(await tickets('B')).toBe(2);
    // 移す所が落ちても、仕事は終わる
    await store.addTickets('A', 1, 'grant', clock);
    const realMove = store.moveTickets.bind(store);
    store.moveTickets = async () => {
      throw new Error('store is down');
    };
    await workJob(deps, 'A', jobId);
    expect((await store.getJob('A', jobId))!.done).toBe(true);
    store.moveTickets = realMove;
    expect(await tickets('A')).toBe(1);
  }, 60_000);

  it('終わった仕事でも、仕事の「できた服」でない服（前の回の残り物）は、移さない。仕事の無い服は、移す', async () => {
    await userWith('A', 0);
    await userWith('B', 0);
    const done: JobDoc = { id: 'jd', dollId, theme: 'うみ', styleId: 'anime', done: true, tickets: 1, createdAt: 1, heartbeat: 1, v: 2, candidates: [{ index: 0, name: 'ふく', categoryId: 'トップス', description: '', colors: [], status: 'kept', notes: [], tries: 2, itemId: 'my:jd-0-2' }, { index: 1, name: 'ふく', categoryId: 'トップス', description: '', colors: [], status: 'failed', notes: [], tries: 1, refunded: true }] };
    await store.createJob('A', done);
    // 前の版の仕事（kept でも itemId が無い）
    await store.createJob('A', { ...done, id: 'legacy', v: undefined, candidates: [{ ...done.candidates[0], itemId: undefined }] });
    await ownItem('A', 'my:jd-0-1', 1); // 残り物（片付けられる前）
    await ownItem('A', 'my:jd-0-2', 2);
    await ownItem('A', 'my:jd-1-1', 3); // できなかった品目の残り物
    await ownItem('A', 'my:legacy-0', 4);
    await ownItem('A', 'my:gone-0-1', 5); // 仕事が見つからない
    const word = await offerHandoff(deps, 'A');
    expect(await adoptUser(deps, 'B', word)).toMatchObject({ items: 3 });
    expect(await ids('B')).toEqual(['my:gone-0-1', 'my:jd-0-2', 'my:legacy-0']);
    expect(await ids('A')).toEqual(['my:jd-0-1', 'my:jd-1-1']);
  });

  it('drainAdopted: あとから元に入ったチケット・終わった仕事の服を、新しい順に 5 人まで移す。ほかへ移った元からは、取らない', async () => {
    await userWith('B', 0);
    for (const from of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']) {
      await userWith(from, 0);
      await adoptUser(deps, 'B', await offerHandoff(deps, from));
      await store.addTickets(from, 1, 'grant', clock);
    }
    await userWith('A7', 0);
    await userWith('C', 0);
    await adoptUser(deps, 'B', await offerHandoff(deps, 'A7'));
    await adoptUser(deps, 'C', await offerHandoff(deps, 'A7')); // A7 は、そのあと C へ
    await store.addTickets('A7', 4, 'grant', clock);
    await drainAdopted(deps, 'B');
    expect(await tickets('B')).toBe(4); // A3〜A6（A7 は C のもの。A1・A2 は古い）
    expect(await tickets('A7')).toBe(4);
    expect(await tickets('A1')).toBe(1);
    await drainAdopted(deps, 'nobody'); // いない利用者でも落ちない
  });

  it('元が、あとから名前のある利用者になっていたら、移さない', async () => {
    const { word } = await twoUsers();
    await adoptUser(deps, 'B', word);
    await store.addTickets('A', 2, 'grant', clock);
    await store.markUser('A', { named: true });
    expect(await drain(deps, 'A', 'B')).toEqual({ tickets: 0, items: 0 });
    expect(await tickets('A')).toBe(2);
  });

  it('移した服を、先の利用者が消す → 元の置き場の絵も消える。ほかの服の絵は、消えない', async () => {
    const { word, mine } = await twoUsers();
    await ownItem('A', 'my:old1-0-12', 400); // 名前の似た、別の服（移さない）
    await store.createJob('A', { id: 'old1', dollId, theme: '', styleId: 'anime', done: true, tickets: 0, createdAt: 1, heartbeat: 1, v: 2, candidates: [{ index: 0, name: '', categoryId: 'トップス', description: '', colors: [], status: 'kept', notes: [], itemId: 'my:old1-0-1' }] });
    await adoptUser(deps, 'B', word);
    expect(await ids('B')).toContain('my:old1-0-1');
    await deleteItem(deps, 'B', 'my:old1-0-1');
    for (const path of Object.values(mine[0].paths)) expect(await files.get(path)).toBeNull();
    for (const path of Object.values(mine[1].paths)) expect(await files.get(path)).not.toBeNull();
    expect([...files.files.keys()].filter((k) => k.includes('my_old1-0-12/'))).toHaveLength(2);
    expect([...files.files.keys()].filter((k) => k.startsWith('users/B/'))).toHaveLength(2);
  });
});

describe('交換', () => {
  // 利用者 u（服 id）を作る。絵（サムネイル）は置き場に置く
  async function giver(uid: string, id: string, over: Partial<ItemDoc> = {}) {
    await signIn(deps, uid);
    const thumbPath = `users/${uid}/items/${id.replace(/[^A-Za-z0-9_-]/g, '_')}/thumb.webp`;
    await files.put(thumbPath, Buffer.from(`thumb-${id}`), 'image/webp');
    await store.putItem(uid, {
      id,
      dollId: 'doll',
      item: { id, name: `ふく-${id}`, category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/thumb.webp' },
      paths: { 'files/thumb.webp': thumbPath },
      set: { id: 's1', name: 'セット' },
      hue: 20,
      createdAt: 1,
      ...over,
    });
  }
  const refusal = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(CloudError);
    expect((e as CloudError).code).toBe('refused');
    return /^trade:(\S+)/.exec((e as CloudError).message)?.[1];
  };
  // a が出して、b が読み取って、b が服を決めた
  async function joined() {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', code);
    await tradeJoin(deps, 'ub', tradeId, 'my:y-0-1');
    return tradeId;
  }

  it('相手の なまえ（読み取ったあと）と、入れ替えた服の「だれから」（v0.89.0）。前の「だれから」は外れる', async () => {
    await setNickname(deps, 'ua', 'あいこ');
    await setNickname(deps, 'ub', 'ゆうと');
    await giver('ua', 'my:x-0-1', { from: 'むかしの ひと' });
    await giver('ub', 'my:y-0-1');
    const { tradeId: id, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    expect((await tradeView(deps, 'ua', id)).theirName).toBeUndefined();
    await tradeClaim(deps, 'ub', code);
    expect((await tradeView(deps, 'ua', id)).theirName).toBe('ゆうと');
    await tradeJoin(deps, 'ub', id, 'my:y-0-1');
    expect((await tradeView(deps, 'ub', id)).theirName).toBe('あいこ');
    clock += 1000;
    await tradeAccept(deps, 'ua', id);
    await tradeAccept(deps, 'ub', id);
    expect((await store.getItem('ub', 'my:x-0-1'))?.from).toBe('あいこ');
    expect((await store.getItem('ua', 'my:y-0-1'))?.from).toBe('ゆうと');
    // なまえを決めていない相手からは、「だれから」が付かない（前のものも残らない）
    await setNickname(deps, 'ua', '');
    const { tradeId: id2, code: code2 } = await tradeOpen(deps, 'ub', 'my:x-0-1');
    await tradeClaim(deps, 'ua', code2);
    await tradeJoin(deps, 'ua', id2, 'my:y-0-1');
    clock += 1000;
    await tradeAccept(deps, 'ua', id2);
    await tradeAccept(deps, 'ub', id2);
    expect((await store.getItem('ua', 'my:x-0-1'))?.from).toBe('ゆうと');
    expect((await store.getItem('ub', 'my:y-0-1'))?.from).toBeUndefined();
  });
  it('trade swaps when both accept', async () => {
    const id = await joined();
    clock += 1000;
    expect((await tradeAccept(deps, 'ua', id)).myAccepted).toBe(true);
    const doneB = await tradeAccept(deps, 'ub', id);
    expect(doneB).toMatchObject({ status: 'done', me: 'b', receivedId: 'my:x-0-1' });
    expect(await tradeView(deps, 'ua', id)).toMatchObject({ status: 'done', receivedId: 'my:y-0-1' });
    expect(await store.getItem('ua', 'my:x-0-1')).toBeNull();
    expect(await store.getItem('ub', 'my:x-0-1')).toMatchObject({ order: clock, hue: 20 });
    expect((await store.getItem('ua', 'my:y-0-1'))?.set).toBeUndefined();
  });
  it('the starting position moves with the traded item', async () => {
    await giver('ua', 'my:x-0-1', { fit: { x: 30, y: -12, scale: 1.4, rotation: 15 } });
    await giver('ub', 'my:y-0-1');
    const { tradeId: id, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', code);
    await tradeJoin(deps, 'ub', id, 'my:y-0-1');
    clock += 1000;
    await tradeAccept(deps, 'ua', id);
    await tradeAccept(deps, 'ub', id);
    expect((await store.getItem('ub', 'my:x-0-1'))?.fit).toEqual({ x: 30, y: -12, scale: 1.4, rotation: 15 });
  });
  it('one accept does not move', async () => {
    const id = await joined();
    const view = await tradeAccept(deps, 'ua', id);
    expect(view).toMatchObject({ status: 'joined', myAccepted: true, theirAccepted: false });
    expect(await tradeView(deps, 'ub', id)).toMatchObject({ myAccepted: false, theirAccepted: true });
    expect(await store.getItem('ua', 'my:x-0-1')).not.toBeNull();
  });
  it('accept twice concurrently swaps once', async () => {
    const id = await joined();
    const [x, y] = await Promise.all([tradeAccept(deps, 'ua', id), tradeAccept(deps, 'ub', id)]);
    // 入れ替えは 1 回。あとに着いたほうは done。先に着いたほうは、相手が立てる前に動いたので joined（自分は立てた）のことがある
    const results = [x, y];
    expect(results.some((r) => r.status === 'done')).toBe(true);
    for (const r of results) if (r.status !== 'done') expect(r).toMatchObject({ status: 'joined', myAccepted: true });
    expect((await tradeView(deps, 'ua', id)).status).toBe('done');
    expect((await tradeView(deps, 'ub', id)).status).toBe('done');
    expect(await store.getItem('ua', 'my:y-0-1')).not.toBeNull();
    expect(await store.getItem('ub', 'my:x-0-1')).not.toBeNull();
    expect(await store.getItem('ua', 'my:x-0-1')).toBeNull();
    expect(await store.getItem('ub', 'my:y-0-1')).toBeNull();
  });
  it('accept before joined is refused', async () => {
    await giver('ua', 'my:x-0-1');
    const { tradeId } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    expect(await refusal(tradeAccept(deps, 'ua', tradeId))).toBe('unknown');
  });
  it('claim refuses expired code', async () => {
    await giver('ua', 'my:x-0-1');
    await signIn(deps, 'ub');
    const { code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    clock += TRADE_CODE_MS + 1000;
    expect(await refusal(tradeClaim(deps, 'ub', code))).toBe('expired');
  });
  it('code refresh invalidates old code', async () => {
    await giver('ua', 'my:x-0-1');
    await signIn(deps, 'ub');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    clock += 60_000;
    const fresh = await tradeCode(deps, 'ua', tradeId);
    expect(fresh.code).not.toBe(code);
    expect(await refusal(tradeClaim(deps, 'ub', code))).toBe('unknown');
    clock += 60_000; // 新しい印は、出してから 60 秒（古い印なら 120 秒）
    expect(await tradeClaim(deps, 'ub', fresh.code)).toEqual({ tradeId });
  });
  it('old code of an ended trade never resolves', async () => {
    await giver('ua', 'my:x-0-1');
    await signIn(deps, 'ub');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeCancel(deps, 'ua', tradeId);
    expect(await refusal(tradeClaim(deps, 'ub', code))).toBe('expired');
    expect((await tradeView(deps, 'ua', tradeId)).status).toBe('cancelled');
  });
  it('claim refuses self', async () => {
    await giver('ua', 'my:x-0-1');
    const { code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    expect(await refusal(tradeClaim(deps, 'ua', code))).toBe('self');
  });
  it('claim refuses unknown code', async () => {
    await signIn(deps, 'ub');
    expect(await refusal(tradeClaim(deps, 'ub', 'nothing'))).toBe('unknown');
  });
  it('third person is busy', async () => {
    await giver('ua', 'my:x-0-1');
    await signIn(deps, 'ub');
    await signIn(deps, 'uc');
    const { code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', code);
    expect(await refusal(tradeClaim(deps, 'uc', code))).toBe('busy');
  });
  it('claim survives code refresh while choosing', async () => {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', code);
    clock += 60_000;
    await tradeCode(deps, 'ua', tradeId);
    clock += 60_000;
    await tradeJoin(deps, 'ub', tradeId, 'my:y-0-1');
    await tradeAccept(deps, 'ua', tradeId);
    expect((await tradeAccept(deps, 'ub', tradeId)).status).toBe('done');
  });
  it('cannot offer item of unfinished job', async () => {
    await giver('ua', 'my:j9-0-1');
    await store.createJob('ua', { id: 'j9', dollId: 'doll', theme: '', styleId: '', done: false, tickets: 1, createdAt: 1, heartbeat: 1, candidates: [] });
    expect(await refusal(tradeOpen(deps, 'ua', 'my:j9-0-1'))).toBe('not-movable');
    expect(await refusal(tradeOpen(deps, 'ua', 'my:nothing'))).toBe('unknown');
  });
  it('join refuses an unfinished item and a stranger', async () => {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:j9-0-1');
    await giver('uc', 'my:z-0-1');
    await store.createJob('ub', { id: 'j9', dollId: 'doll', theme: '', styleId: '', done: false, tickets: 1, createdAt: 1, heartbeat: 1, candidates: [] });
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', code);
    expect(await refusal(tradeJoin(deps, 'ub', tradeId, 'my:j9-0-1'))).toBe('not-movable');
    expect(await refusal(tradeJoin(deps, 'uc', tradeId, 'my:z-0-1'))).toBe('unknown');
    expect(await refusal(tradeJoin(deps, 'ub', tradeId, 'my:z-0-1'))).toBe('unknown'); // 自分の服でない
  });
  it('cannot delete item in live trade', async () => {
    const id = await joined();
    await expect(deleteItem(deps, 'ua', 'my:x-0-1')).rejects.toMatchObject({ code: 'refused' });
    await expect(deleteItem(deps, 'ub', 'my:y-0-1')).rejects.toMatchObject({ code: 'refused' });
    expect(await store.getItem('ua', 'my:x-0-1')).not.toBeNull();
    await tradeCancel(deps, 'ua', id);
    await deleteItem(deps, 'ua', 'my:x-0-1');
    expect(await store.getItem('ua', 'my:x-0-1')).toBeNull();
  });
  it('force delete ignores trades', async () => {
    await joined();
    await deleteItem(deps, 'ua', 'my:x-0-1', true);
    expect(await store.getItem('ua', 'my:x-0-1')).toBeNull();
  });
  it('new open cancels previous', async () => {
    const id = await joined();
    await giver('ua', 'my:w-0-1');
    await tradeOpen(deps, 'ua', 'my:w-0-1');
    expect(await tradeView(deps, 'ub', id)).toMatchObject({ status: 'cancelled', reason: 'replaced' });
  });
  it('claim cancels the claimer\'s previous trade', async () => {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    await giver('uc', 'my:z-0-1');
    const first = await tradeOpen(deps, 'ub', 'my:y-0-1');
    const { code } = await tradeOpen(deps, 'uc', 'my:z-0-1');
    await tradeClaim(deps, 'ub', code);
    expect(await tradeView(deps, 'ub', first.tradeId)).toMatchObject({ status: 'cancelled', reason: 'replaced' });
  });
  it('failing to end the previous trade fails the new one and keeps the pointer', async () => {
    const id = await joined();
    await giver('ua', 'my:w-0-1');
    const real = store.updateTrade.bind(store);
    store.updateTrade = async () => {
      throw new Error('firestore down');
    };
    await expect(tradeOpen(deps, 'ua', 'my:w-0-1')).rejects.toThrow('firestore down');
    expect((await store.getUser('ua'))?.trade).toBe(id);
    // 読み取るほう（ub は、joined の交換の B）も同じ。前の交換をやめにする呼び出しだけ失敗させる
    await giver('uc', 'my:z-0-1');
    store.updateTrade = real;
    const second = await tradeOpen(deps, 'uc', 'my:z-0-1');
    store.updateTrade = (tid, change) => {
      if (tid === id) throw new Error('firestore down');
      return real(tid, change);
    };
    await expect(tradeClaim(deps, 'ub', second.code)).rejects.toThrow('firestore down');
    store.updateTrade = real;
    expect((await store.getUser('ub'))?.trade).toBe(id);
    expect(await store.getTrade(second.tradeId)).toMatchObject({ status: 'open' });
    expect((await store.getTrade(second.tradeId))?.b).toBeUndefined();
    expect((await tradeView(deps, 'ua', id)).status).toBe('joined');
  });
  it('cannot rename or recolor an item in a joined trade', async () => {
    const id = await joined();
    await expect(updateItem(deps, 'ua', 'my:x-0-1', { name: 'へんこう' })).rejects.toMatchObject({ code: 'refused' });
    await expect(updateItem(deps, 'ub', 'my:y-0-1', { hue: 90 })).rejects.toMatchObject({ code: 'refused' });
    await tradeCancel(deps, 'ua', id);
    expect((await updateItem(deps, 'ua', 'my:x-0-1', { name: 'へんこう' })).item.name).toBe('へんこう');
  });
  it('an expired joined trade does not swap on accept', async () => {
    const id = await joined();
    await tradeAccept(deps, 'ua', id);
    clock += TRADE_JOINED_MS + 1000;
    expect(await tradeAccept(deps, 'ub', id)).toMatchObject({ status: 'cancelled', reason: 'expired' });
    expect(await store.getItem('ua', 'my:x-0-1')).not.toBeNull();
    expect(await store.getItem('ub', 'my:x-0-1')).toBeNull();
  });
  it('accept updater re-checks the timeout by itself', async () => {
    const id = await joined();
    await tradeAccept(deps, 'ua', id);
    // 入口の確かめを通ったあと、書く前に、時間が切れる
    const real = store.updateTrade.bind(store);
    store.updateTrade = (tid, change) => {
      store.updateTrade = real;
      clock += TRADE_JOINED_MS + 1000;
      return real(tid, change);
    };
    expect(await tradeAccept(deps, 'ub', id)).toMatchObject({ status: 'cancelled', reason: 'expired' });
    expect((await store.getTrade(id))?.b?.accepted).toBeUndefined();
    expect(await store.getItem('ub', 'my:y-0-1')).not.toBeNull();
  });
  it('timeouts', async () => {
    // open のまま 10 分
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    const t1 = await tradeOpen(deps, 'ua', 'my:x-0-1');
    clock += TRADE_OPEN_MS - 1000;
    expect((await tradeView(deps, 'ua', t1.tradeId)).status).toBe('open');
    clock += 2000;
    expect(await tradeView(deps, 'ua', t1.tradeId)).toMatchObject({ status: 'cancelled', reason: 'expired' });
    // claimed から 5 分
    const t2 = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', t2.code);
    clock += TRADE_CLAIMED_MS + 1000;
    expect(await refusal(tradeJoin(deps, 'ub', t2.tradeId, 'my:y-0-1'))).toBe('expired');
    expect(await tradeView(deps, 'ua', t2.tradeId)).toMatchObject({ status: 'cancelled', reason: 'expired' });
    // joined から 3 分
    const t3 = await tradeOpen(deps, 'ua', 'my:x-0-1');
    await tradeClaim(deps, 'ub', t3.code);
    await tradeJoin(deps, 'ub', t3.tradeId, 'my:y-0-1');
    clock += TRADE_JOINED_MS + 1000;
    expect(await tradeAccept(deps, 'ua', t3.tradeId)).toMatchObject({ status: 'cancelled', reason: 'expired' });
    expect(await store.getItem('ua', 'my:x-0-1')).not.toBeNull();
    // 時間切れの交換の服は、消せる
    await deleteItem(deps, 'ua', 'my:x-0-1');
  });
  it('daily limit', async () => {
    await giver('ua', 'my:x-0-1');
    for (let i = 0; i < TRADE_PER_DAY; i++) await tradeOpen(deps, 'ua', 'my:x-0-1');
    expect(await refusal(tradeOpen(deps, 'ua', 'my:x-0-1'))).toBe('limit');
    // 読み取るほうも数える
    await giver('ub', 'my:y-0-1');
    const { code } = await tradeOpen(deps, 'ub', 'my:y-0-1');
    expect(await refusal(tradeClaim(deps, 'ua', code))).toBe('limit');
    clock += 86_400_000;
    await tradeOpen(deps, 'ua', 'my:x-0-1');
  });
  it('view hides the other side until claimed, and carries thumbs', async () => {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    const open = await tradeView(deps, 'ua', tradeId);
    expect(open).toMatchObject({ status: 'open', me: 'a', mine: { id: 'my:x-0-1', name: 'ふく-my:x-0-1', categoryId: 'トップス', hue: 20, thumbType: 'image/webp' } });
    expect(Buffer.from(open.mine!.thumb, 'base64').toString()).toBe('thumb-my:x-0-1');
    expect(open.theirs).toBeUndefined();
    await tradeClaim(deps, 'ub', code);
    const b = await tradeView(deps, 'ub', tradeId);
    expect(b).toMatchObject({ me: 'b', theirs: { id: 'my:x-0-1' } });
    expect(b.mine).toBeUndefined();
    await tradeJoin(deps, 'ub', tradeId, 'my:y-0-1');
    expect(await tradeView(deps, 'ua', tradeId)).toMatchObject({ theirs: { id: 'my:y-0-1' } });
    await signIn(deps, 'uc');
    expect(await refusal(tradeView(deps, 'uc', tradeId))).toBe('unknown');
  });
  it('swap aborts when an item vanished', async () => {
    const id = await joined();
    await store.deleteItem('ub', 'my:y-0-1');
    await tradeAccept(deps, 'ua', id);
    expect(await tradeAccept(deps, 'ub', id)).toMatchObject({ status: 'cancelled', reason: 'gone' });
    expect(await store.getItem('ua', 'my:x-0-1')).not.toBeNull();
  });
  it('cancel by a participant only', async () => {
    const id = await joined();
    await signIn(deps, 'uc');
    expect(await refusal(tradeCancel(deps, 'uc', id))).toBe('unknown');
    await tradeCancel(deps, 'ub', id);
    expect(await tradeView(deps, 'ua', id)).toMatchObject({ status: 'cancelled', reason: 'cancel' });
    await tradeCancel(deps, 'ub', id); // 終わったあとは、何も起きない
  });
  it('claim again by the same claimer returns the same trade', async () => {
    await giver('ua', 'my:x-0-1');
    await giver('ub', 'my:y-0-1');
    const { tradeId, code } = await tradeOpen(deps, 'ua', 'my:x-0-1');
    const first = await tradeClaim(deps, 'ub', code);
    const count = vi.spyOn(store, 'countTrade');
    const second = await tradeClaim(deps, 'ub', code);
    expect(second.tradeId).toBe(first.tradeId);
    expect(second.tradeId).toBe(tradeId);
    expect(count).not.toHaveBeenCalled(); // 1 日の回数を使わない
    expect(await tradeView(deps, 'ub', tradeId)).toMatchObject({ status: 'claimed', me: 'b' });
    // 自分の交換を、やめにしていない（続きの服えらびができる）
    await tradeJoin(deps, 'ub', tradeId, 'my:y-0-1');
    expect(await tradeView(deps, 'ua', tradeId)).toMatchObject({ status: 'joined' });
  });
  it('deleteItem keeps files when the item was already moved away', async () => {
    const id = await joined();
    const before = await store.getItem('ua', 'my:x-0-1');
    await tradeAccept(deps, 'ua', id);
    await tradeAccept(deps, 'ub', id);
    // 入れ替えの直前に読んだ（古い）服を返す = 読んだあとで、服が動いた
    vi.spyOn(store, 'getItem').mockResolvedValueOnce(before);
    await deleteItem(deps, 'ua', 'my:x-0-1');
    expect(await files.get('users/ua/items/my_x-0-1/thumb.webp')).not.toBeNull();
    expect(await store.getItem('ub', 'my:x-0-1')).not.toBeNull();
  });
  it('received item delete removes original files', async () => {
    const id = await joined();
    await tradeAccept(deps, 'ua', id);
    await tradeAccept(deps, 'ub', id);
    // ub がもらった my:x-0-1 の絵は、ua の置き場のまま
    expect(await files.get('users/ua/items/my_x-0-1/thumb.webp')).not.toBeNull();
    await deleteItem(deps, 'ub', 'my:x-0-1');
    expect(await files.get('users/ua/items/my_x-0-1/thumb.webp')).toBeNull();
    expect(await store.getItem('ub', 'my:x-0-1')).toBeNull();
  });
});

describe('テーマの細かさで、幅を変える（v0.47.0）', () => {
  // 測る AI の返事: 軸ごとの true（書かなければ false）と topics。'shape' = 形のこわれた返事、'throw' = 失敗、'hang' = 返ってこない
  let measured: Record<string, unknown> | 'shape' | 'throw' | 'hang';
  let planPrompts: string[]; // 企画（品目を考える）の頼みの文
  let measures: number; // 測る AI を呼んだ回数
  const set3 = () => ({ dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'set' as const, categoryIds: ['トップス', 'アクセサリー'] } });
  const candidate = (over: Partial<CandidateDoc>): CandidateDoc => ({ index: 0, name: 'ふく', categoryId: 'トップス', description: 'A top.', colors: [], status: 'kept', notes: [], ...over });
  const jobOf = (id: string, over: Partial<JobDoc>, candidates: CandidateDoc[]): JobDoc => ({ id, dollId: 'd1', theme: 'うみ', styleId: 'anime', done: true, tickets: 1, createdAt: 0, heartbeat: 0, v: 2, candidates, ...over });

  // 頼んで、企画まで進める（企画は、チケットを引いたあと、runJob が作る）。絵は、すぐ失敗させる（速くするため）。
  // そのままだと「できなかった服」になり、最近の服に数えられないので、作っている途中（順番待ち）の形にもどす
  async function planOnly(uid: string, input: Parameters<typeof startJob>[2]) {
    const started = await startJob(deps, uid, input);
    failImages = true;
    await runJob(deps, uid, started.jobId);
    failImages = false;
    await store.updateJob(uid, started.jobId, (job) => ({ ...job, done: false, candidates: job.candidates.map((c) => ({ ...c, status: 'waiting' as const })) }));
    return started;
  }

  beforeEach(() => {
    measured = { topics: [] };
    planPrompts = [];
    measures = 0;
    deps.random = () => 0;
    deps.ai = {
      image: fakeImage,
      text: {
        async json<T>(input: { system: string; prompt: string; schema: Record<string, unknown> }): Promise<T> {
          const props = (input.schema.properties ?? {}) as Record<string, unknown>;
          if ('topics' in props) {
            textCalls++;
            measures++;
            if (measured === 'throw') throw new Error('boom');
            if (measured === 'hang') return new Promise<T>(() => {});
            if (measured === 'shape') return { items: [] } as T;
            const axes = Object.keys(props).filter((key) => key !== 'topics');
            return { ...Object.fromEntries(axes.map((key) => [key, false])), topics: [], ...measured } as T;
          }
          if (!('ok' in props)) planPrompts.push(input.prompt);
          // 顔の企画（もとの偽物は、顔を返さない）
          if (!('ok' in props) && /^- かお/m.test(input.prompt)) {
            textCalls++;
            return { items: [{ category: 'かお', name: 'にっこり', description: 'A smiling face.', colors: ['#553322'] }] } as T;
          }
          return fakeText.json(input);
        },
      },
    };
  });

  it('メインカラー（v0.67.0）: 選ぶと、企画に「この色を主役に」と足し、色のくじは引かない。知らない id・無しなら、足さない', async () => {
    await userWith('u1', 9);
    measured = { topics: ['spring'] };
    const { jobId } = await planOnly('u1', { ...oneTop(), color: 'blue' });
    expect((await store.getJob('u1', jobId))!.color).toBe('blue');
    expect(planPrompts.at(-1)).toMatch(/Main colour \(chosen by the customer\): blue\./);
    expect(planPrompts.at(-1)).not.toMatch(/^- colour:/m);
    const other = await planOnly('u1', { ...oneTop(), color: 'nope' });
    expect((await store.getJob('u1', other.jobId))!.color).toBeUndefined();
    expect(planPrompts.at(-1)).not.toMatch(/Main colour/);
    await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).not.toMatch(/Main colour/);
    // セット・背景にも足す
    await planOnly('u1', { ...set3(), color: 'pink' });
    expect(planPrompts.at(-1)).toMatch(/Main colour \(chosen by the customer\): pink\./);
    await planOnly('u1', { dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'background' }, color: 'green' });
    expect(planPrompts.at(-1)).toMatch(/Main colour \(chosen by the customer\): green\./);
    // にじいろ（v0.78.0）: 1 色を主役にせず、虹の色を全部
    // 色を複数（v0.83.0）: カンマでつないだ id。3 つまで・知らない色と同じ色は落とす・にじいろ が入っていれば、にじいろ だけ
    const two = await planOnly('u1', { ...oneTop(), color: 'pink,nope,light blue,blue,pink' });
    expect((await store.getJob('u1', two.jobId))!.color).toBe('pink,blue');
    expect(planPrompts.at(-1)).toMatch(/Main colours \(chosen by the customer\): pink and blue\./);
    expect(planPrompts.at(-1)).toContain('Use pink and blue together as the dominant colours of every item');
    const four = await planOnly('u1', { ...oneTop(), color: 'red,white,black,green' });
    expect((await store.getJob('u1', four.jobId))!.color).toBe('red,white,black');
    expect(planPrompts.at(-1)).toMatch(/Main colours \(chosen by the customer\): red, white and black\./);
    const mixed = await planOnly('u1', { ...oneTop(), color: 'red,rainbow' });
    expect((await store.getJob('u1', mixed.jobId))!.color).toBe('rainbow');
    const rainbow = await planOnly('u1', { ...oneTop(), color: 'rainbow' });
    expect((await store.getJob('u1', rainbow.jobId))!.color).toBe('rainbow');
    expect(planPrompts.at(-1)).toMatch(/Main colour \(chosen by the customer\): rainbow\./);
    expect(planPrompts.at(-1)).toMatch(/red, orange, yellow, green, blue and purple all visible together/);
    expect(planPrompts.at(-1)).not.toMatch(/the dominant colour of every item/);
    expect(planPrompts.at(-1)).not.toMatch(/^- colour:/m);
  });

  it('ひろいテーマ: くじのヒントを足して企画し、仕事に width を残す', async () => {
    await userWith('u1', 2);
    measured = { topics: ['spring'] };
    const { jobId } = await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).toMatch(/Design hints/);
    const job = (await store.getJob('u1', jobId))!;
    expect(job.width!.level).toBe('wide');
    expect(job.width!.hints.length).toBeGreaterThanOrEqual(2);
    expect(job.width!.hints.length).toBeLessThanOrEqual(3);
    // 記録に残すのは、日本語の名前
    for (const hint of job.width!.hints) expect(hint).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });
  it('細かいテーマ: くじなし。「そのとおりに」を足す。最近の服は添えない', async () => {
    await userWith('u1', 3);
    await planOnly('u1', oneTop()); // 1 着め（ひろい）
    measured = { colour: true, decoration: true };
    const { jobId } = await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).toMatch(/Follow it exactly/);
    expect(planPrompts.at(-1)).not.toMatch(/Design hints|clearly different/);
    expect((await store.getJob('u1', jobId))!.width).toEqual({ level: 'tight', hints: [] });
  });
  it('ふつうのテーマ（1 つだけ決まっている）: ヒントは 1〜2 個。決まっている軸からは引かない', async () => {
    await userWith('u1', 2);
    measured = { colour: true };
    const { jobId } = await planOnly('u1', oneTop());
    const job = (await store.getJob('u1', jobId))!;
    expect(job.width!.level).toBe('normal');
    expect(job.width!.hints.length).toBeGreaterThanOrEqual(1);
    expect(job.width!.hints.length).toBeLessThanOrEqual(2);
    expect(planPrompts.at(-1)).not.toMatch(/^- colour:/m);
  });
  it('2 着め: 同じドール・同じカテゴリの、前の服（企画ができていれば）の説明を添えて「違うものに」', async () => {
    await userWith('u1', 3);
    await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).not.toMatch(/clearly different/i);
    await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).toContain('- A red トップス.');
    expect(planPrompts.at(-1)).toMatch(/clearly different/i);
  });
  it('ほかの人の服・ほかのカテゴリの服は、添えない', async () => {
    await userWith('u1', 3);
    await userWith('u2', 3);
    await planOnly('u2', oneTop());
    await planOnly('u1', { ...oneTop(), target: { kind: 'category', categoryId: 'くつ' } });
    await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).not.toMatch(/- A red|clearly different/);
  });
  it('セット: セット用の軸で測り、前のセットの「名前: 1 点めの説明」を添える', async () => {
    await userWith('u1', 6);
    await planOnly('u1', set3());
    const { jobId } = await planOnly('u1', set3());
    expect(planPrompts.at(-1)).toContain('- うみのセット: A red トップス.');
    expect((await store.getJob('u1', jobId))!.width!.level).toBe('wide');
  });
  it('最近の服（1 点）: 5 件まで、新しい順。できなかった服・説明の無い古い仕事・ほかのドールは入れない。前のセットの中の、同じカテゴリも数える', () => {
    const target = { kind: 'category' as const, categoryId: 'トップス' };
    const jobs: JobDoc[] = [
      jobOf('j9', {}, [candidate({ description: 'top 9', status: 'waiting' })]),
      jobOf('j8', {}, [candidate({ description: 'top 8', status: 'failed' })]),
      jobOf('j7', {}, [candidate({ description: '' })]),
      jobOf('j6', { dollId: 'other' }, [candidate({ description: 'other doll' })]),
      jobOf('j5', { set: { id: 'my:set-j5', name: 'せっと' } }, [candidate({ description: 'shoes in set', categoryId: 'くつ' }), candidate({ description: 'top in set', index: 1 })]),
      ...[4, 3, 2, 1, 0].map((n) => jobOf(`j${n}`, {}, [candidate({ description: `top ${n}` })])),
    ];
    expect(recentDescriptions(jobs, 'd1', target)).toEqual(['top 9', 'top in set', 'top 4', 'top 3', 'top 2']);
    expect(recentDescriptions([], 'd1', target)).toEqual([]);
  });
  it('最近の服（セット）: 同じドールの、前のセットごとに「名前: できなかった品目を飛ばした 1 点め」。1 点の仕事は数えない', () => {
    const target = { kind: 'set' as const, categoryIds: ['トップス', 'くつ'] };
    const jobs: JobDoc[] = [
      jobOf('j3', { set: { id: 's3', name: 'ゆきのセット' } }, [candidate({ description: 'failed one', status: 'failed' }), candidate({ description: 'snow shoes', categoryId: 'くつ', index: 1 })]),
      jobOf('j2', {}, [candidate({ description: 'single top' })]),
      jobOf('j1', { set: { id: 's1', name: 'うみのセット' }, dollId: 'other' }, [candidate({ description: 'other doll' })]),
      jobOf('j0', { set: { id: 's0', name: 'はなのセット' } }, [candidate({ description: 'flower top' })]),
    ];
    expect(recentDescriptions(jobs, 'd1', target)).toEqual(['ゆきのセット: snow shoes', 'はなのセット: flower top']);
  });
  it('測れなかった（こわれた返事・失敗・時間切れ）: いままでどおりの頼みで作る。width は none。チケットは 1 枚ずつしか減らない', async () => {
    await userWith('u1', 5);
    deps.measureTimeoutMs = 20;
    const seen: string[] = [];
    for (const broken of ['shape', 'throw', 'hang'] as const) {
      measured = broken;
      const { jobId } = await planOnly('u1', oneTop());
      seen.push(planPrompts.at(-1)!);
      expect((await store.getJob('u1', jobId))!.width).toEqual({ level: 'none', hints: [] });
    }
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[0]).not.toMatch(/Design hints|Follow it exactly|clearly different/);
    expect(store.ledger.filter((l) => l.reason.startsWith('job:')).map((l) => l.count)).toEqual([-1, -1, -1]);
  });
  it('最近の服を読めなくても、作れる（ヒントだけで企画する）', async () => {
    await userWith('u1', 2);
    vi.spyOn(store, 'listJobs').mockRejectedValueOnce(new Error('store down'));
    const { jobId } = await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).toMatch(/Design hints/);
    expect((await store.getJob('u1', jobId))!.width!.level).toBe('wide');
  });
  it('写真から顔を作るとき: 測らない（文の AI は、企画の 1 回だけ）。width は付かない', async () => {
    await userWith('u1', 2);
    const photo = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#d0a080' } }).jpeg().toBuffer();
    const { jobId } = await planOnly('u1', { dollId, theme: '', styleId: 'anime', target: { kind: 'category', categoryId: 'かお' }, photo });
    expect(measures).toBe(0);
    expect(planPrompts).toHaveLength(1);
    expect((await store.getJob('u1', jobId))!.width).toBeUndefined();
  });
  it('チケットが足りないときは、測る AI も呼ばない', async () => {
    await userWith('u1', 0);
    const before = textCalls;
    expect(code(await startJob(deps, 'u1', oneTop()).catch((e) => e))).toBe('no-tickets');
    expect(textCalls).toBe(before);
  });
  it('おとこのこ のドールには、女の子向けに寄ったヒントを出さない', async () => {
    const boy = (await new ContentStore(dir).addDoll({ name: 'おとこのこ', data: await dollPng() })).id;
    await userWith('u1', 40);
    const all: string[] = [];
    for (let i = 0; i < 30; i++) {
      let seed = i * 7919 + 1;
      deps.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      const { jobId } = await planOnly('u1', { dollId: boy, theme: 'はる', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
      all.push(...(await store.getJob('u1', jobId))!.width!.hints);
    }
    expect(all.length).toBeGreaterThanOrEqual(60);
    expect(all.join(' ')).not.toMatch(/リボン|フリル|レース|パール|ピンク|チュール/);
    // 品目を考える AI にも、男の子のドールだと伝える（伝えないと、スカートやツインテールを考える）
    expect(planPrompts.at(-1)).toMatch(/boy doll/i);
  }, 60_000);
  it('おとこのこ のドール: 測れなかったときも、男の子のドールだとは伝える（くじ・最近の服は添えない）', async () => {
    const boy = (await new ContentStore(dir).addDoll({ name: 'おとこのこ', data: await dollPng() })).id;
    await userWith('u1', 2);
    measured = 'throw';
    const { jobId } = await planOnly('u1', { dollId: boy, theme: 'はる', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
    expect(planPrompts.at(-1)).toMatch(/boy doll/i);
    expect(planPrompts.at(-1)).not.toMatch(/Design hints|clearly different/);
    expect((await store.getJob('u1', jobId))!.width).toEqual({ level: 'none', hints: [] });
  });
  it('おとこのこ でないドールには、ドールの行を添えない', async () => {
    await userWith('u1', 1);
    await planOnly('u1', oneTop());
    expect(planPrompts.at(-1)).not.toMatch(/boy doll/i);
  });
});

describe('腕・手の形に欠けない服（v0.72.0）', () => {
  it('スカートは、ひじから先の無い型紙で描かせて、できた服に armsFree の印が付く。トップスには付かない', async () => {
    const prompts: string[] = [];
    deps.ai = {
      text: {
        async json<T>(input: { prompt: string; schema: Record<string, unknown> }): Promise<T> {
          const props = (input.schema.properties ?? {}) as Record<string, unknown>;
          if ('ok' in props) return { ok: true, reason: 'よい' } as T;
          const category = input.prompt.includes('- ボトムス') ? 'ボトムス' : 'トップス';
          return { items: [{ category, name: `うみの${category}`, description: category === 'ボトムス' ? 'A red frilly skirt.' : 'A red sleeveless top.', colors: ['#c81e28'] }] } as T;
        },
      },
      image: {
        async generate(input) {
          prompts.push(input.prompt);
          return fakeImage.generate(input);
        },
      },
    };
    await userWith('u1', 2);
    for (const categoryId of ['ボトムス', 'トップス']) {
      const { jobId } = await startJob(deps, 'u1', { ...oneTop(), target: { kind: 'category' as const, categoryId } });
      await runJob(deps, 'u1', jobId);
    }
    const items = await listItems(deps, 'u1');
    const flag = (category: string) => items.find((i) => i.item.category === category)?.item.armsFree;
    expect(items).toHaveLength(2);
    expect(flag('ボトムス')).toBe(true);
    expect(flag('トップス')).toBeUndefined();
    expect(prompts.filter((p) => p.includes('without its forearms and hands'))).toHaveLength(1);
  }, 60_000);
});

describe('リメイク（v0.71.0）: 自分の服を、もとの絵とコメントで作り直す', () => {
  let seenText: { prompt: string; images: number }[];
  let seenImage: { prompt: string; images: Buffer[] }[];
  const made = async (): Promise<ItemDoc> => {
    const { jobId } = await startJob(deps, 'u1', oneTop());
    await runJob(deps, 'u1', jobId);
    return (await listItems(deps, 'u1'))[0];
  };
  const remake = (itemId: string, comment = 'そでを みじかく') => startJob(deps, 'u1', { dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId, comment } });
  beforeEach(() => {
    seenText = [];
    seenImage = [];
    deps.ai = {
      text: {
        async json<T>(input: { system: string; prompt: string; images?: Buffer[]; schema: Record<string, unknown> }): Promise<T> {
          seenText.push({ prompt: input.prompt, images: input.images?.length ?? 0 });
          const props = (input.schema.properties ?? {}) as Record<string, unknown>;
          if ('colors' in props && !('items' in props)) return { description: 'A red short top with a ribbon.', colors: ['#c81e28'] } as T;
          return fakeText.json<T>(input);
        },
      },
      image: {
        async generate(input) {
          seenImage.push({ prompt: input.prompt, images: input.images });
          return fakeImage.generate(input);
        },
      },
    };
  });

  it('チケットを 1 枚引いて、もとの服と同じカテゴリ・名前の 1 点の仕事ができる', async () => {
    await userWith('u1', 3);
    const item = await made();
    const { jobId, cost } = await remake(item.id);
    expect(cost).toBe(1);
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    const job = (await store.getJob('u1', jobId))!;
    expect(job).toMatchObject({ dollId, planning: true, remake: { itemId: item.id, comment: 'そでを みじかく' } });
    expect(job.candidates).toMatchObject([{ index: 0, name: item.item.name, categoryId: 'トップス', status: 'waiting' }]);
  }, 60_000);

  it('断る: 無い服・ほかの人の服・長いコメント・足りないチケット（どれも、引かない）', async () => {
    await userWith('u1', 2);
    await userWith('u2', 2);
    const item = await made();
    expect(await remake('my:none').catch(code)).toBe('refused');
    expect(await startJob(deps, 'u2', { dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: item.id, comment: '' } }).catch(code)).toBe('refused');
    expect(await remake(item.id, 'あ'.repeat(301)).catch(code)).toBe('refused');
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
    await remake(item.id, '');
    expect(await remake(item.id).catch(code)).toBe('no-tickets');
  }, 60_000);

  it('背景・写真は、リメイクできない', async () => {
    await userWith('u1', 2);
    const item = await made();
    await store.updateItem('u1', item.id, (i) => ({ ...i, item: { ...i.item, category: '__background' } }));
    expect(await remake(item.id).catch(code)).toBe('refused');
    await store.updateItem('u1', item.id, (i) => ({ ...i, item: { ...i.item, category: '__pose' } }));
    expect(await remake(item.id).catch(code)).toBe('refused');
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  }, 60_000);

  it('作る: 文の AI に、もとの絵を見せて説明を書かせ、コメントを足す。絵の AI に、もとの絵を最後に足して見せる。新しい 1 点になり、もとは残る', async () => {
    await userWith('u1', 3);
    const item = await made();
    seenText = [];
    seenImage = [];
    const { jobId } = await remake(item.id);
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    // 企画: もとの絵 1 枚
    expect(seenText[0].images).toBe(1);
    expect(seenText[0].prompt).toContain('トップス');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.planning).toBeUndefined();
    expect(job.candidates[0].description).toContain('A red short top with a ribbon.');
    expect(job.candidates[0].description).toContain('- そでを みじかく');
    // 絵: 型紙 + もとの絵。頼みの文に「前の版」の段落と、コメント
    expect(seenImage).toHaveLength(1);
    expect(seenImage[0].images).toHaveLength(2);
    expect((await sharp(seenImage[0].images[1]).metadata()).format).toBe('png');
    expect(seenImage[0].prompt).toContain('earlier version of this same item');
    expect(seenImage[0].prompt).toContain('そでを みじかく');
    expect(seenImage[0].prompt).not.toContain('Art style:');
    // 新しい 1 点（もとは残る。名前は同じ）
    const items = await listItems(deps, 'u1');
    expect(items.map((i) => i.id).sort()).toEqual([item.id, `my:${jobId}-0-1`].sort());
    expect(items.find((i) => i.id !== item.id)!.item).toMatchObject({ name: item.item.name, category: 'トップス' });
    expect((await signIn(deps, 'u1')).tickets).toBe(1);
  }, 60_000);

  it('もとの服が、作る前に消えていたら、作れなかった扱いで、チケットが戻る', async () => {
    await userWith('u1', 3);
    const item = await made();
    const { jobId } = await remake(item.id);
    await deleteItem(deps, 'u1', item.id);
    expect(await runJob(deps, 'u1', jobId)).toBe('done');
    const job = (await store.getJob('u1', jobId))!;
    expect(job.done).toBe(true);
    expect(job.candidates[0].status).toBe('failed');
    expect((await signIn(deps, 'u1')).tickets).toBe(2);
    expect(await listItems(deps, 'u1')).toHaveLength(0);
  }, 60_000);
});

describe('じぶんのセット（v0.71.0）', () => {
  const outfit = (id: string, name = 'おでかけ') => ({ id: `uset:${id}`, dollId: 'd1', name, entries: [{ id: 'top', equipOrder: 0, adjustOffsetX: 3, junk: 'x' }, { id: 'my:a', equipOrder: 1, colorHue: 40 }] });
  it('足す（知らない項目は落とす）・同じ ID は上書き・消す。一覧は、新しい順', async () => {
    await signIn(deps, 'u1');
    expect(await listOutfits(deps, 'u1')).toEqual([]);
    const a = await saveOutfit(deps, 'u1', outfit('a'));
    expect(a).toEqual([{ id: 'uset:a', dollId: 'd1', name: 'おでかけ', entries: [{ id: 'top', equipOrder: 0, adjustOffsetX: 3 }, { id: 'my:a', equipOrder: 1, colorHue: 40 }], updatedAt: clock }]);
    clock += 1000;
    await saveOutfit(deps, 'u1', outfit('b', 'パーティー'));
    expect((await listOutfits(deps, 'u1')).map((o) => o.id)).toEqual(['uset:b', 'uset:a']);
    clock += 1000;
    // 同じ返事が届かず、もう一度送られても、2 個にならない
    await saveOutfit(deps, 'u1', outfit('a', 'あたらしい'));
    const again = await saveOutfit(deps, 'u1', outfit('a', 'あたらしい'));
    expect(again.map((o) => [o.id, o.name])).toEqual([['uset:a', 'あたらしい'], ['uset:b', 'パーティー']]);
    expect((await deleteOutfit(deps, 'u1', 'uset:b')).map((o) => o.id)).toEqual(['uset:a']);
    expect((await deleteOutfit(deps, 'u1', 'uset:b')).map((o) => o.id)).toEqual(['uset:a']);
    // ほかの人には見えない
    expect(await listOutfits(deps, 'u2')).toEqual([]);
  });
  it('形が違えば断る（ID の頭・空の名前・長い名前・服が 0 点・41 点）', async () => {
    const bad = [
      { ...outfit('a'), id: 'a' },
      { ...outfit('a'), name: '  ' },
      { ...outfit('a'), name: 'あ'.repeat(21) },
      { ...outfit('a'), entries: [] },
      { ...outfit('a'), entries: Array.from({ length: 41 }, (_, i) => ({ id: `i${i}`, equipOrder: i })) },
      { ...outfit('a'), entries: [{ id: 'x' }] },
      null,
    ];
    for (const value of bad) expect(await saveOutfit(deps, 'u1', value).catch(code)).toBe('refused');
    expect(await listOutfits(deps, 'u1')).toEqual([]);
  });
  it('50 個まで。51 個めは断る（上書きは、できる）', async () => {
    for (let i = 0; i < 50; i++) await saveOutfit(deps, 'u1', outfit(`s${i}`));
    expect(await saveOutfit(deps, 'u1', outfit('more')).catch(code)).toBe('refused');
    expect(await saveOutfit(deps, 'u1', outfit('s3', 'なおした'))).toHaveLength(50);
  });
  it('引き継ぎ（drain）で、移す先に足されて、元は空になる（同じ ID は、先のものを残す）', async () => {
    await signIn(deps, 'anon');
    await signIn(deps, 'acct');
    await saveOutfit(deps, 'anon', outfit('a', 'もと'));
    await saveOutfit(deps, 'anon', outfit('b'));
    await saveOutfit(deps, 'acct', outfit('a', 'さき'));
    await drain(deps, 'anon', 'acct');
    expect((await listOutfits(deps, 'acct')).map((o) => [o.id, o.name]).sort()).toEqual([['uset:a', 'さき'], ['uset:b', 'おでかけ']]);
    expect(await listOutfits(deps, 'anon')).toEqual([]);
  });
});

describe('くばる', () => {
  // 利用者 uid に、服 id を持たせる（絵は 2 枚）
  async function owner(uid: string, id: string, over: Partial<ItemDoc> = {}) {
    await signIn(deps, uid);
    const folder = `users/${uid}/items/${id.replace(/[^A-Za-z0-9_-]/g, '_')}/`;
    await files.put(`${folder}a.webp`, Buffer.from(`main-${id}`), 'image/webp');
    await files.put(`${folder}thumb.webp`, Buffer.from(`thumb-${id}`), 'image/webp');
    await store.putItem(uid, {
      id,
      dollId: 'doll',
      item: { id, name: `ふく-${id}`, category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/thumb.webp' },
      paths: { 'files/a.webp': `${folder}a.webp`, 'files/thumb.webp': `${folder}thumb.webp` },
      set: { id: 's1', name: 'セット' },
      hue: 20,
      fit: { x: 3, y: 4, scale: 1.2, rotation: 0 },
      createdAt: 1,
      ...over,
    });
  }
  const open = async (uid = 'ua', id = 'my:x-0-1') => {
    const opened = await shareOpen(deps, uid, id);
    expect(opened.status).toBe('ok');
    return opened.code!;
  };

  it('リンクの中身と、もらった服に、配った人の なまえ（v0.89.0）。元の服の「だれから」は写さない', async () => {
    await owner('ua', 'my:x-0-1', { from: 'むかしの ひと' });
    const code = await open();
    expect((await shareView(deps, 'ub', code)).from).toBeUndefined();
    await setNickname(deps, 'ua', 'あいこ');
    expect(await shareView(deps, 'ub', code)).toMatchObject({ status: 'ok', from: 'あいこ' });
    const took = await shareTake(deps, 'ub', code);
    expect((await store.getItem('ub', took.itemId!))?.from).toBe('あいこ');
    // 配った人が なまえ を変えると、一覧（op: items・itemFiles）では、新しい なまえ になる。消すと、出ない
    const fromIn = async (op: string) => ((await handleCall(deps, 'ub', op === 'items' ? { op } : { op, id: took.itemId })) as { items?: { id: string; from?: string }[]; item?: { from?: string } });
    await setNickname(deps, 'ua', 'あいちゃん');
    expect((await fromIn('items')).items?.find((i) => i.id === took.itemId)?.from).toBe('あいちゃん');
    expect((await fromIn('itemFiles')).item?.from).toBe('あいちゃん');
    await setNickname(deps, 'ua', null as unknown as string);
    const took2 = await shareTake(deps, 'uc', code);
    expect((await store.getItem('uc', took2.itemId!))?.from).toBeUndefined();
  });
  it('a taker gets a copy, and the giver keeps the item', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    expect(await shareView(deps, 'ub', code)).toMatchObject({ status: 'ok', item: { name: 'ふく-my:x-0-1', hue: 20, thumb: Buffer.from('thumb-my:x-0-1').toString('base64') } });
    clock += 500;
    const took = await shareTake(deps, 'ub', code);
    expect(took.status).toBe('ok');
    const copy = (await store.getItem('ub', took.itemId!))!;
    expect(took.itemId).not.toBe('my:x-0-1');
    expect(copy).toMatchObject({ dollId: 'doll', hue: 20, fit: { x: 3, y: 4, scale: 1.2, rotation: 0 }, order: clock, createdAt: clock });
    expect(copy.item).toMatchObject({ id: took.itemId, name: 'ふく-my:x-0-1', category: 'トップス' });
    expect(copy.set).toBeUndefined();
    expect(copy.share).toBeUndefined();
    // 絵は、もらった人の置き場に写る
    for (const path of Object.values(copy.paths)) expect(path.startsWith('users/ub/items/')).toBe(true);
    expect((await files.get(copy.paths['files/a.webp']))?.toString()).toBe('main-my:x-0-1');
    // 元は、そのまま。消しても、もらった服は残る
    expect((await store.getItem('ua', 'my:x-0-1'))?.set).toBeDefined();
    await deleteItem(deps, 'ua', 'my:x-0-1');
    expect((await files.get(copy.paths['files/thumb.webp']))?.toString()).toBe('thumb-my:x-0-1');
    expect(await store.getItem('ub', took.itemId!)).not.toBeNull();
    // 元が無くなったリンクは、もう もらえない
    expect(await shareTake(deps, 'uc', code)).toEqual({ status: 'gone' });
    expect((await shareView(deps, 'uc', code)).status).toBe('gone');
  });
  it('the same item reuses its link, and only new links are counted', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    expect(await shareOpen(deps, 'ua', 'my:x-0-1')).toEqual({ status: 'ok', code, left: SHARE_TAKERS_MAX });
    await shareTake(deps, 'ub', code);
    expect(await shareOpen(deps, 'ua', 'my:x-0-1')).toEqual({ status: 'ok', code, left: SHARE_TAKERS_MAX - 1 });
    // 1 日の上限: 新しい服のリンクだけ数える
    for (let i = 1; i < SHARE_PER_DAY; i++) {
      await owner('ua', `my:n${i}-0-1`);
      await open('ua', `my:n${i}-0-1`);
    }
    await owner('ua', 'my:last-0-1');
    expect(await shareOpen(deps, 'ua', 'my:last-0-1')).toEqual({ status: 'limit' });
    expect((await shareOpen(deps, 'ua', 'my:x-0-1')).status).toBe('ok');
  });
  it('refuses self, a second take, unknown links and pose pictures', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    expect(await shareTake(deps, 'ua', code)).toEqual({ status: 'self' });
    expect((await shareTake(deps, 'ub', code)).status).toBe('ok');
    expect(await shareTake(deps, 'ub', code)).toEqual({ status: 'taken' });
    expect((await store.listItems('ub')).length).toBe(1);
    expect(await shareTake(deps, 'ub', 'nope')).toEqual({ status: 'unknown' });
    expect(await shareView(deps, 'ub', 'nope')).toEqual({ status: 'unknown' });
    await owner('ua', 'my:p-0-1', { item: { id: 'my:p-0-1', name: 'しゃしん', category: '__pose', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/thumb.webp' } });
    expect(await shareOpen(deps, 'ua', 'my:p-0-1')).toEqual({ status: 'not-movable' });
    await expect(shareOpen(deps, 'ub', 'my:x-0-1')).rejects.toBeInstanceOf(CloudError);
  });
  it('stops at the taker limit, even when two take the last place together', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    for (let i = 0; i < SHARE_TAKERS_MAX - 1; i++) expect((await shareTake(deps, `t${i}`, code)).status).toBe('ok');
    const last = await Promise.all([shareTake(deps, 'p1', code), shareTake(deps, 'p2', code)]);
    expect(last.map((r) => r.status).sort()).toEqual(['full', 'ok']);
    expect((await store.getShare(code))?.takers.length).toBe(SHARE_TAKERS_MAX);
    expect(await shareTake(deps, 'p3', code)).toEqual({ status: 'full' });
    // いっぱいになったら、新しいリンクを作れる
    const next = await shareOpen(deps, 'ua', 'my:x-0-1');
    expect(next.code).not.toBe(code);
    expect(await shareTake(deps, 'p3', code)).toEqual({ status: 'gone' });
    expect((await shareTake(deps, 'p3', next.code!)).status).toBe('ok');
  });
  it('gives the place back when the pictures cannot be copied', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    const put = files.put.bind(files);
    let fail = true;
    files.put = async (path, data, type) => {
      if (fail && path.endsWith('thumb.webp')) throw new Error('置き場の故障');
      return put(path, data, type);
    };
    await expect(shareTake(deps, 'ub', code)).rejects.toThrow('置き場の故障');
    expect((await store.getShare(code))?.takers).toEqual([]);
    expect(await store.listItems('ub')).toEqual([]);
    fail = false;
    expect((await shareTake(deps, 'ub', code)).status).toBe('ok');
  });
  it('a link stops working when the item changes owner', async () => {
    await owner('ua', 'my:x-0-1');
    const code = await open();
    await store.moveItem('ua', 'uz', 'my:x-0-1');
    expect(await shareTake(deps, 'ub', code)).toEqual({ status: 'gone' });
    await signIn(deps, 'uz');
    const fresh = await shareOpen(deps, 'uz', 'my:x-0-1');
    expect(fresh.status).toBe('ok');
    expect(fresh.code).not.toBe(code);
  });
  it('limits how many a person takes in a day', async () => {
    for (let i = 0; i < SHARE_TAKE_PER_DAY + 1; i++) await owner('ua', `my:d${i}-0-1`);
    // リンクを作る数の上限に当たらないように、2 人で作る
    const codes: string[] = [];
    for (let i = 0; i < SHARE_TAKE_PER_DAY + 1; i++) {
      if (i < SHARE_PER_DAY) codes.push(await open('ua', `my:d${i}-0-1`));
      else {
        await owner('uq', `my:q${i}-0-1`);
        codes.push(await open('uq', `my:q${i}-0-1`));
      }
    }
    for (let i = 0; i < SHARE_TAKE_PER_DAY; i++) expect((await shareTake(deps, 'ub', codes[i])).status).toBe('ok');
    expect(await shareTake(deps, 'ub', codes[SHARE_TAKE_PER_DAY])).toEqual({ status: 'limit' });
  });
});
