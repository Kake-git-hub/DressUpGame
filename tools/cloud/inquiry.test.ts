// @vitest-environment node
// といあわせ・ようぼう（v0.112.0）
import { beforeEach, describe, expect, it } from 'vitest';
import { INQUIRY_MAX } from '../../src/cloud/wire.ts';
import { handleAdmin } from './adminApi.ts';
import { GUEST_INQUIRY_PER_DAY, GUESTS_INQUIRY_PER_DAY, INQUIRY_DAYS } from './inquiry.ts';
import { guest, leaveWorld, named } from './leaveScenario.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { REPORT_GAP_MS } from './ownerAlert.ts';
import { sweep } from './studioCore.ts';

let store: MemoryStore;
let world: ReturnType<typeof leaveWorld>;
let pushed: (string | undefined)[];
const { ME } = leaveWorld(new MemoryStore(), new MemoryFiles(), '');
const ask = (uid = ME, caller = named, extra: object = {}) => world.call('inquiry', uid, caller, { text: 'こまっています', ...extra });
const admin = (body: object) => handleAdmin(world.deps, body) as Promise<{ inquiries: Record<string, unknown>[]; more: boolean }>;

beforeEach(async () => {
  store = new MemoryStore();
  world = leaveWorld(store, new MemoryFiles(), '');
  pushed = [];
  await world.call('signIn');
  await world.call('signIn', 'boss', guest);
  world.deps.adminCodes.push((await store.getUser('boss'))!.userCode);
  await store.putPushTarget('boss', { deviceId: 'd', token: 't', createdAt: 1 } as never);
  world.deps.push = async (_uid, targets, alert) => {
    if (alert) pushed.push(alert);
    return { sent: targets.length, gone: [] };
  };
});

describe('アプリの中で読む（v0.113.0）', () => {
  it('ログインした管理者だけ。利用者コードとアドレスが出て、番号（uid）は出ない。済みで消える', async () => {
    world.deps.accounts = async (uids) => new Map(uids.map((u) => [u, { kind: 'google' as const, email: 'me@example.test' }]));
    await ask();
    for (const [uid, caller] of [[ME, named], ['boss', guest]] as const) {
      await expect(world.call('adminInquiries', uid, caller)).rejects.toThrow('管理者の端末だけ');
      await expect(world.call('adminInquiryDone', uid, caller, { id: (await store.listInquiries(1))[0].id })).rejects.toThrow('管理者の端末だけ');
    }
    expect(await store.listInquiries(9)).toHaveLength(1);
    const { inquiries, more } = (await world.call('adminInquiries', 'boss', named)) as { inquiries: { id: string }[]; more: boolean };
    expect(inquiries).toMatchObject([{ text: 'こまっています', byCode: (await store.getUser(ME))!.userCode, account: { email: 'me@example.test' } }]);
    expect(more).toBe(false);
    expect(JSON.stringify(inquiries)).not.toContain(ME);
    await expect(world.call('adminInquiries', 'boss', named, { before: 'x' })).rejects.toThrow();
    await world.call('adminInquiryDone', 'boss', named, { id: inquiries[0].id });
    expect(await store.listInquiries(9)).toHaveLength(0);
  });
});

describe('送る', () => {
  it('文・版・端末の種類が残り、作者に知らせる。ログインの番号やアドレスは、返事に出ない', async () => {
    expect(await ask(ME, named, { text: '  アルバムが ひらけません  ', version: '0.112.0', device: 'iPhone' })).toEqual({ status: 'ok' });
    expect(await store.listInquiries(9)).toMatchObject([{ by: ME, text: 'アルバムが ひらけません', version: '0.112.0', device: 'iPhone' }]);
    expect((await store.listInquiries(9))[0]).not.toHaveProperty('mail');
    expect(pushed).toEqual(['inquiry']);
  });
  it('ログインした人は、何回でも送れる', async () => {
    for (let i = 0; i < 60; i++) expect(await ask()).toEqual({ status: 'ok' });
    expect(await store.listInquiries(99)).toHaveLength(60);
  });
  it('ログインしていない人は 1 日 2 回まで。「つくる」を使ったことが無くても送れる。次の日は、また送れる', async () => {
    for (let i = 0; i < GUEST_INQUIRY_PER_DAY; i++) expect(await ask('new', guest)).toEqual({ status: 'ok' });
    expect(await ask('new', guest)).toEqual({ status: 'limit' });
    expect(await ask('other', guest)).toEqual({ status: 'ok' });
    world.clock.now += 86_400_000;
    expect(await ask('new', guest)).toEqual({ status: 'ok' });
  });
  it('ログインしていない人みんなの上限に達しても、ログインした人は送れる', async () => {
    for (let i = 0; i < GUESTS_INQUIRY_PER_DAY; i++) expect(await ask(`g${i}`, guest)).toEqual({ status: 'ok' });
    expect(await ask('late', guest)).toEqual({ status: 'limit' });
    expect(await ask()).toEqual({ status: 'ok' });
  });
  it('空・長すぎる文は refused、アドレスの形がちがえば mail（どれも、回数に数えない）', async () => {
    expect(await ask('g', guest, { text: '   ' })).toEqual({ status: 'refused' });
    expect(await ask('g', guest, { text: 'あ'.repeat(INQUIRY_MAX + 1) })).toEqual({ status: 'refused' });
    for (const mail of ['abc', 'a@b', 'a b@c.jp', '<a@b.jp>']) expect(await ask('g', guest, { mail })).toEqual({ status: 'mail' });
    expect(await ask('g', guest, { text: '👗'.repeat(INQUIRY_MAX), mail: ' a@example.com ' })).toEqual({ status: 'ok' });
    expect((await store.listInquiries(9))[0].mail).toBe('a@example.com');
  });
});

describe('作者', () => {
  it('新しい順に、コードと、そのとき引いたメールアドレスが付く。済みで消える', async () => {
    world.deps.accounts = async (uids) => new Map(uids.filter((u) => u === ME).map((u) => [u, { kind: 'google' as const, email: 'me@example.test' }]));
    await ask();
    world.clock.now += 1000;
    await ask('new', guest, { text: 'ログインできない', mail: 'g@example.test' });
    const { inquiries, more } = await admin({ op: 'inquiries' });
    expect(more).toBe(false);
    expect(inquiries).toMatchObject([{ text: 'ログインできない', mail: 'g@example.test', account: { kind: 'unknown' } }, { text: 'こまっています', byCode: (await store.getUser(ME))!.userCode, account: { email: 'me@example.test' } }]);
    expect(JSON.stringify(inquiries)).not.toContain(ME);
    await admin({ op: 'inquiryDone', id: inquiries[0].id });
    expect((await admin({ op: 'inquiries' })).inquiries).toHaveLength(1);
  });
  it('アドレスを調べられなくても、一覧は出る', async () => {
    world.deps.accounts = async () => Promise.reject(new Error('down'));
    await ask();
    expect((await admin({ op: 'inquiries' })).inquiries).toMatchObject([{ account: { kind: 'unknown' } }]);
  });
  it('続けて来た分は、1 時間たってから見回りが知らせる。1 年で消える', async () => {
    await ask();
    world.clock.now += 1000;
    await ask();
    await sweep(world.deps);
    expect(pushed).toEqual(['inquiry']);
    world.clock.now += REPORT_GAP_MS;
    await sweep(world.deps);
    expect(pushed).toEqual(['inquiry', 'inquiry']);
    world.clock.now += INQUIRY_DAYS * 86_400_000;
    await sweep(world.deps);
    expect(await store.listInquiries(9)).toEqual([]);
  });
});
