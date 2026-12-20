import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioTransport } from '../cloud/remoteBackend';

// 本物の運び役（Firebase）は読み込まず、差し替える
const hoisted = vi.hoisted(() => ({ withToken: true, calls: [] as Record<string, unknown>[], pushToken: undefined as unknown }));
vi.mock('../cloud/firebaseConfig', async (original) => ({ ...(await original<typeof import('../cloud/firebaseConfig')>()), vapidKey: 'VAPID-PUBLIC' }));
vi.mock('../cloud/firebaseTransport', () => ({
  createFirebaseTransport: (): StudioTransport => ({
    auth: async () => {
      throw new Error('auth は使わない');
    },
    async call<T>(data: Record<string, unknown>): Promise<T> {
      hoisted.calls.push(data);
      if (data.op === 'signIn') return { user: { userCode: 'ABCD2345', tickets: 1, free: 1, lots: [], admin: false, albumMax: 20 }, api: 34 } as T;
      return { ok: true } as T;
    },
    ...(hoisted.withToken ? { pushToken: hoisted.pushToken as StudioTransport['pushToken'] } : {}),
  }),
}));

import { createBackend } from '../cloud/createBackend';

const registration = { scope: 'reg' } as unknown as ServiceWorkerRegistration;

beforeEach(() => {
  hoisted.calls.length = 0;
});

describe('createBackend（本物）の遅い読み込みの運び役', () => {
  it('pushOn が、読み込んだ運び役の pushToken まで届き、取れた token で op pushOn を呼ぶ', async () => {
    const pushToken = vi.fn<(r: ServiceWorkerRegistration, k: string) => Promise<string | null>>(async () => 'tok-lazy');
    hoisted.pushToken = pushToken;
    const backend = createBackend('real');
    expect(await backend.pushOn('dev-1', registration)).toBe('enabled');
    expect(pushToken).toHaveBeenCalledWith(registration, 'VAPID-PUBLIC');
    expect(hoisted.calls.find((c) => c.op === 'pushOn')).toEqual({ op: 'pushOn', deviceId: 'dev-1', token: 'tok-lazy' });
  });
});
