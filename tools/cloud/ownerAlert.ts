/**
 * 作者への連絡（v0.105.0）: 作者が手を打つまで直らない失敗（月の上限額・残高切れ・キー）と、通報（v0.111.0）を、管理者（adminCodes）の端末へ通知で送る。
 * 同じわけでは ALERT_GAP_MS（通報は REPORT_GAP_MS）に 1 回だけ。1 つも届かなければ、印を戻す（次の失敗で、また送る）。失敗は飲み込む（仕事を止めない）
 */
import type { AiTrouble } from '../studio/ai.ts';
import type { CoreDeps } from './studioCore.ts';

export const ALERT_GAP_MS = 3 * 3_600_000;
export const REPORT_GAP_MS = 3_600_000;
export type OwnerAlert = AiTrouble | 'report';

export async function alertOwner(deps: CoreDeps, trouble: OwnerAlert): Promise<void> {
  const { push, store } = deps;
  try {
    if (!(await store.claimAlert(trouble, deps.now(), trouble === 'report' ? REPORT_GAP_MS : ALERT_GAP_MS))) return;
    let sent = 0;
    for (const code of push ? deps.adminCodes : []) {
      try {
        const uid = await store.findUidByCode(code);
        const targets = uid ? await store.listPushTargets(uid) : [];
        if (!push || !uid || targets.length === 0) continue;
        const result = await push(uid, targets, trouble);
        sent += result.sent;
        for (const deviceId of result.gone) await store.deletePushTarget(uid, deviceId);
      } catch (error) {
        console.warn('owner-alert-failed', error); // ほかの管理者には送る
      }
    }
    // サーバーの記録にも残す（「【要手当て】」で探せる）
    console.error(`【要手当て】${trouble === 'report' ? '通報が来ました' : `AI で作れなくなっています（${trouble}）`}。管理者の端末 ${sent} 台に知らせました`);
    if (sent === 0) await store.releaseAlert(trouble);
  } catch (error) {
    console.warn('owner-alert-failed', error);
  }
}
