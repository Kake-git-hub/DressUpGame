// @vitest-environment node
// 新着の知らせ（v0.97.0）: まだ見ていない を数える・知らせの宛先の op
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { markHeartsSeen, noticesCall, noticesOf, pushIfQuiet, pushOn, pushTest } from './notices.ts';
import { heartKey, plazaLeave, plazaPost, plazaPulse, plazaView, roomBackground, roomOpen, setRoomBackground } from './plaza.ts';
import { CHAT_GAP_MS, chatSend, giveHeart, LOOK_EVERY_MS, LOOK_MS, mailRead, mailSend, pidOf, plazaMute, roomOut, TELL_WAIT_MS } from './plazaChat.ts';
import { ackJob, EXPIRE_MS, openJobs, runJob, sweep, syncMirror } from './studioCore.ts';
import type { JobDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

let WEBP: string;
beforeAll(async () => {
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r: 200, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  WEBP = `data:image/webp;base64,${data.toString('base64')}`;
});
const named = { anonymous: false };
const NONE = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] };

let store: MemoryStore;
let deps: CoreDeps;
let clock: number;
let room: string;

const job = (id: string, extra: Partial<JobDoc> = {}): JobDoc => ({ id, dollId: 'doll', theme: 't', styleId: 's', done: true, candidates: [], tickets: 1, createdAt: clock, heartbeat: clock, ...extra });

const quietShow = async (code: string) => {
  for (const box of await store.listMailboxesIn(code, 100))
    await store.changeMailbox(code, box.uid, (now) => {
      const next = { ...now! };
      delete next.showNew;
      return next;
    });
};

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
  // 出したときに付いた「ドールが変わった」の印（v0.103.0）は、外しておく
  await quietShow(room);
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
      const doc = { ...(await store.getPlaza('a', room))!, hearts };
      delete doc.heartsSeen;
      await store.putPlaza({ ...doc, ...(heartsSeen === undefined ? {} : { heartsSeen }) }, room);
      return (await noticesOf(deps, 'a')).hearts;
    };
    expect(await set(5, 5)).toBe(false);
    expect(await set(6, 5)).toBe(true);
    expect(await set(6)).toBe(false);
  });
  it('できた仕事: done && !seen だけ。さがしものは数えない。ackJob で false', async () => {
    await store.createJob('a', job('j1', { v: 2 }));
    await store.createJob('a', job('j2', { done: false, v: 2 }));
    await store.createJob('b', job('h1', { v: 2, hunt: { theme: 't', lots: {} as never } }));
    expect((await noticesOf(deps, 'a')).arrivals).toBe(true);
    expect((await noticesOf(deps, 'b')).arrivals).toBe(false);
    await ackJob(deps, 'a', 'j1');
    expect((await noticesOf(deps, 'a')).arrivals).toBe(false);
  });
  it('できた仕事: 前の版の仕事（v なし）は、まだ見ていない ことにしない（openJobs が返さず、ack できない）', async () => {
    const decided = { index: 0, name: 'x', categoryId: 'tops', description: '', colors: [], status: 'kept' as const, notes: [] };
    await store.createJob('a', job('old', { candidates: [decided] }));
    expect(await openJobs(deps, 'a')).toEqual([]);
    expect((await noticesOf(deps, 'a')).arrivals).toBe(false);
  });
  it('できた仕事: 数える仕事は、openJobs が返す仕事（ack できる）の中だけ', async () => {
    const decided = { index: 0, name: 'x', categoryId: 'tops', description: '', colors: [], status: 'kept' as const, notes: [] };
    const all = [job('n1', { v: 2 }), job('n2', { v: 2, seen: true }), job('n3', { v: 2, done: false }), job('o1', { candidates: [decided] }), job('o2', { done: false, candidates: [decided] })];
    for (const one of all) {
      store = new MemoryStore();
      deps = { ...deps, store };
      await store.createJob('a', one);
      const open = (await openJobs(deps, 'a')).map((j) => j.id);
      if ((await noticesOf(deps, 'a')).arrivals) expect(open).toContain(one.id);
    }
  });
  it('コラボ: joined で joinedSeen が無く、その仕事の結果をまだ見ていないとき', async () => {
    await store.putCollab({ id: 'c1', uid: 'a', itemIds: [], style: {} as never, createdAt: clock, status: 'joined', joined: { uid: 'b', itemIds: [], jobId: 'j', mirrorId: 'm', owner: 'a', at: clock } });
    await store.setUserCollab('a', 'c1');
    expect((await noticesOf(deps, 'a')).collab).toBe(false); // 仕事が無い（collabMine も返さない）
    await store.createJob('a', job('j', { done: false }));
    expect((await noticesOf(deps, 'a')).collab).toBe(true);
    await store.updateCollab('c1', (c) => ({ ...c, joinedSeen: true }));
    expect((await noticesOf(deps, 'a')).collab).toBe(false);
  });
  it('コラボ: 古い記録（joinedSeen 無し）でも、その仕事を見た（seen）なら false', async () => {
    await store.putCollab({ id: 'c1', uid: 'a', itemIds: [], style: {} as never, createdAt: clock, status: 'joined', joined: { uid: 'b', itemIds: [], jobId: 'j', mirrorId: 'm', owner: 'a', at: clock } });
    await store.setUserCollab('a', 'c1');
    await store.createJob('a', job('j', { seen: true }));
    expect((await noticesOf(deps, 'a')).collab).toBe(false);
  });
  it('rooms: おてがみ が無くても、plazaRooms の ひろば を返す', async () => {
    await store.setUserPlazaRooms('a', [room]);
    expect(await noticesOf(deps, 'a')).toEqual({ ...NONE, rooms: [room] });
  });
  it('rooms: 10 まで。消えた ひろば を飛ばし、順を保つ', async () => {
    const codes: string[] = [];
    for (let i = 0; i < 12; i++) codes.push((await roomOpen(deps, `host${i}`, named)).code!);
    await store.createUser('c', () => 'CODEc', clock);
    await store.setUserPlazaRooms('c', ['nosuchroom', ...codes]);
    expect((await noticesOf(deps, 'c')).rooms).toEqual(codes.slice(0, 10));
  });
  it('おてがみ を送った子は mail が false のまま', async () => {
    clock += CHAT_GAP_MS;
    await mailSend(deps, 'a', named, { room, to: pidOf((await store.getRoom(room))!, 'b'), text: 'やあ' });
    expect((await noticesOf(deps, 'a')).mail).toBe(false);
    expect((await noticesOf(deps, 'b')).mail).toBe(true);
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
    await store.createJob('a', job('j1', { v: 2 }));
    expect((await noticesCall(deps, 'a')).arrivals).toBe(true);
    expect((await store.getUser('a'))?.pushed).toBe(true);
    await ackJob(deps, 'a', 'j1');
    expect(await noticesCall(deps, 'a')).toMatchObject({ arrivals: false });
    expect((await store.getUser('a'))?.pushed).toBeUndefined();
  });
  it('pushed が立っていなければ、書かない（つなぐ・戻る たびに、利用者の記録を書かない）', async () => {
    const write = vi.spyOn(store, 'setUserPushed');
    expect(await noticesCall(deps, 'a')).toMatchObject({ arrivals: false });
    expect(await noticesCall(deps, 'nobody')).toEqual(NONE);
    expect(write).not.toHaveBeenCalled();
    await store.setUserPushed('a', true);
    write.mockClear();
    await noticesCall(deps, 'a');
    expect(write.mock.calls).toEqual([['a', false]]);
  });
});

describe('pushIfQuiet と 送る所', () => {
  let sent: string[];
  let gone: string[];
  let fail: boolean;
  const target = (uid: string, deviceId = 'd1') => store.putPushTarget(uid, { deviceId, token: `t-${uid}-${deviceId}`, createdAt: clock });
  const pidIn = async (uid: string) => pidOf((await store.getRoom(room))!, uid);
  const send = async (from: string, to: string, text: string) => {
    clock += CHAT_GAP_MS;
    return (await mailSend(deps, from, named, { room, to: await pidIn(to), text })).status;
  };
  beforeEach(() => {
    sent = [];
    gone = [];
    fail = false;
    deps.push = async (uid, targets) => {
      if (fail) throw new Error('boom');
      sent.push(`${uid}:${targets.map((t) => t.deviceId).join(',')}`);
      return { sent: targets.filter((t) => !gone.includes(t.deviceId)).length, gone };
    };
  });
  afterEach(() => vi.restoreAllMocks());

  it('おてがみ: 1 回だけ送る。notices が全部 false と答えたら、また送れる', async () => {
    await target('b');
    expect(await send('a', 'b', 'やあ')).toBe('ok');
    expect(sent).toEqual(['b:d1']);
    expect((await store.getUser('b'))?.pushed).toBe(true);
    expect(await send('a', 'b', 'げんき？')).toBe('ok');
    expect(sent).toEqual(['b:d1']);
    await mailRead(deps, 'b', { room, with: await pidIn('a') });
    await noticesCall(deps, 'b');
    expect((await store.getUser('b'))?.pushed).toBeUndefined();
    expect(await send('a', 'b', 'あそぼ')).toBe('ok');
    expect(sent).toEqual(['b:d1', 'b:d1']);
  });
  it('おてがみ: うけとらない にされていたら、送らない', async () => {
    await target('b');
    await plazaMute(deps, 'b', { room, pid: await pidIn('a') });
    expect(await send('a', 'b', 'やあ')).toBe('ok');
    expect(sent).toEqual([]);
  });
  it('宛先が無ければ、push を呼ばない', async () => {
    expect(await send('b', 'a', 'やあ')).toBe('ok');
    expect(sent).toEqual([]);
    expect((await store.getUser('a'))?.pushed).toBeUndefined();
  });
  it('push が無ければ、何もしない', async () => {
    await target('b');
    delete deps.push;
    expect(await send('a', 'b', 'やあ')).toBe('ok');
    expect((await store.getUser('b'))?.pushed).toBeUndefined();
  });
  it('届けられなかったら印を立てない: 宛先を取り直したら、次はまた送る（v0.103.2）', async () => {
    await target('b');
    gone = ['d1'];
    await send('a', 'b', 'やあ');
    expect((await store.getUser('b'))?.pushed).toBeUndefined();
    expect(await store.listPushTargets('b')).toEqual([]);
    gone = [];
    await target('b');
    await send('a', 'b', 'いる？');
    expect([sent.length, (await store.getUser('b'))?.pushed]).toEqual([2, true]);
  });
  it('宛先が新しくなったら、前の「送った」印を外す。同じ宛先の取り直しでは、そのまま（v0.103.2）', async () => {
    await pushOn(deps, 'b', { deviceId: 'd1', token: 't1' });
    await store.setUserPushed('b', true);
    await pushOn(deps, 'b', { deviceId: 'd1', token: 't1' });
    expect((await store.getUser('b'))?.pushed).toBe(true);
    await pushOn(deps, 'b', { deviceId: 'd1', token: 't2' });
    expect((await store.getUser('b'))?.pushed).toBeUndefined();
  });
  it('ためしに送る: まだ見ていない が無くても・印が立っていても送る。宛先なし・失敗のわけ も返す（v0.103.2）', async () => {
    expect(await pushTest(deps, 'b', 'd1')).toEqual({ status: 'none' });
    await target('b');
    await store.setUserPushed('b', true);
    expect(await pushTest(deps, 'b', 'd1')).toEqual({ status: 'sent' });
    deps.push = async () => ({ sent: 0, gone: [], error: 'messaging/x' });
    expect(await pushTest(deps, 'b', 'd1')).toEqual({ status: 'failed', error: 'messaging/x' });
    deps.push = async () => ({ sent: 0, gone: ['d1'] });
    expect(await pushTest(deps, 'b', 'd1')).toEqual({ status: 'none' });
    expect(await store.listPushTargets('b')).toEqual([]);
  });
  it('まだ見ていない が無ければ、送らない（rooms は見ない）', async () => {
    await target('b');
    await pushIfQuiet(deps, 'b');
    expect(sent).toEqual([]);
  });
  it('ハート: 贈ったら、ドールの持ち主へ', async () => {
    await target('owner');
    await plazaView(deps, 'owner', room); // heartsSeen = 0
    await giveHeart(deps, 'a', heartKey((await store.getPlaza('owner', room))!), room);
    expect(sent).toEqual(['owner:d1']);
  });
  it('plazaView: 自分のドールの heartsSeen を hearts に', async () => {
    const doc = (await store.getPlaza('a', room))!;
    await store.putPlaza({ ...doc, hearts: 3, heartsSeen: 1 }, room);
    expect((await noticesOf(deps, 'a')).hearts).toBe(true);
    await plazaView(deps, 'a', room);
    expect((await store.getPlaza('a', room))?.heartsSeen).toBe(3);
    expect((await noticesOf(deps, 'a')).hearts).toBe(false);
  });
  it('共通の ひろば（v0.102.0 で無くした）に残っているドールのハートは、数えない（開けないので、● が消せなくなる）', async () => {
    await store.putPlaza({ uid: 'a', dollId: 'doll', type: 'webp', createdAt: clock, rand: 0, hearts: 2, heartsSeen: 0 });
    expect((await noticesOf(deps, 'a')).hearts).toBe(false);
  });
  it('plazaPulse: 見ている間に来たハートも、見たことにする', async () => {
    await plazaView(deps, 'a', room);
    const since = clock;
    clock += 1000;
    await plazaPulse(deps, 'b', { room, heartTo: heartKey((await store.getPlaza('a', room))!) });
    expect((await noticesOf(deps, 'a')).hearts).toBe(true);
    clock += 1000;
    await plazaPulse(deps, 'a', { room, since });
    expect((await store.getPlaza('a', room))?.heartsSeen).toBe(1);
    expect((await noticesOf(deps, 'a')).hearts).toBe(false);
  });
  it('markHeartsSeen は失敗を飲み込む', async () => {
    store.seeHearts = async () => {
      throw new Error('boom');
    };
    await expect(markHeartsSeen(deps, 'a', room)).resolves.toBeUndefined();
  });
  it('仕事が終わった（runJob を最後まで）: 持ち主へ 1 回。もとから終わっていた・さがしもの は送らない', async () => {
    await target('a');
    await target('b');
    await store.createJob('a', job('j1', { done: false, v: 2 }));
    await store.createJob('a', job('j0', { v: 2 }));
    await store.createJob('b', job('h1', { done: false, v: 2, hunt: { theme: 't', lots: {} as never } }));
    expect(await runJob(deps, 'a', 'j0')).toBe('done');
    expect(sent).toEqual([]);
    expect(await runJob(deps, 'b', 'h1')).toBe('done');
    expect((await store.getJob('b', 'h1'))?.done).toBe(true);
    expect(sent).toEqual([]);
    expect(await runJob(deps, 'a', 'j1')).toBe('done');
    expect(sent).toEqual(['a:d1']);
  });
  it('仕事の打ち切り（sweep）: 持ち主へ', async () => {
    await target('a');
    await store.createJob('a', job('j1', { done: false, v: 2, createdAt: clock - EXPIRE_MS - 1 }));
    await sweep(deps);
    expect((await store.getJob('a', 'j1'))?.done).toBe(true);
    expect(sent).toEqual(['a:d1']);
  });
  it('仕事の打ち切り（sweep）: 前の版の仕事（v なし）は、notices が数えないので、送らない', async () => {
    await target('a');
    const waiting = { index: 0, name: 'x', categoryId: 'tops', description: '', colors: [], status: 'waiting' as const, notes: [] };
    await store.createJob('a', job('old', { done: false, createdAt: clock - EXPIRE_MS - 1, candidates: [waiting] }));
    await sweep(deps);
    expect((await store.getJob('a', 'old'))?.done).toBe(true);
    expect(sent).toEqual([]);
    expect((await store.getUser('a'))?.pushed).toBeUndefined();
  });
  it('コラボの写しの仕事が終わった: 写しの持ち主へ', async () => {
    await target('b');
    await store.createJob('b', job('m1', { done: false, v: 2, mirror: { uid: 'a', jobId: 'nothing' }, candidates: [{ index: 0, name: 'x', categoryId: '__pose', description: '', colors: [], status: 'waiting', notes: [] }] }));
    await syncMirror(deps, 'a', 'nothing', { uid: 'b', mirrorId: 'm1' });
    expect((await store.getJob('b', 'm1'))?.done).toBe(true);
    expect(sent).toEqual(['b:d1']);
  });
  it('push が返した deviceId の宛先は消す', async () => {
    await target('b', 'd1');
    await target('b', 'd2');
    gone = ['d1'];
    expect(await send('a', 'b', 'やあ')).toBe('ok');
    expect((await store.listPushTargets('b')).map((t) => t.deviceId)).toEqual(['d2']);
    expect((await store.getUser('b'))?.pushed).toBe(true);
  });
  it('push が投げても、もとの op は成功する（記録だけ）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await target('b');
    fail = true;
    expect(await send('a', 'b', 'やあ')).toBe('ok');
    expect(warn).toHaveBeenCalledWith('push-failed', expect.any(Error));
    expect((await store.getUser('b'))?.pushed).toBeUndefined();
  });
});

// v0.101.0: フレンドひろば の コメント（チャット）も、まだ見ていない に入れて、知らせる
describe('コメント（チャット）', () => {
  let sent: string[];
  const pidIn = async (uid: string) => pidOf((await store.getRoom(room))!, uid);
  const chats = async (uid: string) => (await noticesOf(deps, uid)).chats;
  let said = 0;
  const say = async (uid: string, where = room) => {
    clock += CHAT_GAP_MS;
    return (await chatSend(deps, uid, named, { room: where, text: `ことば${String.fromCharCode(0x3042 + said++)}` })).status;
  };
  const look = (uid: string, chatSince = clock) => plazaPulse(deps, uid, { room, since: clock, chatSince });
  beforeEach(async () => {
    sent = [];
    deps.push = async (uid) => {
      sent.push(uid);
      return { sent: 1, gone: [] };
    };
    for (const uid of ['owner', 'a', 'b']) await store.putPushTarget(uid, { deviceId: 'd', token: `t-${uid}`, createdAt: clock });
  });
  afterEach(() => vi.restoreAllMocks());

  it('ひろばに ドールを出している ほかの子に、見るまで 1 回だけ送る。本人には送らない', async () => {
    expect(await say('a')).toBe('ok');
    expect(sent.sort()).toEqual(['b', 'owner']);
    expect([await chats('a'), await chats('b'), await chats('owner')]).toEqual([[], [room], [room]]);
    expect(await say('a')).toBe('ok');
    expect(sent).toHaveLength(2);
  });
  it('うけとらない にした子の言葉では、送らない・印も付かない', async () => {
    await plazaMute(deps, 'b', { room, pid: await pidIn('a') });
    await say('a');
    expect(sent).toEqual(['owner']);
    expect(await chats('b')).toEqual([]);
  });
  it('ドールを下げた子・出された子には、送らない。前の印も消える', async () => {
    await say('owner');
    expect(await chats('a')).toEqual([room]);
    await plazaLeave(deps, 'a', room);
    await roomOut(deps, 'owner', await pidIn('b'));
    expect([await chats('a'), await chats('b')]).toEqual([[], []]);
    sent = [];
    for (const uid of ['a', 'b']) await store.setUserPushed(uid, false);
    await say('owner');
    expect(sent).toEqual([]);
    await plazaPost(deps, 'a', named, { dollId: 'doll', picture: WEBP, room });
    expect(await chats('a')).toEqual([]);
  });
  it('ひろばを開くと見たことになり、閉じたあとの つぎのコメントで、また送る', async () => {
    await say('a');
    await plazaView(deps, 'b', room);
    expect(await noticesCall(deps, 'b')).toEqual({ ...NONE, rooms: [room] });
    clock += LOOK_MS;
    sent = [];
    await say('a');
    expect(sent).toEqual(['b']);
  });
  it('見ている子には送らない。聞くと、見たことになる', async () => {
    await plazaView(deps, 'b', room);
    const since = clock;
    for (let i = 0; i < 12; i++) {
      await say('a');
      expect((await look('b', since)).chat?.length).toBe(i + 1);
      expect(await chats('b')).toEqual([]);
    }
    expect(sent).toEqual(['owner']);
  });
  it('閉じた すぐあとの コメントは、印だけ付く。そのあとの コメントで送る', async () => {
    await plazaView(deps, 'b', room);
    await say('a');
    expect(sent).toEqual(['owner']);
    expect(await chats('b')).toEqual([room]);
    clock += LOOK_MS;
    await say('a');
    expect(sent).toEqual(['owner', 'b']);
  });
  it('閉じた（bye）と知らせてきた子には、すぐあとの コメントから送る。印は消さない', async () => {
    await plazaView(deps, 'b', room);
    expect(await handleCall(deps, 'b', { op: 'plazaPulse', room, bye: true })).toEqual({ now: clock, hearts: [] });
    await say('a');
    expect(sent.sort()).toEqual(['b', 'owner']);
    await plazaPulse(deps, 'b', { room, chatSince: 0, bye: true });
    expect(await chats('b')).toEqual([room]);
  });
  it('ドールを下げる途中で 絵を消せなくても、もう送らない・印も残らない', async () => {
    await say('owner');
    vi.spyOn(deps.files, 'removeAll').mockRejectedValueOnce(new Error('boom'));
    await expect(plazaLeave(deps, 'b', room)).rejects.toThrow('boom');
    expect(await chats('b')).toEqual([]);
    await store.setUserPushed('b', false);
    sent = [];
    await say('owner');
    expect(sent).not.toContain('b');
  });
  it('ドールが無いのに「いる」のまま残った記録は、ひろばを開くと直る（● が消えないまま、にならない）', async () => {
    await store.deletePlaza('b', room);
    await say('a');
    expect(await chats('b')).toEqual([room]);
    await plazaView(deps, 'b', room);
    expect(await chats('b')).toEqual([]);
    expect((await store.getMailbox(room, 'b'))?.in).toBe(false);
  });
  it('ひろばを開いている間に、べつの端末でドールを出したら、「いない」にしない', async () => {
    vi.spyOn(store, 'getPlaza').mockResolvedValueOnce(null); // 開いたときは、まだ無かった
    await plazaView(deps, 'b', room);
    expect((await store.getMailbox(room, 'b'))?.in).toBe(true);
  });
  it('記録を直せなくても、ひろばは開ける', async () => {
    await store.deletePlaza('b', room);
    store.changeMailbox = async () => {
      throw new Error('boom');
    };
    expect((await plazaView(deps, 'b', room)).dolls).toHaveLength(2);
  });
  it('通知を送るのが遅くても、書いた子を待たせるのは TELL_WAIT_MS まで', async () => {
    vi.useFakeTimers();
    try {
      deps.push = () => new Promise(() => undefined);
      let status = '';
      void say('a').then((s) => (status = s));
      await vi.advanceTimersByTimeAsync(TELL_WAIT_MS - 1);
      expect(status).toBe('');
      await vi.advanceTimersByTimeAsync(1);
      expect(status).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });
  it('1 人への知らせが失敗しても、ほかの子には送る', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const real = store.changeMailbox.bind(store);
    store.changeMailbox = async (where, uid, change) => {
      if (uid === 'owner') throw new Error('boom');
      return real(where, uid, change);
    };
    expect(await say('a')).toBe('ok');
    expect(sent).toEqual(['b']);
  });
  it('聞いた返事に、まだ入っていないコメントの印は、消さない', async () => {
    await say('a');
    const at = (await store.getRoom(room))!.chatAt!;
    await store.changeMailbox(room, 'b', (box) => ({ ...box!, chatNew: at + 1 })); // ひろば を読んだ すぐあとに付いた印
    await look('b');
    expect(await chats('b')).toEqual([room]);
    await store.updateRoom(room, (r) => ({ ...r, chatAt: at + 1 }));
    await look('b');
    expect(await chats('b')).toEqual([]);
  });
  it('見ているだけの間は、LOOK_EVERY_MS に 1 回までしか書かない', async () => {
    await plazaView(deps, 'b', room);
    const write = vi.spyOn(store, 'changeMailbox');
    const steps = 20;
    const step = 1000;
    for (let i = 0; i < steps; i++) {
      clock += step;
      await look('b');
    }
    expect(write.mock.calls.length).toBeGreaterThan(0);
    expect(write.mock.calls.length).toBeLessThanOrEqual((steps * step) / LOOK_EVERY_MS);
  });
  it('知らせが失敗しても、コメントは送れる（記録だけ）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    store.listMailboxesIn = async () => {
      throw new Error('boom');
    };
    expect(await say('a')).toBe('ok');
    expect(await store.listChat(room, 0, 10)).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('chat-tell-failed', expect.any(Error));
  });
  it('コメントの来た ひろば は、入っている ひろば が 10 をこえていても、rooms に入る（いちばん先）', async () => {
    await store.createUser('c', () => 'CODEc', clock);
    const codes: string[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await roomOpen(deps, `host${i}`, named)).code!);
      await plazaPost(deps, 'c', named, { dollId: 'doll', picture: WEBP, room: codes[i] });
    }
    await plazaPost(deps, 'host10', named, { dollId: 'doll', picture: WEBP, room: codes[10] });
    for (const code of codes) await quietShow(code);
    await say('host10', codes[10]);
    const { rooms, chats: news } = await noticesOf(deps, 'c');
    expect(news).toEqual([codes[10]]);
    expect(rooms).toEqual([codes[10], ...codes.slice(0, 9)]);
  });
});

describe('ドール・背景が変わった知らせ（v0.103.0）', () => {
  const chats = async (uid: string) => (await noticesOf(deps, uid)).chats;
  const post = (uid: string) => plazaPost(deps, uid, named, { dollId: 'doll', picture: WEBP, room });
  let sent: string[];
  beforeEach(async () => {
    sent = [];
    deps.push = async (uid) => (sent.push(uid), { sent: 1, gone: [] });
    for (const uid of ['owner', 'a', 'b']) await store.putPushTarget(uid, { deviceId: 'd', token: 't', createdAt: clock });
    clock += 1000;
  });
  it('ドールを出し直すと、ほかの子にだけ届く。ひろば を開くと消える', async () => {
    expect((await post('a')).status).toBe('ok');
    expect([await chats('a'), await chats('b'), await chats('owner')]).toEqual([[], [room], [room]]);
    expect(sent.sort()).toEqual(['b', 'owner']);
    await post('a'); // まだ見ていない間は、もう鳴らない
    expect(sent).toHaveLength(2);
    await plazaView(deps, 'b', room);
    expect(await chats('b')).toEqual([]);
  });
  it('背景を置く・なしにする と、作った子の ほかに届く。もともと無い背景を なしにしても、届かない', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer();
    await roomBackground(deps, 'owner', null);
    expect(await chats('a')).toEqual([]);
    expect(await setRoomBackground(deps, room, png, 0.5)).toBe(true);
    expect([await chats('owner'), await chats('a')]).toEqual([[], [room]]);
    await plazaView(deps, 'a', room);
    await roomBackground(deps, 'owner', null);
    expect(await chats('a')).toEqual([room]);
  });
  it('見ている子には鳴らず、聞くと news。聞くだけでは消えず、読み直すと消える', async () => {
    await plazaView(deps, 'b', room);
    await post('a');
    expect(sent).toEqual(['owner']);
    clock += 1000;
    expect((await plazaPulse(deps, 'b', { room, chatSince: 0 })).news).toBe(true);
    expect(await chats('b')).toEqual([room]);
    await plazaView(deps, 'b', room);
    expect((await plazaPulse(deps, 'b', { room, chatSince: 0 })).news).toBeUndefined();
    expect(await chats('b')).toEqual([]);
  });
  it('読んでいる途中で変わった分は、見たことにしない', async () => {
    await post('a');
    const pick = store.pickPlaza.bind(store);
    store.pickPlaza = async (...args) => {
      const docs = await pick(...args);
      store.pickPlaza = pick;
      clock += 5;
      await post('a');
      return docs;
    };
    await plazaView(deps, 'b', room);
    expect(await chats('b')).toEqual([room]);
  });
  it('うけとらない にしている子・ドールを下げた子には、届かない', async () => {
    await plazaMute(deps, 'b', { room, pid: pidOf((await store.getRoom(room))!, 'a') });
    await plazaLeave(deps, 'owner', room);
    await post('a');
    expect([await chats('b'), await chats('owner')]).toEqual([[], []]);
    expect(sent).toEqual([]);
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
