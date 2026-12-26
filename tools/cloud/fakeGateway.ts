/**
 * 支払いの口のにせもの（テストとエミュレーター用）。作った session を覚え、pay・expire で状態を変えられる。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadSignatureError } from './payment.ts';
import type { PayEvent, PaymentGateway, Renewal, SubInfo } from './payment.ts';
import { addMonthsJst } from './wallet.ts';

export interface FakeSession {
  id: string;
  uid: string;
  tickets: number;
  price: number;
  successUrl: string;
  cancelUrl: string;
  paid: boolean;
  paidAt: number | null;
  expired: boolean;
  monthly: boolean; // サブスクの申し込み
  subscription: string | null; // 払ったあとにできる、サブスクの番号
}
// にせの署名の鍵。署名は、本文の HMAC-SHA256（16 進）をそのまま stripe-signature の値にする（Stripe の `t=…,v1=…` の形は、まねない）
export const FAKE_WEBHOOK_SECRET = 'whsec_test';
const signBody = (body: string) => createHmac('sha256', FAKE_WEBHOOK_SECRET).update(body).digest('hex');

export interface FakeGateway extends PaymentGateway {
  // 知らせの本文（JSON の文字列）に付ける署名
  sign(body: string): string;
  readonly sessions: Map<string, FakeSession>;
  // 払ったことにする。サブスクの申し込みなら、できたサブスクの番号を返す
  pay(id: string, paidAt: number): string | null;
  expire(id: string): void;
  // サブスクの様子を変える・次の月へ進める
  setSub(id: string, state: SubInfo['state']): void;
  renew(id: string): void;
  // 次の月からの請求書が、払われたことにする（知らせは出さない）
  bill(id: string, invoice: string, paidAt: number): void;
}

export function createFakeGateway(): FakeGateway {
  const sessions = new Map<string, FakeSession>();
  const subs = new Map<string, SubInfo>();
  const bills = new Map<string, Renewal[]>();
  let n = 0;
  const must = (id: string): FakeSession => {
    const s = sessions.get(id);
    if (!s) throw new Error(`no such session: ${id}`);
    return s;
  };
  const mustSub = (id: string): SubInfo => {
    const s = subs.get(id);
    if (!s) throw new Error(`no such subscription: ${id}`);
    return s;
  };
  return {
    sessions,
    async createCheckout(input) {
      const id = `cs_fake_${++n}`;
      sessions.set(id, { id, uid: input.uid, tickets: input.pack.tickets, price: input.pack.price, successUrl: input.successUrl, cancelUrl: input.cancelUrl, paid: false, paidAt: null, expired: false, monthly: input.monthly === true, subscription: null });
      return { id, url: `https://pay.test/${id}` };
    },
    async getSession(id) {
      const s = sessions.get(id);
      return s ? { id, paid: s.paid, paidAt: s.paidAt, expired: s.expired, uid: s.uid, subscription: s.subscription } : { id, paid: false, paidAt: null, expired: true, uid: null, subscription: null };
    },
    async closeSession(id) {
      const s = sessions.get(id);
      if (s?.paid) return 'paid';
      if (s) s.expired = true;
      return 'closed';
    },
    async getSubscription(id) {
      const s = subs.get(id);
      return s ? { ...s } : null;
    },
    async stopSubscription(id, now) {
      mustSub(id).state = now ? 'ended' : 'ending';
    },
    async paidRenewals(id) {
      return [...(bills.get(id) ?? [])];
    },
    sign: signBody,
    async parseEvent(body, signature) {
      const want = Buffer.from(signBody(body.toString('utf8')));
      const got = Buffer.from(signature);
      if (want.length !== got.length || !timingSafeEqual(want, got)) throw new BadSignatureError();
      return JSON.parse(body.toString('utf8')) as PayEvent;
    },
    pay(id, paidAt) {
      const s = must(id);
      s.paid = true;
      s.paidAt = paidAt;
      if (!s.monthly) return null;
      s.subscription ??= `sub_fake_${++n}`;
      if (!subs.has(s.subscription)) subs.set(s.subscription, { id: s.subscription, uid: s.uid, tickets: s.tickets, price: s.price, state: 'active', nextAt: addMonthsJst(paidAt, 1) });
      return s.subscription;
    },
    setSub(id, state) {
      mustSub(id).state = state;
    },
    renew(id) {
      const s = mustSub(id);
      s.nextAt = addMonthsJst(s.nextAt, 1);
    },
    bill(id, invoice, paidAt) {
      bills.set(id, [{ invoice, price: mustSub(id).price, paidAt }, ...(bills.get(id) ?? [])]);
    },
    expire(id) {
      must(id).expired = true;
    },
  };
}
