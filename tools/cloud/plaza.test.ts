// @vitest-environment node
// ひろば（v0.89.0）: 着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める。ほかの人へは、絵だけを返す
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PLAZA_BIG_HEIGHT, PLAZA_BIG_WIDTH, PLAZA_OTHERS_MAX, PLAZA_SPRITE_BYTES, PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH } from '../../src/cloud/wire.ts';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { handleAdmin } from './adminApi.ts';
import { PLAZA_DAYS, PLAZA_POST_PER_DAY, HEART_GAP_MS, HEART_WINDOW_MS, plazaBig, plazaBigPath, plazaLeave, plazaPath, plazaPost, plazaPulse, plazaRemove, plazaSweep, plazaView, roomOpen } from './plaza.ts';
import { sweep } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

// 本物の絵（サーバーは、絵の縦横も確かめる）。seed で、中身（色）を変えられる
const image = (w: number, h: number, seed = 0) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 200, g: (seed * 37) % 256, b: 90, alpha: 0.5 } } });
const url = (type: 'webp' | 'png', data: Buffer) => `data:image/${type};base64,${data.toString('base64')}`;
let webpData: Buffer;
let WEBP: string;
let PNG: string;
const webpBytes = () => webpData;
beforeAll(async () => {
  webpData = await image(120, 300).webp().toBuffer();
  WEBP = url('webp', webpData);
  PNG = url('png', await image(120, 300).png().toBuffer());
});
const named = { anonymous: false };
const guest = { anonymous: true };

let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let clock: number;
let lot: number;
let room: string; // みんなが出す ひろば（作ったのは owner-user）

beforeEach(async () => {
  store = new MemoryStore();
  files = new MemoryFiles();
  clock = 1_700_000_000_000;
  lot = 0;
  let ids = 0;
  deps = {
    store,
    files,
    ai: {} as CoreDeps['ai'],
    content: {} as CoreDeps['content'],
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock,
    newId: () => `id${++ids}`,
    newWord: () => `word${++ids}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    enqueue: async () => undefined,
    random: () => lot,
  };
  room = (await roomOpen(deps, 'owner-user', named)).code!;
});

// 共通の ひろば（room なし。v0.102.0 で無くした）に残っている、前に出したドール
async function leftover(uid: string): Promise<string> {
  await store.putPlaza({ uid, dollId: 'doll', type: 'webp', createdAt: clock, rand: 0, key: `key-${uid}`, big: 'webp' });
  await files.put(plazaPath(uid), webpBytes(), 'image/webp');
  await files.put(plazaBigPath(uid), webpBytes(), 'image/webp');
  return `key-${uid}`;
}

// n 人が投稿する（rand は 0, 1/n, 2/n, … と並ぶ）
async function crowd(n: number): Promise<string[]> {
  const uids: string[] = [];
  for (let i = 0; i < n; i++) {
    lot = i / n;
    const uid = `user-number-${i}`;
    expect((await plazaPost(deps, uid, named, { dollId: 'doll', picture: WEBP, room })).status).toBe('ok');
    uids.push(uid);
  }
  return uids;
}
const unique = (list: string[]) => new Set(list).size === list.length;

describe('ひろば: 投稿', () => {
  it('匿名の投稿は guest で断り、何も保存しない', async () => {
    expect(await plazaPost(deps, 'u1', guest, { dollId: 'doll', picture: WEBP, room })).toEqual({ status: 'guest' });
    expect(await store.getPlaza('u1', room)).toBeNull();
    expect(await files.get(plazaPath('u1', room))).toBeNull();
  });

  it('投稿すると、絵と記録が残る（WebP・PNG）', async () => {
    lot = 0.25;
    expect(await plazaPost(deps, 'u1', named, { dollId: 'doll-a', picture: WEBP, room })).toEqual({ status: 'ok' });
    expect(await store.getPlaza('u1', room)).toEqual({ uid: 'u1', dollId: 'doll-a', type: 'webp', createdAt: clock, rand: 0.25, key: expect.any(String), pid: expect.any(String) });
    expect((await files.get(plazaPath('u1', room)))?.equals(webpBytes())).toBe(true);
    expect(await plazaPost(deps, 'u2', named, { dollId: 'doll-b', picture: PNG, room })).toEqual({ status: 'ok' });
    expect((await store.getPlaza('u2', room))?.type).toBe('png');
  });

  it('出し直すと上書き（1 人 1 体）', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll-a', picture: WEBP, room });
    await plazaPost(deps, 'u1', named, { dollId: 'doll-b', picture: PNG, room });
    const all = await store.listPlaza(10, undefined, room);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dollId: 'doll-b', type: 'png' });
  });

  it('形式がちがう絵は refused', async () => {
    const post = (picture: string) => plazaPost(deps, 'u1', named, { dollId: 'doll', picture, room });
    expect((await post('data:image/jpeg;base64,' + webpBytes().toString('base64'))).status).toBe('refused');
    expect((await post('data:image/webp;base64,' + Buffer.alloc(40).toString('base64'))).status).toBe('refused');
    expect((await post('data:image/png;base64,' + webpBytes().toString('base64'))).status).toBe('refused'); // 中身は WebP
    expect((await post(url('webp', await image(120, 300).jpeg().toBuffer()))).status).toBe('refused'); // 中身は JPEG
    expect((await post('nonsense')).status).toBe('refused');
    expect(await store.getPlaza('u1', room)).toBeNull();
  });

  it('200KB を超える絵は refused', async () => {
    // 384×384 の、でたらめな色の PNG（縮まないので、大きい）
    const noise = Buffer.alloc(384 * 384 * 4);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919 + ((i * i) % 251)) & 255;
    const big = await sharp(noise, { raw: { width: 384, height: 384, channels: 4 } }).png({ compressionLevel: 0 }).toBuffer();
    expect(big.length).toBeGreaterThan(PLAZA_SPRITE_BYTES);
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: url('png', big), room })).status).toBe('refused');
  });

  it('縦横が大きすぎる絵は refused（小さなファイルでも、開くと巨大な絵で、見た人の端末を止めないように）', async () => {
    const post = async (w: number, h: number, type: 'webp' | 'png' = 'png') => (await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: url(type, await (type === 'png' ? image(w, h).png() : image(w, h).webp()).toBuffer()), room })).status;
    expect(await post(PLAZA_SPRITE_WIDTH, PLAZA_SPRITE_HEIGHT)).toBe('ok');
    expect(await post(PLAZA_SPRITE_WIDTH, PLAZA_SPRITE_HEIGHT, 'webp')).toBe('ok');
    expect(await post(PLAZA_SPRITE_WIDTH, PLAZA_SPRITE_HEIGHT + 1)).toBe('refused');
    expect(await post(PLAZA_SPRITE_WIDTH + 1, PLAZA_SPRITE_HEIGHT)).toBe('refused');
    expect(await post(6000, 6000)).toBe('refused'); // 1 色なので、ファイルは小さい
    expect(await post(6000, 6000, 'webp')).toBe('refused');
  });

  it('頭だけ絵に見えて、中身がこわれている絵は refused', async () => {
    const broken = Buffer.concat([webpBytes().subarray(0, 30), Buffer.alloc(200)]);
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: url('webp', broken), room })).status).toBe('refused');
  });

  it('止められている利用者は refused', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room });
    await store.setPlazaBlocked('u1', true);
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('refused');
  });

  it('1 日 21 回めは limit', async () => {
    for (let i = 0; i < PLAZA_POST_PER_DAY; i++) expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('ok');
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('limit');
  });

  it('取り下げると、絵も記録も消える。無くても失敗しない', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room });
    await plazaLeave(deps, 'u1', room);
    expect(await store.getPlaza('u1', room)).toBeNull();
    expect(await files.get(plazaPath('u1', room))).toBeNull();
    await expect(plazaLeave(deps, 'u1', room)).resolves.toBeUndefined();
  });
});

describe('ひろば: ハート（v0.94.0）', () => {
  it('ハートを出すと、同じ ひろば を見ている人に、そのドールの key で届く（uid は返さない）', async () => {
    const [a, b] = await crowd(2);
    const keyOfA = (await plazaView(deps, a, room)).dolls[0].key;
    expect(keyOfA).toEqual(expect.any(String));
    // b から見た a のドールも、同じ key
    expect((await plazaView(deps, b, room)).dolls.some((d) => d.key === keyOfA && !d.mine)).toBe(true);
    clock += 10_000;
    const sent = await plazaPulse(deps, a, { heart: true, room });
    expect(sent).toEqual({ now: clock, hearts: [{ key: keyOfA, at: clock }] });
    clock += 2_000;
    const seen = await plazaPulse(deps, b, { room });
    expect(seen).toEqual({ now: clock, hearts: [{ key: keyOfA, at: clock - 2_000 }] });
    expect(JSON.stringify(seen)).not.toContain(a);
    // since より古いハートは、返さない
    expect((await plazaPulse(deps, b, { since: clock - 1_000, room })).hearts).toEqual([]);
  });

  it('ドールを出していない人のハートは、何も書かない。続けて押しても、間が短ければ 1 回', async () => {
    const [a] = await crowd(1);
    expect((await plazaPulse(deps, 'visitor', { heart: true, room })).hearts).toEqual([]);
    await plazaPulse(deps, a, { heart: true, room });
    const first = clock;
    clock += HEART_GAP_MS - 1;
    expect((await plazaPulse(deps, a, { heart: true, since: 0, room })).hearts.map((h) => h.at)).toEqual([first]);
    clock += 1;
    expect((await plazaPulse(deps, a, { heart: true, since: 0, room })).hearts.map((h) => h.at)).toEqual([clock]);
    // 古いハートは、since を 0 にしても返さない
    clock += HEART_WINDOW_MS + 1;
    expect((await plazaPulse(deps, a, { since: 0, room })).hearts).toEqual([]);
  });

  it('ハートは、その ひろば の中だけ。形のちがう あいことば は、空', async () => {
    const [a] = await crowd(1);
    lot = 0.5; // べつの あいことば になるように
    const other = (await roomOpen(deps, 'other-owner', named)).code!;
    await plazaPost(deps, a, named, { dollId: 'doll', picture: WEBP, room: other });
    clock += 5_000;
    expect((await plazaPulse(deps, a, { heart: true, room })).hearts).toHaveLength(1);
    expect((await plazaPulse(deps, 'visitor', { room: other })).hearts).toEqual([]);
    expect((await plazaPulse(deps, 'visitor', { room: room.toLowerCase() })).hearts).toHaveLength(1);
    expect((await plazaPulse(deps, 'visitor', { room: '???' })).hearts).toEqual([]);
  });

  it('出し直すと、key が変わる', async () => {
    const [a] = await crowd(1);
    const before = (await plazaView(deps, a, room)).dolls[0].key;
    clock += 1;
    await plazaPost(deps, a, named, { dollId: 'doll', picture: WEBP, room });
    expect((await plazaView(deps, a, room)).dolls[0].key).not.toBe(before);
  });
});

describe('ひろば: 大きい絵（v0.95.0）', () => {
  const bigOf = async (w = 300, h = 750) => url('webp', await image(w, h, 5).webp().toBuffer());

  it('大きい絵も出すと、見る人には big の印だけ。大きい絵は、key で 1 枚だけ取る', async () => {
    const BIG = await bigOf();
    expect(await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, big: BIG, room })).toEqual({ status: 'ok' });
    const [doll] = (await plazaView(deps, 'visitor', room)).dolls;
    expect(doll.picture).toBe(WEBP);
    expect(doll.big).toBe(true);
    expect(await plazaBig(deps, { key: doll.key!, room })).toEqual({ picture: BIG });
    expect(await plazaBig(deps, { key: 'no-such-key', room })).toEqual({});
  });

  it('大きい絵なしの投稿（古いアプリ）には、big の印が無い。出し直すと、前の大きい絵は消える', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, big: await bigOf(), room });
    clock += 1;
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room });
    const [doll] = (await plazaView(deps, 'visitor', room)).dolls;
    expect(doll.big).toBeUndefined();
    expect(await files.get(plazaBigPath('u1', room))).toBeNull();
    expect(await plazaBig(deps, { key: doll.key!, room })).toEqual({});
  });

  it('受け取れない大きい絵（縦横が上限より大きい・こわれている）は、大きい絵だけ捨てる（投稿は通る）', async () => {
    for (const bad of [await bigOf(100, PLAZA_BIG_HEIGHT + 1), await bigOf(PLAZA_BIG_WIDTH + 1, 100), 'data:image/webp;base64,AAAA']) {
      expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, big: bad, room })).status).toBe('ok');
      expect((await plazaView(deps, 'visitor', room)).dolls[0].big).toBeUndefined();
      expect(await files.get(plazaBigPath('u1', room))).toBeNull();
    }
  });

  it('取り下げると、大きい絵も消える', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, big: await bigOf(), room });
    const key = (await plazaView(deps, 'visitor', room)).dolls[0].key!;
    await plazaLeave(deps, 'u1', room);
    expect(await files.get(plazaBigPath('u1', room))).toBeNull();
    expect(await plazaBig(deps, { key, room })).toEqual({});
  });

  it('大きい絵は、その ひろば の あいことば と一緒のときだけ', async () => {
    const BIG = await bigOf();
    await plazaPost(deps, 'owner-user', named, { dollId: 'doll', picture: WEBP, big: BIG, room });
    const key = (await plazaView(deps, 'visitor', room)).dolls[0].key!;
    expect(await handleCall(deps, 'visitor', { op: 'plazaBig', key, room })).toEqual({ picture: BIG });
    lot = 0.5; // べつの あいことば になるように
    expect(await plazaBig(deps, { key, room: (await roomOpen(deps, 'other-owner', named)).code! })).toEqual({});
    expect(await plazaBig(deps, { key, room: '???' })).toEqual({});
  });
});

describe('ひろば: 見る', () => {
  it('自分が先頭で mine、ほかは 20 体まで、uid を返さない', async () => {
    const uids = await crowd(25);
    lot = 0;
    const view = await plazaView(deps, uids[3], room);
    expect(view.dolls).toHaveLength(PLAZA_OTHERS_MAX + 1);
    expect(view.dolls[0]).toEqual({ picture: WEBP, mine: true, key: expect.any(String), pid: expect.any(String) });
    expect(view.dolls.slice(1).every((d) => d.mine === undefined)).toBe(true);
    const text = JSON.stringify(view);
    for (const uid of uids) expect(text).not.toContain(uid);
  });

  it('未投稿・匿名でも見られる（mine なし）', async () => {
    await crowd(3);
    const view = await plazaView(deps, 'visitor', room);
    expect(view.dolls).toHaveLength(3);
    expect(view.dolls.some((d) => d.mine)).toBe(false);
  });

  it('20 体に足りないとき、同じドールを 2 回返さない', async () => {
    const uids = await crowd(5);
    // 絵を 1 人ずつ変えて、重なりを見分ける
    for (const [i, uid] of uids.entries()) await files.put(plazaPath(uid, room), await image(10, 10, i + 1).webp().toBuffer(), 'image/webp');
    lot = 0.99;
    const view = await plazaView(deps, uids[0], room);
    expect(view.dolls).toHaveLength(5);
    expect(unique(view.dolls.map((d) => d.picture))).toBe(true);
    expect(view.dolls.filter((d) => d.mine)).toHaveLength(1);
  });

  it('くじが端をまたいでも 20 体そろう', async () => {
    const uids = await crowd(25);
    for (const [i, uid] of uids.entries()) await files.put(plazaPath(uid, room), await image(10, 10, i + 1).webp().toBuffer(), 'image/webp');
    lot = 0.9;
    const view = await plazaView(deps, uids[0], room);
    expect(view.dolls).toHaveLength(PLAZA_OTHERS_MAX + 1);
    expect(unique(view.dolls.map((d) => d.picture))).toBe(true);
  });

  it('ひろばが空なら dolls は []', async () => {
    expect(await plazaView(deps, 'visitor', room)).toEqual({ dolls: [], now: clock });
  });

  it('絵のファイルが無い記録は飛ばす', async () => {
    const uids = await crowd(3);
    await files.removeAll(plazaPath(uids[1], room));
    expect((await plazaView(deps, 'visitor', room)).dolls).toHaveLength(2);
  });
});

describe('ひろば: 受け口', () => {
  it('plazaView は、あいことばを知っていれば、だれでも呼べる', async () => {
    expect(await handleCall(deps, 'u1', { op: 'plazaView', room })).toEqual({ dolls: [], now: clock });
  });
  it('plazaPost は、匿名なら guest', async () => {
    expect(await handleCall(deps, 'u1', { op: 'plazaPost', dollId: 'doll', picture: WEBP, room }, guest)).toEqual({ status: 'guest' });
  });
  it('plazaPost → plazaLeave', async () => {
    expect(await handleCall(deps, 'u1', { op: 'plazaPost', dollId: 'doll', picture: WEBP, room }, named)).toEqual({ status: 'ok' });
    expect(await store.getPlaza('u1', room)).not.toBeNull();
    expect(await handleCall(deps, 'u1', { op: 'plazaLeave', room }, named)).toEqual({ ok: true });
    expect(await store.getPlaza('u1', room)).toBeNull();
  });
  it('plazaPost: dollId・picture が文字列でなければ断る', async () => {
    await expect(handleCall(deps, 'u1', { op: 'plazaPost', dollId: 1, picture: WEBP, room }, named)).rejects.toThrow();
    await expect(handleCall(deps, 'u1', { op: 'plazaPost', dollId: 'doll', room }, named)).rejects.toThrow();
  });
  // v0.102.0: 共通の ひろば は無くした。古いアプリは room なしで呼ぶので、「だれもいない・背景なし」と答える（まだ消えていないドールも、見せない）
  it('room の無い呼び出し（共通の ひろば）は、出せない・何も見えない', async () => {
    const key = await leftover('u2');
    expect(await handleCall(deps, 'u1', { op: 'plazaPost', dollId: 'doll', picture: WEBP }, named)).toEqual({ status: 'refused' });
    expect(await store.getPlaza('u1')).toBeNull();
    expect(await handleCall(deps, 'u1', { op: 'plazaView' })).toEqual({ dolls: [], now: clock });
    expect(await handleCall(deps, 'u1', { op: 'plazaBig', key })).toEqual({});
    expect(await handleCall(deps, 'u1', { op: 'plazaStage' })).toEqual({});
    expect(await handleCall(deps, 'u2', { op: 'plazaPulse', heart: true, heartTo: key, since: 0 }, named)).toEqual({ now: clock, hearts: [] });
    expect((await store.getPlaza('u2'))?.heartAt).toBeUndefined();
    // 自分のドールを下げることは、できる
    expect(await handleCall(deps, 'u2', { op: 'plazaLeave' }, named)).toEqual({ ok: true });
    expect(await store.getPlaza('u2')).toBeNull();
    expect(await files.get(plazaPath('u2'))).toBeNull();
  });
});

const DAY = 24 * 60 * 60 * 1000;
describe('共通の ひろば（v0.102.0 で無くした）の掃除', () => {
  it('30 日たった投稿だけ、掃除で消える', async () => {
    await leftover('old');
    clock += DAY;
    await leftover('new');
    clock += (PLAZA_DAYS - 1) * DAY + 1;
    expect(await plazaSweep(deps)).toBe(1);
    expect(await store.getPlaza('old')).toBeNull();
    expect(await files.get(plazaPath('old'))).toBeNull();
    expect(await store.getPlaza('new')).not.toBeNull();
    expect(await files.get(plazaPath('new'))).not.toBeNull();
  });

  it('ちょうど 30 日の投稿は、まだ残る', async () => {
    await leftover('u1');
    clock += PLAZA_DAYS * DAY;
    expect(await plazaSweep(deps)).toBe(0);
  });

  it('毎時の sweep が、ひろばの掃除もする。掃除が失敗しても sweep は通る', async () => {
    await leftover('old');
    clock += PLAZA_DAYS * DAY + 1;
    await sweep(deps);
    expect(await store.getPlaza('old')).toBeNull();
    store.listPlazaBefore = async () => {
      throw new Error('boom');
    };
    await expect(sweep(deps)).resolves.toBe(0);
  });
});

describe('ひろば: 作者の手段', () => {
  it('消す: 絵と記録が消え（共通の ひろば に残っていた分も）、出し直しは refused。もどすと、また出せる', async () => {
    await leftover('u1');
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room });
    await plazaRemove(deps, 'u1');
    expect(await store.getPlaza('u1', room)).toBeNull();
    expect(await store.getPlaza('u1')).toBeNull();
    expect(await files.get(plazaPath('u1', room))).toBeNull();
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('refused');
    await store.setPlazaBlocked('u1', false);
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('ok');
  });

  it('PC スタジオ: plazaRemove・plazaUnblock は利用者コードで。users に印が出る', async () => {
    await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room });
    const userCode = (await store.getUser('u1'))!.userCode;
    const blocked = async () => ((await handleAdmin(deps, { op: 'users' })) as { users: { userCode: string; plazaBlocked?: boolean }[] }).users.find((u) => u.userCode === userCode)?.plazaBlocked;
    expect(await blocked()).toBeUndefined();
    expect(await handleAdmin(deps, { op: 'plazaRemove', userCode })).toEqual({ ok: true });
    expect(await store.getPlaza('u1', room)).toBeNull();
    expect(await blocked()).toBe(true);
    expect((await plazaPost(deps, 'u1', named, { dollId: 'doll', picture: WEBP, room })).status).toBe('refused');
    expect(await handleAdmin(deps, { op: 'plazaUnblock', userCode })).toEqual({ ok: true });
    expect(await blocked()).toBeUndefined();
    await expect(handleAdmin(deps, { op: 'plazaRemove', userCode: 'ZZZZ9999' })).rejects.toThrow();
  });
  it('v0.102.0: 共通の ひろば の一覧・背景の口は、もう無い', async () => {
    for (const op of ['plaza', 'plazaStage', 'plazaStageSet']) await expect(handleAdmin(deps, { op }), op).rejects.toThrow();
  });
});
