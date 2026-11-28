/**
 * 交換の入れ替え（swapTrade）を、置き場の本物（Firestore）で、エミュレーターで確かめる。
 */
import { deleteApp, initializeApp } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudError } from '../../tools/cloud/store.ts';
import type { ItemDoc, TradeDoc } from '../../tools/cloud/store.ts';
import { tradeOpen } from '../../tools/cloud/studioCore.ts';
import type { CoreDeps } from '../../tools/cloud/studioCore.ts';
import { FirestoreStore } from '../src/firestoreStore.ts';
import { PROJECT } from './ports.mjs';

let app: App;
let store: FirestoreStore;
let n = 0;
const run = Date.now().toString(36);
const item = (id: string): ItemDoc => ({
  id,
  dollId: 'doll',
  item: { id, name: 'ふく', category: 'トップス', image: { file: 'a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 't.webp' },
  paths: { 'files/a.webp': 'x/y' },
  set: { id: 's1', name: 'セット' },
  hue: 40,
  order: 3,
  createdAt: 1,
  updatedAt: 3,
});
// 2 人と、それぞれの服 1 点、joined で両方 accepted の交換
async function setup() {
  const k = `${run}-${++n}`;
  const [a, b] = [`ua-${k}`, `ub-${k}`];
  const [ia, ib] = [`my:a-${k}`, `my:b-${k}`];
  await store.createUser(a, () => `A${k}`.toUpperCase(), 1);
  await store.createUser(b, () => `B${k}`.toUpperCase(), 1);
  await store.putItem(a, item(ia));
  await store.putItem(b, item(ib));
  const trade: TradeDoc = {
    id: `t-${k}`,
    status: 'joined',
    a: { uid: a, itemId: ia, accepted: true },
    b: { uid: b, itemId: ib, accepted: true },
    code: `code-${k}`,
    codeAt: 1,
    createdAt: 1,
    joinedAt: 2,
  };
  await store.putTrade(trade);
  return { a, b, ia, ib, trade };
}

beforeAll(() => {
  app = initializeApp({ projectId: PROJECT }, `trade-${run}`);
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  store = new FirestoreStore(db);
});
afterAll(() => deleteApp(app));

describe('交換（Firestore）', () => {
  it('入れ替わる: 服が動き、set が外れ、order と updatedAt が now になる', async () => {
    const { a, b, ia, ib, trade } = await setup();
    const done = await store.swapTrade(trade.id, 99);
    expect(done).toMatchObject({ status: 'done', endedAt: 99 });
    expect(await store.getItem(a, ia)).toBeNull();
    expect(await store.getItem(b, ib)).toBeNull();
    for (const [uid, id] of [[b, ia], [a, ib]] as const) {
      const moved = await store.getItem(uid, id);
      expect(moved?.set).toBeUndefined();
      expect(moved).toMatchObject({ hue: 40, order: 99, updatedAt: 99, paths: { 'files/a.webp': 'x/y' } });
      expect(moved?.item.name).toBe('ふく');
    }
    expect(await store.getTrade(trade.id)).toMatchObject({ status: 'done' });
  });
  it('背景と服を入れ替える: 背景の印（カテゴリ）・ドール・絵のパスは、そのまま。持ち主だけが替わる', async () => {
    const { a, b, ia, ib, trade } = await setup();
    const background: ItemDoc = { ...item(ia), dollId: 'doll-x', item: { ...item(ia).item, category: '__background', name: 'はいけい' }, paths: { 'files/background.webp': 'x/bg', 'files/background-thumb.webp': 'x/thumb' } };
    delete background.set;
    await store.putItem(a, background);
    const done = await store.swapTrade(trade.id, 9000);
    expect(done.status).toBe('done');
    expect(await store.getItem(a, ia)).toBeNull();
    expect(await store.getItem(b, ia)).toEqual({ ...background, order: 9000, updatedAt: 9000 });
    expect((await store.listItems(b)).map((i) => i.id)).toEqual([ia]);
    expect((await store.getItem(a, ib))?.item.category).toBe('トップス');
    // 引き継ぎ（moveItem）でも、中身はそのまま
    expect(await store.moveItem(b, a, ia)).toBe(true);
    expect(await store.getItem(a, ia)).toEqual({ ...background, order: 9000, updatedAt: 9000 });
  });

  it('ポーズの絵は、交換に出せない（trade:not-movable）。置き場には残ったまま', async () => {
    const { a, ia } = await setup();
    const pose: ItemDoc = { ...item(ia), dollId: 'doll-x', item: { ...item(ia).item, category: '__pose', name: 'ピース' }, paths: { 'files/pose.webp': 'x/pose', 'files/pose-thumb.webp': 'x/thumb' } };
    delete pose.set;
    await store.putItem(a, pose);
    // tradeOpen が使うのは、置き場・時計・ID だけ
    const deps = { store, now: () => 5, newId: () => `t-pose-${run}`, newWord: () => 'word', adminCodes: [], limits: { perDay: 20, maxAttempts: 1 } } as unknown as CoreDeps;
    const refusal = await tradeOpen(deps, a, ia).catch((e) => e);
    expect(refusal).toBeInstanceOf(CloudError);
    expect((refusal as Error).message.split(' ')[0]).toBe('trade:not-movable');
    expect(await store.getItem(a, ia)).not.toBeNull();
  });

  it('片方の服が消えていたら、何も動かさず cancelled（gone）。受け取る側に同じ ID があれば conflict', async () => {
    const gone = await setup();
    await store.deleteItem(gone.b, gone.ib);
    expect(await store.swapTrade(gone.trade.id, 99)).toMatchObject({ status: 'cancelled', reason: 'gone' });
    expect((await store.getItem(gone.a, gone.ia))?.set).toBeDefined();
    expect(await store.getItem(gone.b, gone.ia)).toBeNull();
    expect(await store.getItem(gone.a, gone.ib)).toBeNull();

    const clash = await setup();
    await store.putItem(clash.b, item(clash.ia));
    expect(await store.swapTrade(clash.trade.id, 99)).toMatchObject({ status: 'cancelled', reason: 'conflict' });
    expect(await store.getItem(clash.a, clash.ia)).toMatchObject({ order: 3 });
    expect(await store.getItem(clash.b, clash.ib)).toMatchObject({ order: 3 });
    expect(await store.getItem(clash.a, clash.ib)).toBeNull();
  });
  it('2 回めは何もしない。同時に呼んでも、入れ替えは 1 回', async () => {
    const { a, b, ia, trade } = await setup();
    const results = await Promise.all([store.swapTrade(trade.id, 99), store.swapTrade(trade.id, 100)]);
    expect(results.map((r) => r.status)).toEqual(['done', 'done']);
    const again = await store.swapTrade(trade.id, 200);
    expect(again).toMatchObject({ status: 'done' });
    expect(again.endedAt).toBe(results[0].endedAt);
    expect(await store.getItem(a, ia)).toBeNull();
    expect((await store.getItem(b, ia))?.order).toBe(again.endedAt);
  });
  it('findTradeByCode・updateTrade・setUserTrade', async () => {
    const { a, trade } = await setup();
    expect((await store.findTradeByCode(trade.code))?.id).toBe(trade.id);
    expect(await store.findTradeByCode('nope')).toBeNull();
    expect((await store.updateTrade(trade.id, (t) => ({ ...t, status: 'cancelled', reason: 'cancel' }))).status).toBe('cancelled');
    expect((await store.updateTrade(trade.id, () => null)).reason).toBe('cancel');
    await store.setUserTrade(a, trade.id);
    expect((await store.getUser(a))?.trade).toBe(trade.id);
    await store.setUserTrade(a, null);
    expect((await store.getUser(a))?.trade).toBeUndefined();
  });
  it('countTrade: 上限に達したら limit（同時でも超えない）', async () => {
    const { a } = await setup();
    const results = await Promise.all(Array.from({ length: 6 }, () => store.countTrade(a, '2026-11-25', 4).then(() => 'ok', (e: { code?: string }) => e.code)));
    expect(results.filter((r) => r === 'ok')).toHaveLength(4);
    expect(results.filter((r) => r === 'limit')).toHaveLength(2);
    await store.countTrade(a, '2026-11-26', 4);
  });
});
