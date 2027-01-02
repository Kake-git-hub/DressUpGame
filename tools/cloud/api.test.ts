// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContentStore } from '../content/manifestEdit.ts';
import type { ImageAi, TextAi, UsageReport } from '../studio/ai.ts';
import { callerOfToken, handleCall } from './api.ts';
import type { ItemView, JobView } from './api.ts';
import type { WireStats } from '../../src/cloud/wire.ts';
import { createFakeGateway } from './fakeGateway.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { parsePacks } from './payment.ts';
import { createPublicContent } from './publicContent.ts';
import { CloudError } from './store.ts';
import { dayOf, runJob } from './studioCore.ts';
import type { CoreDeps, UserView } from './studioCore.ts';

let dir: string;
let store: MemoryStore;
let deps: CoreDeps;
let dollId: string;
let clock: number;
let fetched: string[];

const doll = () =>
  sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="1000">
    <circle cx="250" cy="80" r="70" fill="#f0c8a8"/><rect x="225" y="140" width="50" height="40" fill="#f0c8a8"/>
    <rect x="170" y="175" width="160" height="330" fill="#f0c8a8"/>
    <rect x="60" y="180" width="60" height="330" fill="#f0c8a8" transform="rotate(12 90 180)"/>
    <rect x="380" y="180" width="60" height="330" fill="#f0c8a8" transform="rotate(-12 410 180)"/>
    <rect x="170" y="500" width="70" height="480" fill="#f0c8a8"/><rect x="260" y="500" width="70" height="480" fill="#f0c8a8"/>
  </svg>`),
  )
    .png()
    .toBuffer();
// 偽の画像生成（単体のアクセサリー）: もとの絵が無いとき、頼まれた背景色の真ん中に、赤い物を描いて返す
const fakeStandalone = async (prompt: string): Promise<Buffer> => {
  const background = `#${/\(#([0-9A-F]{6})\) background/i.exec(prompt)?.[1] ?? '00FF00'}`;
  const thing = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c81e28' } }).png().toBuffer();
  return sharp({ create: { width: 800, height: 800, channels: 3, background } }).composite([{ input: thing }]).png().toBuffer();
};
const fakeImage: ImageAi = {
  async generate(input) {
    if (!input.images[0]) return fakeStandalone(input.prompt);
    const w = (await sharp(input.images[0]).metadata()).width!;
    const cloth = await sharp({ create: { width: Math.round(w * 0.24), height: Math.round(w * 0.2), channels: 3, background: '#c81e28' } }).png().toBuffer();
    return sharp(input.images[0]).composite([{ input: cloth, left: Math.round(w * 0.38), top: Math.round(w * 0.22) }]).png().toBuffer();
  },
};
const fakeText: TextAi = {
  async json<T>(input: { schema: Record<string, unknown> }): Promise<T> {
    const props = (input.schema.properties ?? {}) as Record<string, unknown>;
    if ('ok' in props) return { ok: true, reason: 'ok' } as T;
    return { items: [{ category: 'トップス', name: 'うみのシャツ', description: 'A red shirt.', colors: ['#c81e28'] }] } as T;
  },
};
// 素材フォルダを、公開されている置き場のように返す fetch
const contentFetch = (async (input: string | URL) => {
  const file = decodeURIComponent(new URL(String(input)).pathname.replace(/^\/content\//, ''));
  fetched.push(file);
  try {
    return new Response(await fs.readFile(path.join(dir, file)));
  } catch {
    return new Response('not found', { status: 404 });
  }
}) as unknown as typeof fetch;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-api-'));
  const content = new ContentStore(dir);
  await content.init();
  dollId = (await content.addDoll({ name: 'テスト', data: await doll() })).id;
  store = new MemoryStore();
  clock = 2_000_000;
  fetched = [];
  enqueued = [];
  let ids = 0;
  deps = {
    store,
    files: new MemoryFiles(),
    ai: { text: fakeText, image: fakeImage },
    content: createPublicContent('https://example.test/content/', contentFetch, () => clock),
    adminCodes: [],
    limits: { perDay: 20, maxAttempts: 1 },
    now: () => clock,
    newId: () => `job${++ids}`,
    newWord: () => `word${++ids}`,
    enqueue: async (uid, jobId) => {
      enqueued.push(`${uid}/${jobId}`);
    },
  };
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

let enqueued: string[] = [];
const call = <T>(uid: string, data: unknown) => handleCall(deps, uid, data) as Promise<T>;
const codeOf = (e: unknown) => (e instanceof CloudError ? e.code : `not a CloudError: ${String(e)}`);

describe('アプリからの呼び出し', () => {
  it('ひととおり: 利用者 → 始める → 進める → 進み具合 → 自分の服（絵つきで取れる）→ 消す', async () => {
    const { user, api } = await call<{ user: UserView; api: number }>('u1', { op: 'signIn' });
    expect(user.tickets).toBe(0);
    expect(api).toBe(42); // 42 = 管理者が といあわせ を読む、41 = といあわせ・ようぼう、40 = 絵の通報、39 = アカウントを消す、38 = コラボの写真を ひみつに、37 = コラボの お題を ひみつに、36 = なまえ、35 = サブスク、34 = 新着の知らせ、33 = ひろばの言葉、32 = ひろばの大きい絵、31 = ひろばのハート、30 = フレンドひろば、29 = コラボのコード、28 = ひろば、27 = メインカラーを複数、26 = コラボ、25 = メインカラーの「にじいろ」、24 = くばる、23 = 自分の服を、べつのドールへ移す、22 = 絵柄「おりがみ」、21 = リメイク・じぶんのセット、20 = 自分の服のカテゴリを変える、19 = アルバムの枚数をふやす、18 = メインカラー、17 = できなかった記録、16 = 写真の画風、15 = さがしものの絵、14 = 集合写真のポーズ・テーマ、13 = そのままをアルバムへ・アルバムの上限、12 = 集合写真、11 = ぶんせき、10 = ポーズ（9 = 背景を作る、8 = テーマの幅、7 = はじめの位置、6 = 支払い、5 = チケットを配る、4 = 交換、3 = 引き継ぎ）
    await store.addTickets('u1', 3, 'test', clock);
    const started = await call<{ jobId: string; cost: number; user: UserView }>('u1', { op: 'startJob', dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
    expect((await deps.store.getJob('u1', started.jobId))?.lang).toBeUndefined();
    expect(started).toMatchObject({ cost: 1, user: { tickets: 2 } });
    // 公開されている素材から、一覧を読んでいる
    expect(fetched).toContain('manifest.json');
    await runJob(deps, 'u1', started.jobId);
    const { job } = await call<{ job: JobView }>('u1', { op: 'job', jobId: started.jobId });
    expect(job).toMatchObject({ id: started.jobId, done: true });
    expect(job.candidates[0].itemId).toBe(`my:${started.jobId}-0-1`);
    expect(job.candidates[0]).toMatchObject({ status: 'kept', name: 'うみのシャツ' });
    // アプリには、AI への指示や置き場のパスは渡さない
    expect(JSON.stringify(job)).not.toMatch(/red shirt|users\/u1/);
    const { items } = await call<{ items: ItemView[] }>('u1', { op: 'items' });
    expect(items).toHaveLength(1);
    const kept = await call<{ item: ItemView; files: Record<string, string> }>('u1', { op: 'itemFiles', id: items[0].id });
    expect(kept.item).toMatchObject({ id: `my:${started.jobId}-0-1`, dollId, item: { name: 'うみのシャツ', category: 'トップス' } });
    expect(Object.keys(kept.files).sort()).toEqual([kept.item.item.image.file, kept.item.item.thumb].sort());
    expect((await sharp(Buffer.from(kept.files[kept.item.item.image.file], 'base64')).metadata()).format).toBe('webp');
    expect(JSON.stringify(kept.item)).not.toMatch(/users\/u1/);
    expect(kept.item).toMatchObject({ hue: 0, order: clock, updatedAt: clock, notes: [] });
    // 終わった仕事は、見た印を付けるまで出る
    expect((await call<{ jobs: JobView[] }>('u1', { op: 'jobs' })).jobs.map((j) => j.id)).toEqual([started.jobId]);
    expect(await call('u1', { op: 'ack', jobId: started.jobId })).toEqual({ ok: true });
    expect((await call<{ jobs: JobView[] }>('u1', { op: 'jobs' })).jobs).toEqual([]);
    // 名前と色を変える
    clock += 10;
    const changed = await call<{ item: ItemView }>('u1', { op: 'updateItem', id: kept.item.id, name: 'ふく', hue: 90 });
    expect(changed.item).toMatchObject({ item: { name: 'ふく' }, hue: 90, updatedAt: clock });
    kept.item = changed.item;
    // はじめの位置
    const fitted = await call<{ item: ItemView }>('u1', { op: 'updateItem', id: kept.item.id, fit: { x: 10, y: -5, scale: 1.5, rotation: 20 } });
    expect(fitted.item.fit).toEqual({ x: 10, y: -5, scale: 1.5, rotation: 20 });
    kept.item = fitted.item;
    // カテゴリを変える: かお へ移すと、隠す所（ドールの頭）が付き、絵の一覧にも入る
    const moved = await call<{ item: ItemView }>('u1', { op: 'updateItem', id: kept.item.id, category: 'かお' });
    expect(moved.item.item.category).toBe('かお');
    const hideFile = moved.item.item.hide!.file;
    kept.files[hideFile] = (await call<{ files: Record<string, string> }>('u1', { op: 'itemFiles', id: kept.item.id })).files[hideFile];
    expect(kept.files[hideFile]).toBeTruthy();
    kept.item = moved.item;
    expect(codeOf(await call('u1', { op: 'updateItem', id: kept.item.id, category: 5 }).catch((e) => e))).toBe('refused');
    // ドールを移す: 形のおかしい頼み・無いドールは断る
    expect(codeOf(await call('u1', { op: 'updateItem', id: kept.item.id, dollId: 5 }).catch((e) => e))).toBe('refused');
    expect(codeOf(await call('u1', { op: 'updateItem', id: kept.item.id, dollId: 'ないドール' }).catch((e) => e))).toBe('refused');
    const ordered = await call<{ items: ItemView[] }>('u1', { op: 'orderItems', ids: [kept.item.id] });
    expect(ordered.items.map((i) => i.id)).toEqual([kept.item.id]);
    kept.item = ordered.items[0];
    const again = await call<{ item: ItemView; files: Record<string, string> }>('u1', { op: 'itemFiles', id: kept.item.id });
    expect(again).toEqual({ item: kept.item, files: kept.files });
    await call('u1', { op: 'deleteItem', id: kept.item.id });
    expect((await call<{ items: ItemView[] }>('u1', { op: 'items' })).items).toEqual([]);
  }, 60_000);

  it('ほかの利用者の仕事・絵・服は、見えない', async () => {
    await call('u1', { op: 'signIn' });
    await store.addTickets('u1', 3, 'test', clock);
    const started = await call<{ jobId: string }>('u1', { op: 'startJob', dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' }, lang: 'en' });
    expect((await deps.store.getJob('u1', started.jobId))?.lang).toBe('en'); // 英語の画面から（v0.114.0）
    await runJob(deps, 'u1', started.jobId);
    const [mine] = (await call<{ items: ItemView[] }>('u1', { op: 'items' })).items;
    await call('u2', { op: 'signIn' });
    for (const data of [{ op: 'job', jobId: started.jobId }, { op: 'ack', jobId: started.jobId }, { op: 'itemFiles', id: mine.id }, { op: 'updateItem', id: mine.id, name: 'x' }, { op: 'orderItems', ids: [mine.id] }, ]) {
      expect(codeOf(await call('u2', data).catch((e) => e))).toBe('refused');
    }
    expect((await call<{ items: ItemView[] }>('u2', { op: 'items' })).items).toEqual([]);
    expect((await call<{ jobs: JobView[] }>('u2', { op: 'jobs' })).jobs).toEqual([]);
  }, 60_000);

  it('形の違う呼び出しは断る（落ちない）', async () => {
    for (const data of [null, 'x', {}, { op: 'nope' }, { op: 'job' }, { op: 'job', jobId: 5 }, { op: 'keep', jobId: 'a', index: 0 }, { op: 'discard', jobId: 'a', index: 0 }, { op: 'preview', jobId: 'a', index: 0 }, { op: 'startJob', dollId, theme: 'x', styleId: 'anime', target: { kind: 'other' } }, { op: 'startJob', dollId, theme: 'x', styleId: 'anime', target: null }, { op: 'itemFiles', id: 'x'.repeat(300) }, { op: 'ack' }, { op: 'updateItem', id: 'my:a', hue: '90' }, { op: 'updateItem', id: 'my:a', name: 5 },  { op: 'updateItem', id: 'my:a' }, { op: 'updateItem', id: 'my:a', fit: { x: 1, y: 2, scale: 'big', rotation: 0 } }, { op: 'updateItem', id: 'my:a', fit: 5 }, { op: 'orderItems', ids: 'my:a' }, { op: 'orderItems', ids: [1, 2] }, { op: 'orderItems', ids: Array.from({ length: 501 }, (_, i) => `my:${i}`) }]) {
      expect(codeOf(await call('u1', data).catch((e) => e))).toBe('refused');
    }
  });

  it('進み具合を聞かれたとき、止まっている仕事は、列に入れ直す（列で待っているはずなら、5 分たってから）', async () => {
    await call('u1', { op: 'signIn' });
    await store.addTickets('u1', 1, 'test', clock);
    const started = await call<{ jobId: string }>('u1', { op: 'startJob', dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
    expect(enqueued).toEqual([`u1/${started.jobId}`]);
    await call('u1', { op: 'job', jobId: started.jobId });
    expect(enqueued).toHaveLength(1); // 列に入れたばかり
    clock += 31_000;
    await call('u1', { op: 'job', jobId: started.jobId });
    expect(enqueued).toHaveLength(1); // 列で待っているだけかもしれないので、まだ入れ直さない
    clock += 300_000;
    await call('u1', { op: 'job', jobId: started.jobId });
    expect(enqueued).toHaveLength(2);
    await call('u1', { op: 'jobs' });
    expect(enqueued).toHaveLength(2);
  });

  it('前の版の候補: 「できた」は作成中として、「捨てた」は除いて返す', async () => {
    await call('u1', { op: 'signIn' });
    const candidate = (index: number, status: 'done' | 'discarded' | 'kept') => ({ index, name: `ふく${index}`, categoryId: 'トップス', description: 'A top.', colors: [], status, notes: [] });
    await store.createJob('u1', { id: 'old', dollId, theme: 'うみ', styleId: 'anime', done: true, tickets: 3, createdAt: clock, heartbeat: clock, candidates: [candidate(0, 'done'), candidate(1, 'discarded'), candidate(2, 'kept')] });
    const { job } = await call<{ job: JobView }>('u1', { op: 'job', jobId: 'old' });
    expect(job.candidates.map((c) => [c.index, c.status])).toEqual([[0, 'working'], [2, 'kept']]);
    expect(job.done).toBe(false); // まだ服にしていない候補がある
  });
});

describe('引き継ぎ（③-b）: offer・adopt', () => {
  const named = { anonymous: false };
  const anon = { anonymous: true };
  const callAs = <T>(uid: string, data: unknown, caller: { anonymous: boolean }) => handleCall(deps, uid, data, caller) as Promise<T>;

  it('signIn の返事の api は 6。匿名でない signIn で named の印が付く（匿名・既定では付かない）', async () => {
    expect((await call<{ api: number }>('a1', { op: 'signIn' })).api).toBe(42);
    expect((await callAs<{ api: number }>('a1', { op: 'signIn' }, anon)).api).toBe(42);
    expect((await store.getUser('a1'))!.named).toBeUndefined();
    const answer = await callAs<{ user: UserView; api: number }>('g1', { op: 'signIn' }, named);
    expect(answer).toMatchObject({ api: 42, user: { tickets: 0, admin: false } });
    expect((await store.getUser('g1'))!.named).toBe(true);
  });

  it('offer は匿名の利用者だけ（{ word }）。adopt は、匿名なら wait。匿名でなければ、移して user も返す', async () => {
    await call('a1', { op: 'signIn' });
    await store.addTickets('a1', 3, 'test', clock);
    expect(codeOf(await callAs('g1', { op: 'offer' }, named).catch((e) => e))).toBe('refused');
    const { word } = await callAs<{ word: string }>('a1', { op: 'offer' }, anon);
    expect(typeof word).toBe('string');
    expect((await call<{ word: string }>('a1', { op: 'offer' })).word).toBe(word); // 既定は匿名
    expect(await callAs('a1', { op: 'adopt', word }, anon)).toEqual({ status: 'wait', tickets: 0, items: 0 });
    expect((await store.getUser('a1'))!.tickets).toBe(3);
    const adopted = await callAs<{ status: string; tickets: number; items: number; user: UserView }>('g1', { op: 'adopt', word }, named);
    expect(adopted).toMatchObject({ status: 'done', tickets: 3, items: 0, user: { tickets: 3 } });
    expect(await callAs('g1', { op: 'adopt', word }, named)).toMatchObject({ status: 'done', tickets: 0, items: 0, user: { tickets: 3 } });
    expect(await callAs('g2', { op: 'adopt', word }, named)).toMatchObject({ status: 'used' });
    expect(await callAs('g2', { op: 'adopt', word: 'nope' }, named)).toMatchObject({ status: 'unknown' });
    for (const data of [{ op: 'adopt' }, { op: 'adopt', word: 5 }, { op: 'adopt', word: '' }, { op: 'adopt', word: 'x'.repeat(101) }]) {
      expect(codeOf(await callAs('g1', data, named).catch((e) => e))).toBe('refused');
    }
  });

  it('あとから元に入ったチケットは、先の匿名でない signIn で移る', async () => {
    await call('a1', { op: 'signIn' });
    const { word } = await call<{ word: string }>('a1', { op: 'offer' });
    await callAs('g1', { op: 'adopt', word }, named);
    await store.addTickets('a1', 2, 'grant', clock);
    expect((await callAs<{ user: UserView }>('g1', { op: 'signIn' }, anon)).user.tickets).toBe(0); // 匿名としての呼び出しでは、移さない
    expect((await callAs<{ user: UserView }>('g1', { op: 'signIn' }, named)).user.tickets).toBe(2);
    expect((await store.getUser('a1'))!.tickets).toBe(0);
  });

  it('移すのに失敗しても、signIn は通る', async () => {
    await call('a1', { op: 'signIn' });
    const { word } = await call<{ word: string }>('a1', { op: 'offer' });
    await callAs('g1', { op: 'adopt', word }, named);
    await store.addTickets('a1', 2, 'grant', clock);
    store.moveTickets = async () => {
      throw new Error('store is down');
    };
    expect((await callAs<{ user: UserView; api: number }>('g1', { op: 'signIn' }, named)).api).toBe(42);
  });

  it('名前のある利用者（1 台めとして結び付けた）の合い言葉は、使えない（refused）', async () => {
    await call('a1', { op: 'signIn' });
    await store.addTickets('a1', 2, 'test', clock);
    const { word } = await call<{ word: string }>('a1', { op: 'offer' });
    await callAs('a1', { op: 'signIn' }, named); // そのあと、Google と結び付けた
    expect(await callAs('g1', { op: 'adopt', word }, named)).toMatchObject({ status: 'refused', tickets: 0 });
    expect((await store.getUser('a1'))!.tickets).toBe(2);
  });
});

describe('呼んだ人が匿名か（Firebase の証明から）', () => {
  it('匿名 = sign_in_provider が anonymous（または無い）で、しかも、結び付けた提供元（identities の中の、空でない一覧）が無い', () => {
    expect(callerOfToken({ firebase: { sign_in_provider: 'anonymous' } })).toEqual({ anonymous: true });
    expect(callerOfToken({ firebase: { sign_in_provider: 'anonymous', identities: {} } })).toEqual({ anonymous: true });
    expect(callerOfToken({ firebase: { identities: {} } })).toEqual({ anonymous: true });
    expect(callerOfToken({ firebase: { sign_in_provider: 'anonymous', identities: { 'google.com': [] } } })).toEqual({ anonymous: true });
    expect(callerOfToken({})).toEqual({ anonymous: true });
    expect(callerOfToken(undefined)).toEqual({ anonymous: true });
    expect(callerOfToken(null)).toEqual({ anonymous: true });
  });
  it('匿名のまま Google と結び付けた（証明の sign_in_provider は anonymous のまま、identities に google.com）→ 匿名でない', () => {
    expect(callerOfToken({ firebase: { sign_in_provider: 'anonymous', identities: { 'google.com': ['123'] } } })).toEqual({ anonymous: false, ids: ['google.com:123'] });
    expect(callerOfToken({ firebase: { identities: { 'google.com': ['123'], email: ['someone@example.com'] } } })).toEqual({ anonymous: false, ids: ['google.com:123'] });
  });
  it('匿名のまま Apple と結び付けた → 匿名でない', () => {
    expect(callerOfToken({ firebase: { sign_in_provider: 'anonymous', identities: { 'apple.com': ['001.x'] } } })).toEqual({ anonymous: false, ids: ['apple.com:001.x'] });
  });
  it('Google・メールとパスワードでのログイン → 匿名でない', () => {
    expect(callerOfToken({ firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['123'] } } })).toEqual({ anonymous: false, ids: ['google.com:123'] });
    expect(callerOfToken({ firebase: { sign_in_provider: 'password', identities: { email: ['b@example.com'] } } })).toEqual({ anonymous: false });
    expect(callerOfToken({ firebase: { sign_in_provider: 'password' } })).toEqual({ anonymous: false });
  });
});

describe('くばるの呼び出し', () => {
  it('3 つの op で、作る → 見る → もらう。配った人のことは、返さない', async () => {
    await call('a1', { op: 'signIn' });
    await store.putItem('a1', { id: 'my:x-0-1', dollId, item: { id: 'my:x-0-1', name: 'ふく', category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' }, paths: {}, createdAt: clock });
    const opened = await call<{ status: string; code: string; left: number }>('a1', { op: 'shareOpen', itemId: 'my:x-0-1' });
    expect(opened).toMatchObject({ status: 'ok', left: 10 });
    const view = await call<Record<string, unknown>>('b1', { op: 'shareView', code: opened.code });
    expect(view).toMatchObject({ status: 'ok', item: { name: 'ふく' } });
    expect(JSON.stringify(view)).not.toContain('a1');
    const took = await call<{ status: string; itemId: string }>('b1', { op: 'shareTake', code: opened.code });
    expect(took.status).toBe('ok');
    const mine = await call<{ items: { id: string }[] }>('b1', { op: 'items' });
    expect(mine.items.map((i) => i.id)).toEqual([took.itemId]);
    expect(JSON.stringify(await call('a1', { op: 'items' }))).not.toContain(opened.code);
    expect(await call('b1', { op: 'shareTake', code: 'nothing' })).toEqual({ status: 'unknown' });
    for (const bad of [{ op: 'shareOpen' }, { op: 'shareView', code: 5 }, { op: 'shareTake', code: '' }]) await expect(call('a1', bad)).rejects.toMatchObject({ code: 'refused' });
  });
});

describe('交換の呼び出し', () => {
  const myItem = async (uid: string, id: string) => {
    await call(uid, { op: 'signIn' });
    await store.putItem(uid, { id, dollId, item: { id, name: 'ふく', category: 'トップス', image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'files/t.webp' }, paths: {}, createdAt: clock });
  };
  it('7 つの op で、交換が最後まで通る', async () => {
    await myItem('a1', 'my:x-0-1');
    await myItem('b1', 'my:y-0-1');
    const opened = await call<{ tradeId: string; code: string }>('a1', { op: 'tradeOpen', itemId: 'my:x-0-1' });
    const fresh = await call<{ code: string }>('a1', { op: 'tradeCode', tradeId: opened.tradeId });
    expect(fresh.code).not.toBe(opened.code);
    expect(await call('b1', { op: 'tradeClaim', code: fresh.code })).toEqual({ tradeId: opened.tradeId });
    expect(await call('b1', { op: 'tradeJoin', tradeId: opened.tradeId, itemId: 'my:y-0-1' })).toEqual({ ok: true });
    expect((await call<{ trade: { status: string; me: string } }>('a1', { op: 'trade', tradeId: opened.tradeId })).trade).toMatchObject({ status: 'joined', me: 'a' });
    await call('a1', { op: 'tradeAccept', tradeId: opened.tradeId });
    expect((await call<{ trade: { status: string; receivedId: string } }>('b1', { op: 'tradeAccept', tradeId: opened.tradeId })).trade).toMatchObject({ status: 'done', receivedId: 'my:x-0-1' });
    // 取り消し
    await myItem('a1', 'my:z-0-1');
    const again = await call<{ tradeId: string }>('a1', { op: 'tradeOpen', itemId: 'my:z-0-1' });
    expect(await call('a1', { op: 'tradeCancel', tradeId: again.tradeId })).toEqual({ ok: true });
  });
  it('引数の型が違えば refused。断りには trade:理由 が付く', async () => {
    await myItem('a1', 'my:x-0-1');
    for (const bad of [{ op: 'tradeOpen' }, { op: 'tradeOpen', itemId: 5 }, { op: 'tradeCode', tradeId: '' }, { op: 'tradeClaim', code: {} }, { op: 'tradeJoin', tradeId: 't' }, { op: 'trade' }, { op: 'tradeAccept', tradeId: 1 }, { op: 'tradeCancel' }]) {
      await expect(call('a1', bad), JSON.stringify(bad)).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    }
    await expect(call('a1', { op: 'tradeClaim', code: 'nothing' })).rejects.toThrow(/^trade:unknown /);
    await expect(call('a1', { op: 'trade', tradeId: 'nothing' })).rejects.toThrow(/^trade:unknown /);
  });
});

describe('公開されている素材を読む', () => {
  it('一覧は 1 分だけ覚える。絵は、読んだものを覚えておく。無い絵は null、届かないときは Error', async () => {
    const content = createPublicContent('https://example.test/content', contentFetch, () => clock);
    const manifest = await content.manifest();
    await content.manifest();
    expect(fetched.filter((f) => f === 'manifest.json')).toHaveLength(1);
    clock += 61_000;
    await content.manifest();
    expect(fetched.filter((f) => f === 'manifest.json')).toHaveLength(2);
    const dollDoc = manifest.dolls[0];
    await content.assets.dollTemplate(dollDoc);
    await content.assets.hiTemplate(dollDoc); // studio/masters/ に無い → ふつうの型
    await content.assets.workData(dollDoc); // 型紙が無い → 輪郭から推定
    await content.assets.dollTemplate(dollDoc);
    expect(fetched.filter((f) => f === dollDoc.image.file)).toHaveLength(1);
    const broken = createPublicContent('https://example.test/content/', (async () => new Response('x', { status: 500 })) as unknown as typeof fetch);
    await expect(broken.manifest()).rejects.toThrow(/読めません/);
    await expect(broken.assets.dollTemplate(dollDoc)).rejects.toThrow(/読めません/);
  });
});

describe('支払いの op', () => {
  it('shop・checkout・purchase・shopAck が通り、返事に user がある', async () => {
    const gateway = createFakeGateway();
    deps.pay = { gateway, salesOpen: true, packs: parsePacks('10:300'), welcomeTickets: 0, returnUrl: 'https://app.test/', checkoutsPerDay: 10 };
    const named = { anonymous: false };
    const callNamed = <T>(data: unknown) => handleCall(deps, 'p1', data, named) as Promise<T>;
    expect(await callNamed({ op: 'shop' })).toMatchObject({ open: true, packs: [{ id: '10-300', tickets: 10, price: 300 }], announce: [], user: { tickets: 0 } });
    const made = await callNamed<{ session: string; url: string; expiresAt: number }>({ op: 'checkout', pack: '10-300', adultAt: 1, agreedAt: 2 });
    expect(made.url).toContain(made.session);
    expect(await callNamed({ op: 'purchase', session: made.session })).toMatchObject({ status: 'open', added: 0, user: { tickets: 0 } });
    gateway.pay(made.session, clock);
    expect(await callNamed({ op: 'purchase', session: made.session })).toMatchObject({ status: 'paid', added: 10, tickets: 10, user: { tickets: 10 } });
    expect(await callNamed({ op: 'shopAck', session: made.session })).toMatchObject({ ok: true, user: { tickets: 10 } });
    expect((await callNamed<{ announce: unknown[] }>({ op: 'shop' })).announce).toEqual([]);
    // 匿名は買えない・形の違う呼び出しは断る
    const err = await (handleCall(deps, 'p2', { op: 'checkout', pack: '10-300', adultAt: 1, agreedAt: 2 }) as Promise<unknown>).catch((e: CloudError) => e);
    expect((err as CloudError).message).toMatch(/^pay:login/);
    await expect(callNamed({ op: 'checkout', pack: '10-300' })).rejects.toMatchObject({ code: 'refused' });
  });
});

describe('チケットを配る（giveTickets）', () => {
  type Gift = { gift: { userCode: string; tickets: number }; user: UserView };
  const setup = async () => {
    const admin = (await call<{ user: UserView }>('admin', { op: 'signIn' })).user;
    const kid = (await call<{ user: UserView }>('kid', { op: 'signIn' })).user;
    deps.adminCodes = [admin.userCode];
    return { admin, kid };
  };
  it('管理者は、利用者コードで指した人に配れる（台帳に gift:{管理者のコード}）。小文字・空白・- は無視', async () => {
    const { admin, kid } = await setup();
    const spaced = ` ${kid.userCode.slice(0, 4).toLowerCase()}-${kid.userCode.slice(4)} `;
    const answer = await call<Gift>('admin', { op: 'giveTickets', userCode: spaced, count: 5 });
    expect(answer.gift).toEqual({ userCode: kid.userCode, tickets: 5 });
    expect(answer.user.admin).toBe(true);
    expect((await store.getUser('kid'))!.tickets).toBe(5);
    expect(store.ledger.filter((l) => l.uid === 'kid')).toEqual([{ uid: 'kid', count: 5, reason: `gift:${admin.userCode}`, at: clock }]);
    // 配った分は、無料のチケット（期限なし）として財布に入る
    expect(await store.getWallet('kid', clock)).toEqual({ free: 5, lots: [] });
    expect((await call<Gift>('admin', { op: 'giveTickets', userCode: kid.userCode, count: 2 })).gift.tickets).toBe(7);
  });
  it('管理者でなければ断る（チケットは変わらない）', async () => {
    const { kid } = await setup();
    const other = (await call<{ user: UserView }>('other', { op: 'signIn' })).user;
    await expect(call('kid', { op: 'giveTickets', userCode: other.userCode, count: 3 })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    expect((await store.getUser('other'))!.tickets).toBe(0);
    expect(kid.admin).toBe(false);
  });
  it('枚数が 1〜100 の整数でない・知らないコード・形の違う呼び出しは断る', async () => {
    const { kid } = await setup();
    for (const count of [0, -1, 1.5, 101, Number.NaN]) {
      await expect(call('admin', { op: 'giveTickets', userCode: kid.userCode, count })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    }
    await expect(call('admin', { op: 'giveTickets', userCode: kid.userCode, count: '3' })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    await expect(call('admin', { op: 'giveTickets', userCode: 'ZZZZZZZZ', count: 3 })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    await expect(call('admin', { op: 'giveTickets', count: 3 })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    expect((await store.getUser('kid'))!.tickets).toBe(0);
  });
  it('アカウントへ移った（合わせた）利用者のコードなら、移った先に配る', async () => {
    const { kid } = await setup();
    const account = (await call<{ user: UserView }>('account', { op: 'signIn' })).user;
    await store.markUser('kid', { movedTo: 'account' });
    const answer = await call<Gift>('admin', { op: 'giveTickets', userCode: kid.userCode, count: 4 });
    expect(answer.gift).toEqual({ userCode: account.userCode, tickets: 4 });
    expect((await store.getUser('account'))!.tickets).toBe(4);
    expect((await store.getUser('kid'))!.tickets).toBe(0);
  });
});

describe('ぶんせき（adminStats）', () => {
  const google = { anonymous: false };
  const stats = async (uid = 'admin', caller = google) => ((await handleCall(deps, uid, { op: 'adminStats' }, caller)) as { stats: WireStats }).stats;
  const setup = async () => {
    const admin = (await call<{ user: UserView }>('admin', { op: 'signIn' })).user;
    const kid = (await call<{ user: UserView }>('kid', { op: 'signIn' })).user;
    deps.adminCodes = [admin.userCode];
    deps.accounts = async (uids) => new Map(uids.filter((u) => u !== 'kid').map((u) => [u, { kind: 'google' as const, email: `${u}@example.test` }]));
    return { admin, kid };
  };
  it('利用者ごとに、頼んだ回数・画像の呼び出し・チケットの残りを数える（管理者の分も数える）', async () => {
    const { admin, kid } = await setup();
    deps.limits = { perDay: 20, perUserDay: 5, maxAttempts: 1 };
    await store.addTickets('kid', 3, 'test', clock);
    const started = await call<{ jobId: string }>('kid', { op: 'startJob', dollId, theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
    await runJob(deps, 'kid', started.jobId);
    const mine = (await handleCall(deps, 'admin', { op: 'startJob', dollId, theme: 'もり', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } }, google)) as { jobId: string };
    await runJob(deps, 'admin', mine.jobId);
    const s = await stats();
    const kidRow = s.users.find((u) => u.userCode === kid.userCode)!;
    expect(kidRow).toMatchObject({ account: { kind: 'unknown' }, admin: false, tickets: 2, free: 2, bought: 0, jobs: 1, parts: 1, kept: 1, failed: 0, ticketsUsed: 1, images: 1, imagesToday: 1, lastAt: clock });
    expect(kidRow.kinds.clothes).toBe(1);
    const adminRow = s.users.find((u) => u.userCode === admin.userCode)!;
    expect(adminRow).toMatchObject({ account: { kind: 'google', email: 'admin@example.test' }, admin: true, jobs: 1, ticketsUsed: 0, images: 1 });
    expect(s.totals).toMatchObject({ users: 2, google: 1, activeUsers: 2, jobs: 2, jobsToday: 2, images: 2, imagesToday: 2, imagesWeek: 2, tickets: 2, ticketsUsed: 1, open: 0 });
    expect(s.limits).toEqual({ perDay: 20, perUserDay: 5 });
    expect(s.days).toHaveLength(14);
    expect(s.days.at(-1)).toEqual({ day: s.today, jobs: 2, images: 2, users: 2 });
    expect(s.recent.map((j) => j.theme).sort()).toEqual(['うみ', 'もり']);
    expect(s.recent.find((j) => j.theme === 'もり')).toMatchObject({ free: true, tickets: 0, userCode: admin.userCode });
    expect(s.truncated).toBe(false);
    // 読むだけ（チケットは変わらない）
    expect((await store.getUser('kid'))!.tickets).toBe(2);
  }, 60_000);
  it('Apple でログインした人も数える。なまえ・メールが無くても落ちない', async () => {
    await setup();
    deps.accounts = async (uids) => new Map(uids.map((u) => [u, { kind: u === 'kid' ? ('apple' as const) : ('google' as const) }]));
    expect((await stats()).totals).toMatchObject({ users: 2, google: 1, apple: 1, anonymous: 0 });
  });
  it('AI の使用量: 企画・描く・点検のトークンを、種類ごとに数える（数えられない AI では、まだ無い）', async () => {
    await setup();
    expect((await stats()).ai).toMatchObject({ from: null, rows: [], usd: 0 });
    // 呼ばれるたびに、決まった使用量を知らせる AI
    const text = (report?: UsageReport): TextAi => ({
      metered: (to) => text(to),
      async json<T>(input: { system: string; prompt: string; schema: Record<string, unknown> }): Promise<T> {
        report?.({ model: 't', ok: true, input: 100, output: 20, image: 0, thought: 30 });
        return fakeText.json<T>(input);
      },
    });
    const image = (report?: UsageReport): ImageAi => ({
      metered: (to) => image(to),
      async generate(input) {
        report?.({ model: 'i', ok: true, input: 1300, output: 1120, image: 1120, thought: 400 });
        return fakeImage.generate(input);
      },
    });
    deps.ai = { text: text(), image: image() };
    deps.limits = { perDay: 20, perUserDay: 5, maxAttempts: 1 };
    const mine = (await handleCall(deps, 'admin', { op: 'startJob', dollId, theme: 'もり', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } }, google)) as { jobId: string };
    await runJob(deps, 'admin', mine.jobId);
    const ai = (await stats()).ai!;
    expect(ai.from).toBe(dayOf(clock));
    expect(ai.pieces.clothes).toBe(1);
    const row = (step: string) => ai.rows.find((r) => r.kind === 'clothes' && r.step === step)!;
    expect(row('draw')).toMatchObject({ calls: 1, failed: 0, input: 1300, output: 1120, image: 1120, thought: 400 });
    expect(row('check')).toMatchObject({ calls: 1, input: 100, output: 20, thought: 30 });
    expect(row('plan').calls).toBeGreaterThanOrEqual(1); // 企画（テーマを測る呼び出しも、ここに数える）
    expect(ai.usd).toBeGreaterThan(0);
  }, 60_000);
  it('管理者でない・匿名（Google でログインしていない）の管理者には、見せない', async () => {
    await setup();
    await expect(stats('kid')).rejects.toSatisfy((e) => codeOf(e) === 'refused');
    await expect(stats('admin', { anonymous: true })).rejects.toSatisfy((e) => codeOf(e) === 'refused');
  });
  it('アカウントを調べられなくても、数は返す。合わせた利用者は、移った先のコードを出す', async () => {
    const { kid } = await setup();
    const account = (await call<{ user: UserView }>('account', { op: 'signIn' })).user;
    await store.markUser('kid', { movedTo: 'account' });
    deps.accounts = async () => {
      throw new Error('down');
    };
    const s = await stats();
    expect(s.users.find((u) => u.userCode === kid.userCode)).toMatchObject({ movedTo: account.userCode, account: { kind: 'unknown' } });
    expect(s.totals.moved).toBe(1);
  });
});
