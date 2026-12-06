/**
 * じぶんのセットの、端末の控えと、サーバーとの合わせ（mySets.ts）のテスト。裏側は偽物。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { MY_SETS_KEY, newMySetId, pendingMySets, readMySets, removeMySet, resetMySetsCache, saveMySet, subscribeMySets, syncMySets } from '../cloud/mySets';
import { createRemoteBackend } from '../cloud/remoteBackend';
import type { StudioTransport } from '../cloud/remoteBackend';
import { OUTFIT_MAX } from '../cloud/wire';

const image = async () => new Blob(['png'], { type: 'image/png' });
const draft = (id: string, name = 'おでかけ') => ({ id: `uset:${id}`, dollId: 'd', name, entries: [{ id: 'top', equipOrder: 0, adjustOffsetX: 4 }] });

beforeEach(() => {
  localStorage.clear();
  resetMySetsCache();
});

describe('じぶんのセットの控え', () => {
  it('登録すると、すぐ控えに入り、列に 1 つ入る。知らせが出る。同じ ID は上書き。消すと、控えから消える', () => {
    const heard = vi.fn();
    const stop = subscribeMySets(heard);
    saveMySet(draft('a'), 100);
    expect(readMySets()).toEqual([{ ...draft('a'), updatedAt: 100 }]);
    expect(pendingMySets()).toBe(1);
    expect(heard).toHaveBeenCalledTimes(1);
    saveMySet(draft('b'), 200);
    saveMySet(draft('a', 'なおした'), 300);
    expect(readMySets().map((o) => [o.id, o.name])).toEqual([['uset:a', 'なおした'], ['uset:b', 'おでかけ']]);
    expect(pendingMySets()).toBe(2); // 同じセットの古い変更は、列から外す
    removeMySet('uset:b');
    expect(readMySets().map((o) => o.id)).toEqual(['uset:a']);
    stop();
    // 変わっていなければ、同じ配列（画面が、むだに描き直さない）
    expect(readMySets()).toBe(readMySets());
    // 読み込み直しても残る
    resetMySetsCache();
    expect(readMySets().map((o) => o.id)).toEqual(['uset:a']);
  });
  it('形が違う・上限のときは、Error で、何も書かない。こわれた保存は、空として読む', () => {
    expect(() => saveMySet({ ...draft('a'), entries: [] })).toThrow();
    expect(() => saveMySet({ ...draft('a'), name: ' ' })).toThrow();
    for (let i = 0; i < OUTFIT_MAX; i++) saveMySet(draft(`s${i}`), i);
    expect(() => saveMySet(draft('more'))).toThrow(/いっぱい/);
    expect(() => saveMySet(draft('s1', 'うわがき'))).not.toThrow();
    localStorage.setItem(MY_SETS_KEY, '{oops');
    resetMySetsCache();
    expect(readMySets()).toEqual([]);
    expect(pendingMySets()).toBe(0);
  });
  it('ID は uset: で始まり、毎回ちがう', () => {
    expect(newMySetId()).toMatch(/^uset:[0-9a-z]+$/);
    expect(newMySetId()).not.toBe(newMySetId());
  });
});

describe('サーバーと合わせる', () => {
  it('列を順に送り、サーバーの一覧で控えを入れ替える（ほかの端末で足したセットも入る）', async () => {
    const backend = createFakeBackend({ image });
    await backend.saveOutfit(draft('other', 'ほかの たんまつ'));
    saveMySet(draft('a'), 1);
    saveMySet(draft('b'), 2);
    removeMySet('uset:b');
    expect(await syncMySets(backend)).toBe('synced');
    expect(pendingMySets()).toBe(0);
    expect(readMySets().map((o) => o.id).sort()).toEqual(['uset:a', 'uset:other']);
    expect((await backend.listOutfits()).map((o) => o.id).sort()).toEqual(['uset:a', 'uset:other']);
    // ほかの端末で消されたら、控えからも消える
    await backend.deleteOutfit('uset:other');
    expect(await syncMySets(backend)).toBe('synced');
    expect(readMySets().map((o) => o.id)).toEqual(['uset:a']);
  });
  it('つながらないときは、控えと列に残り、つながったら送られる', async () => {
    const options = { image, offline: true };
    const backend = createFakeBackend(options);
    saveMySet(draft('a'), 1);
    expect(await syncMySets(backend)).toBe('failed');
    expect(pendingMySets()).toBe(1);
    expect(readMySets().map((o) => o.id)).toEqual(['uset:a']);
    const online = createFakeBackend({ image });
    expect(await syncMySets(online)).toBe('synced');
    expect(pendingMySets()).toBe(0);
    expect((await online.listOutfits()).map((o) => o.id)).toEqual(['uset:a']);
  });
  it('サーバーが古い版のときは、何も送らず、控えと列を残す（落ちない）', async () => {
    const backend = createFakeBackend({ image, noOutfits: true });
    saveMySet(draft('a'), 1);
    expect(await syncMySets(backend)).toBe('old-server');
    expect(pendingMySets()).toBe(1);
    expect(readMySets()).toHaveLength(1);
  });
  it('サーバーが理由つきで断った変更は、列から外して、サーバーの一覧に合わせる', async () => {
    const backend = createFakeBackend({ image });
    const refusing = { ...backend, saveOutfit: async () => Promise.reject(new BackendError('refused', 'セットが いっぱいです')) };
    saveMySet(draft('a'), 1);
    expect(await syncMySets(refusing)).toBe('synced');
    expect(pendingMySets()).toBe(0);
    expect(readMySets()).toEqual([]);
  });
});

describe('本物の裏側: じぶんのセットと、リメイク', () => {
  const server = (api: number) => {
    const calls: Record<string, unknown>[] = [];
    const transport: StudioTransport = {
      auth: async () => {
        throw new Error('auth は、このテストでは使わない');
      },
      async call<T>(data: Record<string, unknown>): Promise<T> {
        calls.push(data);
        if (data.op === 'signIn') return { user: { userCode: 'ABCD2345', tickets: 3, admin: false }, api } as T;
        if (data.op === 'startJob') return { jobId: 'j1', cost: 1, user: { userCode: 'ABCD2345', tickets: 2, admin: false } } as T;
        return { outfits: [{ ...draft('a'), updatedAt: 5 }] } as T;
      },
    };
    return { backend: createRemoteBackend(transport), calls };
  };
  it('版 21 以上: op outfits・outfitSave・outfitDelete を送り、一覧を返す。リメイクは target をそのまま送る', async () => {
    const { backend, calls } = server(21);
    expect(await backend.canOutfits()).toBe(true);
    expect(await backend.canRemake()).toBe(true);
    expect(await backend.listOutfits()).toEqual([{ ...draft('a'), updatedAt: 5 }]);
    await backend.saveOutfit(draft('a'));
    await backend.deleteOutfit('uset:a');
    await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: 'my:x', comment: 'そでを みじかく' } });
    expect(calls.filter((c) => c.op !== 'signIn')).toEqual([
      { op: 'outfits' },
      { op: 'outfitSave', outfit: draft('a') },
      { op: 'outfitDelete', id: 'uset:a' },
      { op: 'startJob', dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: 'my:x', comment: 'そでを みじかく' } },
    ]);
  });
  it('版 20 のサーバーには、送らずに old-server', async () => {
    const { backend, calls } = server(20);
    expect(await backend.canOutfits()).toBe(false);
    expect(await backend.canRemake()).toBe(false);
    const code = (e: unknown) => (e instanceof BackendError ? e.code : 'other');
    expect(await backend.listOutfits().catch(code)).toBe('old-server');
    expect(await backend.saveOutfit(draft('a')).catch(code)).toBe('old-server');
    expect(await backend.deleteOutfit('uset:a').catch(code)).toBe('old-server');
    expect(await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: 'my:x', comment: '' } }).catch(code)).toBe('old-server');
    expect(calls.filter((c) => c.op !== 'signIn')).toEqual([]);
  });
});

describe('偽物の裏側: リメイク', () => {
  it('チケット 1 枚で、もとの服と同じカテゴリ・名前の服が、もう 1 点できる（もとは残る）。背景・無い服・古いサーバーは断る', async () => {
    vi.useFakeTimers();
    try {
      const backend = createFakeBackend({ image, delayMs: 100, planMs: 0, tickets: 3 });
      await backend.startJob({ dollId: 'd', theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
      await vi.advanceTimersByTimeAsync(150);
      const [made] = await backend.listMyItems();
      const { jobId, cost } = await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: made.id, comment: 'そでを みじかく' } });
      expect(cost).toBe(1);
      expect((await backend.signIn()).tickets).toBe(1);
      await vi.advanceTimersByTimeAsync(150);
      const items = await backend.listMyItems();
      expect(items).toHaveLength(2);
      const remade = items.find((i) => i.id !== made.id)!;
      expect(remade.id).toBe(`my:${jobId}-0-1`);
      expect(remade.item).toMatchObject({ name: made.item.name, category: 'トップス' });
      expect(remade.dollId).toBe('d');
      const code = (e: unknown) => (e instanceof BackendError ? e.code : 'other');
      expect(await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: 'my:none', comment: '' } }).catch(code)).toBe('refused');
      expect(await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: made.id, comment: 'あ'.repeat(301) } }).catch(code)).toBe('refused');
      expect((await backend.signIn()).tickets).toBe(1);
      const old = createFakeBackend({ image, noRemake: true });
      expect(await old.canRemake()).toBe(false);
      expect(await old.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: made.id, comment: '' } }).catch(code)).toBe('old-server');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('つなぎ役: つないだときに、セットも合わせる', () => {
  it('connect で、列が送られる。つながったあとは、syncSets で、すぐ送られる', async () => {
    const { createSession } = await import('../cloud/session');
    const backend = createFakeBackend({ image });
    const library = { all: async () => [], put: async () => undefined, remove: async () => undefined };
    const session = createSession({ backend, library, onLibraryChanged: () => undefined, visible: () => true });
    saveMySet(draft('a'), 1);
    await session.syncSets(); // まだつないでいない: つなぐ
    expect(session.getState().status).toBe('ready');
    expect(pendingMySets()).toBe(0);
    expect((await backend.listOutfits()).map((o) => o.id)).toEqual(['uset:a']);
    saveMySet(draft('b'), 2);
    await session.syncSets();
    expect((await backend.listOutfits()).map((o) => o.id).sort()).toEqual(['uset:a', 'uset:b']);
  });
});
