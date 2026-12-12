// @vitest-environment node
/**
 * フレンドひろば（v0.91.0）の記録（メモリの置き場）: ひろばごとにドールが分かれる・ひろばの一覧・背景の印
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore } from './memoryStore.ts';
import type { PlazaDoc, RoomDoc } from './store.ts';

const doll = (uid: string, rand: number, createdAt: number): PlazaDoc => ({ uid, dollId: 'd', type: 'webp', createdAt, rand });
const room = (id: string, uid: string, createdAt: number, lastAt = createdAt): RoomDoc => ({ id, uid, createdAt, lastAt });
const uids = (docs: PlazaDoc[]) => docs.map((d) => d.uid);
let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

describe('ひろばごとの記録', () => {
  it('ドールは、ひろばごとに分かれる（みんなのひろば とも、別）', async () => {
    await store.putPlaza(doll('a', 0.1, 1));
    await store.putPlaza(doll('a', 0.2, 2), 'R1');
    await store.putPlaza(doll('b', 0.3, 3), 'R1');
    await store.putPlaza(doll('c', 0.4, 4), 'R2');
    expect(uids(await store.pickPlaza(0, 10))).toEqual(['a']);
    expect(uids(await store.pickPlaza(0, 10, 'R1'))).toEqual(['a', 'b']);
    expect(uids(await store.pickPlaza(0.25, 10, 'R1'))).toEqual(['b']);
    expect(uids(await store.listPlaza(10, undefined, 'R1'))).toEqual(['b', 'a']);
    expect((await store.getPlaza('a', 'R1'))?.rand).toBe(0.2);
    expect((await store.getPlaza('a'))?.rand).toBe(0.1);
    expect(await store.getPlaza('c', 'R1')).toBeNull();
    await store.deletePlaza('a', 'R1');
    expect(uids(await store.pickPlaza(0, 10, 'R1'))).toEqual(['b']);
    expect(uids(await store.pickPlaza(0, 10))).toEqual(['a']);
  });

  it('ひろば: 同じ あいことば では作れない。読む・直す・一覧・消す（下のドールも）', async () => {
    expect(await store.createRoom(room('R1', 'u1', 100))).toBe(true);
    expect(await store.createRoom(room('R1', 'u2', 200))).toBe(false);
    expect(await store.createRoom(room('R2', 'u2', 200, 900))).toBe(true);
    expect((await store.getRoom('R1'))?.uid).toBe('u1');
    expect(await store.getRoom('NONE')).toBeNull();
    await store.updateRoom('R1', (r) => ({ ...r, lastAt: 500, bg: { at: 500, horizon: 0.5 } }));
    expect(await store.getRoom('R1')).toEqual({ id: 'R1', uid: 'u1', createdAt: 100, lastAt: 500, bg: { at: 500, horizon: 0.5 } });
    await store.updateRoom('R1', () => null); // 書かない
    await expect(store.updateRoom('NONE', (r) => r)).rejects.toMatchObject({ code: 'refused' });
    expect((await store.listRooms(10)).map((r) => r.id)).toEqual(['R2', 'R1']);
    expect((await store.listRooms(10, 200)).map((r) => r.id)).toEqual(['R1']);
    expect((await store.listRoomsIdleBefore(600, 10)).map((r) => r.id)).toEqual(['R1']);
    await store.putPlaza(doll('a', 0.2, 2), 'R1');
    await store.deleteRoom('R1');
    expect(await store.getRoom('R1')).toBeNull();
    expect(await store.pickPlaza(0, 10, 'R1')).toEqual([]);
    await store.deleteRoom('R1'); // 無くても、失敗しない
  });

  it('利用者の印（作った ひろば・入っている ひろば）と、みんなのひろばの背景', async () => {
    await store.createUser('u1', () => 'AAAA2222', 1);
    await store.setUserRoom('u1', 'R1');
    await store.setUserPlazaRooms('u1', ['R1', 'R2']);
    expect(await store.getUser('u1')).toMatchObject({ room: 'R1', plazaRooms: ['R1', 'R2'] });
    await store.setUserRoom('u1', null);
    await store.setUserPlazaRooms('u1', []);
    const user = await store.getUser('u1');
    expect(user?.room).toBeUndefined();
    expect(user?.plazaRooms).toBeUndefined();
    await expect(store.setUserRoom('nobody', 'R1')).rejects.toMatchObject({ code: 'refused' });
    expect(await store.getPlazaStage()).toBeNull();
    await store.setPlazaStage({ at: 5, horizon: 0.75 });
    expect(await store.getPlazaStage()).toEqual({ at: 5, horizon: 0.75 });
    await store.setPlazaStage(null);
    expect(await store.getPlazaStage()).toBeNull();
  });

  it('入っている ひろば を、ひと続きで変える。作った ひろば は、先に決まった物が勝つ（消えていたら、入れかえる）', async () => {
    await store.createUser('u1', () => 'AAAA2222', 1);
    expect(await store.changeUserPlazaRooms('u1', (now) => [...now, 'R1'])).toEqual(['R1']);
    expect(await store.changeUserPlazaRooms('u1', (now) => [...now, 'R2'])).toEqual(['R1', 'R2']);
    expect((await store.getUser('u1'))?.plazaRooms).toEqual(['R1', 'R2']);
    expect(await store.changeUserPlazaRooms('u1', () => [])).toEqual([]);
    expect((await store.getUser('u1'))?.plazaRooms).toBeUndefined();
    expect(await store.changeUserPlazaRooms('nobody', (now) => [...now, 'R1'])).toEqual([]);
    await store.createRoom({ id: 'R1', uid: 'u1', createdAt: 1, lastAt: 1 });
    expect(await store.claimUserRoom('u1', 'R1')).toBe('R1');
    expect(await store.claimUserRoom('u1', 'R2')).toBe('R1'); // もう、ある
    await store.deleteRoom('R1');
    expect(await store.claimUserRoom('u1', 'R2')).toBe('R2'); // 前の ひろば は、もう無い
    expect((await store.getUser('u1'))?.room).toBe('R2');
    await expect(store.claimUserRoom('nobody', 'R1')).rejects.toMatchObject({ code: 'refused' });
  });
});
