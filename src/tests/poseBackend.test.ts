/**
 * ポーズ（v0.51.0）の、アプリの裏側のテスト: 偽物の裏側・本物の裏側（絵を送る口・古いサーバーの見分け）
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { BackendError, isPoseItem, POSE_CATEGORY, ticketCost } from '../cloud/backend';
import type { StudioBackend, StudioJob } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { createRemoteBackend } from '../cloud/remoteBackend';
import type { StudioTransport } from '../cloud/remoteBackend';
import { POSE_API } from '../cloud/wire';
import type { PoseId } from '../cloud/wire';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='; // 1×1
const blob = (text: string) => new Blob([text], { type: 'image/png' });
const order = (poseId: PoseId, more = {}) => ({ dollId: 'girl', theme: '', styleId: '', target: { kind: 'pose' as const, poseId }, picture: PNG, ...more });

// 仕事が終わるまで待って、できあがった姿を返す
const finished = (backend: StudioBackend, jobId: string) =>
  new Promise<StudioJob>((resolve) => {
    const stop = backend.watchJob(jobId, (job) => {
      if (job.done) {
        queueMicrotask(() => stop());
        resolve(job);
      }
    });
  });

// 本物の裏側（呼び出しを控えるだけの、偽物の通り道）
function remote({ api }: { api: number }) {
  const calls: Record<string, unknown>[] = [];
  const transport: StudioTransport = {
    auth: async () => {
      throw new Error('使わない');
    },
    async call<T>(data: Record<string, unknown>): Promise<T> {
      calls.push(data);
      const user = { userCode: 'ABCD2345', tickets: 3, free: 3, lots: [], admin: false };
      if (data.op === 'signIn') return { user, api } as T;
      if (data.op === 'startJob') return { jobId: 'j1', cost: 1, user: { ...user, tickets: 2 } } as T;
      throw new BackendError('refused', 'bad op');
    },
  };
  return { backend: createRemoteBackend(transport), calls };
}

beforeEach(() => localStorage.clear());

describe('偽物の裏側: ポーズ', () => {
  it('チケット 1 枚で頼めて、__pose の品目が 1 つ届く（名前は、ポーズの呼び名。絵は全面）。送られた絵の大きさを覚える', async () => {
    const backend = createFakeBackend({ tickets: 2, delayMs: 0, planMs: 0, image: async () => blob('pose') });
    await backend.signIn();
    const { jobId, cost } = await backend.startJob(order('peace'));
    const job = await finished(backend, jobId);
    expect([cost, ticketCost(order('peace').target), (await backend.signIn()).tickets]).toEqual([1, 1, 1]);
    expect(job.candidates).toEqual([expect.objectContaining({ categoryId: POSE_CATEGORY, name: 'ピース', status: 'kept' })]);
    const item = await backend.fetchMyItem(job.candidates[0].itemId!);
    expect([isPoseItem(item), item.item.image.box]).toEqual([true, { x: 0, y: 0, w: item.item.image.canvasW, h: item.item.image.canvasH }]);
    expect(JSON.parse(localStorage.getItem('dressup_fake_backend')!).jobs[0].pose).toEqual({ id: 'peace', size: [1, 1] });
  });
  it('じゆうにの文は、前後の空白を除いて覚える', async () => {
    const backend = createFakeBackend({ tickets: 1, delayMs: 0, planMs: 0, image: async () => blob('pose') });
    await backend.signIn();
    await backend.startJob(order('custom', { poseText: ' ねこ ' }));
    expect(JSON.parse(localStorage.getItem('dressup_fake_backend')!).jobs[0].pose).toEqual({ id: 'custom', text: 'ねこ', size: [1, 1] });
  });
  it('断る — 絵が無い・PNG でない・知らない ID・じゆうにの文が空／空白／61 文字・じゆうにでないのに文つき。チケットは減らない', async () => {
    const backend = createFakeBackend({ tickets: 1, delayMs: 0, planMs: 0 });
    await backend.signIn();
    for (const bad of [order('peace', { picture: undefined }), order('peace', { picture: 'aGVsbG8=' }), order('fly' as PoseId), order('custom'), order('custom', { poseText: '  ' }), order('custom', { poseText: 'あ'.repeat(61) }), order('peace', { poseText: 'ねこ' })])
      await expect(backend.startJob(bad)).rejects.toMatchObject({ code: 'refused' });
    expect((await backend.signIn()).tickets).toBe(1);
  });
  it('チケットが足りなければ、no-tickets', async () => {
    const backend = createFakeBackend({ tickets: 0, delayMs: 0, planMs: 0 });
    await backend.signIn();
    await expect(backend.startJob(order('peace'))).rejects.toMatchObject({ code: 'no-tickets' });
  });
  it('noPose（古いサーバーのふり）— canPose は false、頼むと old-server。ふつうは true', async () => {
    const backend = createFakeBackend({ tickets: 1, noPose: true });
    await backend.signIn();
    expect([await backend.canPose(), await createFakeBackend({ tickets: 1 }).canPose(), await createFakeBackend({ tickets: 1, oldServer: true }).canPose()]).toEqual([false, true, false]);
    await expect(backend.startJob(order('peace'))).rejects.toMatchObject({ code: 'old-server' });
  });
  it("failCategories に '__pose' → 品目は failed、チケットは元の数", async () => {
    const backend = createFakeBackend({ tickets: 2, delayMs: 0, planMs: 0, failCategories: [POSE_CATEGORY] });
    await backend.signIn();
    const { jobId } = await backend.startJob(order('wave'));
    const job = await finished(backend, jobId);
    expect([job.candidates[0].status, (await backend.signIn()).tickets]).toEqual(['failed', 2]);
  });
  it('ポーズの品目は、交換に出せない（tradeOpen・tradeJoin は not-movable）。updateMyItem は名前だけ変わる', async () => {
    const backend = createFakeBackend({ tickets: 2, delayMs: 0, planMs: 0, image: async () => blob('pose') });
    await backend.signIn();
    const { jobId } = await backend.startJob(order('wave'));
    const id = (await finished(backend, jobId)).candidates[0].itemId!;
    await expect(backend.tradeOpen(id)).rejects.toMatchObject({ code: 'refused', tradeRefusal: 'not-movable' });
    const { tradeId } = await backend.tradeClaim('FAKE');
    await expect(backend.tradeJoin(tradeId, id)).rejects.toMatchObject({ code: 'refused', tradeRefusal: 'not-movable' });
    const info = await backend.updateMyItem(id, { hue: 90, name: 'あ' });
    expect([info.hue, info.item.name]).toEqual([0, 'あ']);
  });
});

describe('本物の裏側: ポーズ', () => {
  it('絵と文を、そのまま op: startJob で送る。服の頼みには、picture・poseText のキーを付けない', async () => {
    const { backend, calls } = remote({ api: POSE_API });
    await backend.signIn();
    await backend.startJob(order('custom', { poseText: 'ねこ' }));
    expect(calls.at(-1)).toEqual({ op: 'startJob', dollId: 'girl', theme: '', styleId: '', target: { kind: 'pose', poseId: 'custom' }, picture: PNG, poseText: 'ねこ' });
    await backend.startJob({ dollId: 'girl', theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' } });
    expect(Object.keys(calls.at(-1)!).sort()).toEqual(['dollId', 'op', 'styleId', 'target', 'theme']);
  });
  it('サーバーが 9 なら、canPose は false。頼むと old-server で、サーバーは呼ばない', async () => {
    const { backend, calls } = remote({ api: 9 });
    await backend.signIn();
    expect(await backend.canPose()).toBe(false);
    await expect(backend.startJob(order('peace'))).rejects.toMatchObject({ code: 'old-server' });
    expect(calls.filter((c) => c.op === 'startJob')).toEqual([]);
  });
  it('サーバーが 10 なら、canPose は true', async () => {
    expect(await remote({ api: POSE_API }).backend.canPose()).toBe(true);
  });
});
