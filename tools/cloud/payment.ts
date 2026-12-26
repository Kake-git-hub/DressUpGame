/**
 * 支払い（チケットを買う）のサーバー側の中身。Stripe とのやり取りは PaymentGateway の後ろ（本物は functions/src/stripeGateway.ts）。
 */
import type { PayRefusal, WirePurchase, WireShop, WireSub } from '../../src/cloud/wire.ts';
import { CloudError } from './store.ts';
import type { SubscriptionDoc } from './store.ts';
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
  login: 'Google でログインすると、チケットを買えます',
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
  const unannounced = await deps.store.listUnannounced(uid);
  const sub = subView(await liveSubs(deps, uid));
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
  input: { pack: string; adultAt: number; agreedAt: number },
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
async function openCheckout(deps: CoreDeps, pay: PayDeps, uid: string, pack: Pack, input: { adultAt: number; agreedAt: number }, monthly = false): Promise<{ session: string; url: string; expiresAt: number }> {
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
// 終わっていないサブスク。次の支払いの日を過ぎていたら聞き直す（聞けなければ、写しのまま）。
// fresh = 全部、聞き直す（聞けなければ投げる）
async function liveSubs(deps: CoreDeps, uid: string, fresh = false): Promise<SubscriptionDoc[]> {
  const known = (await deps.store.listSubscriptions(uid)).filter((s) => s.state !== 'ended');
  if (!deps.pay?.gateway) return known;
  const subs: SubscriptionDoc[] = [];
  for (const s of known) {
    if (fresh) subs.push(await refreshSub(deps, s));
    else subs.push(s.nextAt <= deps.now() ? await refreshSub(deps, s).catch(() => s) : s);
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
  input: { plan: string; adultAt: number; agreedAt: number },
): Promise<{ session: string; url: string; expiresAt: number }> {
  if (caller.anonymous) throw refuse('login');
  const user = await signIn(deps, uid);
  const pay = deps.pay;
  if (!isOpen(pay, user.admin)) throw refuse('closed');
  if (!pay.plan || pay.plan.id !== input.plan) throw refuse('pack');
  // 前に開いた支払いページを閉じる（2 つ払えないように）。もう払われていたら、先に足す
  for (const p of await deps.store.listOpenSubs(uid)) {
    if ((await pay.gateway!.closeSession(p.id)) === 'paid') await settle(deps, uid, p.id);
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
async function settle(deps: CoreDeps, uid: string, session: string): Promise<number> {
  const asked = await deps.pay!.gateway!.getSession(session);
  if (asked.uid !== uid) throw refuse('other'); // 念のため: Stripe 側の持ち主も確かめる
  if (asked.paid) {
    const added = await fulfill(deps, session, asked.paidAt ?? deps.now());
    if (asked.subscription) await syncSub(deps, asked.subscription);
    return added;
  }
  if (asked.expired) await deps.store.expirePurchase(session);
  return 0;
}

export async function purchase(deps: CoreDeps, uid: string, session: string): Promise<WirePurchase> {
  await signIn(deps, uid);
  let p = await deps.store.getPurchase(session);
  if (!p || p.uid !== uid) throw refuse('other');
  let added = 0;
  if (p.status === 'open' && deps.pay?.gateway) {
    added = await settle(deps, uid, session);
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

async function handle(deps: CoreDeps, event: PayEvent): Promise<PayOutcome> {
  switch (event.kind) {
    case 'completed':
      if (event.paid) {
        await restore(deps, event.session, event.meta);
        // 払われたのに purchases が無く、作り直せもしない
        if (!(await deps.store.getPurchase(event.session))) return 'orphan';
        await fulfill(deps, event.session, event.paidAt);
        if (event.subscription) await syncSub(deps, event.subscription);
      }
      return 'ok';
    case 'renewed':
      // 請求書 1 枚 = 支払いの記録 1 つ（何度知らせが来ても、足すのは 1 回）
      await deps.store.createPurchase({
        id: event.invoice,
        uid: event.uid,
        pack: `${event.tickets}-${event.price}`,
        tickets: event.tickets,
        price: event.price,
        status: 'open',
        createdAt: event.paidAt,
        expiresAt: addMonthsJst(event.paidAt, 6),
        adultAt: 0,
        agreedAt: 0,
        sub: true,
      });
      await fulfill(deps, event.invoice, event.paidAt);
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
