// @vitest-environment node
// サブスク（毎月チケットが届く）。申し込む・届く・やめる。Stripe は、にせの口
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCall } from './api.ts';
import { createFakeGateway } from './fakeGateway.ts';
import type { FakeGateway } from './fakeGateway.ts';
import { MemoryFiles, MemoryStore } from './memoryStore.ts';
import { cancelSub, checkout, handlePayEvent, parsePacks, purchase, shop, shopAck, subscribe } from './payment.ts';
import type { PayDeps, PayEvent } from './payment.ts';
import { CloudError } from './store.ts';
import { signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import { addMonthsJst } from './wallet.ts';

let store: MemoryStore;
let gateway: FakeGateway;
let deps: CoreDeps;
let pay: PayDeps;
let clock: number;

const named = { anonymous: false };
const input = (plan = '25-500') => ({ plan, adultAt: 111, agreedAt: 222 });
const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof CloudError ? `${e.code}:${e.message.split(' ')[0]}` : `other:${String(e)}`;
  }
  return 'no error';
};
const tickets = async (uid = 'u1') => (await signIn(deps, uid)).tickets;
// 申し込んで払う（知らせは、まだ来ていない）
const paid = async (uid = 'u1') => {
  const made = await subscribe(deps, uid, named, input());
  const subscription = gateway.pay(made.session, clock)!;
  return { session: made.session, subscription };
};
const done = (session: string, subscription: string): PayEvent => ({ kind: 'completed', session, paid: true, paidAt: clock, subscription });
// 申し込みが済んだところまで
const joined = async (uid = 'u1') => {
  const made = await paid(uid);
  expect(await handlePayEvent(deps, done(made.session, made.subscription))).toBe('ok');
  return made;
};
const renewed = (subscription: string, invoice: string): PayEvent => ({ kind: 'renewed', invoice, subscription, uid: 'u1', tickets: 25, price: 500, paidAt: clock });

beforeEach(async () => {
  store = new MemoryStore();
  gateway = createFakeGateway();
  clock = Date.UTC(2026, 11, 26, 3, 0, 0);
  pay = { gateway, salesOpen: true, packs: parsePacks('10:300'), plan: parsePacks('25:500')[0], welcomeTickets: 0, returnUrl: 'https://app.test/DressUpGame/', checkoutsPerDay: 10 };
  deps = {
    store,
    files: new MemoryFiles(),
    ai: { text: null, image: null } as never,
    content: {} as never,
    adminCodes: [],
    limits: { perDay: 20, maxAttempts: 1 },
    now: () => clock,
    newId: () => 'id',
    newWord: () => 'word',
    enqueue: async () => {},
    pay,
  };
  await signIn(deps, 'u1');
});

describe('申し込む', () => {
  it('お店に plan が出る。申し込むと、同意の時刻つきの記録（sub）ができ、毎月の支払いページになる', async () => {
    expect(await shop(deps, 'u1')).toMatchObject({ open: true, plan: { id: '25-500', tickets: 25, price: 500 } });
    const made = await subscribe(deps, 'u1', named, input());
    expect(made.expiresAt).toBe(addMonthsJst(clock, 6));
    expect(await store.getPurchase(made.session)).toMatchObject({ uid: 'u1', tickets: 25, price: 500, status: 'open', sub: true, adultAt: 111, agreedAt: 222 });
    expect(gateway.sessions.get(made.session)).toMatchObject({ monthly: true, successUrl: 'https://app.test/DressUpGame/?pay=done&session={CHECKOUT_SESSION_ID}' });
  });
  it('払うと、すぐ 25 枚。お店に、いまのサブスクと次の日が出る。知らせが 2 回来ても、聞き直しても 1 回だけ', async () => {
    const { session, subscription } = await joined();
    expect(await tickets()).toBe(25);
    await handlePayEvent(deps, done(session, subscription));
    expect(await purchase(deps, 'u1', session)).toEqual({ status: 'paid', added: 0, tickets: 25 });
    expect(await tickets()).toBe(25);
    expect((await shop(deps, 'u1')).sub).toEqual({ tickets: 25, price: 500, state: 'active', nextAt: addMonthsJst(clock, 1) });
  });
  it('アプリの聞き直しが先でも、25 枚と、サブスクが付く', async () => {
    const { session, subscription } = await paid();
    expect(await purchase(deps, 'u1', session)).toEqual({ status: 'paid', added: 25, tickets: 25 });
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'active' });
    await handlePayEvent(deps, done(session, subscription));
    expect(await tickets()).toBe(25);
  });
  it('支払いの記録が残っていなくても、支払いページの中身から作り直して足す', async () => {
    const { session, subscription } = await paid();
    store.purchases.delete(session);
    const meta = { uid: 'u1', pack: '25-500', tickets: 25, price: 500, expiresAt: addMonthsJst(clock, 6), createdAt: clock, sub: true as const };
    expect(await handlePayEvent(deps, { ...done(session, subscription), meta } as PayEvent)).toBe('ok');
    expect(await tickets()).toBe(25);
    expect(await store.getPurchase(session)).toMatchObject({ sub: true });
  });
  it('断る: 匿名は login、売っていなければ closed、plan が無い・違えば pack', async () => {
    expect(await refusal(subscribe(deps, 'u1', { anonymous: true }, input()))).toBe('refused:pay:login');
    expect(await refusal(subscribe(deps, 'u1', named, input('1-50')))).toBe('refused:pay:pack');
    pay.salesOpen = false;
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toBe('refused:pay:closed');
    expect((await shop(deps, 'u1')).plan).toBeUndefined();
    pay.salesOpen = true;
    pay.plan = null;
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toBe('refused:pay:pack');
    expect((await shop(deps, 'u1')).plan).toBeUndefined();
  });
  it('パックが空でも、plan があれば売る', async () => {
    pay.packs = [];
    expect(await shop(deps, 'u1')).toMatchObject({ open: true, packs: [], plan: { id: '25-500' } });
    await joined();
    expect(await tickets()).toBe(25);
  });
});

describe('1 人 1 つ', () => {
  it('申し込んでいる人は pay:subscribed。パックは買える。ほかの人は申し込める', async () => {
    await joined();
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toBe('refused:pay:subscribed');
    await checkout(deps, 'u1', named, { pack: '10-300', adultAt: 1, agreedAt: 1 });
    await signIn(deps, 'u2');
    await subscribe(deps, 'u2', named, input());
  });
  it('前に開いた支払いページは、閉じてから新しく作る（2 つ払えない）', async () => {
    const first = await subscribe(deps, 'u1', named, input());
    const second = await subscribe(deps, 'u1', named, input());
    expect(gateway.sessions.get(first.session)!.expired).toBe(true);
    expect((await store.getPurchase(first.session))!.status).toBe('expired');
    expect(gateway.sessions.get(second.session)!.expired).toBe(false);
  });
  it('前のページで、もう払っていたら（知らせがまだ）、足してから断る', async () => {
    await paid();
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toBe('refused:pay:subscribed');
    expect(await tickets()).toBe(25);
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'active' });
  });
});

describe('毎月届く', () => {
  it('次の月の支払いで、もう 25 枚。期限は、払った日から 6 か月。アプリに 1 回だけ伝える', async () => {
    const { session, subscription } = await joined();
    await shopAck(deps, 'u1', session);
    clock = addMonthsJst(clock, 1);
    gateway.renew(subscription);
    expect(await handlePayEvent(deps, renewed(subscription, 'in_2'))).toBe('ok');
    expect(await tickets()).toBe(50);
    const { lots } = await store.getWallet('u1', clock);
    expect(lots.find((l) => l.id === 'in_2')).toMatchObject({ left: 25, boughtAt: clock, expiresAt: addMonthsJst(clock, 6) });
    const view = await shop(deps, 'u1');
    expect(view.announce).toEqual([{ session: 'in_2', tickets: 25 }]);
    expect(view.sub!.nextAt).toBe(addMonthsJst(clock, 1));
    await shopAck(deps, 'u1', 'in_2');
    expect((await shop(deps, 'u1')).announce).toEqual([]);
  });
  it('同じ請求書の知らせが、同時に 3 回来ても、1 回だけ', async () => {
    const { subscription } = await joined();
    await Promise.all([1, 2, 3].map(() => handlePayEvent(deps, renewed(subscription, 'in_2'))));
    expect(await tickets()).toBe(50);
    expect(store.ledger.filter((r) => r.reason === 'buy:in_2')).toHaveLength(1);
  });
  it('値段を変えても、続いている人は、前の枚数のまま届く', async () => {
    const { subscription } = await joined();
    pay.plan = parsePacks('10:900')[0];
    await handlePayEvent(deps, renewed(subscription, 'in_2'));
    expect(await tickets()).toBe(50);
    expect((await shop(deps, 'u1')).sub).toMatchObject({ tickets: 25, price: 500 });
  });
  it('利用者がもういなければ no-user（作者が手当てする）', async () => {
    expect(await handlePayEvent(deps, { ...renewed('sub_x', 'in_9'), uid: 'nobody' } as PayEvent)).toBe('no-user');
  });
  it('2 か月めの分を半額返金 → その分の半分（13 枚）だけ減る', async () => {
    const { subscription } = await joined();
    await handlePayEvent(deps, renewed(subscription, 'in_2'));
    await handlePayEvent(deps, { kind: 'refunded', session: 'in_2', amount: 500, refunded: 250 });
    expect(await tickets()).toBe(37);
  });
});

describe('払ったのに、Stripe に聞けない・知らせが来ない', () => {
  const HOUR = 3600_000;
  it('払った直後に、サブスクの様子を聞けなくても: 25 枚は付く。欄は出る。もう 1 つは申し込めない。聞けるようになれば、やめられる', async () => {
    const { session } = await paid();
    const broken = vi.spyOn(gateway, 'getSubscription').mockRejectedValue(new Error('stripe down'));
    expect(await purchase(deps, 'u1', session)).toEqual({ status: 'paid', added: 25, tickets: 25 });
    expect((await shop(deps, 'u1')).sub).toEqual({ tickets: 25, price: 500, state: 'active', nextAt: addMonthsJst(clock, 1) });
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toContain('stripe down');
    expect(gateway.sessions.size).toBe(1);
    // 止められていないのに、止まったように見せない
    expect(await refusal(cancelSub(deps, 'u1'))).toContain('stripe down');
    broken.mockRestore();
    expect(await cancelSub(deps, 'u1')).toMatchObject({ state: 'ending' });
  });
  it('知らせの途中で聞けなかったら: 25 枚と欄は付けて、失敗を返す（送り直してもらう）。前に確かめた写しは、上書きしない', async () => {
    const { session, subscription } = await paid();
    const broken = vi.spyOn(gateway, 'getSubscription').mockRejectedValue(new Error('stripe down'));
    await expect(handlePayEvent(deps, done(session, subscription))).rejects.toThrow('stripe down');
    expect(await tickets()).toBe(25);
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'active' });
    broken.mockRestore();
    expect(await handlePayEvent(deps, done(session, subscription))).toBe('ok');
    expect(await tickets()).toBe(25);
    await cancelSub(deps, 'u1');
    vi.spyOn(gateway, 'getSubscription').mockRejectedValue(new Error('stripe down'));
    await expect(handlePayEvent(deps, done(session, subscription))).rejects.toThrow('stripe down');
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'ending' });
  });
  it('2 か月めの知らせ（invoice.paid）が来なくても、払われていれば、アプリを開いたときに足す。あとから知らせが来ても、2 回は足さない', async () => {
    const { session, subscription } = await joined();
    await shopAck(deps, 'u1', session);
    // 次の月に入った直後: Stripe は、まだ請求していない（1 時間ほどあと）
    clock = addMonthsJst(clock, 1);
    gateway.renew(subscription);
    expect((await shop(deps, 'u1')).announce).toEqual([]);
    expect(await tickets()).toBe(25);
    gateway.bill(subscription, 'in_2', clock + HOUR);
    clock += 25 * HOUR;
    expect((await shop(deps, 'u1')).announce).toEqual([{ session: 'in_2', tickets: 25 }]);
    expect(await tickets()).toBe(50);
    await handlePayEvent(deps, renewed(subscription, 'in_2'));
    clock += 25 * HOUR;
    await shop(deps, 'u1');
    expect(await tickets()).toBe(50);
  });
  it('請求書を聞けなくても（権限が無いなど）、お店は開き、やめられる。1 日に 1 回しか聞かない', async () => {
    await joined();
    const ask = vi.spyOn(gateway, 'paidRenewals').mockRejectedValue(new Error('no permission'));
    await shop(deps, 'u1');
    expect(ask).not.toHaveBeenCalled();
    clock += 25 * HOUR;
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'active' });
    await shop(deps, 'u1');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(await cancelSub(deps, 'u1')).toMatchObject({ state: 'ending' });
  });
});

describe('やめる・払えない', () => {
  it('やめる → 次の支払いの日で終わる（ending）。届いた分は残る。終わったら、欄が消えて、また申し込める', async () => {
    const { subscription } = await joined();
    const end = addMonthsJst(clock, 1);
    expect(await cancelSub(deps, 'u1')).toEqual({ tickets: 25, price: 500, state: 'ending', nextAt: end });
    expect(await tickets()).toBe(25);
    expect(await refusal(subscribe(deps, 'u1', named, input()))).toBe('refused:pay:subscribed');
    gateway.setSub(subscription, 'ended');
    await handlePayEvent(deps, { kind: 'subscription', subscription });
    expect((await shop(deps, 'u1')).sub).toBeUndefined();
    expect(await tickets()).toBe(25);
    await subscribe(deps, 'u1', named, input());
  });
  it('終わったという知らせが来なくても、日が過ぎたら、聞き直して分かる', async () => {
    const { subscription } = await joined();
    await cancelSub(deps, 'u1');
    gateway.setSub(subscription, 'ended');
    clock = addMonthsJst(clock, 1) + 1000;
    expect((await shop(deps, 'u1')).sub).toBeUndefined();
  });
  it('支払いができていない（late）ときの「やめる」は、その場で終わる', async () => {
    const { subscription } = await joined();
    gateway.setSub(subscription, 'late');
    await handlePayEvent(deps, { kind: 'subscription', subscription });
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'late' });
    expect(await cancelSub(deps, 'u1')).toBeNull();
    expect((await gateway.getSubscription(subscription))!.state).toBe('ended');
  });
  it('申し込んでいない人・2 回め の「やめる」は、何も起きない', async () => {
    expect(await cancelSub(deps, 'u1')).toBeNull();
    await joined();
    await cancelSub(deps, 'u1');
    expect(await cancelSub(deps, 'u1')).toMatchObject({ state: 'ending' });
  });
  it('売るのを止めても、plan を消しても、申し込んでいる人には欄が出て、やめられる', async () => {
    await joined();
    pay.salesOpen = false;
    pay.plan = null;
    expect(await shop(deps, 'u1')).toMatchObject({ open: false, sub: { state: 'active' } });
    expect(await cancelSub(deps, 'u1')).toMatchObject({ state: 'ending' });
  });
  it('知らせの順が入れ替わっても（サブスクの知らせが、申し込みの完了より先）、Stripe の状態と同じになる', async () => {
    const { session, subscription } = await paid();
    await handlePayEvent(deps, { kind: 'subscription', subscription });
    await cancelSub(deps, 'u1');
    await handlePayEvent(deps, done(session, subscription));
    expect((await shop(deps, 'u1')).sub).toMatchObject({ state: 'ending' });
    expect(await tickets()).toBe(25);
  });
  it('知らない定期払いの知らせは、何もしない', async () => {
    expect(await handlePayEvent(deps, { kind: 'subscription', subscription: 'sub_other' })).toBe('ok');
    expect(store.subscriptions.size).toBe(0);
  });
});

describe('アプリからの呼び出し', () => {
  it('subscribe・subCancel が通る', async () => {
    const made = (await handleCall(deps, 'u1', { op: 'subscribe', plan: '25-500', adultAt: 1, agreedAt: 2 }, named)) as { session: string; url: string };
    expect(made.url).toContain(made.session);
    const subscription = gateway.pay(made.session, clock)!;
    await handlePayEvent(deps, done(made.session, subscription));
    expect(await handleCall(deps, 'u1', { op: 'subCancel' }, named)).toMatchObject({ sub: { state: 'ending' }, user: { tickets: 25 } });
  });
});
