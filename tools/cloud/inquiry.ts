/**
 * といあわせ・ようぼう（v0.112.0）: だれでも送れる。作者が、アプリの「チケット」の中（v0.113.0）か PC のスタジオで読む。アプリの中での返事は無い（要るときは、作者がメールで返す）。
 * ログインした人は、回数の上限なし。ログインしていない人は、番号を作り直して いくらでも送れてしまうので、1 人とみんなの両方で数える
 */
import { INQUIRY_MAX, type WireAdminInquiries, type WireInquiry, type WireStatsAccount } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { alertLate, alertSoon } from './ownerAlert.ts';
import { overLimit } from './plaza.ts';
import { CloudError } from './store.ts';
import { signIn } from './studioCore.ts';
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

// 新しい順に INQUIRY_PAGE 件（before = 前の回の、最後の時刻）。だれが見てよいかは、呼ぶ側が確かめる（合い鍵の adminApi か、adminInquiry）
export const INQUIRY_PAGE = 30;
export async function inquiryPage(deps: CoreDeps, before?: number): Promise<WireAdminInquiries> {
  const docs = await deps.store.listInquiries(INQUIRY_PAGE + 1, before);
  const page = docs.slice(0, INQUIRY_PAGE);
  const uids = [...new Set(page.map((q) => q.by))];
  const users = new Map(await Promise.all(uids.map(async (uid) => [uid, await deps.store.getUser(uid)] as const)));
  const none = new Map<string, WireStatsAccount>();
  const accounts = deps.accounts && uids.length > 0 ? await deps.accounts(uids).catch(() => none) : none;
  return { inquiries: page.map(({ by, ...q }) => ({ ...q, byCode: users.get(by)?.userCode ?? '?', account: accounts.get(by) ?? { kind: 'unknown' } })), more: docs.length > INQUIRY_PAGE };
}
// アプリの中で読む・済みにする。メールアドレスを返すので、ログインした管理者の端末だけ
export async function adminOnly(deps: CoreDeps, uid: string, caller: Caller): Promise<void> {
  if (caller.anonymous || !(await signIn(deps, uid)).admin) throw new CloudError('refused', 'といあわせ を読めるのは、ログインした 管理者の端末だけです');
}

// 毎時の見回り: 古い物を消し、知らせなかった分を知らせる
export async function inquirySweep(deps: CoreDeps): Promise<void> {
  await deps.store.deleteInquiriesBefore(deps.now() - INQUIRY_DAYS * 86_400_000);
  await alertLate(deps, 'inquiry', (await deps.store.listInquiries(1))[0]?.at);
}
