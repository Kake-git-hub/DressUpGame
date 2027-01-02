// @vitest-environment node
// 絵の通報（v0.111.0）: ドール・自分の絵。写し・知らせ・90 日で消える
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleAdmin } from './adminApi.ts';
import { guest, leaveWorld, named, pal } from './leaveScenario.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { REPORT_GAP_MS } from './ownerAlert.ts';
import { plazaPost, plazaView, roomOpen } from './plaza.ts';
import { chatSend, chatSweep, mailSend, pidOf, REPORT_DAYS } from './plazaChat.ts';
import { REPORT_PER_DAY } from './report.ts';
import type { JobDoc } from './store.ts';

const DAY = 86_400_000;
const webp = async (r: number) => {
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  return `data:image/webp;base64,${data.toString('base64')}`;
};
let SMALL: string;
let BIG: string;
beforeAll(async () => {
  SMALL = await webp(200);
  BIG = await webp(20);
});

let store: MemoryStore;
let files: MemoryFiles;
let world: ReturnType<typeof leaveWorld>;
let room: string;
let pushed: (string | undefined)[];
const { ME, PAL } = leaveWorld(new MemoryStore(), new MemoryFiles(), '');
const call: ReturnType<typeof leaveWorld>['call'] = (...args) => world.call(...args);
const admin = (body: object) => handleAdmin(world.deps, body) as Promise<Record<string, unknown>>;
const post = async (picture = SMALL, big?: string) => plazaPost(world.deps, PAL, pal, { dollId: 'doll', picture, ...(big ? { big } : {}), room });
const dollOfPal = async (viewer: string) => (await plazaView(world.deps, viewer, room)).dolls[0] as { key: string; pid: string };

beforeEach(async () => {
  store = new MemoryStore();
  files = new MemoryFiles();
  world = leaveWorld(store, files, SMALL);
  pushed = [];
  await call('signIn');
  await call('signIn', PAL, pal);
  await call('signIn', 'boss', guest);
  world.deps.adminCodes.push((await store.getUser('boss'))!.userCode);
  await store.putPushTarget('boss', { deviceId: 'd', token: 't', createdAt: 1 } as never);
  world.deps.push = async (_uid, targets, alert) => {
    if (alert) pushed.push(alert);
    return { sent: targets.length, gone: [] };
  };
  room = (await roomOpen(world.deps, PAL, pal)).code!;
  await call('setNick', PAL, pal, { nick: 'ともだち' });
  expect((await post(SMALL, BIG)).status).toBe('ok');
});

describe('ひろばのドール', () => {
  it('ドールを出していない人・ゲストでも知らせられる。大きい絵・背景・なまえ・さいごの言葉の写しが付く', async () => {
    await chatSend(world.deps, PAL, pal, { room, text: 'いやなこと' });
    await files.put(`rooms/${room}/background`, Buffer.from('bg'), 'image/webp');
    await store.updateRoom(room, (r) => ({ ...r, bg: { at: 1, horizon: 0.5 } }));
    const { key } = await dollOfPal('passer');
    expect(await call('plazaReport', 'passer', guest, { room, doll: key })).toEqual({ status: 'ok' });
    const [report] = await store.listReports(9);
    expect(report).toMatchObject({ by: 'passer', about: PAL, kind: 'doll', room, nick: 'ともだち', pics: ['doll', 'background'], lines: [{ from: PAL, text: 'いやなこと' }] });
    expect(`data:image/webp;base64,${(await files.get(`reports/${report.id}/doll`))!.toString('base64')}`).toBe(BIG);
    // 相手がドールを下げても、写しは残る
    await call('plazaLeave', PAL, pal, { room });
    expect(await admin({ op: 'reportPic', id: report.id, name: 'doll' })).toEqual({ type: 'image/webp', data: BIG.split(',')[1] });
    expect((await admin({ op: 'reports' })).reports).toMatchObject([{ kind: 'doll', nick: 'ともだち', pics: ['doll', 'background'], aboutCode: (await store.getUser(PAL))!.userCode }]);
  });
  it('見ている間に出し直していても、その人の印で見つける。いない・自分のドールは refused', async () => {
    const { key, pid } = await dollOfPal(ME);
    world.clock.now += 1000;
    await post();
    expect(await call('plazaReport', ME, named, { room, doll: key })).toEqual({ status: 'refused' });
    expect(await call('plazaReport', ME, named, { room, doll: key, pid })).toEqual({ status: 'ok' });
    expect(await call('plazaReport', PAL, pal, { room, doll: 'x', pid })).toEqual({ status: 'refused' });
    expect(await call('plazaReport', ME, named, { room: 'NOROOM22', doll: key, pid })).toEqual({ status: 'refused' });
    expect(await store.listReports(9)).toHaveLength(1);
  });
  it('やりとりした おてがみ も、時刻の順に入る', async () => {
    await plazaPost(world.deps, ME, named, { dollId: 'doll', picture: SMALL, room });
    const target = (await store.getRoom(room))!;
    await mailSend(world.deps, PAL, pal, { room, to: pidOf(target, ME), text: 'てがみ' });
    world.clock.now += 10_000;
    await chatSend(world.deps, PAL, pal, { room, text: 'チャット' });
    expect(await call('plazaReport', ME, named, { room, doll: 'x', pid: pidOf(target, PAL) })).toEqual({ status: 'ok' });
    expect((await store.listReports(9))[0].lines.map((l) => l.text)).toEqual(['てがみ', 'チャット']);
  });
});

describe('自分が作った絵', () => {
  const job = (id: string, more: Partial<JobDoc>): JobDoc => ({ id, dollId: 'doll', theme: '', styleId: '', done: true, tickets: 1, createdAt: 1, heartbeat: 1, v: 2, candidates: [], ...more });
  it('絵と、頼んだときに書いた文が届く。パスに利用者の番号は無い', async () => {
    await world.putItem(ME, 'my:j-1-0-2');
    await store.createJob(ME, job('j-1', { theme: 'うみの ドレス', remake: { itemId: 'x', comment: 'あおく' } }));
    expect(await call('itemReport', ME, named, { id: 'my:j-1-0-2' })).toEqual({ status: 'ok' });
    const [report] = await store.listReports(9);
    expect(report).toMatchObject({ by: ME, about: ME, kind: 'item', room: '', name: 'my:j-1-0-2', theme: ['うみの ドレス', 'あおく'], pics: ['item'], lines: [] });
    expect([...files.files.keys()].filter((k) => k.startsWith('reports/'))).toEqual([`reports/${report.id}/item`]);
  });
  it('もとの仕事が無い服は、文なしで届く。持っていない服は refused', async () => {
    await world.putItem(ME, 'my:gift');
    expect(await call('itemReport', ME, named, { id: 'my:gift' })).toEqual({ status: 'ok' });
    expect((await store.listReports(9))[0]).not.toHaveProperty('theme');
    await world.putItem(PAL, 'my:theirs');
    expect(await call('itemReport', ME, named, { id: 'my:theirs' })).toEqual({ status: 'refused' });
  });
  it('1 日の上限は、ドールの通報と合わせて数える', async () => {
    await world.putItem(ME, 'my:a');
    const { key } = await dollOfPal(ME);
    expect(await call('plazaReport', ME, named, { room, doll: key })).toEqual({ status: 'ok' });
    for (let i = 1; i < REPORT_PER_DAY; i++) expect(await call('itemReport', ME, named, { id: 'my:a' })).toEqual({ status: 'ok' });
    expect(await call('itemReport', ME, named, { id: 'my:a' })).toEqual({ status: 'limit' });
    expect(await call('plazaReport', ME, named, { room, doll: key })).toEqual({ status: 'limit' });
  });
});

describe('知らせ・片付け', () => {
  beforeEach(() => world.putItem(ME, 'my:a'));
  const report = () => call('itemReport', ME, named, { id: 'my:a' });
  const copies = () => [...files.files.keys()].filter((k) => k.startsWith('reports/'));

  it('作者の端末に、1 時間に 1 回だけ', async () => {
    await report();
    await report();
    expect(pushed).toEqual(['report']);
    world.clock.now += REPORT_GAP_MS;
    await report();
    expect(pushed).toEqual(['report', 'report']);
  });
  it('絵を写せなくても、通報は届く', async () => {
    files.put = async () => {
      throw new Error('full');
    };
    expect(await report()).toEqual({ status: 'ok' });
    expect(await store.listReports(9)).toHaveLength(1);
    await expect(admin({ op: 'reportPic', id: (await store.listReports(9))[0].id, name: 'item' })).rejects.toThrow('ありません');
  });
  it('「済み」で、写しも消える', async () => {
    await report();
    expect(copies()).toHaveLength(1);
    await admin({ op: 'reportDone', id: (await store.listReports(9))[0].id });
    expect(copies()).toEqual([]);
    expect(await store.listReports(9)).toEqual([]);
  });
  it('90 日で、写しも消える。途中で落ちたら、次の見回りで消える', async () => {
    await report();
    world.clock.now += REPORT_DAYS * DAY + 1;
    const real = files.removeAll.bind(files);
    files.removeAll = async () => {
      throw new Error('down');
    };
    await chatSweep(world.deps).catch(() => undefined);
    expect(await store.listReports(9)).toHaveLength(1);
    files.removeAll = real;
    await chatSweep(world.deps);
    expect(copies()).toEqual([]);
    expect(await store.listReports(9)).toEqual([]);
  });
  it('ほかの所の絵は、写しの口から読めない', async () => {
    for (const [id, name] of [['..', 'item'], ['a/b', 'item'], ['x', '../y']]) await expect(admin({ op: 'reportPic', id, name })).rejects.toThrow('ありません');
  });
});
