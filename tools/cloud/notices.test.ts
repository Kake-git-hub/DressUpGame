// @vitest-environment node
// 新着の知らせ（v0.97.0）: まだ見ていない を数える・知らせの宛先の op
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { noticesCall, noticesOf } from './notices.ts';
import { plazaPost, roomOpen } from './plaza.ts';
import { CHAT_GAP_MS, mailRead, mailSend, pidOf } from './plazaChat.ts';
import { ackJob } from './studioCore.ts';
import type { JobDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

let WEBP: string;
beforeAll(async () => {
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r: 200, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  WEBP = `data:image/webp;base64,${data.toString('base64')}`;
});
const named = { anonymous: false };
const NONE = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [] };

let store: MemoryStore;
let deps: CoreDeps;
let clock: number;
let room: string;

const job = (id: string, extra: Partial<JobDoc> = {}): JobDoc => ({ id, dollId: 'doll', theme: 't', styleId: 's', done: true, candidates: [], tickets: 1, createdAt: clock, heartbeat: clock, ...extra });

beforeEach(async () => {
  store = new MemoryStore();
  clock = 1_700_000_000_000;
  let ids = 0;
  let lot = 0;
  deps = {
    store,
    files: new MemoryFiles(),
    ai: {} as CoreDeps['ai'],
    content: {} as CoreDeps['content'],
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock,
    newId: () => `id${++ids}`,
    newWord: () => `word${++ids}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    enqueue: async () => undefined,
    random: () => (lot = (lot + 0.137) % 1),
  };
  room = (await roomOpen(deps, 'owner', named)).code!;
  for (const uid of ['owner', 'a', 'b']) await plazaPost(deps, uid, named, { dollId: 'doll', picture: WEBP, room });
  for (const uid of ['owner', 'a', 'b']) await store.createUser(uid, () => `CODE${uid}`, clock).catch(() => undefined);
});

describe('noticesOf', () => {
  it('何も無い利用者は、全部 false', async () => {
    expect(await noticesOf(deps, 'nobody')).toEqual(NONE);
  });
  it('おてがみ: 来たら mail と rooms、読んだら mail が false（rooms は残る）', async () => {
    clock += CHAT_GAP_MS;
    const to = pidOf((await store.getRoom(room))!, 'b');
    expect((await mailSend(deps, 'a', named, { room, to, text: 'やあ' })).status).toBe('ok');
    expect(await noticesOf(deps, 'b')).toMatchObject({ mail: true, rooms: [room] });
    await mailRead(deps, 'b', { room, with: pidOf((await store.getRoom(room))!, 'a') });
    expect(await noticesOf(deps, 'b')).toMatchObject({ mail: false, rooms: [room] });
  });
  it('ハート: heartsSeen と くらべる。heartsSeen が無ければ見た', async () => {
    const set = async (hearts: number, heartsSeen?: number) => {
      const doc = (await store.getPlaza('a', room))!;
      const { heartsSeen: _drop, ...rest } = doc;
      await store.putPlaza({ ...rest, hearts, ...(heartsSeen === undefined ? {} : { heartsSeen }) }, room);
      return (await noticesOf(deps, 'a')).hearts;
    };
    expect(await set(5, 5)).toBe(false);
    expect(await set(6, 5)).toBe(true);
    expect(await set(6)).toBe(false);
  });
  it('できた仕事: done && !seen だけ。さがしものは数えない。ackJob で false', async () => {
    await store.createJob('a', job('j1'));
    await store.createJob('a', job('j2', { done: false }));
    await store.createJob('b', job('h1', { hunt: { theme: 't', lots: {} as never } }));
    expect((await noticesOf(deps, 'a')).arrivals).toBe(true);
    expect((await noticesOf(deps, 'b')).arrivals).toBe(false);
    await ackJob(deps, 'a', 'j1');
    expect((await noticesOf(deps, 'a')).arrivals).toBe(false);
  });
  it('コラボ: joined で joinedSeen が無いとき', async () => {
    await store.putCollab({ id: 'c1', uid: 'a', itemIds: [], style: {} as never, createdAt: clock, status: 'joined', joined: { uid: 'b', itemIds: [], jobId: 'j', mirrorId: 'm', owner: 'a', at: clock } });
    await store.setUserCollab('a', 'c1');
    expect((await noticesOf(deps, 'a')).collab).toBe(true);
    await store.updateCollab('c1', (c) => ({ ...c, joinedSeen: true }));
    expect((await noticesOf(deps, 'a')).collab).toBe(false);
  });
  it('消えた ひろば は rooms に出ない', async () => {
    clock += CHAT_GAP_MS;
    await mailSend(deps, 'a', named, { room, to: pidOf((await store.getRoom(room))!, 'b'), text: 'やあ' });
    expect((await noticesOf(deps, 'b')).rooms).toEqual([room]);
    await store.deleteRoom(room);
    expect((await noticesOf(deps, 'b')).rooms).toEqual([]);
  });
});

describe('noticesCall', () => {
  it('全部 false なら pushed を外し、1 つでも true なら外さない', async () => {
    await store.setUserPushed('a', true);
    await store.createJob('a', job('j1'));
    expect((await noticesCall(deps, 'a')).arrivals).toBe(true);
    expect((await store.getUser('a'))?.pushed).toBe(true);
    await ackJob(deps, 'a', 'j1');
    expect(await noticesCall(deps, 'a')).toMatchObject({ arrivals: false });
    expect((await store.getUser('a'))?.pushed).toBeUndefined();
  });
});

describe('宛先の op', () => {
  it('pushOn → pushState → pushOff', async () => {
    expect(await handleCall(deps, 'a', { op: 'pushOn', deviceId: 'd', token: 't' })).toEqual({ ok: true });
    expect(await store.listPushTargets('a')).toHaveLength(1);
    expect(await handleCall(deps, 'a', { op: 'pushState', deviceId: 'd' })).toEqual({ on: true });
    expect(await handleCall(deps, 'a', { op: 'pushOff', deviceId: 'd' })).toEqual({ ok: true });
    expect(await handleCall(deps, 'a', { op: 'pushState', deviceId: 'd' })).toEqual({ on: false });
  });
  it('op notices', async () => {
    expect(await handleCall(deps, 'nobody', { op: 'notices' })).toEqual(NONE);
  });
});
