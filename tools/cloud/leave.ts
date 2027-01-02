/**
 * アカウントを消す（v0.110.0。設計: docs/superpowers/specs/2027-01-02-review-needs-design.md の 4 章）。
 *
 * 順番: お金を止める → 印 leaving/{uid} → 人に見える物 → 自分だけの物 → 利用者の記録 → ログイン。
 * 印のある人の呼び出しは、api.ts の入口で断る（消している間・消したあとに、作り直されないように）。どれも、何度やっても同じになる。
 * 途中で落ちた分と、作成中だった仕事があとから書いた分は、毎時の見回り（leaveSweep）が消す。
 *
 * **友だちへ渡った服の絵は、もとの持ち主の場所（users/{uid}/items/…）に置いたまま**。場所ごと消さず、いま持っている服を 1 点ずつ消す。
 */
import { createHash } from 'node:crypto';
import type { WireLeave, WireLeaveLook } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { liveSubs, settle, syncSub } from './payment.ts';
import { plazaLeave, roomClose, roomPrefix } from './plaza.ts';
import { forgetTalker } from './plazaChat.ts';
import { dayOf, isHunt, isPose, itemFolders } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import { readWallet, usable } from './wallet.ts';

const HOUR_MS = 3_600_000;
export const LEAVING_MS = 30 * 24 * HOUR_MS; // 印を残す長さ。ログインの証明は 1 時間で切れるが、ほかの端末が次に開いたとき、消えたことを伝えて片付けるために、長めに残す（番号だけ）
export const AGAIN_MS = HOUR_MS; // 消し終えてから、もう一度見るまで
export const ONCE_MS = 365 * 24 * HOUR_MS; // 「はじめのチケットを配った」印を残す長さ
export const LEDGER_MS = 7 * 365 * 24 * HOUR_MS; // 購入・サブスクの記録を残す長さ（規約の「最長 7 年」）
const LEAVE_BUDGET_MS = 100_000; // 1 回の呼び出しで消す時間（関数の時間切れは 180 秒）
const SWEEP_LEAVING_MAX = 20;

// ログインの番号（google.com:… / apple.com:…）を、元に戻せない形にした印
export const markOf = (id: string): string => createHash('sha256').update(`dressup-once:${id}`).digest('base64url');

export async function leaveLook(deps: CoreDeps, uid: string): Promise<WireLeaveLook> {
  const user = await deps.store.getUser(uid);
  if (!user) return { items: 0, photos: 0, tickets: 0, bought: 0 };
  const now = deps.now();
  const wallet = readWallet(user, now);
  const items = (await deps.store.listItems(uid)).filter((item) => !isHunt(item));
  const photos = items.filter(isPose).length;
  const tickets = usable(wallet, now);
  const room = user.room ? await deps.store.getRoom(user.room) : null;
  const subs = (await deps.store.listSubscriptions(uid)).filter((s) => s.state !== 'ended');
  return {
    items: items.length - photos,
    photos,
    tickets,
    bought: tickets - usable({ free: wallet.free, lots: [] }, now),
    ...(room?.uid === uid ? { room: room.id } : {}),
    ...(subs.length > 0 ? { sub: true as const } : {}),
    ...(deps.adminCodes.includes(user.userCode) ? { admin: true as const } : {}),
  };
}

// 支払いページを閉じて、サブスクをいますぐ止める。paid = もう払われていた分を足した（数が変わったので、見せ直す）
async function stopMoney(deps: CoreDeps, uid: string): Promise<'ok' | 'paid' | 'failed'> {
  const gateway = deps.pay?.gateway;
  try {
    let paid = false;
    if (gateway) {
      for (const p of await deps.store.listOpenPurchases(uid)) {
        if ((await gateway.closeSession(p.id)) === 'paid') {
          await settle(deps, p);
          paid = true;
        } else await deps.store.expirePurchase(p.id);
      }
    }
    if (paid) return 'paid';
    const subs = await liveSubs(deps, uid, true);
    if (subs.length > 0 && !gateway) return 'failed';
    for (const s of subs) {
      await gateway!.stopSubscription(s.id, true);
      await syncSub(deps, s.id).catch(() => undefined); // 止まっていれば、写しはあとから届く知らせでも直る
    }
    return 'ok';
  } catch (error) {
    console.error('leave: 支払いを止められませんでした', String((error as { code?: unknown } | null)?.code ?? (error as Error | null)?.name ?? 'unknown'));
    return 'failed';
  }
}

export async function leave(deps: CoreDeps, uid: string, caller: Caller, shown?: unknown): Promise<WireLeave> {
  const started = deps.now();
  let left = false;
  if (!(await deps.store.getLeaving(uid))) {
    const user = await deps.store.getUser(uid);
    if (user && deps.adminCodes.includes(user.userCode)) return { status: 'admin' };
    const money = await stopMoney(deps, uid);
    if (money !== 'ok') return { status: money === 'paid' ? 'paid' : 'sub' };
    // 見せた数より、買ったチケットが増えていた（払われた知らせが、そのあとに届いた）: 見せ直す
    if (typeof shown === 'number' && (await leaveLook(deps, uid)).bought > shown) return { status: 'paid' };
    if (user?.welcomed || user?.plazaBlocked) {
      for (const id of caller.ids ?? []) await deps.store.putOnce(markOf(id), { at: started, ...(user.plazaBlocked ? { blocked: true as const } : {}) });
    }
    // 前に合わせた、匿名の利用者（同じ人の、前の端末）の残りも消す。その印を先に書く（途中で落ちると、たどれなくなるため）
    for (const from of user?.adopted ?? []) {
      const old = await deps.store.getUser(from);
      if (old?.movedTo === uid && !old.named) await deps.store.putLeaving({ uid: from, at: started, stage: 'open', next: started });
    }
    await deps.store.putLeaving({ uid, at: started, stage: 'open', next: started });
    if ((await stopMoney(deps, uid)) === 'paid') await stopMoney(deps, uid); // 印を書くまでの間に始まった支払いの分。これより後は、openCheckout と、支払いの知らせ（stopForGone）が止める
    for (const from of user?.adopted ?? []) if ((await deps.store.getLeaving(from)) && !(await finish(deps, from, started + LEAVE_BUDGET_MS))) left = true;
  }
  const mine = await finish(deps, uid, started + LEAVE_BUDGET_MS);
  return { status: mine && !left ? 'done' : 'working' };
}

// 印のある 1 人を消す。時間が足りない・どこかで落ちたら false（見回りが続きをする）
async function finish(deps: CoreDeps, uid: string, until: number): Promise<boolean> {
  const { store, files } = deps;
  const late = () => deps.now() > until;
  try {
    const user = await store.getUser(uid);
    // 人に見える物から
    const rooms = new Set([...(user?.plazaRooms ?? []), ...(await store.listMailboxesOf(uid, 200)).map((box) => box.room)]);
    for (const room of [undefined, ...rooms]) await plazaLeave(deps, uid, room);
    // 前の回が、ひろばの記録を消したところで落ちていたら、絵だけが残っている
    if (user?.room && !(await store.getRoom(user.room))) await files.removeAll(roomPrefix(user.room));
    await roomClose(deps, uid);
    while ((await store.listChatOf(uid, 1)).length > 0) await forgetTalker(deps, uid);
    await forgetTalker(deps, uid);
    if (late()) return false;
    // とちゅうの交換を取りやめる（絵を消した服が、相手へ動かないように）
    if (user?.trade && (await store.getTrade(user.trade))) {
      await store.updateTrade(user.trade, (t) => (t.status === 'done' || t.status === 'cancelled' ? null : { ...t, status: 'cancelled', endedAt: deps.now(), reason: 'cancel' }));
    }
    // 絵 → 記録の順（間で落ちても、絵の場所が分からなくならないように）
    for (const item of await store.listItems(uid)) {
      if (late()) return false;
      for (const folder of itemFolders(uid, item.id, item)) await files.removeAll(folder);
      await store.deleteItem(uid, item.id);
    }
    await files.removeAll(`users/${uid}/jobs/`); // 仕事の途中の絵。できた服は、ここの絵を使わない
    await store.eraseUser(uid);
    await deps.deleteLogin?.(uid);
    const now = deps.now();
    const doc = await store.getLeaving(uid);
    if (doc?.stage === 'open') await store.putLeaving({ ...doc, stage: 'done', next: now + AGAIN_MS });
    else if (doc?.stage === 'done' && now >= doc.next) await store.putLeaving({ ...doc, stage: 'again', next: doc.at + LEAVING_MS });
    return true;
  } catch (error) {
    console.error('leave: 消しきれませんでした（見回りで続けます）', String((error as Error | null)?.message ?? 'unknown').slice(0, 200));
    return false;
  }
}

// 毎時の見回り: 残りを消す → 1 時間後にもう一度（遅れて書かれた分）→ 30 日後に印を消す。1 年たった once の印も消す
export async function leaveSweep(deps: CoreDeps): Promise<void> {
  const now = deps.now();
  for (const doc of await deps.store.listLeaving(now, SWEEP_LEAVING_MAX)) {
    if (doc.stage === 'again') await deps.store.deleteLeaving(doc.uid);
    else if (!(await finish(deps, doc.uid, now + LEAVE_BUDGET_MS))) await deps.store.putLeaving({ ...doc, next: now + 1 }); // 消せない 1 人が、あとの人をふさがないように、列の後ろへ
  }
  await deps.store.deleteOnceBefore(now - ONCE_MS);
  await deps.store.deletePaymentsBefore(now - LEDGER_MS);
  await deps.store.deleteCountsBefore(dayOf(now - 2 * 24 * HOUR_MS));
}

// はじめて名前のある利用者になったとき: 前に消した人なら、はじめのチケットを配らない・止められた印を引き継ぐ
export async function recallOnce(deps: CoreDeps, uid: string, caller: Caller): Promise<void> {
  for (const id of caller.ids ?? []) {
    const once = await deps.store.getOnce(markOf(id));
    if (!once) continue;
    await deps.store.markWelcome(uid, 0, deps.now());
    if (once.blocked) await deps.store.setPlazaBlocked(uid, true);
  }
}
