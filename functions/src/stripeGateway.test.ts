// @vitest-environment node
// Stripe とのやり取りの中身を、通信なしで確かめる（Stripe の部品の checkout.sessions だけ、にせものに差し替える）
import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { BadSignatureError } from '../../tools/cloud/payment.ts';
import type { PayEvent } from '../../tools/cloud/payment.ts';
import { createStripeGateway, stripeKeysUsable } from './stripeGateway.ts';

const SECRET = 'whsec_unit';
const stripe = new Stripe('sk_test_unit');
const create = vi.fn();
const list = vi.fn();
const retrieve = vi.fn();
const expire = vi.fn();
const subRetrieve = vi.fn();
const subUpdate = vi.fn();
const subCancel = vi.fn();
const invoicePayments = vi.fn();
const invoices = vi.fn();
Object.assign(stripe.checkout.sessions, { create, list, retrieve, expire });
Object.assign(stripe.subscriptions, { retrieve: subRetrieve, update: subUpdate, cancel: subCancel });
Object.assign(stripe.invoicePayments, { list: invoicePayments });
Object.assign(stripe.invoices, { list: invoices });
const gateway = createStripeGateway('sk_test_unit', SECRET, stripe);

const CREATED = 1_800_000_000;
const send = async (type: string, object: unknown, secret = SECRET): Promise<PayEvent> => {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, created: CREATED, data: { object } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return gateway.parseEvent(Buffer.from(payload), header);
};
const meta = { uid: 'u1', pack: '10-300', tickets: '10', expiresAt: '2000000000000', createdAt: '1799999000000' };
const session = (extra: object = {}) => ({ id: 'cs_1', object: 'checkout.session', payment_status: 'paid', amount_total: 300, metadata: meta, ...extra });

describe('parseEvent', () => {
  it('completed（支払い済み）→ paid と meta。paidAt は知らせの時刻', async () => {
    expect(await send('checkout.session.completed', session())).toEqual({
      kind: 'completed',
      session: 'cs_1',
      paid: true,
      paidAt: CREATED * 1000,
      meta: { uid: 'u1', pack: '10-300', tickets: 10, price: 300, expiresAt: 2000000000000, createdAt: 1799999000000 },
    });
  });
  it('completed でも未払い（コンビニ払いの待ち）→ paid false', async () => {
    expect(await send('checkout.session.completed', session({ payment_status: 'unpaid' }))).toMatchObject({ kind: 'completed', paid: false });
  });
  it('async_payment_succeeded → completed', async () => {
    expect(await send('checkout.session.async_payment_succeeded', session())).toMatchObject({ kind: 'completed', session: 'cs_1', paid: true });
  });
  it('metadata が読めない（数でない・足りない・値段が無い）→ meta を付けない', async () => {
    for (const bad of [{ ...meta, tickets: 'x' }, { ...meta, uid: '' }, { ...meta, expiresAt: '1.5' }, {}]) {
      expect(await send('checkout.session.completed', session({ metadata: bad }))).not.toHaveProperty('meta');
    }
    expect(await send('checkout.session.completed', session({ amount_total: null }))).not.toHaveProperty('meta');
  });
  it('expired → expired', async () => {
    expect(await send('checkout.session.expired', session({ payment_status: 'unpaid' }))).toEqual({ kind: 'expired', session: 'cs_1' });
  });
  it('charge.refunded → payment_intent から session を引いて、代金と返金の累計を渡す', async () => {
    list.mockResolvedValueOnce({ data: [{ id: 'cs_9' }] });
    expect(await send('charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: 'pi_1', amount: 300, amount_refunded: 150 })).toEqual({ kind: 'refunded', session: 'cs_9', amount: 300, refunded: 150 });
    expect(list).toHaveBeenLastCalledWith({ payment_intent: 'pi_1', limit: 1 });
  });
  it('charge.dispute.created → disputed（payment_intent が object でも引ける）。見つからなければ other', async () => {
    list.mockResolvedValueOnce({ data: [{ id: 'cs_9' }] });
    expect(await send('charge.dispute.created', { id: 'dp_1', object: 'dispute', payment_intent: { id: 'pi_2' } })).toEqual({ kind: 'disputed', session: 'cs_9' });
    expect(list).toHaveBeenLastCalledWith({ payment_intent: 'pi_2', limit: 1 });
    list.mockResolvedValueOnce({ data: [] });
    invoicePayments.mockResolvedValueOnce({ data: [] });
    expect(await send('charge.refunded', { id: 'ch_2', object: 'charge', payment_intent: 'pi_3', amount: 300, amount_refunded: 300 })).toEqual({ kind: 'other' });
    expect(await send('charge.dispute.created', { id: 'dp_2', object: 'dispute', payment_intent: null })).toEqual({ kind: 'other' });
  });
  it('そのほかの種類 → other', async () => {
    expect(await send('customer.created', { id: 'cus_1', object: 'customer' })).toEqual({ kind: 'other' });
  });
  it('署名が違う・無い → BadSignatureError。問い合わせの失敗は、そのまま（BadSignatureError ではない）', async () => {
    await expect(send('checkout.session.completed', session(), 'whsec_other')).rejects.toBeInstanceOf(BadSignatureError);
    await expect(gateway.parseEvent(Buffer.from('{}'), '')).rejects.toBeInstanceOf(BadSignatureError);
    list.mockRejectedValueOnce(new Error('network down'));
    const failure = await send('charge.refunded', { id: 'ch_3', object: 'charge', payment_intent: 'pi_4', amount: 300, amount_refunded: 300 }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(BadSignatureError);
  });
});

describe('createCheckout / getSession', () => {
  it('Checkout Session の作り方（円・名前・持ち主・metadata・期限は秒）', async () => {
    create.mockResolvedValueOnce({ id: 'cs_new', url: 'https://checkout.stripe.test/cs_new' });
    const now = Date.now();
    const made = await gateway.createCheckout({
      uid: 'u1',
      pack: { id: '10-300', tickets: 10, price: 300 },
      purchaseExpiresAt: 2000000000000,
      successUrl: 'https://app.test/?pay=done&session={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://app.test/?pay=cancel',
      sessionExpiresAt: now + 30 * 60 * 1000,
    });
    expect(made).toEqual({ id: 'cs_new', url: 'https://checkout.stripe.test/cs_new' });
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: 'payment',
      allowed_payment_method_types: ['card'],
      managed_payments: { enabled: false },
      line_items: [{ quantity: 1, price_data: { currency: 'jpy', unit_amount: 300, product_data: { name: 'チケット 10 枚（服 10 点ぶん）' } } }],
      client_reference_id: 'u1',
      metadata: { uid: 'u1', pack: '10-300', tickets: '10', expiresAt: '2000000000000' },
      success_url: 'https://app.test/?pay=done&session={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://app.test/?pay=cancel',
      locale: 'ja',
    });
    expect(params.allowed_payment_method_types).toEqual(['card']);
    expect(params.managed_payments).toEqual({ enabled: false });
    expect(Number(params.metadata.createdAt)).toBeGreaterThanOrEqual(now);
    // 作ってから 30 分より先（通信の分の余裕を足す）で、秒の単位
    expect(params.expires_at).toBeGreaterThanOrEqual(Math.floor(now / 1000) + 31 * 60);
    expect(Number.isInteger(params.expires_at)).toBe(true);
  });
  it('英語の画面から: 支払いページも品名も英語（サブスクも）', async () => {
    create.mockClear();
    const common = { uid: 'u1', pack: { id: 'p', tickets: 10, price: 300 }, purchaseExpiresAt: 1, successUrl: 'a', cancelUrl: 'b', sessionExpiresAt: Date.now(), english: true };
    create.mockResolvedValue({ id: 'cs_en', url: 'https://x.test' });
    await gateway.createCheckout(common);
    await gateway.createCheckout({ ...common, monthly: true });
    const made = create.mock.calls.map(([p]) => [p.locale, p.line_items[0].price_data.product_data.name]);
    expect(made).toEqual([['en', '10 tickets (for 10 pieces of clothing)'], ['en', '10 tickets a month (subscription)']]);
    create.mockReset();
  });
  it('URL が無い返事は失敗にする', async () => {
    create.mockResolvedValueOnce({ id: 'cs_x', url: null });
    await expect(gateway.createCheckout({ uid: 'u1', pack: { id: '10-300', tickets: 10, price: 300 }, purchaseExpiresAt: 1, successUrl: 'a', cancelUrl: 'b', sessionExpiresAt: Date.now() })).rejects.toThrow();
  });
  it('getSession: paid・expired・持ち主（client_reference_id、無ければ metadata.uid）', async () => {
    retrieve.mockResolvedValueOnce({ id: 'cs_1', payment_status: 'paid', status: 'complete', client_reference_id: 'u1', metadata: {} });
    expect(await gateway.getSession('cs_1')).toEqual({ id: 'cs_1', paid: true, paidAt: null, expired: false, uid: 'u1', subscription: null });
    retrieve.mockResolvedValueOnce({ id: 'cs_2', payment_status: 'unpaid', status: 'expired', client_reference_id: null, metadata: { uid: 'u2' } });
    expect(await gateway.getSession('cs_2')).toEqual({ id: 'cs_2', paid: false, paidAt: null, expired: true, uid: 'u2', subscription: null });
  });
});

// サブスク
const PERIOD_END = 1_802_678_400;
const subMeta = { uid: 'u1', tickets: '25', price: '500' };
const subscription = (extra: object = {}) => ({ id: 'sub_1', object: 'subscription', status: 'active', cancel_at_period_end: false, cancel_at: null, metadata: subMeta, items: { data: [{ current_period_end: PERIOD_END }] }, ...extra });
const invoice = (extra: object = {}) => ({ id: 'in_2', object: 'invoice', billing_reason: 'subscription_cycle', amount_paid: 500, parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1', metadata: subMeta } }, ...extra });
const missing = Object.assign(new Error('No such object'), { code: 'resource_missing' });

describe('サブスク', () => {
  it('支払いページ: 毎月の支払い。サブスクのほうにも、持ち主・枚数・月額を付ける', async () => {
    create.mockClear();
    create.mockResolvedValueOnce({ id: 'cs_sub', url: 'https://checkout.stripe.test/cs_sub' });
    await gateway.createCheckout({ uid: 'u1', pack: { id: '25-500', tickets: 25, price: 500 }, purchaseExpiresAt: 2000000000000, successUrl: 'a', cancelUrl: 'b', sessionExpiresAt: Date.now(), monthly: true });
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: 'subscription',
      allowed_payment_method_types: ['card'],
      managed_payments: { enabled: false },
      line_items: [{ quantity: 1, price_data: { currency: 'jpy', unit_amount: 500, recurring: { interval: 'month' }, product_data: { name: 'チケット 毎月 25 枚（サブスク）' } } }],
      client_reference_id: 'u1',
      metadata: { uid: 'u1', pack: '25-500', tickets: '25', sub: '1' },
      subscription_data: { metadata: subMeta },
    });
  });
  it('申し込みの完了 → meta に sub、サブスクの番号つき。getSession にも番号', async () => {
    const event = await send('checkout.session.completed', session({ amount_total: 500, metadata: { ...meta, pack: '25-500', tickets: '25', sub: '1' }, subscription: 'sub_1' }));
    expect(event).toMatchObject({ kind: 'completed', paid: true, subscription: 'sub_1', meta: { tickets: 25, price: 500, sub: true } });
    retrieve.mockResolvedValueOnce({ id: 'cs_1', payment_status: 'paid', status: 'complete', client_reference_id: 'u1', metadata: {}, subscription: { id: 'sub_1' } });
    expect(await gateway.getSession('cs_1')).toMatchObject({ paid: true, subscription: 'sub_1' });
  });
  it('invoice.paid: 次の月の分（subscription_cycle）だけ renewed。1 回め・手動の請求書・ほかの商品は other', async () => {
    expect(await send('invoice.paid', invoice())).toEqual({ kind: 'renewed', invoice: 'in_2', subscription: 'sub_1', uid: 'u1', tickets: 25, price: 500, paidAt: CREATED * 1000 });
    expect(await send('invoice.paid', invoice({ billing_reason: 'subscription_create' }))).toEqual({ kind: 'other' });
    expect(await send('invoice.paid', invoice({ billing_reason: 'manual', parent: null }))).toEqual({ kind: 'other' });
    subRetrieve.mockResolvedValueOnce(subscription({ metadata: {} }));
    expect(await send('invoice.paid', invoice({ parent: { subscription_details: { subscription: 'sub_x', metadata: {} } } }))).toEqual({ kind: 'other' });
  });
  it('invoice.paid: 請求書に中身が写っていなければ、サブスクに聞く', async () => {
    subRetrieve.mockResolvedValueOnce(subscription());
    expect(await send('invoice.paid', invoice({ parent: { subscription_details: { subscription: { id: 'sub_1' }, metadata: null } } }))).toMatchObject({ kind: 'renewed', subscription: 'sub_1', uid: 'u1', tickets: 25 });
  });
  it('customer.subscription.updated・deleted → subscription（中身は聞き直す）', async () => {
    expect(await send('customer.subscription.updated', subscription())).toEqual({ kind: 'subscription', subscription: 'sub_1' });
    expect(await send('customer.subscription.deleted', subscription())).toEqual({ kind: 'subscription', subscription: 'sub_1' });
  });
  it('返金: 支払いページから引けなければ、請求書から。1 回めは支払いページの番号、次の月からは請求書の番号', async () => {
    const refund = { id: 'ch_9', object: 'charge', payment_intent: 'pi_9', amount: 500, amount_refunded: 500 };
    list.mockResolvedValueOnce({ data: [] });
    invoicePayments.mockResolvedValueOnce({ data: [{ invoice: invoice() }] });
    expect(await send('charge.refunded', refund)).toEqual({ kind: 'refunded', session: 'in_2', amount: 500, refunded: 500 });
    expect(invoicePayments).toHaveBeenLastCalledWith({ payment: { type: 'payment_intent', payment_intent: 'pi_9' }, limit: 1, expand: ['data.invoice'] });
    list.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [{ id: 'cs_sub' }] });
    invoicePayments.mockResolvedValueOnce({ data: [{ invoice: invoice({ id: 'in_1', billing_reason: 'subscription_create' }) }] });
    expect(await send('charge.dispute.created', { id: 'dp_9', object: 'dispute', payment_intent: 'pi_9' })).toEqual({ kind: 'disputed', session: 'cs_sub' });
    expect(list).toHaveBeenLastCalledWith({ subscription: 'sub_1', limit: 1 });
  });
  it('paidRenewals: 払われた請求書のうち、2 か月め以降の分だけ（1 回めは、支払いページで足す）', async () => {
    invoices.mockResolvedValueOnce({
      data: [
        { id: 'in_3', billing_reason: 'subscription_cycle', amount_paid: 500, status_transitions: { paid_at: CREATED + 9 } },
        { id: 'in_x', billing_reason: 'manual', amount_paid: 100, status_transitions: { paid_at: CREATED } },
        { id: 'in_1', billing_reason: 'subscription_create', amount_paid: 500, status_transitions: { paid_at: CREATED } },
      ],
    });
    expect(await gateway.paidRenewals('sub_1')).toEqual([{ invoice: 'in_3', price: 500, paidAt: (CREATED + 9) * 1000 }]);
    expect(invoices).toHaveBeenLastCalledWith({ subscription: 'sub_1', status: 'paid', limit: 6 });
  });
  it('getSubscription: 状態の読み替え。無い・このアプリのものでなければ null', async () => {
    const base = { id: 'sub_1', uid: 'u1', tickets: 25, price: 500, nextAt: PERIOD_END * 1000 };
    const cases: [object, string][] = [
      [{}, 'active'],
      [{ cancel_at_period_end: true }, 'ending'],
      [{ cancel_at: PERIOD_END }, 'ending'],
      [{ status: 'past_due' }, 'late'],
      [{ status: 'unpaid', cancel_at_period_end: true }, 'late'],
      [{ status: 'canceled' }, 'ended'],
      [{ status: 'incomplete' }, 'ended'],
      [{ status: 'incomplete_expired' }, 'ended'],
    ];
    for (const [extra, state] of cases) {
      subRetrieve.mockResolvedValueOnce(subscription(extra));
      expect(await gateway.getSubscription('sub_1')).toEqual({ ...base, state });
    }
    subRetrieve.mockResolvedValueOnce(subscription({ metadata: {} }));
    expect(await gateway.getSubscription('sub_1')).toBeNull();
    subRetrieve.mockRejectedValueOnce(missing);
    expect(await gateway.getSubscription('sub_1')).toBeNull();
    subRetrieve.mockRejectedValueOnce(new Error('network down'));
    await expect(gateway.getSubscription('sub_1')).rejects.toThrow('network down');
  });
  it('stopSubscription: ふつうは次の支払いの日で、now なら、いますぐ', async () => {
    await gateway.stopSubscription('sub_1', false);
    expect(subUpdate).toHaveBeenLastCalledWith('sub_1', { cancel_at_period_end: true });
    expect(subCancel).not.toHaveBeenCalled();
    await gateway.stopSubscription('sub_1', true);
    expect(subCancel).toHaveBeenLastCalledWith('sub_1');
  });
  it('closeSession: 閉じる。もう払われていれば paid、もう閉じている・無いなら closed、分からなければ投げる', async () => {
    expire.mockResolvedValueOnce({ id: 'cs_1', status: 'expired' });
    expect(await gateway.closeSession('cs_1')).toBe('closed');
    expire.mockRejectedValue(new Error('cannot expire'));
    retrieve.mockResolvedValueOnce({ id: 'cs_1', status: 'complete', payment_status: 'paid' });
    expect(await gateway.closeSession('cs_1')).toBe('paid');
    retrieve.mockResolvedValueOnce({ id: 'cs_1', status: 'expired', payment_status: 'unpaid' });
    expect(await gateway.closeSession('cs_1')).toBe('closed');
    retrieve.mockRejectedValueOnce(missing);
    expect(await gateway.closeSession('cs_1')).toBe('closed');
    retrieve.mockResolvedValueOnce({ id: 'cs_1', status: 'open', payment_status: 'unpaid' });
    await expect(gateway.closeSession('cs_1')).rejects.toThrow('cannot expire');
  });
});

describe('stripeKeysUsable', () => {
  it('sk_ と whsec_ で始まる本物の形だけ使える', () => {
    expect(stripeKeysUsable('sk_test_abc', 'whsec_abc')).toBe(true);
    expect(stripeKeysUsable('sk_live_abc', 'whsec_abc')).toBe(true);
  });
  it('制限付きキー（rk_）も使える', () => {
    expect(stripeKeysUsable('rk_test_abc', 'whsec_abc')).toBe(true);
    expect(stripeKeysUsable('rk_live_abc', 'whsec_abc')).toBe(true);
  });
  it('公開可能キー（pk_）は、秘密の鍵ではないので使えない', () => {
    expect(stripeKeysUsable('pk_live_abc', 'whsec_abc')).toBe(false);
  });
  it('仮の値（pending）・空・片方だけでは使えない', () => {
    expect(stripeKeysUsable('pending', 'pending')).toBe(false);
    expect(stripeKeysUsable('sk_test_abc', 'pending')).toBe(false);
    expect(stripeKeysUsable('pending', 'whsec_abc')).toBe(false);
    expect(stripeKeysUsable('', '')).toBe(false);
  });
});
