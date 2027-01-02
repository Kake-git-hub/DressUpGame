// テスト用: アカウントを消す（leave.ts）ときに使う、「全部の機能を使った人」の場面。
// メモリの置き場（leave.test.ts）と、本物の置き場のエミュレーター（functions/test/leave.emu.ts）の両方で使う。
// **新しい記録に uid を書く機能を足したら、ここでも使う**（消し残しを見つけるため）
import { handleCall } from './api.ts';
import type { Caller } from './api.ts';
import { createFakeGateway } from './fakeGateway.ts';
import { checkout, parsePacks, purchase, subscribe } from './payment.ts';
import type { PayDeps } from './payment.ts';
import { plazaPost, roomOpen } from './plaza.ts';
import { chatSend, mailSend, pidOf, plazaMute, plazaReport } from './plazaChat.ts';
import { itemReport } from './report.ts';
import { inquirySend } from './inquiry.ts';
import type { CloudFiles, CloudStore, ItemDoc, JobDoc } from './store.ts';
import { signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

const HOUR = 3_600_000;
export const named: Caller = { anonymous: false, ids: ['google.com:g-123'] };
export const pal: Caller = { anonymous: false, ids: ['google.com:g-999'] };
export const guest: Caller = { anonymous: true };
const ok = (value: unknown, want: unknown = 'ok') => {
  if (value !== want) throw new Error(`場面が作れません: ${String(value)} ≠ ${String(want)}`);
};

export function leaveWorld(store: CloudStore, files: CloudFiles, webp: string, tag = '') {
  const ME = `uid-of-me${tag}`;
  const OLD = `uid-of-my-old-phone${tag}`;
  const PAL = `uid-of-pal${tag}`;
  const t = (id: string) => `${id}${tag}`;
  const gateway = createFakeGateway();
  const clock = { now: Date.UTC(2027, 0, 2, 3) };
  const logins: string[] = [];
  let ids = 0;
  let lot = 0;
  const pay: PayDeps = { gateway, salesOpen: true, packs: parsePacks('10:300'), plan: parsePacks('15:500')[0], welcomeTickets: 3, returnUrl: 'https://app.test/', checkoutsPerDay: 10 };
  const deps: CoreDeps = {
    store,
    files,
    ai: { text: null, image: null } as never,
    content: {} as never,
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock.now,
    newId: () => `id${++ids}${tag}`,
    newWord: () => `word${++ids}${tag}`,
    enqueue: async () => undefined,
    random: () => (lot = (lot + 0.137) % 1),
    deleteLogin: async (uid) => void logins.push(uid),
    pay,
  };
  const call = (op: string, uid = ME, caller = named, data: object = {}) => handleCall(deps, uid, { op, ...data }, caller) as Promise<Record<string, unknown>>;
  const putItem = async (uid: string, id: string, category = 'tops', from = uid): Promise<void> => {
    const path = `users/${from}/items/${id.replace(/[^A-Za-z0-9_-]/g, '_')}/a.webp`;
    await files.put(path, Buffer.from(id), 'image/webp');
    await store.putItem(uid, { id, dollId: 'doll', item: { id, name: id, category, image: { file: 'files/a.webp' } }, paths: { 'files/a.webp': path }, createdAt: clock.now } as unknown as ItemDoc);
  };
  const job = (id: string, more: Partial<JobDoc> = {}): JobDoc => ({ id, dollId: 'doll', theme: 'ひみつのテーマ', styleId: 'anime', done: true, tickets: 1, createdAt: clock.now, heartbeat: clock.now, v: 2, candidates: [], ...more });

  // 全部の機能を使った人と、友だち
  const useEverything = async (): Promise<{ room: string; mine: string }> => {
    await call('signIn');
    await call('signIn', PAL, pal);
    await call('setNick', ME, named, { nick: 'わたし' });
    // 前の端末（匿名）を合わせた
    await signIn(deps, OLD);
    await putItem(OLD, t('my:old'));
    await store.createJob(OLD, job(t('oldjob')));
    const { word } = (await call('offer', OLD, guest)) as { word: string };
    ok((await call('adopt', ME, named, { word })).status, 'done');
    // 服・写真・仕事
    await putItem(ME, 'my:dress');
    await putItem(ME, 'my:photo', '__pose');
    await store.updateOutfits(ME, () => [{ id: 'o1' } as never]);
    await store.createJob(ME, job(t('job1')));
    await store.createJob(ME, job(t('job2'), { done: false, candidates: [{ index: 0, name: 'x', categoryId: 'tops', description: '', colors: [], status: 'working', notes: [] }] }));
    await files.put(`users/${ME}/jobs/job1/0-preview.png`, Buffer.from('x'), 'image/png');
    await store.addFailure({ id: t('f1'), uid: ME, at: clock.now, theme: 'ひみつ' } as never);
    await store.spendImage('2027-01-02:' + ME, 30);
    // 友だちと交換: わたしの my:swap ↔ 友だちの my:pals。絵は、もとの場所のまま
    await putItem(ME, 'my:swap');
    await putItem(PAL, 'my:pals');
    await store.putTrade({ id: t('t1'), status: 'joined', a: { uid: ME, itemId: 'my:swap', accepted: true }, b: { uid: PAL, itemId: 'my:pals', accepted: true }, code: t('c1'), codeAt: clock.now, createdAt: clock.now });
    ok((await store.swapTrade(t('t1'), clock.now)).status, 'done');
    await store.countTrade(ME, '2027-01-02', 10);
    // くばる（出した・もらった）
    await store.putShare({ id: t('s1'), uid: ME, itemId: 'my:dress', createdAt: clock.now, takers: [PAL] });
    await store.putShare({ id: t('s2'), uid: PAL, itemId: 'my:swap', createdAt: clock.now, takers: ['someone', ME] });
    // コラボ（出している・参加した）
    await store.putCollab({ id: t('c1'), uid: ME, itemIds: ['my:photo'], style: {}, createdAt: clock.now, status: 'open', short: '1234' });
    await store.takeCollabCode('1234', t('c1'), clock.now, clock.now + HOUR);
    await store.putCollab({ id: t('c2'), uid: PAL, itemIds: [], style: {}, createdAt: clock.now, status: 'joined', joined: { uid: ME, itemIds: ['my:photo'], jobId: 'j', mirrorId: 'm', owner: PAL, at: clock.now } });
    // ひろば: わたしの ひろば と、友だちの ひろば。前の 共通の ひろば の残り
    const mine = (await roomOpen(deps, ME, named)).code!;
    const room = (await roomOpen(deps, PAL, pal)).code!;
    for (const [uid, caller] of [[ME, named], [PAL, pal]] as const) for (const r of [mine, room]) ok((await plazaPost(deps, uid, caller, { dollId: 'doll', picture: webp, big: webp, room: r })).status);
    await store.putPlaza({ uid: ME, dollId: 'doll', type: 'webp', createdAt: clock.now, rand: 0.5 });
    await files.put(`plaza/${ME}/front`, Buffer.from('x'), 'image/webp');
    const pid = async (uid: string) => pidOf((await store.getRoom(room))!, uid);
    for (const [uid, caller, to] of [[ME, named, PAL], [PAL, pal, ME]] as const) {
      clock.now += 5_000;
      ok((await chatSend(deps, uid, caller, { room, text: 'こんにちは' })).status);
      clock.now += 5_000;
      ok((await mailSend(deps, uid, caller, { room, to: await pid(to), text: 'やあ' })).status);
    }
    await plazaReport(deps, PAL, pal, { room, mail: await pid(ME) });
    ok((await plazaReport(deps, PAL, pal, { room, doll: 'moved', pid: await pid(ME) })).status);
    ok((await itemReport(deps, ME, named, 'my:dress')).status);
    ok((await inquirySend(deps, ME, named, { text: 'こまっています', mail: 'me@example.com' })).status);
    await plazaMute(deps, PAL, { room, pid: await pid(ME) });
    await store.updateRoom(room, (r) => ({ ...r, out: [ME] }));
    await store.putPushTarget(ME, { deviceId: 'd1', token: 'tok', createdAt: clock.now });
    // 買った・サブスク
    const made = await checkout(deps, ME, named, { pack: '10-300', adultAt: 1, agreedAt: 1 });
    gateway.pay(made.session, clock.now);
    await purchase(deps, ME, made.session);
    const sub = await subscribe(deps, ME, named, { plan: '15-500', adultAt: 1, agreedAt: 1 });
    gateway.pay(sub.session, clock.now);
    await purchase(deps, ME, sub.session);
    return { room, mine };
  };

  return { ME, OLD, PAL, deps, pay, gateway, clock, logins, call, putItem, useEverything };
}
