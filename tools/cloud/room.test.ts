// @vitest-environment node
/**
 * フレンドひろば（v0.92.0）: あいことばで入る ひろば。作る・入る・出す・背景・とじる・掃除・作者が消す
 */
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BACKGROUND_CATEGORY, GAME_BG_HORIZON, PLAZA_BG_HORIZON, ROOM_CODE_LENGTH } from '../../src/cloud/wire.ts';
import { handleAdmin } from './adminApi.ts';
import { handleCall } from './api.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { ADMIN_ROOM_PAGE, PLAZA_DAYS, PLAZA_ROOMS_MAX, ROOM_MISS_PER_DAY, ROOM_OPEN_PER_DAY, plazaLeave, plazaPost, plazaRemove, plazaStage, plazaView, roomBackground, roomClose, roomMine, roomOpen, roomSweep, setPlazaStagePicture, setRoomBackground } from './plaza.ts';
import type { ItemDoc } from './store.ts';
import { sweep } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

const DAY = 24 * 60 * 60 * 1000;
const named = { anonymous: false };
const guest = { anonymous: true };
let SPRITE = '';
let SCENE: Buffer;
beforeAll(async () => {
  SPRITE = `data:image/webp;base64,${(await sharp({ create: { width: 120, height: 300, channels: 4, background: '#cc3366' } }).webp().toBuffer()).toString('base64')}`;
  SCENE = await sharp({ create: { width: 1600, height: 1600, channels: 3, background: '#88ccee' } }).png().toBuffer();
});

let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let clock: number;
let lot: number;
beforeEach(() => {
  store = new MemoryStore();
  files = new MemoryFiles();
  clock = 1_700_000_000_000;
  lot = 0;
  let ids = 0;
  deps = { store, files, ai: {} as CoreDeps['ai'], content: {} as CoreDeps['content'], adminCodes: [], limits: { perDay: 200, maxAttempts: 1 }, now: () => clock, newId: () => `id${++ids}`, newWord: () => `word${++ids}`, enqueue: async () => undefined, random: () => lot };
});

const open = async (uid: string) => {
  const answer = await roomOpen(deps, uid, named);
  expect(answer.status).toBe('ok');
  return answer.code!;
};
const post = (uid: string, room?: string) => plazaPost(deps, uid, named, { dollId: 'doll', picture: SPRITE, ...(room ? { room } : {}) });
// 手持ちの「はいけい」を 1 枚持たせる
async function background(uid: string, id = 'my:bg1', category = BACKGROUND_CATEGORY): Promise<ItemDoc> {
  const path = `users/${uid}/items/${id}/background.webp`;
  await files.put(path, await sharp(SCENE).webp().toBuffer(), 'image/webp');
  const doc: ItemDoc = { id, dollId: 'doll', item: { id, name: 'うみ', category, image: { file: 'files/background.webp', canvasW: 1600, canvasH: 1600, box: { x: 0, y: 0, w: 1600, h: 1600 } }, thumb: 'files/background-thumb.webp' }, paths: { 'files/background.webp': path }, createdAt: clock };
  await store.putItem(uid, doc);
  return doc;
}

describe('フレンドひろば: 作る', () => {
  it('匿名は guest。ログインした人は、8 文字の あいことば をもらう。2 回めも同じ', async () => {
    expect(await roomOpen(deps, 'u1', guest)).toEqual({ status: 'guest' });
    const code = await open('u1');
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]+$/);
    expect(code).toHaveLength(ROOM_CODE_LENGTH);
    expect(await open('u1')).toBe(code);
    expect(await roomMine(deps, 'u1')).toEqual({ code, background: false });
    expect(await roomMine(deps, 'u2')).toEqual({ background: false });
    expect(await store.getRoom(code)).toEqual({ id: code, uid: 'u1', createdAt: clock, lastAt: clock });
  });

  it('同じ あいことば が出たら、引き直す', async () => {
    const first = await open('u1');
    let n = 0;
    deps.random = () => (n++ < ROOM_CODE_LENGTH ? 0 : 0.5); // 1 回めは、u1 と同じ あいことば
    const second = await open('u2');
    expect(second).not.toBe(first);
  });

  it('止められている人は refused。1 日に作れるのは ROOM_OPEN_PER_DAY 回まで', async () => {
    await open('u1');
    await store.setPlazaBlocked('u1', true);
    await roomClose(deps, 'u1');
    expect(await roomOpen(deps, 'u1', named)).toEqual({ status: 'refused' });
    for (let i = 0; i < ROOM_OPEN_PER_DAY; i++) {
      lot = (i + 1) / 40;
      await open('u2');
      await roomClose(deps, 'u2');
    }
    expect(await roomOpen(deps, 'u2', named)).toEqual({ status: 'limit' });
  });
});

describe('フレンドひろば: 出す・見る', () => {
  it('ひろばごとに、ドールが分かれる。作った人には owner が付く', async () => {
    const a = await open('u1');
    lot = 0.5;
    const b = await open('u2');
    expect((await post('u1', a)).status).toBe('ok');
    expect((await post('u3', a)).status).toBe('ok');
    expect((await post('u3', b)).status).toBe('ok');
    expect((await post('u4')).status).toBe('ok');
    const viewA = await plazaView(deps, 'u1', a);
    expect(viewA.dolls).toHaveLength(2);
    expect(viewA.dolls[0].mine).toBe(true);
    expect(viewA.owner).toBe(true);
    const viewB = await plazaView(deps, 'u9', b);
    expect(viewB.dolls).toHaveLength(1);
    expect(viewB.owner).toBeUndefined();
    expect((await plazaView(deps, 'u9')).dolls).toHaveLength(1); // みんなのひろば
    expect((await store.getUser('u3'))?.plazaRooms).toEqual([a, b]);
  });

  it('あいことばは、小文字・空白・ハイフンが混ざっていても通る', async () => {
    const code = await open('u1');
    await post('u1', code);
    const typed = ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `;
    expect((await plazaView(deps, 'u2', typed)).dolls).toHaveLength(1);
    expect((await post('u2', typed)).status).toBe('ok');
  });

  it('無い あいことば は gone。打てるのは 1 日 ROOM_MISS_PER_DAY 回まで（こえたら limit。ある ひろば は、見られる）', async () => {
    const code = await open('u1');
    expect(await post('u2', 'ZZZZZZZZ')).toEqual({ status: 'gone' });
    for (let i = 0; i < ROOM_MISS_PER_DAY; i++) expect((await plazaView(deps, 'u2', 'ZZZZZZZZ')).status).toBe('gone');
    expect(await plazaView(deps, 'u2', 'ZZZZZZZZ')).toEqual({ status: 'limit', dolls: [] });
    expect(await plazaView(deps, 'u2', '!!')).toEqual({ status: 'limit', dolls: [] });
    expect((await plazaView(deps, 'u2', code)).status).toBeUndefined();
  });

  it('やめる: その ひろば のドールだけ消える', async () => {
    const code = await open('u1');
    await post('u2', code);
    await post('u2');
    await plazaLeave(deps, 'u2', code);
    expect((await plazaView(deps, 'u2', code)).dolls).toHaveLength(0);
    expect((await plazaView(deps, 'u2')).dolls).toHaveLength(1);
    expect((await store.getUser('u2'))?.plazaRooms).toBeUndefined();
    expect([...files.files.keys()].filter((k) => k.startsWith('rooms/'))).toEqual([]);
  });

  it('30 日たったドールは、見えなくなって、消える。出すと、ひろばの lastAt が進む', async () => {
    const code = await open('u1');
    await post('u2', code);
    clock += 10 * DAY;
    await post('u3', code);
    expect((await store.getRoom(code))?.lastAt).toBe(clock);
    clock += (PLAZA_DAYS - 10) * DAY + 1;
    expect((await plazaView(deps, 'u9', code)).dolls).toHaveLength(1);
    expect(await store.getPlaza('u2', code)).toBeNull();
    expect(await store.getPlaza('u3', code)).not.toBeNull();
  });

  it('入れる ひろば は PLAZA_ROOMS_MAX 個まで（こえたら limit）', async () => {
    const codes: string[] = [];
    for (let i = 0; i <= PLAZA_ROOMS_MAX; i++) {
      lot = i / 32; // 32 文字のうちの i 番め（あいことばが、重ならない）
      codes.push(await open(`owner${i}`));
    }
    await store.createUser('u2', () => 'USERCODE', clock);
    await store.setUserPlazaRooms('u2', codes.slice(0, PLAZA_ROOMS_MAX));
    expect(await post('u2', codes[PLAZA_ROOMS_MAX])).toEqual({ status: 'limit' });
    expect((await post('u2', codes[0])).status).toBe('ok'); // もう入っている ひろば は、出し直せる
  });
});

describe('フレンドひろば: 最終レビューの直し', () => {
  it('入っていた ひろば が消えていたら、その分は数えない（上限で、ずっと出せなくならない）', async () => {
    const codes: string[] = [];
    for (let i = 0; i <= PLAZA_ROOMS_MAX; i++) {
      lot = i / 32;
      codes.push(await open(`owner${i}`));
    }
    for (const code of codes.slice(0, PLAZA_ROOMS_MAX)) expect((await post('u2', code)).status).toBe('ok');
    // 1 つめの ひろば を、作った人が とじる
    await roomClose(deps, 'owner0');
    clock += DAY; // 1 日に出せる回数の上限とは、べつの話
    expect(await post('u2', codes[PLAZA_ROOMS_MAX])).toEqual({ status: 'ok' });
    const rooms = (await store.getUser('u2'))?.plazaRooms ?? [];
    expect(rooms).toHaveLength(PLAZA_ROOMS_MAX);
    expect(rooms).not.toContain(codes[0]);
    expect(rooms).toContain(codes[PLAZA_ROOMS_MAX]);
  });

  it('2 つの ひろば に同時に出しても、どちらも印が残り、作者が消すと、どちらのドールも消える', async () => {
    const a = await open('u1');
    lot = 0.5;
    const b = await open('u3');
    await store.createUser('u2', () => 'USERCODE', clock);
    // 利用者を読んでから書くまでに、もう片方が割りこむ（読むのを、少し遅らせる）
    const getUser = store.getUser.bind(store);
    store.getUser = async (uid) => {
      const user = await getUser(uid);
      await new Promise((done) => setTimeout(done, 5));
      return user;
    };
    expect((await Promise.all([post('u2', a), post('u2', b)])).map((r) => r.status)).toEqual(['ok', 'ok']);
    expect([...((await store.getUser('u2'))?.plazaRooms ?? [])].sort()).toEqual([a, b].sort());
    await plazaRemove(deps, 'u2');
    expect(await store.getPlaza('u2', a)).toBeNull();
    expect(await store.getPlaza('u2', b)).toBeNull();
  });

  it('同時に 2 回 作っても、ひろば は 1 つ（あいことば も同じ）', async () => {
    await store.createUser('u1', () => 'USERCODE', clock);
    let n = 0;
    deps.random = () => (n++ % 32) / 32; // 呼ぶたびに、ちがう文字
    const [x, y] = await Promise.all([roomOpen(deps, 'u1', named), roomOpen(deps, 'u1', named)]);
    expect([x.status, y.status]).toEqual(['ok', 'ok']);
    expect(x.code).toBe(y.code);
    expect((await store.listRooms(10)).map((r) => r.id)).toEqual([x.code]);
    expect((await store.getUser('u1'))?.room).toBe(x.code);
  });
});

describe('フレンドひろば: 背景', () => {
  it('手持ちの「はいけい」を、ひろばの背景にする（1024 までの WebP の写し）。なし に戻せる', async () => {
    const code = await open('u1');
    const item = await background('u1');
    expect(await roomBackground(deps, 'u1', item.id)).toEqual({ status: 'ok' });
    const view = await plazaView(deps, 'u2', code);
    expect(view.stage).toEqual({ at: clock, horizon: GAME_BG_HORIZON });
    // ひろば用に作った絵（ひろば専用の印つき）を選び直したら、地面の位置は ひろば用
    const wide = await background('u1', 'my:bg-plaza');
    await store.putItem('u1', { ...wide, item: { ...wide.item, plaza: true } });
    clock += 1;
    expect(await roomBackground(deps, 'u1', 'my:bg-plaza')).toEqual({ status: 'ok' });
    expect((await plazaView(deps, 'u2', code)).stage).toEqual({ at: clock, horizon: PLAZA_BG_HORIZON });
    clock += 1;
    expect(await roomBackground(deps, 'u1', item.id)).toEqual({ status: 'ok' });
    const { picture } = await plazaStage(deps, 'u2', code);
    const meta = await sharp(Buffer.from(picture!.split(',')[1], 'base64')).metadata();
    expect([picture!.startsWith('data:image/webp;base64,'), meta.format, meta.width, meta.height]).toEqual([true, 'webp', 1024, 1024]);
    expect(await roomMine(deps, 'u1')).toEqual({ code, background: true });
    // もとの「はいけい」を消しても、ひろばの背景は残る
    await files.removeAll('users/u1/');
    expect((await plazaStage(deps, 'u2', code)).picture).toBeDefined();
    expect(await roomBackground(deps, 'u1', null)).toEqual({ status: 'ok' });
    expect((await plazaView(deps, 'u2', code)).stage).toBeUndefined();
    expect(await plazaStage(deps, 'u2', code)).toEqual({});
  });

  it('ひろばが無ければ gone。自分の「はいけい」でなければ refused', async () => {
    const item = await background('u1');
    expect(await roomBackground(deps, 'u1', item.id)).toEqual({ status: 'gone' });
    await open('u1');
    expect(await roomBackground(deps, 'u1', 'my:nothing')).toEqual({ status: 'refused' });
    await background('u1', 'my:shirt', 'tops');
    expect(await roomBackground(deps, 'u1', 'my:shirt')).toEqual({ status: 'refused' });
    await background('u2', 'my:other');
    expect(await roomBackground(deps, 'u1', 'my:other')).toEqual({ status: 'refused' });
  });

  it('ひろば用に作った絵は、地平線が まんなか（setRoomBackground）。無い ひろば は false', async () => {
    const code = await open('u1');
    expect(await setRoomBackground(deps, code, SCENE, PLAZA_BG_HORIZON)).toBe(true);
    expect((await plazaView(deps, 'u1', code)).stage).toEqual({ at: clock, horizon: PLAZA_BG_HORIZON });
    expect(await setRoomBackground(deps, 'NOSUCHRM', SCENE, PLAZA_BG_HORIZON)).toBe(false);
  });

  it('無い あいことば の背景は、返さない', async () => {
    expect(await plazaStage(deps, 'u2', 'ZZZZZZZZ')).toEqual({});
  });

  it('みんなのひろばの背景: 置くと plazaView に stage が付き、plazaStage で絵が取れる。外せる', async () => {
    expect((await plazaView(deps, 'u1')).stage).toBeUndefined();
    await setPlazaStagePicture(deps, SCENE, PLAZA_BG_HORIZON);
    expect((await plazaView(deps, 'u1')).stage).toEqual({ at: clock, horizon: PLAZA_BG_HORIZON });
    expect((await plazaStage(deps, 'u1')).picture).toMatch(/^data:image\/webp;base64,/);
    await setPlazaStagePicture(deps, null, 0);
    expect((await plazaView(deps, 'u1')).stage).toBeUndefined();
    expect(await plazaStage(deps, 'u1')).toEqual({});
  });
});

describe('フレンドひろば: とじる・掃除・作者が消す', () => {
  it('とじると、ひろば・ドール・絵・背景が消える。入っていた人には gone', async () => {
    const code = await open('u1');
    await post('u2', code);
    await setRoomBackground(deps, code, SCENE, PLAZA_BG_HORIZON);
    await roomClose(deps, 'u1');
    expect(await store.getRoom(code)).toBeNull();
    expect([...files.files.keys()].filter((k) => k.startsWith('rooms/'))).toEqual([]);
    expect((await plazaView(deps, 'u2', code)).status).toBe('gone');
    expect(await roomMine(deps, 'u1')).toEqual({ background: false });
    await roomClose(deps, 'u1'); // 無くても、失敗しない
    await plazaLeave(deps, 'u2', code); // 無い ひろば でも、失敗しない（印は外れる）
    expect((await store.getUser('u2'))?.plazaRooms).toBeUndefined();
  });

  it('だれも出さないまま 30 日たった ひろば は、掃除で消える', async () => {
    const a = await open('u1');
    lot = 0.5;
    const b = await open('u2');
    clock += 20 * DAY;
    await post('u3', b);
    clock += 11 * DAY;
    expect(await roomSweep(deps)).toBe(1);
    expect(await store.getRoom(a)).toBeNull();
    expect(await store.getRoom(b)).not.toBeNull();
    expect((await store.getUser('u1'))?.room).toBeUndefined();
  });

  it('作者が利用者を消すと、作った ひろば と、入っている ひろば のドールも消える', async () => {
    const mine = await open('u1');
    lot = 0.5;
    const other = await open('u2');
    await post('u1');
    await post('u1', other);
    await post('u3', mine);
    await plazaRemove(deps, 'u1');
    expect(await store.getRoom(mine)).toBeNull();
    expect(await store.getPlaza('u1', other)).toBeNull();
    expect(await store.getPlaza('u1')).toBeNull();
    expect((await store.getUser('u1'))?.plazaBlocked).toBe(true);
    expect(await post('u1', other)).toEqual({ status: 'refused' });
    expect([...files.files.keys()].filter((k) => k.includes('u1') || k.startsWith(`rooms/${mine}/`))).toEqual([]);
  });
});

describe('フレンドひろば: 呼び出し（handleCall）', () => {
  const call = <T>(uid: string, data: Record<string, unknown>, caller = named) => handleCall(deps, uid, data, caller) as Promise<T>;
  it('roomOpen → plazaPost(room) → plazaView(room) → plazaStage → roomBackground → plazaLeave(room) → roomClose', async () => {
    expect(await call('g1', { op: 'roomOpen' }, guest)).toEqual({ status: 'guest' });
    const { code } = await call<{ code: string }>('u1', { op: 'roomOpen' });
    expect(await call('u1', { op: 'roomMine' })).toEqual({ code, background: false });
    expect(await call('u2', { op: 'plazaPost', dollId: 'doll', picture: SPRITE, room: code })).toEqual({ status: 'ok' });
    expect((await call<{ dolls: unknown[] }>('u2', { op: 'plazaView', room: code })).dolls).toHaveLength(1);
    expect((await call<{ dolls: unknown[] }>('u2', { op: 'plazaView' })).dolls).toHaveLength(0);
    const item = await background('u1');
    expect(await call('u1', { op: 'roomBackground', itemId: item.id })).toEqual({ status: 'ok' });
    expect((await call<{ picture?: string }>('g1', { op: 'plazaStage', room: code }, guest)).picture).toMatch(/^data:image\/webp/);
    expect(await call('u1', { op: 'roomBackground', itemId: null })).toEqual({ status: 'ok' });
    expect(await call('u2', { op: 'plazaLeave', room: code })).toEqual({ ok: true });
    expect((await call<{ dolls: unknown[] }>('u2', { op: 'plazaView', room: code })).dolls).toHaveLength(0);
    expect(await call('u1', { op: 'roomClose' })).toEqual({ ok: true });
    expect((await call<{ status?: string }>('u2', { op: 'plazaView', room: code })).status).toBe('gone');
  });
  it('形のちがう呼び出しは、断る', async () => {
    await expect(call('u1', { op: 'plazaView', room: 5 })).rejects.toMatchObject({ code: 'refused' });
    await expect(call('u1', { op: 'plazaView', room: 'x'.repeat(41) })).rejects.toMatchObject({ code: 'refused' });
    await expect(call('u1', { op: 'roomBackground' })).rejects.toMatchObject({ code: 'refused' });
    await expect(call('u1', { op: 'roomBackground', itemId: 7 })).rejects.toMatchObject({ code: 'refused' });
  });
  it('毎時の掃除（sweep）が、古い ひろば も消す', async () => {
    const code = await open('u1');
    clock += (PLAZA_DAYS + 1) * DAY;
    await sweep(deps);
    expect(await store.getRoom(code)).toBeNull();
  });
});

describe('フレンドひろば: 作者の呼び出し（handleAdmin）', () => {
  const admin = <T>(data: Record<string, unknown>) => handleAdmin(deps, data) as Promise<T>;
  const codeOf = async (uid: string) => (await store.getUser(uid))!.userCode;

  it('rooms: 新しい順に ADMIN_ROOM_PAGE 件ずつ（利用者コードつき。uid は返さない）', async () => {
    const made: string[] = [];
    for (let i = 0; i < ADMIN_ROOM_PAGE + 2; i++) {
      lot = i / 32;
      clock += 1000;
      made.push(await open(`owner${i}`));
    }
    await setRoomBackground(deps, made.at(-1)!, SCENE, PLAZA_BG_HORIZON);
    const first = await admin<{ rooms: { code: string; userCode: string; createdAt: number; lastAt: number; background: boolean }[]; more: boolean }>({ op: 'rooms' });
    expect(first.rooms).toHaveLength(ADMIN_ROOM_PAGE);
    expect(first.more).toBe(true);
    expect(first.rooms[0]).toEqual({ code: made.at(-1), userCode: await codeOf(`owner${ADMIN_ROOM_PAGE + 1}`), createdAt: clock, lastAt: clock, background: true });
    expect(first.rooms[1].background).toBe(false);
    expect(JSON.stringify(first)).not.toMatch(/owner\d/);
    const next = await admin<{ rooms: { code: string }[]; more: boolean }>({ op: 'rooms', before: first.rooms.at(-1)!.createdAt });
    expect(next.rooms.map((r) => r.code)).toEqual([made[1], made[0]]);
    expect(next.more).toBe(false);
    await expect(admin({ op: 'rooms', before: 'x' })).rejects.toMatchObject({ code: 'refused' });
  });

  it('roomLook: 背景の絵と、中のドール（利用者コードつき）。無い ひろば は断る', async () => {
    const code = await open('u1');
    await post('u2', code);
    await setRoomBackground(deps, code, SCENE, PLAZA_BG_HORIZON);
    const look = await admin<{ background?: string; dolls: { userCode: string; createdAt: number; picture: string }[] }>({ op: 'roomLook', code });
    expect(look.background).toMatch(/^data:image\/webp/);
    expect(look.dolls).toEqual([{ userCode: await codeOf('u2'), createdAt: clock, picture: SPRITE }]);
    await expect(admin({ op: 'roomLook', code: 'ZZZZZZZZ' })).rejects.toMatchObject({ code: 'refused' });
  });

  it('roomRemove: ひろばを消して、作った人を止める', async () => {
    const code = await open('u1');
    await post('u2', code);
    expect(await admin({ op: 'roomRemove', code })).toEqual({ ok: true });
    expect(await store.getRoom(code)).toBeNull();
    expect((await store.getUser('u1'))?.plazaBlocked).toBe(true);
    expect(await roomOpen(deps, 'u1', named)).toEqual({ status: 'refused' });
    await expect(admin({ op: 'roomRemove', code })).rejects.toMatchObject({ code: 'refused' });
  });

  it('plazaStageSet / plazaStage: みんなのひろばの背景を、置く・見る・外す', async () => {
    const picture = `data:image/png;base64,${SCENE.toString('base64')}`;
    expect(await admin({ op: 'plazaStage' })).toEqual({});
    expect(await admin({ op: 'plazaStageSet', picture, horizon: 0.5 })).toEqual({ ok: true });
    const now = await admin<{ stage?: { at: number; horizon: number }; picture?: string }>({ op: 'plazaStage' });
    expect(now.stage).toEqual({ at: clock, horizon: 0.5 });
    expect(now.picture).toMatch(/^data:image\/webp/);
    expect((await plazaView(deps, 'u1')).stage).toEqual({ at: clock, horizon: 0.5 });
    for (const bad of [{ picture, horizon: 2 }, { picture: 'data:text/plain;base64,AAAA', horizon: 0.5 }, { picture: 'data:image/png;base64,AAAA', horizon: 0.5 }, { horizon: 0.5 }]) await expect(admin({ op: 'plazaStageSet', ...bad })).rejects.toMatchObject({ code: 'refused' });
    expect(await admin({ op: 'plazaStageSet', picture: null })).toEqual({ ok: true });
    expect(await admin({ op: 'plazaStage' })).toEqual({});
  });
});
