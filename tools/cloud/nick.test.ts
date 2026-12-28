// @vitest-environment node
// なまえ（v0.103.0）: 決める・変える op と、ひろば での出かた
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WireMailThread, WirePlazaPulse, WirePlazaView } from '../../src/cloud/wire.ts';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CHAT_GAP_MS } from './plazaChat.ts';
import type { CoreDeps } from './studioCore.ts';

const google = { anonymous: false };
let deps: CoreDeps;
let clock: number;
let picture: string;
const call = <T = Record<string, unknown>>(uid: string, data: Record<string, unknown>, caller = google) => handleCall(deps, uid, data, caller) as Promise<T>;
type Signed = { user: { nick?: string } };

beforeEach(async () => {
  clock = 1_700_000_000_000;
  let ids = 0;
  let lot = 0;
  deps = {
    store: new MemoryStore(),
    files: new MemoryFiles(),
    ai: {} as CoreDeps['ai'],
    content: {} as CoreDeps['content'],
    adminCodes: [],
    limits: { perDay: 200, maxAttempts: 1 },
    now: () => clock,
    newId: () => `id${++ids}`,
    newWord: () => `word${++ids}`,
    enqueue: async () => undefined,
    random: () => (lot = (lot + 0.137) % 1),
  };
  picture ??= `data:image/webp;base64,${(await sharp({ create: { width: 60, height: 150, channels: 4, background: '#f00' } }).webp().toBuffer()).toString('base64')}`;
});

describe('setNick', () => {
  it('ログインした人は、決めるまで空。匿名には付かない（聞かない）', async () => {
    expect((await call<Signed>('a', { op: 'signIn' })).user.nick).toBe('');
    expect((await call<Signed>('g', { op: 'signIn' }, { anonymous: true })).user).not.toHaveProperty('nick');
    expect(await call('a', { op: 'setNick', nick: '  ゆい\n' })).toMatchObject({ status: 'ok', user: { nick: 'ゆい' } });
    expect((await call<Signed>('a', { op: 'signIn' })).user.nick).toBe('ゆい');
    expect(await call('a', { op: 'setNick', nick: 'ゆいゆい' })).toMatchObject({ user: { nick: 'ゆいゆい' } });
  });
  it('匿名・空・長すぎる は断る', async () => {
    expect(await call('g', { op: 'setNick', nick: 'ゆい' }, { anonymous: true })).toMatchObject({ status: 'guest' });
    for (const nick of ['   ', '\u200b', 'あ'.repeat(11)]) expect(await call('a', { op: 'setNick', nick })).toMatchObject({ status: 'refused' });
    expect(await call('a', { op: 'setNick', nick: '🐰'.repeat(10) })).toMatchObject({ status: 'ok' });
  });
});

it('ひろば: ドール・作った子・チャット・おてがみ に名前が付く。決めていない人には付かない', async () => {
  const { code: room } = await call<{ code: string }>('a', { op: 'roomOpen' });
  for (const uid of ['a', 'b', 'c']) await call(uid, { op: 'plazaPost', dollId: 'doll', picture, room });
  await call('a', { op: 'setNick', nick: 'ゆい' });
  await call('b', { op: 'setNick', nick: 'みお' });
  const view = await call<WirePlazaView>('b', { op: 'plazaView', room });
  expect(view.host).toBe('ゆい');
  expect(view.dolls.map((d) => d.name ?? '-').sort()).toEqual(['-', 'みお', 'ゆい']);
  expect(view.dolls[0]).toMatchObject({ mine: true, name: 'みお' });
  clock += CHAT_GAP_MS;
  await call('a', { op: 'chatSend', room, text: 'やあ' });
  expect(await call('b', { op: 'chatLog', room })).toMatchObject({ lines: [{ text: 'やあ', name: 'ゆい' }] });
  expect((await call<WirePlazaPulse>('b', { op: 'plazaPulse', room, chatSince: 0 })).chat).toMatchObject([{ name: 'ゆい' }]);
  clock += CHAT_GAP_MS;
  await call('a', { op: 'mailSend', room, to: view.dolls[0].pid, text: 'こんにちは' });
  expect((await call<{ threads: WireMailThread[] }>('b', { op: 'mailList', room })).threads).toMatchObject([{ name: 'ゆい' }]);
  // 一覧を「○○の ひろば」で出すための なまえ（v0.103.1）。ドールを出している ひろば の分だけ
  expect(await call('b', { op: 'notices' })).toMatchObject({ rooms: [room], hosts: { [room]: 'ゆい' } });
  expect(await call('d', { op: 'notices' })).not.toHaveProperty('hosts');
  // 変えたら、すぐ変わる
  await call('a', { op: 'setNick', nick: 'ゆいこ' });
  expect((await call<WirePlazaView>('b', { op: 'plazaView', room })).host).toBe('ゆいこ');
});
