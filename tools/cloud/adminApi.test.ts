// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from '../../src/cloud/wire.ts';
import { handleAdmin } from './adminApi.ts';
import type { AdminItem, AdminUser } from './adminApi.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { CloudError } from './store.ts';
import type { ItemDoc, JobDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

let store: MemoryStore;
let files: MemoryFiles;
let deps: CoreDeps;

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
  deps = { store, files, adminCodes: [], now: () => 5000 } as unknown as CoreDeps;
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

describe('PC のスタジオからの呼び出し（読むだけ）', () => {
  it('users: 利用者の一覧（作った数・最後に頼んだ時刻・アカウント。最近使った人から）', async () => {
    deps.accounts = async (uids) => new Map(uids.filter((u) => u === 'u1').map((u) => [u, { kind: 'google' as const, email: 'a@example.test' }]));
    const { users, truncated } = (await handleAdmin(deps, { op: 'users' })) as { users: AdminUser[]; truncated: boolean };
    expect(truncated).toBe(false);
    expect(users.map((u) => u.userCode)).toEqual(['AAAA1111', 'CCCC3333', 'BBBB2222']);
    expect(users[0]).toEqual({ userCode: 'AAAA1111', account: { kind: 'google', email: 'a@example.test' }, createdAt: 1000, lastAt: 4000, made: 2 });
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

  it('知らない op は断る（書く操作は無い）', async () => {
    await expect(handleAdmin(deps, { op: 'giveTickets', userCode: 'AAAA1111', count: 5 })).rejects.toBeInstanceOf(CloudError);
    await expect(handleAdmin(deps, null)).rejects.toBeInstanceOf(CloudError);
  });
});
