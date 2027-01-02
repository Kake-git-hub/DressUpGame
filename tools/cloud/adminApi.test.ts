// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from '../../src/cloud/wire.ts';
import type { WireStats } from '../../src/cloud/wire.ts';
import { handleAdmin } from './adminApi.ts';
import type { AdminItem, AdminUser } from './adminApi.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CloudError } from './store.ts';
import type { ItemDoc, JobDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;
let made = 0;

const itemDoc = (id: string, name: string, category: string, createdAt: number, extra: Partial<ItemDoc> = {}): ItemDoc => ({
  id,
  dollId: 'アニメ',
  item: { id, name, category, image: { file: 'files/a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 10, h: 10 } }, thumb: 'files/a-thumb.png' },
  paths: { 'files/a.webp': `users/x/${id}/a.webp`, 'files/a-thumb.png': `users/x/${id}/a-thumb.png` },
  createdAt,
  ...extra,
});
const job = (id: string, createdAt: number, statuses: string[]): JobDoc =>
  ({ id, dollId: 'アニメ', theme: 'うみ', styleId: 'anime', done: true, tickets: 1, createdAt, heartbeat: createdAt, candidates: statuses.map((status, index) => ({ index, name: 'n', categoryId: 'トップス', description: '', colors: [], status, notes: [] })) }) as JobDoc;

beforeEach(async () => {
  store = new MemoryStore();
  files = new MemoryFiles();
  deps = { store, files, adminCodes: [], now: () => 5000, newId: () => `n${++made}` } as unknown as CoreDeps;
  await store.createUser('u1', () => 'AAAA1111', 1000);
  await store.createUser('u2', () => 'BBBB2222', 2000);
  await store.createUser('u3', () => 'CCCC3333', 3000);
  await store.createJob('u1', job('j1', 1500, ['kept', 'failed']));
  await store.createJob('u1', job('j2', 4000, ['kept']));
  await store.putItem('u1', itemDoc('my:1', 'シャツ', 'トップス', 1500, { set: { id: 's', name: 'うみ' }, notes: ['注意'] }));
  await store.putItem('u1', itemDoc('my:2', 'うみべ', BACKGROUND_CATEGORY, 4000));
  await store.putItem('u1', itemDoc('my:3', 'ピース', POSE_CATEGORY, 2500));
  await files.put('users/x/my:1/a.webp', Buffer.from('大'), 'image/webp');
  await files.put('users/x/my:1/a-thumb.png', Buffer.from('小'), 'image/png');
});

describe('PC のスタジオからの呼び出し', () => {
  it('stats: ぶんせきの数（アプリの「ぶんせき」と同じ。管理者の利用者でなくても、合い鍵を通ったあとなので返す）', async () => {
    deps.limits = { perDay: 100 } as CoreDeps['limits'];
    deps.accounts = async (uids) => new Map(uids.filter((u) => u === 'u1').map((u) => [u, { kind: 'google' as const, email: 'a@example.test' }]));
    await store.addAiUsage('2026-12-01', { 'clothes:pieces': 1, 'clothes:draw:calls': 2, 'clothes:draw:image': 1120, 'clothes:draw:output': 1120 });
    const { stats } = (await handleAdmin(deps, { op: 'stats' })) as { stats: WireStats };
    expect(stats.at).toBe(5000);
    expect(stats.totals).toMatchObject({ users: 3, jobs: 2, kept: 2, failed: 1 });
    expect(stats.users.find((u) => u.userCode === 'AAAA1111')).toMatchObject({ jobs: 2, account: { kind: 'google', email: 'a@example.test' } });
    expect(stats.ai).toMatchObject({ from: '2026-12-01', days: [{ day: '2026-12-01', calls: 2, images: 2 }] });
  });
  it('users: 利用者の一覧（作った数・最後に頼んだ時刻・アカウント。最近使った人から）', async () => {
    deps.accounts = async (uids) => new Map(uids.filter((u) => u === 'u1').map((u) => [u, { kind: 'google' as const, email: 'a@example.test' }]));
    const { users, truncated } = (await handleAdmin(deps, { op: 'users' })) as { users: AdminUser[]; truncated: boolean };
    expect(truncated).toBe(false);
    expect(users.map((u) => u.userCode)).toEqual(['AAAA1111', 'CCCC3333', 'BBBB2222']);
    expect(users[0]).toEqual({ userCode: 'AAAA1111', account: { kind: 'google', email: 'a@example.test' }, createdAt: 1000, lastAt: 4000, made: 2, tickets: 0 });
    expect(users[1]).toMatchObject({ account: { kind: 'unknown' }, lastAt: null, made: 0 });
  });

  it('users: アカウントを調べられなくても、一覧は返す', async () => {
    deps.accounts = async () => {
      throw new Error('auth down');
    };
    const { users } = (await handleAdmin(deps, { op: 'users' })) as { users: AdminUser[] };
    expect(users).toHaveLength(3);
  });

  it('items: 利用者コードで、その人の服・背景・写真（新しい順。置き場のパスは返さない）', async () => {
    const { items } = (await handleAdmin(deps, { op: 'items', userCode: ' aaaa-1111 ' })) as { items: AdminItem[] };
    expect(items).toEqual([
      { id: 'my:2', dollId: 'アニメ', name: 'うみべ', kind: 'background', category: BACKGROUND_CATEGORY, createdAt: 4000, notes: [] },
      { id: 'my:3', dollId: 'アニメ', name: 'ピース', kind: 'photo', category: POSE_CATEGORY, createdAt: 2500, notes: [] },
      { id: 'my:1', dollId: 'アニメ', name: 'シャツ', kind: 'clothes', category: 'トップス', createdAt: 1500, set: 'うみ', notes: ['注意'] },
    ]);
    expect(((await handleAdmin(deps, { op: 'items', userCode: 'BBBB2222' })) as { items: AdminItem[] }).items).toEqual([]);
    await expect(handleAdmin(deps, { op: 'items', userCode: 'ZZZZ9999' })).rejects.toBeInstanceOf(CloudError);
    await expect(handleAdmin(deps, { op: 'items' })).rejects.toBeInstanceOf(CloudError);
  });

  it('image: サムネイル（既定）と、絵そのもの（size: full）', async () => {
    expect(await handleAdmin(deps, { op: 'image', userCode: 'AAAA1111', id: 'my:1' })).toEqual({ type: 'image/png', data: Buffer.from('小').toString('base64') });
    expect(await handleAdmin(deps, { op: 'image', userCode: 'AAAA1111', id: 'my:1', size: 'full' })).toEqual({ type: 'image/webp', data: Buffer.from('大').toString('base64') });
    // ほかの人の服は、その人のコードでは取れない。絵が無ければ、失敗
    await expect(handleAdmin(deps, { op: 'image', userCode: 'BBBB2222', id: 'my:1' })).rejects.toBeInstanceOf(CloudError);
    await expect(handleAdmin(deps, { op: 'image', userCode: 'AAAA1111', id: 'my:2' })).rejects.toBeInstanceOf(CloudError);
  });

  it('copy: 服 1 点をまるごと（一覧の項目・色・絵のファイル全部）', async () => {
    const got = (await handleAdmin(deps, { op: 'copy', userCode: 'AAAA1111', id: 'my:1' })) as { dollId: string; kind: string; item: { name: string }; hue: number; files: Record<string, string> };
    expect(got).toMatchObject({ dollId: 'アニメ', kind: 'clothes', item: { name: 'シャツ', category: 'トップス' }, hue: 0 });
    expect(got.files).toEqual({ 'files/a.webp': Buffer.from('大').toString('base64'), 'files/a-thumb.png': Buffer.from('小').toString('base64') });
    // 絵が欠けていれば、失敗（半分だけ写さない）
    await expect(handleAdmin(deps, { op: 'copy', userCode: 'AAAA1111', id: 'my:2' })).rejects.toBeInstanceOf(CloudError);
    await expect(handleAdmin(deps, { op: 'copy', userCode: 'BBBB2222', id: 'my:1' })).rejects.toBeInstanceOf(CloudError);
  });

  it('move: 服・背景・写真 1 点を、ほかの利用者へ移す（セットの印を外して、いちばん前に。絵は動かさない）', async () => {
    expect(await handleAdmin(deps, { op: 'move', userCode: 'AAAA1111', id: 'my:1', toCode: ' bbbb-2222 ' })).toEqual({ id: 'my:1', name: 'シャツ', toCode: 'BBBB2222' });
    expect(await store.getItem('u1', 'my:1')).toBeNull();
    const got = (await store.getItem('u2', 'my:1'))!;
    expect(got).toMatchObject({ order: 5000, updatedAt: 5000, createdAt: 1500, paths: { 'files/a.webp': 'users/x/my:1/a.webp' } });
    expect(got.set).toBeUndefined();
    // 写真も移せる
    await handleAdmin(deps, { op: 'move', userCode: 'AAAA1111', id: 'my:3', toCode: 'BBBB2222' });
    expect((await store.listItems('u2')).map((i) => i.id).sort()).toEqual(['my:1', 'my:3']);
    // 移した先から、その人のコードで絵を読める
    expect(await handleAdmin(deps, { op: 'image', userCode: 'BBBB2222', id: 'my:1' })).toMatchObject({ type: 'image/png' });
  });

  it('move: 断るもの（同じ人・いない人・無い服・作っている途中・交換中・先が同じ服を持っている・先が移した人）', async () => {
    const refuse = async (data: Record<string, unknown>, word: string) => expect(handleAdmin(deps, { op: 'move', userCode: 'AAAA1111', id: 'my:1', toCode: 'BBBB2222', ...data })).rejects.toThrow(word);
    await refuse({ toCode: 'aaaa1111' }, '同じ利用者');
    await refuse({ toCode: 'ZZZZ9999' }, 'いません');
    await refuse({ id: 'my:none' }, '見つかりません');
    await refuse({ toCode: undefined }, '形が正しく');
    // 作っている途中（仕事が終わっていない）
    await store.createJob('u1', { ...job('j9', 4500, ['working']), done: false });
    await store.putItem('u1', itemDoc('my:j9-0-1', 'つくりかけ', 'トップス', 4500));
    await refuse({ id: 'my:j9-0-1' }, '途中');
    // 交換に出している
    await store.putTrade({ id: 't1', status: 'open', a: { uid: 'u1', itemId: 'my:1' }, code: 'c', codeAt: 5000, createdAt: 5000 });
    await store.setUserTrade('u1', 't1');
    await refuse({}, '交換');
    await store.setUserTrade('u1', null);
    // 先が、もう同じ ID の服を持っている
    await store.putItem('u2', itemDoc('my:1', 'べつ', 'トップス', 1));
    await refuse({}, 'もう同じ服');
    await store.deleteItem('u2', 'my:1');
    // 先が、ほかのアカウントへ移した人
    await store.markUser('u2', { movedTo: 'u3' });
    await refuse({}, 'CCCC3333');
    expect(await store.getItem('u1', 'my:1')).not.toBeNull();
  });

  it('give: ゲームに出ていないドール（隠した・一覧に無い）の服・背景は、断る（クローゼットで「いまは つかえない ドール」になるので）', async () => {
    const image = { file: 'a.webp', canvasW: 10, canvasH: 10, box: { x: 0, y: 0, w: 10, h: 10 } };
    const shirt = { id: 'x', name: 'シャツ', category: 'トップス', image, thumb: 'a.png' };
    const doll = (id: string, hidden?: true) => ({ id, name: id, image, categories: [], items: [shirt], backgrounds: [], ...(hidden ? { hidden } : {}) });
    deps.content = { manifest: async () => ({ version: 1, dolls: [doll('アニメ', true), doll('おんなのこ')], backgrounds: [] }) } as unknown as CoreDeps['content'];
    const files = { 'a.webp': Buffer.from('大').toString('base64'), 'a.png': Buffer.from('小').toString('base64') };
    const give = (dollId: string, category = 'トップス') => handleAdmin(deps, { op: 'give', userCode: 'BBBB2222', dollId, item: { ...shirt, category }, files });
    await expect(give('アニメ')).rejects.toThrow('ゲームに出ていない');
    await expect(give('アニメ', BACKGROUND_CATEGORY)).rejects.toThrow('ゲームに出ていない');
    await expect(give('いない')).rejects.toThrow('ゲームに出ていない');
    expect(await store.listItems('u2')).toHaveLength(0);
    expect(await give('おんなのこ', BACKGROUND_CATEGORY)).toMatchObject({ name: 'シャツ', already: false });
    expect((await store.listItems('u2')).map((item) => item.dollId)).toEqual(['おんなのこ']);
  });
  it('give: スタジオの服 1 点を、利用者の持ち物にする（絵をそのまま置く。同じ絵は、2 回渡しても増えない）', async () => {
    const image = { file: 'dolls/a/items/x.webp', canvasW: 10, canvasH: 10, box: { x: 1, y: 2, w: 3, h: 4 } };
    const data = { op: 'give', userCode: 'bbbb2222', dollId: 'アニメ', item: { id: 'アニメ/トップス/シャツ', name: 'シャツ', category: 'トップス', image, thumb: 'dolls/a/items/x-thumb.png', layer: 7, set: 's', hidden: true, onlyFor: ['AAAA1111'] }, files: { 'dolls/a/items/x.webp': Buffer.from('大').toString('base64'), 'dolls/a/items/x-thumb.png': Buffer.from('小').toString('base64') } };
    deps.content = { manifest: async () => ({ version: 1, dolls: [{ id: 'アニメ', name: 'アニメ', image, categories: [], items: [], backgrounds: [] }], backgrounds: [] }) } as unknown as CoreDeps['content'];
    const first = (await handleAdmin(deps, data)) as { id: string; name: string; already: boolean };
    expect(first).toMatchObject({ name: 'シャツ', already: false });
    expect(first.id).toMatch(/^my:pc-[0-9a-f]{20}-.+$/);
    const got = (await store.getItem('u2', first.id))!;
    expect(got).toMatchObject({ dollId: 'アニメ', createdAt: 5000, order: 5000, hue: 0, item: { id: first.id, name: 'シャツ', category: 'トップス', layer: 7, image: { ...image, file: 'files/0.webp' }, thumb: 'files/1.png' } });
    // セット・出さない・限定の印は、持ち込まない
    expect(got.item).not.toHaveProperty('set');
    expect(got.item).not.toHaveProperty('hidden');
    expect(got.item).not.toHaveProperty('onlyFor');
    expect(got.paths['files/0.webp']).toMatch(/^users\/u2\/items\//);
    expect((await files.get(got.paths['files/0.webp']))?.toString()).toBe('大');
    expect((await files.get(got.paths['files/1.png']))?.toString()).toBe('小');
    // もう 1 回: 増えない
    expect(await handleAdmin(deps, data)).toEqual({ id: first.id, name: 'シャツ', already: true });
    expect(await store.listItems('u2')).toHaveLength(1);
    // 絵が欠けている・写真・先が移した人は、断る
    await expect(handleAdmin(deps, { ...data, files: { 'dolls/a/items/x.webp': data.files['dolls/a/items/x.webp'] } })).rejects.toThrow('ありません');
    await expect(handleAdmin(deps, { ...data, item: { ...data.item, category: POSE_CATEGORY } })).rejects.toBeInstanceOf(CloudError);
    await store.markUser('u3', { movedTo: 'u2' });
    await expect(handleAdmin(deps, { ...data, userCode: 'CCCC3333' })).rejects.toThrow('BBBB2222');
  });

  it('tickets（v0.78.0）: 利用者に、チケットを配る（配った分に足す）。一覧に、残りが出る。移った人なら、移った先に入る', async () => {
    const before = (await store.getUser('u2'))!.tickets;
    expect(await handleAdmin(deps, { op: 'tickets', userCode: ' bbbb-2222 ', count: 5 })).toEqual({ userCode: 'BBBB2222', tickets: before + 5 });
    const { users } = (await handleAdmin(deps, { op: 'users' })) as { users: AdminUser[] };
    expect(users.find((u) => u.userCode === 'BBBB2222')!.tickets).toBe(before + 5);
    // 移った人（u3 → u1）に配ると、移った先に入る
    await store.markUser('u3', { movedTo: 'u1' });
    expect(await handleAdmin(deps, { op: 'tickets', userCode: 'CCCC3333', count: 2 })).toMatchObject({ userCode: 'AAAA1111' });
    expect((await store.getUser('u3'))!.tickets).toBe(0);
  });
  it('tickets: 断るもの（いない人・枚数が 1〜100 の整数でない）。何も配らない', async () => {
    const before = (await store.getUser('u2'))!.tickets;
    for (const bad of [{ userCode: 'ZZZZ9999', count: 1 }, { userCode: 'BBBB2222', count: 0 }, { userCode: 'BBBB2222', count: 101 }, { userCode: 'BBBB2222', count: 1.5 }, { userCode: 'BBBB2222', count: '5' }, { userCode: 'BBBB2222', count: -3 }, { count: 3 }]) {
      await expect(handleAdmin(deps, { op: 'tickets', ...bad }), JSON.stringify(bad)).rejects.toBeInstanceOf(CloudError);
    }
    expect((await store.getUser('u2'))!.tickets).toBe(before);
  });

  it('知らない op は断る', async () => {
    await expect(handleAdmin(deps, { op: 'giveTickets', userCode: 'AAAA1111', count: 5 })).rejects.toBeInstanceOf(CloudError);
    await expect(handleAdmin(deps, null)).rejects.toBeInstanceOf(CloudError);
  });
});
