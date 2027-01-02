/**
 * 支払いの口の本物（Stripe）。中身の決まりは tools/cloud/payment.ts の PaymentGateway。
 * 支払いの方法は、カードだけ（allowed_payment_method_types。Apple Pay・Google Pay もカードの一種として出る）。
 * 売り手は作者（Managed Payments = Stripe が売り手を引き受ける仕組みは使わない。作者の決定、2026-11-25）。
 *   アカウントで Managed Payments が最初からオンだと、カードだけの指定と一緒に使えず、支払いページを作れない。そのため、毎回オフを渡す。
 * サブスク（毎月チケットが届く）は、Stripe の定期払い（Checkout の mode: 'subscription'）。持ち主・枚数・月額は、サブスクの metadata に付ける（付いていないものは、このアプリのものではない）。
 * 鍵が本物の形か（sk_ か制限付きキーの rk_、と whsec_ で始まるか）は stripeKeysUsable で見る（「pending」などの仮の値は、鍵が無いのと同じ扱い）。
 */
import Stripe from 'stripe';
import { BadSignatureError } from '../../tools/cloud/payment.ts';
import type { CheckoutInput, PayEvent, PaymentGateway, SubInfo } from '../../tools/cloud/payment.ts';
import { SESSION_MS } from '../../tools/cloud/payment.ts';

// 秘密の値が本物の形のときだけ true（載せ直しのために入れた仮の値「pending」などは、鍵が無いのと同じ）
// 制限付きキー（rk_）の権限: Checkout Sessions = 書き込み。サブスクも売るなら、Subscriptions = 書き込み・Invoices = 読み取りも（docs/firebase-setup.md の 2-40）
export const stripeKeysUsable = (secretKey: string, webhookSecret: string): boolean => /^(sk|rk)_/.test(secretKey) && webhookSecret.startsWith('whsec_');

// Stripe の支払いページの期限は「作ってから 30 分より先」でなければならない。通信の分だけ余裕を足す
const MIN_SESSION_MS = SESSION_MS + 60_000;

const asInt = (value: unknown): number => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN);
const idOf = (value: string | { id: string } | null | undefined): string | null => (typeof value === 'string' ? value : (value?.id ?? null));

// 支払いページの metadata と代金から、買った中身を読む（支払いの記録が残っていないときの作り直し用）。読めなければ省く
function metaOf(session: Stripe.Checkout.Session): { uid: string; pack: string; tickets: number; price: number; expiresAt: number; createdAt: number; sub?: true } | undefined {
  const m = session.metadata ?? {};
  const meta = { uid: m.uid ?? '', pack: m.pack ?? '', tickets: asInt(m.tickets), price: session.amount_total ?? NaN, expiresAt: asInt(m.expiresAt), createdAt: asInt(m.createdAt), ...(m.sub === '1' ? { sub: true as const } : {}) };
  return meta.uid && meta.pack && Number.isSafeInteger(meta.tickets) && Number.isSafeInteger(meta.price) && Number.isSafeInteger(meta.expiresAt) && Number.isSafeInteger(meta.createdAt) ? meta : undefined;
}

// サブスクの metadata（持ち主・毎月の枚数・月額）。読めなければ、このアプリのものではない
function subMetaOf(metadata: Stripe.Metadata | null | undefined): { uid: string; tickets: number; price: number } | null {
  const meta = { uid: metadata?.uid ?? '', tickets: asInt(metadata?.tickets), price: asInt(metadata?.price) };
  return meta.uid && meta.tickets > 0 && meta.price > 0 ? meta : null;
}
// past_due・unpaid = 毎月の支払いができていない（Stripe が、日をあけて取り直す）
function subStateOf(s: Stripe.Subscription): SubInfo['state'] {
  if (s.status === 'past_due' || s.status === 'unpaid') return 'late';
  if (s.status === 'canceled' || s.status === 'incomplete' || s.status === 'incomplete_expired') return 'ended';
  return s.cancel_at_period_end || s.cancel_at ? 'ending' : 'active';
}
const isMissing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'resource_missing';

// client は、テストで差し替える用
export function createStripeGateway(secretKey: string, webhookSecret: string, client?: Stripe): PaymentGateway {
  const stripe = client ?? new Stripe(secretKey);

  async function getSubscription(id: string): Promise<SubInfo | null> {
    let s: Stripe.Subscription;
    try {
      s = await stripe.subscriptions.retrieve(id);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    const meta = subMetaOf(s.metadata);
    if (!meta) return null;
    const end = Math.max(0, ...s.items.data.map((item) => item.current_period_end));
    return { id: s.id, ...meta, state: subStateOf(s), nextAt: (s.cancel_at ?? end) * 1000 };
  }

  // 返金・取り消しの知らせは payment_intent しか持たないので、支払いの記録の番号を引く。
  // ふつうの支払い = 支払いページ。サブスク = 請求書から（1 回めは、申し込んだ支払いページ。次の月からは、請求書の番号のまま）
  async function sessionOfIntent(intent: string | { id: string } | null | undefined): Promise<string | null> {
    const id = idOf(intent);
    if (!id) return null;
    const found = await stripe.checkout.sessions.list({ payment_intent: id, limit: 1 });
    if (found.data[0]) return found.data[0].id;
    const payments = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: id }, limit: 1, expand: ['data.invoice'] });
    const invoice = payments.data[0]?.invoice as Stripe.Invoice | undefined;
    if (!invoice) return null;
    if (invoice.billing_reason !== 'subscription_create') return invoice.id ?? null;
    const subscription = idOf(invoice.parent?.subscription_details?.subscription);
    if (!subscription) return null;
    return (await stripe.checkout.sessions.list({ subscription, limit: 1 })).data[0]?.id ?? null;
  }

  return {
    async createCheckout(input: CheckoutInput) {
      const { uid, pack, monthly } = input;
      const now = Date.now();
      const session = await stripe.checkout.sessions.create({
        mode: monthly ? 'subscription' : 'payment',
        allowed_payment_method_types: ['card'],
        managed_payments: { enabled: false },
        line_items: [{ quantity: 1, price_data: { currency: 'jpy', unit_amount: pack.price, ...(monthly ? { recurring: { interval: 'month' as const } } : {}), product_data: { name: input.english ? `${pack.tickets} tickets${monthly ? ' a month (subscription)' : ` (for ${pack.tickets} pieces of clothing)`}` : monthly ? `チケット 毎月 ${pack.tickets} 枚（サブスク）` : `チケット ${pack.tickets} 枚（服 ${pack.tickets} 点ぶん）` } } }],
        ...(monthly ? { subscription_data: { metadata: { uid, tickets: String(pack.tickets), price: String(pack.price) } } } : {}),
        client_reference_id: uid,
        metadata: { uid, pack: pack.id, tickets: String(pack.tickets), expiresAt: String(input.purchaseExpiresAt), createdAt: String(now), ...(monthly ? { sub: '1' } : {}) },
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        expires_at: Math.ceil(Math.max(input.sessionExpiresAt, now + MIN_SESSION_MS) / 1000),
        locale: input.english ? 'en' : 'ja',
      });
      if (!session.url) throw new Error('Stripe が支払いページの URL を返しませんでした');
      return { id: session.id, url: session.url };
    },

    async getSession(id) {
      const s = await stripe.checkout.sessions.retrieve(id);
      return { id: s.id, paid: s.payment_status === 'paid', paidAt: null, expired: s.status === 'expired', uid: s.client_reference_id ?? s.metadata?.uid ?? null, subscription: idOf(s.subscription) };
    },

    async closeSession(id) {
      try {
        await stripe.checkout.sessions.expire(id);
        return 'closed';
      } catch (error) {
        // 払い終わった・もう閉じている支払いページは、閉じられない。どちらかを聞く
        const s = await stripe.checkout.sessions.retrieve(id).catch((e: unknown) => {
          if (isMissing(e)) return null;
          throw e;
        });
        if (s?.status === 'open') throw error;
        return s?.status === 'complete' ? 'paid' : 'closed';
      }
    },

    getSubscription,

    async paidRenewals(id) {
      const paid = await stripe.invoices.list({ subscription: id, status: 'paid', limit: 6 });
      return paid.data.flatMap((i) => (i.id && i.billing_reason === 'subscription_cycle' && i.status_transitions.paid_at ? [{ invoice: i.id, price: i.amount_paid, paidAt: i.status_transitions.paid_at * 1000 }] : []));
    },

    async stopSubscription(id, now) {
      // いますぐ止めると、Stripe は、払えていない請求の取り直しもやめる
      if (now) await stripe.subscriptions.cancel(id);
      else await stripe.subscriptions.update(id, { cancel_at_period_end: true });
    },

    async parseEvent(body, signature): Promise<PayEvent> {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
      } catch (error) {
        // 署名の確かめの失敗だけ BadSignatureError にする（このあとの Stripe への問い合わせの失敗は、そのまま投げる）
        throw new BadSignatureError(String(error));
      }
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded': {
          const s = event.data.object;
          const meta = metaOf(s);
          const subscription = idOf(s.subscription);
          return { kind: 'completed', session: s.id, paid: s.payment_status === 'paid', paidAt: event.created * 1000, ...(meta ? { meta } : {}), ...(subscription ? { subscription } : {}) };
        }
        case 'checkout.session.expired':
          return { kind: 'expired', session: event.data.object.id };
        case 'invoice.paid': {
          // サブスクの 2 か月め以降の支払い（1 回めの subscription_create は、checkout.session.completed で足す）
          const invoice = event.data.object;
          const details = invoice.parent?.subscription_details;
          const subscription = idOf(details?.subscription);
          if (invoice.billing_reason !== 'subscription_cycle' || !invoice.id || !subscription) return { kind: 'other' };
          const meta = subMetaOf(details?.metadata) ?? (await getSubscription(subscription));
          if (!meta) return { kind: 'other' };
          return { kind: 'renewed', invoice: invoice.id, subscription, uid: meta.uid, tickets: meta.tickets, price: invoice.amount_paid, paidAt: event.created * 1000 };
        }
        case 'customer.subscription.updated':
        case 'customer.subscription.deleted':
          return { kind: 'subscription', subscription: event.data.object.id };
        case 'charge.refunded': {
          const c = event.data.object;
          const session = await sessionOfIntent(c.payment_intent);
          return session ? { kind: 'refunded', session, amount: c.amount, refunded: c.amount_refunded } : { kind: 'other' };
        }
        case 'charge.dispute.created': {
          const session = await sessionOfIntent(event.data.object.payment_intent);
          return session ? { kind: 'disputed', session } : { kind: 'other' };
        }
        default:
          return { kind: 'other' };
      }
    },
  };
}
