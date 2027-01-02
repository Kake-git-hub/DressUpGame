/**
 * といあわせ・ようぼう（v0.112.0）: だれでも送れる。作者が PC のスタジオで読む。アプリの中での返事は無い（要るときは、作者がメールで返す）。
 * ログインした人は、回数の上限なし。ログインしていない人は、番号を作り直して いくらでも送れてしまうので、1 人とみんなの両方で数える
 */
import { INQUIRY_MAX, type WireInquiry } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { alertLate, alertSoon } from './ownerAlert.ts';
import { overLimit } from './plaza.ts';
import type { CoreDeps } from './studioCore.ts';

export const GUEST_INQUIRY_PER_DAY = 2;
export const GUESTS_INQUIRY_PER_DAY = 100; // ログインしていない人、みんなで
export const INQUIRY_DAYS = 365;
const MAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export async function inquirySend(deps: CoreDeps, uid: string, caller: Caller, input: { text: string; mail?: string; version?: string; device?: string }): Promise<WireInquiry> {
  const text = input.text.trim();
  if (text === '' || [...text].length > INQUIRY_MAX) return { status: 'refused' };
  const mail = input.mail?.trim() ?? '';
  if (mail !== '' && !MAIL_RE.test(mail)) return { status: 'mail' };
  if (caller.anonymous && ((await overLimit(deps, 'inquiry', uid, GUEST_INQUIRY_PER_DAY)) || (await overLimit(deps, 'inquiry', 'guests', GUESTS_INQUIRY_PER_DAY)))) return { status: 'limit' };
  await deps.store.addInquiry({ at: deps.now(), by: uid, text, ...(mail ? { mail } : {}), ...(input.version ? { version: input.version } : {}), ...(input.device ? { device: input.device } : {}) });
  await alertSoon(deps, 'inquiry');
  return { status: 'ok' };
}

// 毎時の見回り: 古い物を消し、知らせなかった分を知らせる
export async function inquirySweep(deps: CoreDeps): Promise<void> {
  await deps.store.deleteInquiriesBefore(deps.now() - INQUIRY_DAYS * 86_400_000);
  await alertLate(deps, 'inquiry', (await deps.store.listInquiries(1))[0]?.at);
}
