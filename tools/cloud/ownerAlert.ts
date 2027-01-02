/**
 * 作者への連絡（v0.105.0）: 作者が手を打つまで直らない失敗（月の上限額・残高切れ・キー）と、通報（v0.111.0）・といあわせ（v0.112.0）を、管理者（adminCodes）の端末へ通知で送る。
 * 同じわけでは ALERT_GAP_MS（通報・といあわせ は REPORT_GAP_MS）に 1 回だけ。1 つも届かなければ、印を戻す（次の失敗で、また送る）。失敗は飲み込む（仕事を止めない）
 */
import type { AiTrouble } from '../studio/ai.ts';
import type { CoreDeps } from './studioCore.ts';

export const ALERT_GAP_MS = 3 * 3_600_000;
export const REPORT_GAP_MS = 3_600_000;
export type OwnerMail = 'report' | 'inquiry'; // 利用者から作者へ届いた物（v0.112.0 で、といあわせ・ようぼう を足した）
export type OwnerAlert = AiTrouble | OwnerMail;
const MAILS: Partial<Record<OwnerAlert, string>> = { report: '通報が来ました', inquiry: 'といあわせ・ようぼう が来ました' };
const ALERT_WAIT_MS = 2500; // 作者への知らせを待つ長さ（送った子の返事を、これより遅らせない）

export async function alertOwner(deps: CoreDeps, trouble: OwnerAlert): Promise<void> {
  const { push, store } = deps;
  try {
    if (!(await store.claimAlert(trouble, deps.now(), MAILS[trouble] ? REPORT_GAP_MS : ALERT_GAP_MS))) return;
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
    console.error(`【要手当て】${MAILS[trouble] ?? `AI で作れなくなっています（${trouble}）`}。管理者の端末 ${sent} 台に知らせました`);
    if (sent === 0) await store.releaseAlert(trouble);
  } catch (error) {
    console.warn('owner-alert-failed', error);
  }
}

// 届いたときに知らせる。長くは待たない
export async function alertSoon(deps: CoreDeps, kind: OwnerMail): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([alertOwner(deps, kind), new Promise<void>((resolve) => (timer = setTimeout(resolve, ALERT_WAIT_MS)))]);
  clearTimeout(timer);
}
// 毎時の見回り: 前の知らせから 1 時間たっていなくて、知らせなかった分があれば、ここで知らせる（1 日より前の物は、もう知らせない）。newest = いちばん新しい物の時刻
export async function alertLate(deps: CoreDeps, kind: OwnerMail, newest: number | undefined): Promise<void> {
  if (newest === undefined || newest < deps.now() - 86_400_000) return;
  if (newest > ((await deps.store.lastAlert(kind)) ?? 0)) await alertOwner(deps, kind);
}
