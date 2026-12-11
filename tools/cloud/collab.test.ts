// @vitest-environment node
// コラボ（v0.80.0）: べつの利用者 2 人（A = さそう人、B = さそわれた人）の写真で、集合写真を 1 枚。チケットは A だけ。できた絵は 2 人のアルバムへ
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ALBUM_MAX, COLLAB_API, COLLAB_FILE, COLLAB_MAX_EACH, SERVER_API } from '../../src/cloud/wire.ts';
import type { WireCollabJoin } from '../../src/cloud/wire.ts';
import { ContentStore } from '../content/manifestEdit.ts';
import { AiError } from '../studio/ai.ts';
import type { ImageAi, TextAi } from '../studio/ai.ts';
import { DollAssets } from '../studio/dollAssets.ts';
import { collectStats } from './analytics.ts';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { ackJob, adoptUser, collabCancel, collabJoin, collabMine, collabOpen, collabView, COLLAB_DAYS, COLLAB_JOIN_PER_DAY, COLLAB_PER_DAY, COLLAB_REPAIR_MS, deleteItem, isCollab, isGroup, offerHandoff, openJobs, runJob, savePhoto, setNickname, signIn, startJob, sweep, syncMirror } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

let dir: string;
let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let dollId: string;
let imageInputs: Buffer[][];
let failImages: boolean;
let clock: number;
let ids: number;
let words: number;
let queued: string[];

const png = (w: number, h: number, r = 200) => sharp({ create: { width: w, height: h, channels: 4, background: { r, g: 40, b: 90, alpha: 1 } } }).png().toBuffer();
const fakeImage: ImageAi = {
  async generate(input) {
    imageInputs.push((input.images ?? []) as Buffer[]);
    if (failImages) throw new AiError('Gemini API のエラー（500）: boom');
    return png(1600, 1200);
  },
};
const fakeText: TextAi = { json: async <T>() => ({ ok: true, reason: '', fix: '' }) as T };

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-collab-'));
  const content = new ContentStore(dir);
  await content.init();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="1000"><circle cx="250" cy="80" r="70" fill="#f0c8a8"/><rect x="170" y="175" width="160" height="700" fill="#f0c8a8"/></svg>`;
  dollId = (await content.addDoll({ name: 'テスト', data: await sharp(Buffer.from(svg)).png().toBuffer() })).id;
  store = new MemoryStore();
  files = new MemoryFiles();
  imageInputs = [];
  failImages = false;
  clock = 1_000_000;
  ids = 0;
  words = 0;
  queued = [];
  deps = {
    store,
    files,
    ai: { text: fakeText, image: fakeImage },
    content: { manifest: () => content.read(), assets: new DollAssets({ readFile: (file) => fs.readFile(path.join(dir, file)).catch(() => null), readTemplates: async () => ({}) }) },
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock,
    newId: () => `job${++ids}`,
    newWord: () => `collabword${++words}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    enqueue: async (uid, jobId) => void queued.push(`${uid}/${jobId}`),
    random: () => 0,
  };
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const tickets = async (uid: string) => (await signIn(deps, uid)).tickets;
// 「そのまま」の写真を n 枚と、チケット left 枚を持つ利用者（写真はチケットを使わない）
async function ready(uid: string, n: number, left: number): Promise<string[]> {
  await signIn(deps, uid);
  if (left > 0) await store.addTickets(uid, left, 'test', clock);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    clock += 1000;
    out.push((await savePhoto(deps, uid, { dollId, picture: await png(600, 600, 10 + out.length * 40 + uid.length) })).id);
  }
  return out;
}
const open = async (uid: string, itemIds: string[]) => {
  const answer = await collabOpen(deps, uid, { itemIds });
  expect(answer.status).toBe('ok');
  return answer.code!;
};
const poses = async (uid: string) => (await store.listItems(uid)).filter((item) => item.item.category === '__pose');
const aJob = async (uid: string) => (await store.listJobs(uid)).find((job) => job.group?.collab);
const mirror = async (uid: string) => (await store.listJobs(uid)).find((job) => job.mirror);
// A（写真 a 枚・チケット t 枚）がさそい、B（写真 b 枚）が参加するところまで
async function joined(a = 1, b = 1, t = 2) {
  const mine = await ready('A', a, t);
  const theirs = await ready('B', b, 0);
  const code = await open('A', mine);
  const answer = await collabJoin(deps, 'B', code, theirs);
  expect(answer.status).toBe('ok');
  return { code, mine, theirs, answer };
}

describe('コラボの印', () => {
  it('版と数', () => {
    expect([SERVER_API, COLLAB_API, COLLAB_MAX_EACH, COLLAB_FILE, COLLAB_DAYS, COLLAB_PER_DAY, COLLAB_JOIN_PER_DAY, COLLAB_REPAIR_MS]).toEqual([28, 26, 2, 'files/collab.webp', 7, 30, 30, 300_000]);
  });
});

describe('つくる（collabOpen）・じぶんの（collabMine）・とりけす（collabCancel）', () => {
  it('印（24 文字）が返り、チケットは引かない。前のリンクは cancelled になる', async () => {
    const mine = await ready('A', 2, 1);
    const first = await open('A', [mine[0]]);
    expect([first.length, await tickets('A'), (await store.getUser('A'))?.collab]).toEqual([24, 1, first]);
    expect(await collabMine(deps, 'A')).toEqual({ status: 'open', code: first, itemIds: [mine[0]] });
    const second = await open('A', mine);
    expect([(await store.getCollab(first))?.status, (await store.getCollab(second))?.status, (await store.getUser('A'))?.collab]).toEqual(['cancelled', 'open', second]);
  });
  it('集合写真・コラボの写真・他人の写真・服・3 枚・0 枚・同じ写真 2 回は pick。チケット 0 枚は no-tickets（管理者は通る）', async () => {
    const mine = await ready('A', 3, 3);
    const other = await ready('B', 1, 0);
    const made = await startJob(deps, 'A', { dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: mine.slice(0, 2) } });
    await runJob(deps, 'A', made.jobId);
    const groupId = (await store.getJob('A', made.jobId))!.candidates[0].itemId!;
    const base = (await store.getItem('A', mine[0]))!;
    await store.putItem('A', { ...base, id: 'my:cloth', item: { ...base.item, id: 'my:cloth', category: 'トップス' } });
    await store.putItem('A', { ...base, id: 'my:co', item: { ...base.item, id: 'my:co', image: { ...base.item.image, file: COLLAB_FILE } } });
    expect([isGroup((await store.getItem('A', 'my:co'))!), isCollab((await store.getItem('A', 'my:co'))!), isCollab((await store.getItem('A', groupId))!)]).toEqual([true, true, false]);
    for (const itemIds of [[groupId], ['my:co'], other, ['my:cloth'], mine, [], [mine[0], mine[0]], ['my:none'], 'x', [5]]) expect((await collabOpen(deps, 'A', { itemIds: itemIds as string[] })).status).toBe('pick');
    expect((await collabOpen(deps, 'B', { itemIds: other })).status).toBe('no-tickets');
    deps.adminCodes = [(await signIn(deps, 'B')).userCode];
    expect((await collabOpen(deps, 'B', { itemIds: other })).status).toBe('ok');
  });
  it('1 日 30 本まで（31 本めは limit）', async () => {
    const mine = await ready('A', 1, 1);
    for (let i = 0; i < COLLAB_PER_DAY; i++) await open('A', mine);
    expect((await collabOpen(deps, 'A', { itemIds: mine })).status).toBe('limit');
  });
  it('ポーズ・画風は、リンクに覚える。形のおかしい頼みは断る', async () => {
    const mine = await ready('A', 1, 1);
    const answer = await collabOpen(deps, 'A', { itemIds: mine, pose: 'custom', poseText: 'うみで ジャンプ' });
    expect((await store.getCollab(answer.code!))?.style).toEqual({ pose: { id: 'custom', text: 'うみで ジャンプ' } });
    await expect(collabOpen(deps, 'A', { itemIds: mine, pose: 'nope' })).rejects.toMatchObject({ code: 'refused' });
  });
  it('とりけす: 自分の open だけ。他人は何も変えない。取り消したあとは null', async () => {
    const mine = await ready('A', 1, 1);
    await ready('B', 1, 0);
    const code = await open('A', mine);
    await collabCancel(deps, 'B', code);
    expect((await store.getCollab(code))?.status).toBe('open');
    await collabCancel(deps, 'A', code);
    expect([(await store.getCollab(code))?.status, await collabMine(deps, 'A'), (await collabView(deps, 'B', code)).status]).toEqual(['cancelled', null, 'gone']);
    await collabCancel(deps, 'A', 'nope');
  });
});

describe('みる（collabView）', () => {
  it('知らない印 unknown／自分 self／ok なら、A の写真のサムネイルが枚数ぶん（A のことは入らない）', async () => {
    const mine = await ready('A', 2, 1);
    await ready('B', 1, 0);
    const code = await open('A', mine);
    expect((await collabView(deps, 'B', 'nope')).status).toBe('unknown');
    expect(await collabView(deps, 'A', code)).toEqual({ status: 'self' });
    const view = await collabView(deps, 'B', code);
    expect([view.status, view.photos?.length, Object.keys(view).sort()]).toEqual(['ok', 2, ['photos', 'status']]);
    expect(view.photos!.every((p) => p.thumb.length > 0 && p.thumbType === 'image/webp')).toBe(true);
  });
  it('8 日後は gone（7 日ちょうどまでは ok）。A の写真を消したら gone', async () => {
    const mine = await ready('A', 2, 1);
    await ready('B', 1, 0);
    const code = await open('A', [mine[0]]);
    clock += COLLAB_DAYS * 86_400_000;
    expect((await collabView(deps, 'B', code)).status).toBe('ok');
    clock += 1;
    expect([(await collabView(deps, 'B', code)).status, await collabMine(deps, 'A')]).toEqual(['gone', null]);
    const again = await open('A', [mine[1]]);
    await deleteItem(deps, 'A', mine[1]);
    expect((await collabView(deps, 'B', again)).status).toBe('gone');
  });
});

describe('はいる（collabJoin）', () => {
  it('A から 1 枚引き、B は引かれない。A に group.collab の仕事、B に写しの仕事ができ、列に入るのは A の仕事だけ', async () => {
    const { code, mine, theirs, answer } = await joined(2, 1, 3);
    const job = (await aJob('A'))!;
    const copy = (await mirror('B'))!;
    expect([await tickets('A'), await tickets('B'), answer.jobId, queued]).toEqual([2, 0, copy.id, [`A/${job.id}`]]);
    expect(job.group).toEqual({ itemIds: mine, collab: { id: code, uid: 'B', itemIds: theirs, mirrorId: copy.id } });
    expect([job.tickets, job.done, job.candidates[0].categoryId, job.candidates[0].status]).toEqual([1, false, '__pose', 'waiting']);
    expect([copy.mirror, copy.tickets, copy.free, copy.done, copy.candidates[0].status, copy.candidates[0].name]).toEqual([{ uid: 'A', jobId: job.id }, 0, true, false, 'waiting', job.candidates[0].name]);
    expect((await store.getCollab(code))?.joined).toMatchObject({ uid: 'B', itemIds: theirs, jobId: job.id, mirrorId: copy.id });
    expect(store.ledger.filter((l) => l.reason.startsWith('job:')).map((l) => l.uid)).toEqual(['A']);
  });
  it('同じ B がもう一度押しても ok。引くのは 1 枚・仕事は 1 つずつ（返事が届かなかったときの押し直し）', async () => {
    const { code, theirs, answer } = await joined();
    const again = await collabJoin(deps, 'B', code, theirs);
    expect(again).toEqual(answer);
    expect([await tickets('A'), (await store.listJobs('A')).length, (await store.listJobs('B')).length]).toEqual([1, 1, 1]);
  });
  it('押し直しが重なって、あとの回が途中でつまずいても、もう引いてあるリンクは open に戻さない（2 枚めを引かせない）', async () => {
    const { code, theirs, answer } = await joined();
    const job = (await aJob('A'))!;
    // あとの回: 仕事がまだ無いように見え（先の回が作る直前）、引く所でつまずく
    const getJob = store.getJob.bind(store);
    let hidden = false;
    store.getJob = async (uid, id) => {
      if (!hidden && uid === 'A' && id === job.id) {
        hidden = true;
        return null;
      }
      return getJob(uid, id);
    };
    const charge = store.chargeAndCreateJob.bind(store);
    let thrown = false;
    store.chargeAndCreateJob = async (...args) => {
      if (!thrown) {
        thrown = true;
        throw new Error('ALREADY_EXISTS');
      }
      return charge(...args);
    };
    expect(await collabJoin(deps, 'B', code, theirs)).toEqual(answer);
    expect([hidden, thrown, (await store.getCollab(code))?.status, await tickets('A'), (await store.listJobs('A')).length]).toEqual([true, true, 'joined', 1, 1]);
  });
  it('直しまでの時間は、関数の時間切れ（180 秒）より、じゅうぶん長い', () => {
    expect(COLLAB_REPAIR_MS).toBeGreaterThanOrEqual(300_000);
  });
  it('2 人が同時に押すと、ok は 1 人だけ・もう 1 人は used。引くのは 1 枚', async () => {
    const mine = await ready('A', 1, 3);
    const b = await ready('B', 1, 0);
    const c = await ready('C', 1, 0);
    const code = await open('A', mine);
    const answers = await Promise.all([collabJoin(deps, 'B', code, b), collabJoin(deps, 'C', code, c)]);
    expect(answers.map((a) => a.status).sort()).toEqual(['ok', 'used']);
    expect([await tickets('A'), (await store.listJobs('A')).length, (await store.listJobs('B')).length + (await store.listJobs('C')).length]).toEqual([2, 1, 1]);
    expect((await collabView(deps, 'C', code)).status).toBe('used');
  });
  it('A のチケットが 0 なら no-tickets。リンクは open のままで、足せば ok', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    const code = await open('A', mine);
    await store.charge('A', 1, 'test', clock);
    expect(await collabJoin(deps, 'B', code, theirs)).toEqual({ status: 'no-tickets' });
    expect([(await store.getCollab(code))?.status, (await store.listJobs('A')).length, (await store.listJobs('B')).length]).toEqual(['open', 0, 0]);
    await store.addTickets('A', 1, 'test', clock);
    expect((await collabJoin(deps, 'B', code, theirs)).status).toBe('ok');
  });
  it('引く所で失敗したら（押さえたあとで足りなくなった）、リンクを open に戻す', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    const code = await open('A', mine);
    const real = store.chargeAndCreateJob.bind(store);
    store.chargeAndCreateJob = async (uid, job, cost, reason, now) => {
      await store.charge('A', 1, 'steal', clock);
      return real(uid, job, cost, reason, now);
    };
    expect(await collabJoin(deps, 'B', code, theirs)).toEqual({ status: 'no-tickets' });
    expect([(await store.getCollab(code))?.status, (await store.getCollab(code))?.joined, (await store.listJobs('B')).length]).toEqual(['open', undefined, 0]);
  });
  it('B の写真の選び直し pick／B のアルバムがいっぱい full-mine／A のアルバムがいっぱい full-theirs／取り消し済み gone／自分 self／知らない unknown。どれも引かない', async () => {
    const mine = await ready('A', 1, 2);
    const theirs = await ready('B', 3, 0);
    const code = await open('A', mine);
    for (const pick of [[], theirs, [theirs[0], theirs[0]], mine, ['my:none'], 'x']) expect((await collabJoin(deps, 'B', code, pick as string[])).status).toBe('pick');
    expect([(await collabJoin(deps, 'A', code, mine)).status, (await collabJoin(deps, 'B', 'nope', theirs.slice(0, 1))).status]).toEqual(['self', 'unknown']);
    await ready('B', ALBUM_MAX - 3, 0);
    expect((await collabJoin(deps, 'B', code, theirs.slice(0, 1))).status).toBe('full-mine');
    const c = await ready('C', 1, 0);
    await ready('A', ALBUM_MAX - 1, 0);
    expect((await collabJoin(deps, 'C', code, c)).status).toBe('full-theirs');
    await collabCancel(deps, 'A', code);
    expect((await collabJoin(deps, 'C', code, c)).status).toBe('gone');
    expect([await tickets('A'), (await store.listJobs('A')).length]).toEqual([2, 0]);
  });
  it('1 日 30 回まで（31 回めは limit。リンクは使われない）', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    const code = await open('A', mine);
    for (let i = 0; i < COLLAB_JOIN_PER_DAY; i++) await store.countUse('collab-join', 'B', new Date(clock).toISOString().slice(0, 10), COLLAB_JOIN_PER_DAY);
    expect(await collabJoin(deps, 'B', code, theirs)).toEqual({ status: 'limit' });
    expect((await store.getCollab(code))?.status).toBe('open');
  });
  it('直し: joined なのに A の仕事が無く、5 分たったら open に戻る（それまでは used）', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    await ready('C', 1, 0);
    const code = await open('A', mine);
    await store.updateCollab(code, (c) => ({ ...c, status: 'joined', joined: { uid: 'B', itemIds: theirs, jobId: 'lost', mirrorId: 'lost-m', owner: 'A', at: clock } }));
    clock += COLLAB_REPAIR_MS;
    expect((await collabView(deps, 'C', code)).status).toBe('used');
    clock += 1;
    expect([(await collabView(deps, 'C', code)).status, (await store.getCollab(code))?.status, await tickets('A')]).toEqual(['ok', 'open', 1]);
  });
  it('じぶんの: open → joined（A が結果を見るまで）→ null', async () => {
    const { code, mine } = await joined();
    const job = (await aJob('A'))!;
    expect(await collabMine(deps, 'A')).toEqual({ status: 'joined', jobId: job.id });
    expect((await collabOpen(deps, 'A', { itemIds: mine })).status).toBe('ok');
    await collabCancel(deps, 'A', (await store.getUser('A'))!.collab!);
    await store.setUserCollab('A', code);
    await runJob(deps, 'A', job.id);
    await ackJob(deps, 'A', job.id);
    expect(await collabMine(deps, 'A')).toBeNull();
  });
  it('A が、匿名からアカウントへ移っていても、移った先から引いて、移った先の仕事になる（じぶんの・とりけす も、移った先で効く）', async () => {
    const mine = await ready('anon', 1, 1);
    const theirs = await ready('B', 1, 0);
    const code = await open('anon', mine);
    await signIn(deps, 'G');
    expect((await adoptUser(deps, 'G', await offerHandoff(deps, 'anon'))).status).toBe('done');
    expect([(await store.getUser('G'))?.collab, await collabMine(deps, 'G')]).toEqual([code, { status: 'open', code, itemIds: mine }]);
    expect((await collabView(deps, 'G', code)).status).toBe('self');
    expect((await collabJoin(deps, 'B', code, theirs)).status).toBe('ok');
    expect([await tickets('G'), !!(await aJob('G')), (await mirror('B'))?.mirror?.uid]).toEqual([0, true, 'G']);
  });
  it('関数の入口（handleCall）: 5 つの op が通る。itemIds が配列でない・5 個以上、code が長すぎる、は断る', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    const opened = (await handleCall(deps, 'A', { op: 'collabOpen', itemIds: mine, pose: 'peace' })) as { status: string; code: string };
    expect(opened.status).toBe('ok');
    expect(await handleCall(deps, 'A', { op: 'collabMine' })).toEqual({ collab: { status: 'open', code: opened.code, itemIds: mine } });
    expect(((await handleCall(deps, 'B', { op: 'collabView', code: opened.code })) as { status: string }).status).toBe('ok');
    expect(((await handleCall(deps, 'B', { op: 'collabJoin', code: opened.code, itemIds: theirs })) as WireCollabJoin).status).toBe('ok');
    expect(await handleCall(deps, 'A', { op: 'collabCancel', code: opened.code })).toEqual({ ok: true });
    for (const bad of [{ op: 'collabOpen', itemIds: 'x' }, { op: 'collabOpen', itemIds: ['a', 'b', 'c', 'd', 'e'] }, { op: 'collabJoin', code: opened.code, itemIds: null }, { op: 'collabView', code: 'x'.repeat(201) }]) await expect(handleCall(deps, 'B', bad)).rejects.toMatchObject({ code: 'refused' });
  });
});

describe('つくる所（runJob）と、写しの仕事', () => {
  it('なまえ（v0.89.0）: リンクの中身に、さそった人の なまえ。できた写真は、A の側に B の、B の側に A の なまえ', async () => {
    const mine = await ready('A', 1, 1);
    const theirs = await ready('B', 1, 0);
    const code = await open('A', mine);
    expect((await collabView(deps, 'B', code)).from).toBeUndefined();
    await setNickname(deps, 'A', 'あいこ');
    await setNickname(deps, 'B', 'ゆうと');
    expect(await collabView(deps, 'B', code)).toMatchObject({ status: 'ok', from: 'あいこ' });
    expect((await collabJoin(deps, 'B', code, theirs)).status).toBe('ok');
    expect(await runJob(deps, 'A', (await aJob('A'))!.id)).toBe('done');
    expect([(await poses('A')).find(isCollab)?.from, (await poses('B')).find(isCollab)?.from]).toEqual(['ゆうと', 'あいこ']);
    // あとで なまえ を変えると、相手の一覧では新しい なまえ
    await setNickname(deps, 'A', 'あいちゃん');
    await setNickname(deps, 'B', '');
    const listed = async (uid: string) => ((await handleCall(deps, uid, { op: 'items' })) as { items: { item: { image: { file: string } }; from?: string }[] }).items.find((i) => i.item.image.file === COLLAB_FILE)?.from;
    expect([await listed('A'), await listed('B')]).toEqual([undefined, 'あいちゃん']);
  });
  it('できたら、A と B のアルバムに 1 枚ずつ（絵の名前はコラボの印・中身は同じ・置き場は別）。写しの仕事は kept・done。AI に渡る絵は A → B の順', async () => {
    const { mine, theirs } = await joined(2, 2, 1);
    const job = (await aJob('A'))!;
    expect(await runJob(deps, 'A', job.id)).toBe('done');
    const a = (await poses('A')).find((item) => isCollab(item))!;
    const b = (await poses('B')).find((item) => isCollab(item))!;
    const copy = (await mirror('B'))!;
    expect([a.item.image.file, b.item.image.file, b.item.name, b.id, b.item.id]).toEqual([COLLAB_FILE, COLLAB_FILE, a.item.name, `my:${copy.id}-0-1`, `my:${copy.id}-0-1`]);
    expect([copy.done, copy.candidates[0].status, copy.candidates[0].itemId, await tickets('A'), await tickets('B')]).toEqual([true, 'kept', b.id, 0, 0]);
    for (const file of [a.item.image.file, a.item.thumb]) {
      expect(b.paths[file].startsWith('users/B/')).toBe(true);
      expect((await files.get(b.paths[file]))!.equals((await files.get(a.paths[file]))!)).toBe(true);
    }
    expect(imageInputs[0].length).toBe(4);
    const sources = await Promise.all([...mine.map((id) => ['A', id] as const), ...theirs.map((id) => ['B', id] as const)].map(async ([uid, id]) => {
      const item = (await store.getItem(uid, id))!;
      return (await sharp((await files.get(item.paths[item.item.image.file]))!).flatten({ background: '#ffffff' }).raw().toBuffer())[0];
    }));
    expect(await Promise.all(imageInputs[0].map(async (buffer) => (await sharp(buffer).raw().toBuffer())[0]))).toEqual(sources);
    // もう一度呼ばれても、B に 2 枚めは入らない
    await runJob(deps, 'A', job.id);
    expect([(await poses('A')).filter(isCollab).length, (await poses('B')).filter(isCollab).length]).toEqual([1, 1]);
    // コラボの写真は、次の集合写真・コラボに選べない
    expect((await collabOpen(deps, 'B', { itemIds: [b.id] })).status).toBe('pick');
    await expect(startJob(deps, 'A', { dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: [a.id, mine[0]] } })).rejects.toMatchObject({ code: 'refused' });
  });
  it('できなかったら、A に 1 枚戻り、写しの仕事は failed・done（チケットの文なし・B には戻さない）', async () => {
    await joined();
    failImages = true;
    const job = (await aJob('A'))!;
    await runJob(deps, 'A', job.id);
    const copy = (await mirror('B'))!;
    expect([await tickets('A'), await tickets('B'), copy.done, copy.candidates[0].status, copy.candidates[0].notes]).toEqual([2, 0, true, 'failed', ['コラボしゃしんを つくれませんでした']]);
    expect([(await poses('A')).filter(isCollab).length, (await poses('B')).filter(isCollab).length, store.ledger.filter((l) => l.uid === 'B' && l.reason.startsWith('refund')).length]).toEqual([0, 0, 0]);
    expect((await openJobs(deps, 'B')).map((j) => j.id)).toEqual([copy.id]);
    expect(await tickets('B')).toBe(0);
  });
  it('B への写しに失敗したら、A の絵は残り・A には戻さず、写しの仕事は failed（うけとれませんでした）。書きかけは残さない', async () => {
    await joined();
    const put = files.put.bind(files);
    files.put = async (p, data, type) => {
      if (p.startsWith('users/B/')) throw new Error('boom');
      return put(p, data, type);
    };
    const job = (await aJob('A'))!;
    await runJob(deps, 'A', job.id);
    const copy = (await mirror('B'))!;
    expect([(await poses('A')).filter(isCollab).length, (await poses('B')).filter(isCollab).length, await tickets('A')]).toEqual([1, 0, 1]);
    expect([copy.done, copy.candidates[0].status, copy.candidates[0].notes]).toEqual([true, 'failed', ['しゃしんを うけとれませんでした']]);
  });
  it('写しが 2 つ重なって、片方が届けたあとに、もう片方がつまずいても、届いた絵は消さない', async () => {
    await joined();
    const job = (await aJob('A'))!;
    const put = files.put.bind(files);
    let first = true;
    files.put = async (p, data, type) => {
      if (first && p.startsWith('users/B/')) {
        first = false;
        await syncMirror(deps, 'A', job.id); // もう片方が、先に届け終える
        throw new Error('boom');
      }
      return put(p, data, type);
    };
    await runJob(deps, 'A', job.id);
    const copy = (await mirror('B'))!;
    const got = (await poses('B')).filter(isCollab);
    expect([first, got.length, copy.done, copy.candidates[0].status]).toEqual([false, 1, true, 'kept']);
    for (const file of Object.values(got[0].paths)) expect(await files.get(file)).toBeTruthy();
  });
  it('B の写真が、押したあとに消されたら、できなかった（A に戻る）', async () => {
    const { theirs } = await joined();
    await deleteItem(deps, 'B', theirs[0]);
    await runJob(deps, 'A', (await aJob('A'))!.id);
    expect([await tickets('A'), imageInputs.length, (await mirror('B'))!.candidates[0].status]).toEqual([2, 0, 'failed']);
  });
  it('写しの仕事は、runJob・見回りが動かさない（列に入れない・払い戻さない・24 時間でも A の結末を待つ）。A が終わっていれば、見回りが閉じる', async () => {
    await joined();
    const copy = (await mirror('B'))!;
    const job = (await aJob('A'))!;
    queued = [];
    expect(await runJob(deps, 'B', copy.id)).toBe('done');
    clock += 10 * 60_000;
    await sweep(deps);
    expect([queued.some((q) => q.startsWith('B/')), (await mirror('B'))!.done, imageInputs.length]).toEqual([false, false, 0]);
    // A の仕事はできたが、写しの前に止まった、という形を作る
    const real = store.getJob.bind(store);
    let hide = true;
    store.getJob = async (uid, id) => (hide && uid === 'B' && id === copy.id ? Promise.reject(new Error('down')) : real(uid, id));
    await runJob(deps, 'A', job.id);
    hide = false;
    expect([(await real('A', job.id))!.done, (await real('B', copy.id))!.done]).toEqual([true, false]);
    await sweep(deps);
    expect([(await mirror('B'))!.candidates[0].status, (await poses('B')).filter(isCollab).length]).toEqual(['kept', 1]);
  });
  it('24 時間たって打ち切られたら、A に戻り、写しの仕事も閉じる', async () => {
    await joined();
    clock += 25 * 3_600_000;
    await sweep(deps);
    expect([await tickets('A'), (await aJob('A'))!.done, (await mirror('B'))!.done, (await mirror('B'))!.candidates[0].status]).toEqual([2, true, true, 'failed']);
  });
  it('B が、押したあとにアカウントへ移っていたら、できた絵は、移った先のアルバムに入る', async () => {
    await joined();
    await signIn(deps, 'G');
    await adoptUser(deps, 'G', await offerHandoff(deps, 'B'));
    await runJob(deps, 'A', (await aJob('A'))!.id);
    expect([(await poses('G')).filter(isCollab).length, (await poses('B')).length]).toEqual([1, 0]);
  });
  it('ぶんせき: 写しの仕事は、頼んだ数に入れない', async () => {
    await joined();
    await runJob(deps, 'A', (await aJob('A'))!.id);
    const stats = await collectStats(deps);
    const b = (await signIn(deps, 'B')).userCode;
    expect([stats.users.find((u) => u.userCode === b)?.jobs ?? 0, stats.totals.jobs]).toEqual([0, 1]);
  });
});
