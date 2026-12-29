// 新着の知らせを FCM で送る本体（CoreDeps.push）。中身は badge '1' だけ。作者への連絡のときだけ、わけの印 alert も付ける（題名は Service Worker 側の固定文。だれから・何がは載せない）。
import { getMessaging, type TokenMessage } from 'firebase-admin/messaging';
import type { CoreDeps } from '../../tools/cloud/studioCore.ts';

/** 届かなかった知らせを置いておく時間（秒）。過ぎたら捨てる */
const TTL_SECONDS = 24 * 60 * 60;

/** この答えが返った宛先は二度と届かないので消す */
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-argument']);

/** 1 件送る部分。テストでは代役に差し替える */
export type PushSender = (message: TokenMessage) => Promise<unknown>;

/** 本物の送信。エミュレーターの中では送らない（本物の宛先へ届けない） */
const sendWithFcm: PushSender = async (message) => {
  if (process.env.FUNCTIONS_EMULATOR === 'true') return 'emulator';
  return getMessaging().send(message);
};

function errorCode(e: unknown): string {
  const err = e as { code?: unknown; errorInfo?: { code?: unknown } } | null;
  const code = err?.code ?? err?.errorInfo?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/** 宛先ごとに送り、届けられた数と、無効と返った宛先の deviceId と、ほかの失敗のわけを返す。一時的な失敗は記録だけして投げない */
export function createFcmPush(send: PushSender = sendWithFcm): NonNullable<CoreDeps['push']> {
  return async (_uid, targets, alert) => {
    const results = await Promise.all(
      targets.map(async (t): Promise<{ gone?: string; error?: string }> => {
        try {
          await send({ token: t.token, data: { badge: '1', ...(alert ? { alert } : {}) }, webpush: { headers: { Urgency: 'high', TTL: String(TTL_SECONDS) } } });
          return {};
        } catch (e) {
          const code = errorCode(e);
          if (DEAD_TOKEN_CODES.has(code)) return { gone: t.deviceId };
          console.warn('push-send-failed', code);
          return { error: code };
        }
      }),
    );
    const error = results.find((r) => r.error)?.error;
    return { sent: results.filter((r) => !r.gone && !r.error).length, gone: results.flatMap((r) => r.gone ?? []), ...(error ? { error } : {}) };
  };
}
