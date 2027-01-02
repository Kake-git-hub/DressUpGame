/**
 * アカウントを消す（v0.110.0）を、置き場の本物（Firestore）とログインの本物（Auth）で、エミュレーターで確かめる。
 * 場面は tools/cloud/leaveScenario.ts（メモリの置き場のテストと同じもの）。全部の文書を読んで、消し残しを探す。
 */
import { deleteApp, initializeApp } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { CollectionReference, Firestore } from 'firebase-admin/firestore';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEAVING_MS } from '../../tools/cloud/leave.ts';
import { guest, leaveWorld, named, pal } from '../../tools/cloud/leaveScenario.ts';
import { MemoryFiles } from '../../tools/cloud/memoryStore.ts';
import { sweep } from '../../tools/cloud/studioCore.ts';
import { FirestoreStore } from '../src/firestoreStore.ts';
import { PROJECT } from './ports.mjs';

let app: App;
let db: Firestore;
let store: FirestoreStore;
let webp: string;
const run = Date.now().toString(36);

beforeAll(async () => {
  app = initializeApp({ projectId: PROJECT }, `leave-${run}`);
  db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  store = new FirestoreStore(db);
  const data = await sharp({ create: { width: 120, height: 300, channels: 4, background: { r: 200, g: 10, b: 90, alpha: 0.5 } } }).webp().toBuffer();
  webp = `data:image/webp;base64,${data.toString('base64')}`;
});
afterAll(() => deleteApp(app));

// 置き場の全部の文書（下の集まりも）から、番号 uid の出てくるもの。親の文書が無い所も見る（listDocuments）
async function traces(uid: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (all: CollectionReference): Promise<void> => {
    for (const ref of await all.listDocuments()) {
      const snap = await ref.get();
      if (snap.exists && `${ref.path} ${JSON.stringify(snap.data())}`.includes(uid)) found.push(ref.path);
      for (const sub of await ref.listCollections()) await walk(sub);
    }
  };
  for (const all of await db.listCollections()) await walk(all);
  return found.sort();
}

describe('アカウントを消す（Firestore）', () => {
  it('消し残しが無い。友だちは、そのまま使える。入り直しても、はじめのチケットは付かない', async () => {
    const world = leaveWorld(store, new MemoryFiles(), webp, `-${run}a`);
    const { ME, OLD, PAL, call } = world;
    const { room, mine } = await world.useEverything();
    expect(await call('leaveLook')).toEqual({ items: 3, photos: 1, tickets: 28, bought: 25, room: mine, sub: true });
    expect((await traces(ME)).length).toBeGreaterThan(20);
    expect(await call('leave')).toEqual({ status: 'done' });
    const allowed = /^(purchases|subscriptions|reports|leaving)\//;
    expect((await traces(ME)).filter((p) => !allowed.test(p))).toEqual([`users/${PAL}/items/my%3Aswap`]); // 絵の場所だけ
    expect((await traces(OLD)).filter((p) => !allowed.test(p))).toEqual([]);
    expect(world.logins.sort()).toEqual([OLD, ME].sort());
    await expect(call('signIn')).rejects.toThrow('消しました');
    expect((await call('signIn', PAL, pal)).user).toBeTruthy();
    expect(await call('plazaView', PAL, pal, { room })).toBeTruthy();
    expect((await call('signIn', `uid-2-${run}`, named)).welcome).toBeUndefined();
    // 見回り: 2 回めを消して、30 日後に印も消える
    world.clock.now += 3_600_001;
    await sweep(world.deps);
    world.clock.now += LEAVING_MS;
    await sweep(world.deps);
    expect(await store.listLeaving(Number.MAX_SAFE_INTEGER, 10)).toEqual([]);
  });
  it('ゲストも消せる', async () => {
    const world = leaveWorld(store, new MemoryFiles(), webp, `-${run}b`);
    await world.call('signIn', world.OLD, guest);
    await world.putItem(world.OLD, 'my:g');
    expect(await world.call('leave', world.OLD, guest)).toEqual({ status: 'done' });
    expect((await traces(world.OLD)).filter((p) => !p.startsWith('leaving/'))).toEqual([]);
  });
});
