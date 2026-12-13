/**
 * ひろば（v0.89.0）の読み書きを、置き場の本物（Firestore）で、エミュレーターで確かめる。
 */
import { deleteApp, initializeApp } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlazaDoc } from '../../tools/cloud/store.ts';
import { FirestoreStore } from '../src/firestoreStore.ts';
import { PROJECT } from './ports.mjs';

let app: App;
let store: FirestoreStore;
const run = Date.now().toString(36);
const doc = (name: string, rand: number, createdAt: number): PlazaDoc => ({ uid: `plaza-${run}-${name}`, dollId: 'doll', type: 'webp', createdAt, rand });
const mine = (docs: PlazaDoc[]) => docs.filter((d) => d.uid.startsWith(`plaza-${run}-`)).map((d) => d.uid.split('-').pop());

beforeAll(() => {
  app = initializeApp({ projectId: PROJECT }, `plaza-${run}`);
  store = new FirestoreStore(getFirestore(app));
});
afterAll(() => deleteApp(app));

describe('ひろばの読み書き（Firestore）', () => {
  it('置く・読む・選ぶ・並べる・消す', async () => {
    await store.putPlaza(doc('a', 0.1, 3000));
    await store.putPlaza(doc('b', 0.5, 1000));
    await store.putPlaza(doc('c', 0.9, 2000));
    expect(await store.getPlaza(doc('b', 0, 0).uid)).toEqual(doc('b', 0.5, 1000));
    expect(mine(await store.pickPlaza(0.4, 100))).toEqual(['b', 'c']);
    expect(mine(await store.pickPlaza(0, 100))).toEqual(['a', 'b', 'c']);
    expect(mine(await store.listPlaza(100))).toEqual(['a', 'c', 'b']);
    expect(mine(await store.listPlaza(100, 3000))).toEqual(['c', 'b']); // before より古い投稿だけ
    expect(mine(await store.listPlazaBefore(2500, 100))).toEqual(['b', 'c']);
    // 上書き（1 人 1 体）
    await store.putPlaza(doc('b', 0.2, 4000));
    expect(mine(await store.pickPlaza(0.15, 100))).toEqual(['b', 'c']);
    await store.deletePlaza(doc('b', 0, 0).uid);
    await store.deletePlaza(doc('b', 0, 0).uid);
    expect(await store.getPlaza(doc('b', 0, 0).uid)).toBeNull();
  });

  it('大きい絵の印（key）で探す（v0.95.0）: みんなのひろば と フレンドひろば は、別', async () => {
    const key = `key-${run}`;
    const room = `BIG${run}`.toUpperCase().slice(0, 8).padEnd(8, 'X');
    await store.putPlaza({ ...doc('big', 0.3, 4000), big: 'webp', key });
    expect((await store.findPlazaByKey(key))?.uid).toBe(doc('big', 0, 0).uid);
    expect(await store.findPlazaByKey(`${key}-none`)).toBeNull();
    expect(await store.findPlazaByKey(key, room)).toBeNull();
    await store.putPlaza({ ...doc('bigroom', 0.3, 4000), big: 'png', key: `${key}-r` }, room);
    expect((await store.findPlazaByKey(`${key}-r`, room))?.big).toBe('png');
    expect(await store.findPlazaByKey(`${key}-r`)).toBeNull();
    await store.deletePlaza(doc('big', 0, 0).uid);
    await store.deletePlaza(doc('bigroom', 0, 0).uid, room);
    expect(await store.findPlazaByKey(key)).toBeNull();
  });

  it('出せない印は、利用者の文書に入る。利用者がいなければ断る', async () => {
    const uid = `plaza-${run}-user`;
    await store.createUser(uid, () => `P${run}`.toUpperCase(), 1);
    await store.setPlazaBlocked(uid, true);
    expect((await store.getUser(uid))?.plazaBlocked).toBe(true);
    await store.setPlazaBlocked(uid, false);
    expect((await store.getUser(uid))?.plazaBlocked).toBeUndefined();
    await expect(store.setPlazaBlocked(`plaza-${run}-nobody`, true)).rejects.toThrow();
  });

  it('フレンドひろば: ドールは ひろばごと。作る・直す・一覧・消す（下のドールも）', async () => {
    const id = `R${run}`.toUpperCase();
    expect(await store.createRoom({ id, uid: 'u1', createdAt: 100, lastAt: 100 })).toBe(true);
    expect(await store.createRoom({ id, uid: 'u2', createdAt: 200, lastAt: 200 })).toBe(false);
    await store.updateRoom(id, (r) => ({ ...r, lastAt: 500, bg: { at: 500, horizon: 0.5 } }));
    expect(await store.getRoom(id)).toEqual({ id, uid: 'u1', createdAt: 100, lastAt: 500, bg: { at: 500, horizon: 0.5 } });
    await store.putPlaza(doc('x', 0.2, 10), id);
    await store.putPlaza(doc('y', 0.6, 20), id);
    expect(mine(await store.pickPlaza(0.5, 10, id))).toEqual(['y']);
    expect(mine(await store.listPlaza(10, undefined, id))).toEqual(['y', 'x']);
    expect(await store.getPlaza(doc('x', 0, 0).uid)).toBeNull(); // みんなのひろば とは、別
    expect((await store.listRooms(1000)).some((r) => r.id === id)).toBe(true);
    expect((await store.listRoomsIdleBefore(600, 1000)).some((r) => r.id === id)).toBe(true);
    await store.deleteRoom(id);
    expect(await store.getRoom(id)).toBeNull();
    expect(await store.pickPlaza(0, 10, id)).toEqual([]);
    await store.setPlazaStage({ at: 7, horizon: 0.75 });
    expect(await store.getPlazaStage()).toEqual({ at: 7, horizon: 0.75 });
    await store.setPlazaStage(null);
    expect(await store.getPlazaStage()).toBeNull();
  });

  it('入っている ひろば は、同時に足しても、どちらも残る。作った ひろば は、同時に決めても 1 つ', async () => {
    const uid = `plaza-${run}-joiner`;
    await store.createUser(uid, () => `J${run}`.toUpperCase(), 1);
    const add = (room: string) => store.changeUserPlazaRooms(uid, (now) => (now.includes(room) ? now : [...now, room]));
    await Promise.all([add('RA'), add('RB'), add('RC')]);
    expect([...((await store.getUser(uid))?.plazaRooms ?? [])].sort()).toEqual(['RA', 'RB', 'RC']);
    expect(await store.changeUserPlazaRooms(uid, () => [])).toEqual([]);
    expect((await store.getUser(uid))?.plazaRooms).toBeUndefined();
    expect(await store.changeUserPlazaRooms(`plaza-${run}-nobody`, (now) => [...now, 'RA'])).toEqual([]);
    const a = `CA${run}`.toUpperCase();
    const b = `CB${run}`.toUpperCase();
    await store.createRoom({ id: a, uid, createdAt: 1, lastAt: 1 });
    await store.createRoom({ id: b, uid, createdAt: 1, lastAt: 1 });
    const [x, y] = await Promise.all([store.claimUserRoom(uid, a), store.claimUserRoom(uid, b)]);
    expect(x).toBe(y);
    expect((await store.getUser(uid))?.room).toBe(x);
    // 持っている ひろば が消えていたら、新しい物に入れかえる
    await store.deleteRoom(x);
    const other = x === a ? b : a;
    expect(await store.claimUserRoom(uid, other)).toBe(other);
    await store.deleteRoom(other);
  });
});
