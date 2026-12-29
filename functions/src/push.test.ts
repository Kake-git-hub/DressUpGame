// @vitest-environment node
// FCM で送る本体の中身を、通信なしで確かめる（送る部分は代役に差し替える）
import { describe, expect, it, vi } from 'vitest';
import type { PushTargetDoc } from '../../tools/cloud/store.ts';
import { createFcmPush } from './push.ts';

const target = (deviceId: string): PushTargetDoc => ({ deviceId, token: `tok-${deviceId}`, createdAt: 1 });
const dead = (code: string) => Object.assign(new Error('x'), { code });

describe('createFcmPush', () => {
  it('宛先ごとに送る（中身は badge 1・高い優先・24 時間）。無効な宛先は無い', async () => {
    const send = vi.fn(async () => 'id');
    expect(await createFcmPush(send)('u1', [target('a'), target('b')])).toEqual({ sent: 2, gone: [] });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith({ token: 'tok-a', data: { badge: '1' }, webpush: { headers: { Urgency: 'high', TTL: '86400' } } });
    expect(send).toHaveBeenCalledWith({ token: 'tok-b', data: { badge: '1' }, webpush: { headers: { Urgency: 'high', TTL: '86400' } } });
  });
  it('作者への連絡には、わけの印 alert を付ける', async () => {
    const send = vi.fn(async () => 'id');
    await createFcmPush(send)('u1', [target('a')], 'cap');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ data: { badge: '1', alert: 'cap' } }));
  });
  it('registration-token-not-registered・invalid-argument → その deviceId を返す（errorInfo.code でも同じ）', async () => {
    const send = vi.fn(async (m: { token: string }) => {
      if (m.token === 'tok-a') throw dead('messaging/registration-token-not-registered');
      if (m.token === 'tok-b') throw { errorInfo: { code: 'messaging/invalid-argument' } };
      return 'id';
    });
    expect(await createFcmPush(send)('u1', [target('a'), target('b'), target('c')])).toEqual({ sent: 1, gone: ['a', 'b'] });
  });
  it('ほかの失敗は返り値に入れず、投げない', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const send = vi.fn(async () => {
      throw dead('messaging/internal-error');
    });
    expect(await createFcmPush(send)('u1', [target('a')])).toEqual({ sent: 0, gone: [], error: 'messaging/internal-error' });
    expect(warn).toHaveBeenCalledWith('push-send-failed', 'messaging/internal-error');
    warn.mockRestore();
  });
});
