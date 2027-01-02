/**
 * 支払い（チケットを買う）のサーバー側の中身。Stripe とのやり取りは PaymentGateway の後ろ（本物は functions/src/stripeGateway.ts）。
 */
import type { PayRefusal, WirePurchase, WireShop, WireSub } from '../../src/cloud/wire.ts';
import { CloudError } from './store.ts';
import type { PurchaseDoc, SubscriptionDoc } from './store.ts';
import { dayOf, signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import { addMonthsJst } from './wallet.ts';

export interface Pack {
  id: string; // `${tickets}-${price}`
  tickets: number;
  price: number; // 税込の円
}

export interface CheckoutInput {
  uid: string;
  pack: Pack;
  purchaseExpiresAt: number; // 買ったチケットの期限
  successUrl: string;
  cancelUrl: string;
  sessionExpiresAt: number; // 支払いページの期限
  english?: boolean; // 英語の画面から（支払いページの言葉・品名）
  monthly?: true; // サブスク（毎月、同じ代金を自動で払う）
}
export interface PayMeta {
  uid: string;
  pack: string;
  tickets: number;
  price: number;
  expiresAt: number;
  createdAt: number;
  sub?: true; // サブスクの 1 回め
}
// Stripe に聞いた、サブスクのいまの様子
export type SubInfo = Omit<SubscriptionDoc, 'updatedAt'>;
// サブスクの 2 か月め以降の、払われた請求書 1 枚
export interface Renewal {
  invoice: string;
  price: number;
  paidAt: number;
}
export type PayEvent =
  // meta = 支払いページに入れておいた中身。purchases が無いときの作り直しに使う
  // subscription = サブスクの申し込みのとき、その番号
  | { kind: 'completed'; session: string; paid: boolean; paidAt: number; meta?: PayMeta; subscription?: string }
  // サブスクの 2 か月め以降の支払い（1 回めは completed）
  | { kind: 'renewed'; invoice: string; subscription: string; uid: string; tickets: number; price: number; paidAt: number }
  // サブスクの様子が変わった（やめる・終わった・支払いの失敗）。中身は、聞き直す
  | { kind: 'subscription'; subscription: string }
  | { kind: 'expired'; session: string }
  // session = 支払いの記録の番号（サブスクの 2 か月め以降は、請求書の番号）。amount = 元の代金（円）、refunded = 返金の累計（円）
  | { kind: 'refunded'; session: string; amount: number; refunded: number }
  | { kind: 'disputed'; session: string }
  | { kind: 'other' };

// 署名が合わない知らせ（hook は 400 を返す）。Stripe への問い合わせの失敗などは、これにしない（hook は 500 で、送り直させる）
export class BadSignatureError extends Error {
  constructor(message = 'bad signature') {
    super(message);
    this.name = 'BadSignatureError';
  }
}

// 知らせの片づき方。orphan / no-user は、払われたのにチケットを足せなかったので、作者が記録を見て手当てする
export type PayOutcome = 'ok' | 'orphan' | 'no-user';

export interface PaymentGateway {
  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
  // subscription = サブスクの申し込みで、できたサブスクの番号
  getSession(id: string): Promise<{ id: string; paid: boolean; paidAt: number | null; expired: boolean; uid: string | null; subscription: string | null }>;
  // 支払いページを閉じる（もう払えなくする）。もう払われていたら 'paid'。もう閉じている・無いなら 'closed'
  closeSession(id: string): Promise<'closed' | 'paid'>;
  // サブスクのいまの様子。無い・このアプリのものでなければ null
  getSubscription(id: string): Promise<SubInfo | null>;
  // サブスクの 2 か月め以降の、払われた請求書（新しいほうから、何枚か）
  paidRenewals(id: string): Promise<Renewal[]>;
  // サブスクを止める。now = true なら、いますぐ。false なら、次の支払いの日で終わる
  stopSubscription(id: string, now: boolean): Promise<void>;
  // 署名が違えば BadSignatureError を投げる（それ以外の失敗は、ふつうの Error）。返金・取り消しは、Stripe に聞いて session を引くので、非同期）
  parseEvent(body: Buffer, signature: string): Promise<PayEvent>;
}

export interface PayDeps {
  gateway: PaymentGateway | null;
  salesOpen: boolean;
  packs: Pack[];
  plan?: Pack | null; // サブスク（毎月 tickets 枚・税込 price 円）。無ければ、売らない
  welcomeTickets: number;
  returnUrl: string;
  checkoutsPerDay: number;
}

export const MIN_PRICE = 50; // Stripe の最低額（円）
export const SESSION_MS = 30 * 60 * 1000;

// `10:300,30:800` → パック。正の整数で、値段は 50 円以上。壊れた項目は捨てる
export function parsePacks(text: string): Pack[] {
  const packs: Pack[] = [];
  for (const part of String(text ?? '').split(',')) {
    const m = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(part);
    if (!m) continue;
    const tickets = Number(m[1]);
    const price = Number(m[2]);
    if (!Number.isSafeInteger(tickets) || !Number.isSafeInteger(price) || tickets <= 0 || price < MIN_PRICE) continue;
    const id = `${tickets}-${price}`;
    if (!packs.some((p) => p.id === id)) packs.push({ id, tickets, price });
  }
  return packs;
}

const MESSAGES: Record<PayRefusal, string> = {
  login: 'ログインすると、チケットを買えます',
  closed: 'いまは、チケットを買えません',
  pack: 'このパックは、いまは買えません',
  limit: '今日は、お支払いを始められる回数の上限に達しました。あした、もう一度ためしてください',
  other: 'この支払いは、あなたのものではありません',
  subscribed: 'もう、サブスクに申し込んでいます',
};
// 断る。message の先頭の `pay:{理由}` を、アプリが見分ける
const refuse = (reason: PayRefusal) => new CloudError('refused', `pay:${reason} ${MESSAGES[reason]}`);

const isOpen = (pay: PayDeps | undefined, admin: boolean): pay is PayDeps => !!pay && (pay.salesOpen || admin) && pay.gateway !== null && (pay.packs.length > 0 || !!pay.plan);
const packView = (p: Pack) => ({ id: p.id, tickets: p.tickets, price: p.price });

export async function shop(deps: CoreDeps, uid: string): Promise<WireShop> {
  const user = await signIn(deps, uid);
  const open = isOpen(deps.pay, user.admin);
  const sub = subView(await liveSubs(deps, uid)); // 届いていない分を足すことがあるので、知らせより先に
  const unannounced = await deps.store.listUnannounced(uid);
  return {
    open,
    packs: open ? deps.pay!.packs.map(packView) : [],
    announce: unannounced.map((p) => ({ session: p.id, tickets: p.tickets })),
    ...(open && deps.pay!.plan ? { plan: packView(deps.pay!.plan) } : {}),
    ...(sub ? { sub } : {}),
  };
}

export async function checkout(
  deps: CoreDeps,
  uid: string,
  caller: { anonymous: boolean },
  input: { pack: string; adultAt: number; agreedAt: number; english?: boolean },
): Promise<{ session: string; url: string; expiresAt: number }> {
  if (caller.anonymous) throw refuse('login');
  const user = await signIn(deps, uid);
  const pay = deps.pay;
  if (!isOpen(pay, user.admin)) throw refuse('closed');
  const pack = pay.packs.find((p) => p.id === input.pack);
  if (!pack) throw refuse('pack');
  return openCheckout(deps, pay, uid, pack, input);
}

// 支払いページを作って、記録を書く（1 日の回数の上限つき）
async function openCheckout(deps: CoreDeps, pay: PayDeps, uid: string, pack: Pack, input: { adultAt: number; agreedAt: number; english?: boolean }, monthly = false): Promise<{ session: string; url: string; expiresAt: number }> {
  const now = deps.now();
  try {
    await deps.store.countCheckout(uid, dayOf(now), pay.checkoutsPerDay);
  } catch (e) {
    if (e instanceof CloudError && e.code === 'limit') throw refuse('limit');
    throw e;
  }
  const expiresAt = addMonthsJst(now, 6);
  const made = await pay.gateway!.createCheckout({
    uid,
    pack,
    purchaseExpiresAt: expiresAt,
    successUrl: `${pay.returnUrl}?pay=done&session={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${pay.returnUrl}?pay=cancel`,
    sessionExpiresAt: now + SESSION_MS,
    ...(monthly ? { monthly: true as const } : {}),
    ...(input.english ? { english: true } : {}),
  });
  await deps.store.putPurchase({
    id: made.id,
    uid,
    pack: pack.id,
    tickets: pack.tickets,
    price: pack.price,
    status: 'open',
    createdAt: now,
    expiresAt,
    adultAt: input.adultAt,
    agreedAt: input.agreedAt,
    ...(monthly ? { sub: true as const } : {}),
  });
  // 作っている間に、ほかの端末でアカウントを消した: 払えないように閉じる
  if (await deps.store.getLeaving(uid)) {
    await pay.gateway!.closeSession(made.id);
    await deps.store.expirePurchase(made.id);
    throw new CloudError('gone', 'このアカウントは、消しました');
  }
  return { session: made.id, url: made.url, expiresAt };
}

// ---- サブスク（毎月チケットが届く）。様子は、いつも Stripe に聞いて、写し（subscriptions）に書く ----

// Stripe に聞き直して、写しを書く。無い・このアプリのものでなければ null（何も書かない）
export async function syncSub(deps: CoreDeps, id: string): Promise<SubscriptionDoc | null> {
  const info = await deps.pay?.gateway?.getSubscription(id);
  if (!info) return null;
  const doc: SubscriptionDoc = { ...info, updatedAt: deps.now() };
  await deps.store.putSubscription(doc);
  return doc;
}
// 写しがあるサブスクを、聞き直す。Stripe に無い（試し用の鍵で作った、など）なら、終わったことにする
async function refreshSub(deps: CoreDeps, doc: SubscriptionDoc): Promise<SubscriptionDoc> {
  const fresh = await syncSub(deps, doc.id);
  if (fresh) return fresh;
  const ended: SubscriptionDoc = { ...doc, state: 'ended', updatedAt: deps.now() };
  await deps.store.putSubscription(ended);
  return ended;
}
// 払われた申し込みの、サブスクの写しを書く。Stripe に聞けなかったら、申し込みの内容で仮に書いて（updatedAt: 0 = まだ確かめていない）、わけを返す。
// 写しが無いままだと、払っているのに、アプリに出ず、やめられず、もう 1 つ申し込めてしまうため
async function noteSub(deps: CoreDeps, id: string, p: PurchaseDoc, paidAt: number): Promise<{ failed: unknown } | null> {
  try {
    await syncSub(deps, id);
    return null;
  } catch (failed) {
    const known = (await deps.store.listSubscriptions(p.uid)).some((s) => s.id === id);
    if (!known) await deps.store.putSubscription({ id, uid: p.uid, tickets: p.tickets, price: p.price, state: 'active', nextAt: addMonthsJst(paidAt, 1), updatedAt: 0 });
    return { failed };
  }
}
// 2 か月め以降の 1 回分を足す。請求書 1 枚 = 支払いの記録 1 つ（何度呼ばれても、足すのは 1 回）
async function renew(deps: CoreDeps, s: { uid: string; tickets: number }, r: Renewal): Promise<void> {
  await deps.store.createPurchase({
    id: r.invoice,
    uid: s.uid,
    pack: `${s.tickets}-${r.price}`,
    tickets: s.tickets,
    price: r.price,
    status: 'open',
    createdAt: r.paidAt,
    expiresAt: addMonthsJst(r.paidAt, 6),
    adultAt: 0,
    agreedAt: 0,
    sub: true,
  });
  await fulfill(deps, r.invoice, r.paidAt);
}
// 知らせが来なかった分（払われたのに、足していない）を足す
async function catchUp(deps: CoreDeps, s: SubscriptionDoc): Promise<void> {
  for (const r of await deps.pay!.gateway!.paidRenewals(s.id)) await renew(deps, s, r);
}
const RECHECK_MS = 24 * 60 * 60 * 1000;
// 終わっていないサブスク。次の支払いの日を過ぎたか、前に確かめてから 1 日たっていたら聞き直して、届いていない分も足す（聞けなければ、写しのまま）。
// fresh = 全部、聞き直す（聞けなければ投げる）
export async function liveSubs(deps: CoreDeps, uid: string, fresh = false): Promise<SubscriptionDoc[]> {
  const known = (await deps.store.listSubscriptions(uid)).filter((s) => s.state !== 'ended');
  if (!deps.pay?.gateway) return known;
  const subs: SubscriptionDoc[] = [];
  for (const s of known) {
    if (fresh) subs.push(await refreshSub(deps, s));
    else if (s.nextAt > deps.now() && s.updatedAt + RECHECK_MS > deps.now()) subs.push(s);
    else {
      await catchUp(deps, s).catch(() => undefined);
      subs.push(await refreshSub(deps, s).catch(() => s));
    }
  }
  return subs.filter((s) => s.state !== 'ended');
}
// アプリに見せる 1 つ（ふつうは 1 つだけ。2 つあれば、まだ続くほう）
function subView(subs: SubscriptionDoc[]): WireSub | null {
  const s = subs.find((x) => x.state !== 'ending') ?? subs[0];
  return s && s.state !== 'ended' ? { tickets: s.tickets, price: s.price, state: s.state, nextAt: s.nextAt } : null;
}

// 申し込む。1 人 1 つ
export async function subscribe(
  deps: CoreDeps,
  uid: string,
  caller: { anonymous: boolean },
  input: { plan: string; adultAt: number; agreedAt: number; english?: boolean },
): Promise<{ session: string; url: string; expiresAt: number }> {
  if (caller.anonymous) throw refuse('login');
  const user = await signIn(deps, uid);
  const pay = deps.pay;
  if (!isOpen(pay, user.admin)) throw refuse('closed');
  if (!pay.plan || pay.plan.id !== input.plan) throw refuse('pack');
  // 前に開いた支払いページを閉じる（2 つ払えないように）。もう払われていたら、先に足す
  for (const p of await deps.store.listOpenSubs(uid)) {
    if ((await pay.gateway!.closeSession(p.id)) === 'paid') await settle(deps, p);
    else await deps.store.expirePurchase(p.id);
  }
  if ((await liveSubs(deps, uid, true)).length > 0) throw refuse('subscribed');
  return openCheckout(deps, pay, uid, pay.plan, input, true);
}

// やめる: 続いているサブスクを、次の支払いの日で終わらせる。支払いができていなければ、いますぐ（取り直しを止める）
export async function cancelSub(deps: CoreDeps, uid: string): Promise<WireSub | null> {
  await signIn(deps, uid);
  const gateway = deps.pay?.gateway;
  if (!gateway) throw refuse('closed');
  const left: SubscriptionDoc[] = [];
  for (const s of await liveSubs(deps, uid, true)) {
    if (s.state !== 'ending') await gateway.stopSubscription(s.id, s.state === 'late');
    left.push(s.state === 'ending' ? s : await refreshSub(deps, s));
  }
  return subView(left.filter((s) => s.state !== 'ended'));
}

// 支払い済みにして、財布に足す（知らせと、アプリの聞き直しの、どちらが先でも 1 回だけ）
export async function fulfill(deps: CoreDeps, session: string, paidAt: number): Promise<number> {
  const done = await deps.store.fulfillPurchase(session, paidAt, deps.now());
  return done?.added ?? 0;
}

// 支払いページの様子を Stripe に聞いて、済んでいれば足す（サブスクなら、写しも書く）。足した枚数
export async function settle(deps: CoreDeps, p: PurchaseDoc): Promise<number> {
  const asked = await deps.pay!.gateway!.getSession(p.id);
  if (asked.uid !== p.uid) throw refuse('other'); // 念のため: Stripe 側の持ち主も確かめる
  if (asked.paid) {
    const paidAt = asked.paidAt ?? deps.now();
    if (asked.subscription) await noteSub(deps, asked.subscription, p, paidAt);
    return fulfill(deps, p.id, paidAt);
  }
  if (asked.expired) await deps.store.expirePurchase(p.id);
  return 0;
}

export async function purchase(deps: CoreDeps, uid: string, session: string): Promise<WirePurchase> {
  await signIn(deps, uid);
  let p = await deps.store.getPurchase(session);
  if (!p || p.uid !== uid) throw refuse('other');
  let added = 0;
  if (p.status === 'open' && deps.pay?.gateway) {
    added = await settle(deps, p);
    p = (await deps.store.getPurchase(session)) ?? p;
  }
  return { status: p.status, added, tickets: p.tickets };
}

export async function shopAck(deps: CoreDeps, uid: string, session: string): Promise<void> {
  const p = await deps.store.getPurchase(session);
  if (!p || p.uid !== uid) throw refuse('other');
  await deps.store.markAnnounced(session);
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

// 払われたのに purchases が無い（作る途中で書き損ねた）とき、支払いページに入れておいた中身から作り直す。中身が合わなければ作らない
async function restore(deps: CoreDeps, session: string, meta: PayMeta | undefined): Promise<void> {
  if (!meta || (await deps.store.getPurchase(session))) return;
  const ok = meta.uid && positive(meta.tickets) && positive(meta.price) && positive(meta.createdAt) && meta.expiresAt > meta.createdAt && meta.pack === `${meta.tickets}-${meta.price}`;
  if (!ok) return;
  await deps.store.createPurchase({ id: session, uid: meta.uid, pack: meta.pack, tickets: meta.tickets, price: meta.price, status: 'open', createdAt: meta.createdAt, expiresAt: meta.expiresAt, adultAt: 0, agreedAt: 0, ...(meta.sub ? { sub: true as const } : {}) });
}

// 知らせを 1 つ片づける。利用者がもういない（refused）ときは、足しようが無いので投げずに 'no-user' を返す（呼び直させない）
export async function handlePayEvent(deps: CoreDeps, event: PayEvent): Promise<PayOutcome> {
  try {
    return await handle(deps, event);
  } catch (e) {
    if (e instanceof CloudError && e.code === 'refused') return 'no-user';
    throw e;
  }
}

// 消した利用者の支払い: サブスクが続いていたら、いますぐ止める（本人は、もうやめられない）。止められなければ投げる（知らせを送り直してもらう）
async function stopForGone(deps: CoreDeps, uid: string, subscription: string | null | undefined): Promise<boolean> {
  if ((await deps.store.getUser(uid)) && !(await deps.store.getLeaving(uid))) return false;
  if (subscription) {
    const sub = await syncSub(deps, subscription);
    if (sub && sub.state !== 'ended') {
      await deps.pay!.gateway!.stopSubscription(subscription, true);
      await syncSub(deps, subscription);
    }
  }
  return true;
}

async function handle(deps: CoreDeps, event: PayEvent): Promise<PayOutcome> {
  switch (event.kind) {
    case 'completed':
      if (event.paid) {
        await restore(deps, event.session, event.meta);
        // 払われたのに purchases が無く、作り直せもしない
        const p = await deps.store.getPurchase(event.session);
        if (!p) return 'orphan';
        // 消したあとに払われた: チケットは足さず、作者に知らせる（'no-user' は、記録に 【要手当て】 が残る）
        if (await stopForGone(deps, p.uid, event.subscription)) return 'no-user';
        const trouble = event.subscription ? await noteSub(deps, event.subscription, p, event.paidAt) : null;
        await fulfill(deps, event.session, event.paidAt);
        if (trouble) throw trouble.failed; // 送り直してもらって、確かめ直す（足すのは 1 回だけなので、困らない）
      }
      return 'ok';
    case 'renewed':
      if (await stopForGone(deps, event.uid, event.subscription)) return 'no-user';
      await renew(deps, event, event);
      await syncSub(deps, event.subscription);
      return 'ok';
    case 'subscription':
      await syncSub(deps, event.subscription);
      return 'ok';
    case 'expired':
      await deps.store.expirePurchase(event.session);
      return 'ok';
    case 'refunded':
    case 'disputed': {
      const p = await deps.store.getPurchase(event.session);
      if (!p) return 'ok';
      // 知らせの順が入れ替わったときは、先に足してから引く
      if (p.status !== 'paid') await fulfill(deps, event.session, deps.now());
      const target =
        event.kind === 'disputed' ? p.tickets : event.amount > 0 ? Math.min(p.tickets, Math.ceil((p.tickets * event.refunded) / event.amount)) : 0;
      await deps.store.reclaimPurchase(event.session, target, deps.now());
      return 'ok';
    }
    default:
      return 'ok';
  }
}

// ようこそ: 設定の枚数を、最初のログインで 1 回だけ配る（0 枚の設定のあいだは、何も書かない）。配った枚数
export async function welcome(deps: CoreDeps, uid: string): Promise<number> {
  const n = deps.pay?.welcomeTickets ?? 0;
  if (!(n > 0)) return 0;
  return deps.store.markWelcome(uid, n, deps.now());
}
