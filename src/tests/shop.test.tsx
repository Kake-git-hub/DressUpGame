/**
 * チケットを買う画面（パック → 最終確認）と、「チケット」の画面・「つくる」の支払いまわり（偽物の裏側）
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStudio } from '../appStudio/AppStudio';
import { pendingSession } from '../appStudio/payReturn';
import { Shop } from '../appStudio/Shop';
import { Tickets } from '../appStudio/Tickets';
import { BackendError } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { addMonthsJst, formatJstDate } from '../cloud/expiry';
import { createSession } from '../cloud/session';
import type { DollData } from '../types';

const packs = [
  { id: '10-300', tickets: 10, price: 300 },
  { id: '30-800', tickets: 30, price: 800 },
];
const doll = { id: 'girl', name: 'おんなのこ', bodyImageUrl: 'g.webp', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1, h: 1 } } as DollData;
const library = { all: async () => [], put: async () => undefined, remove: async () => undefined };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Shop（パック → 最終確認）', () => {
  const fake = () => createFakeBackend({ planMs: 0 });

  it('パックを並べ、選ぶと最終確認が出る。同意の印が無いと「支払いへ進む」は押せない', () => {
    render(<Shop backend={fake()} packs={packs} adultAt={1} onClose={() => undefined} go={() => undefined} />);
    expect(screen.getByTestId('shop-pack-10-300').textContent).toContain('300 円');
    fireEvent.click(screen.getByTestId('shop-pack-10-300'));
    const confirm = screen.getByTestId('shop-confirm').textContent ?? '';
    expect(confirm).toContain('税込 300 円');
    expect(confirm).toContain('チケット 10 枚');
    expect(confirm).toContain('返品・返金はできません');
    // チケットが戻るのは、服ができあがらなかったときだけ（思っていたものとちがうのは、失敗ではない）
    expect(confirm).toContain('服が できあがらなかった（「つくれなかったよ」と出た）ときだけ');
    expect(confirm).toContain('思っていたものと ちがっても、チケットは 戻りません');
    expect(screen.getByTestId('shop-until').textContent).toContain(`${formatJstDate(addMonthsJst(Date.now(), 6))}まで`);
    expect(['tokushoho', 'terms', 'privacy'].map((id) => screen.getByTestId(`shop-link-${id}`).getAttribute('href'))).toEqual(['/legal/tokushoho.html', '/legal/terms.html', '/legal/privacy.html']);
    for (const id of ['tokushoho', 'terms', 'privacy']) expect(screen.getByTestId(`shop-link-${id}`).getAttribute('target')).toBe('_blank');
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('shop-agree'));
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(false);
  });

  it('支払いへ進むと、番号を覚えて、支払いのページへ移る', async () => {
    const go = vi.fn();
    render(<Shop backend={fake()} packs={packs} adultAt={1} onClose={() => undefined} go={go} />);
    fireEvent.click(screen.getByTestId('shop-pack-30-800'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(go.mock.calls[0][0]).toContain('pay=fake');
    expect(pendingSession()).toMatch(/^fake-pay-/);
  });

  it('ログインが要るときは、案内を出して、ログインの欄へ案内する', async () => {
    const onLogin = vi.fn();
    const go = vi.fn();
    render(<Shop backend={createFakeBackend({ planMs: 0, anonymous: true })} packs={packs} adultAt={1} onClose={() => undefined} onLogin={onLogin} go={go} />);
    fireEvent.click(screen.getByTestId('shop-pack-10-300'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(screen.getByTestId('shop-message').textContent).toContain('Google で ログインすると かえます'));
    expect(go).not.toHaveBeenCalled();
    expect(pendingSession()).toBeNull();
    fireEvent.click(screen.getByTestId('shop-login'));
    expect(onLogin).toHaveBeenCalled();
  });

  it('支払いのページから「もどる」でページが戻されたら（pageshow persisted）、押し直せる', async () => {
    render(<Shop backend={fake()} packs={packs} adultAt={1} onClose={() => undefined} go={() => undefined} />);
    fireEvent.click(screen.getByTestId('shop-pack-10-300'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByTestId('shop-pay').textContent).toContain('ひらいています');
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    });
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('shop-pay').textContent).toContain('支払いへ進む');
  });

  it('つながらなかったときは、押し直せる', async () => {
    const backend = fake();
    backend.checkout = async () => {
      throw new BackendError('offline', 'x');
    };
    render(<Shop backend={backend} packs={packs} adultAt={1} onClose={() => undefined} go={() => undefined} />);
    fireEvent.click(screen.getByTestId('shop-pack-10-300'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(screen.getByTestId('shop-message')).toBeTruthy());
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Shop（枚数ちがいのセットと、サブスク）', () => {
  const plan = { id: '25-500', tickets: 25, price: 500 };
  it('セットは、1 枚あたりの値段つき。サブスクを売っていなければ、その欄は無い', () => {
    const four = [
      { id: '5-180', tickets: 5, price: 180 },
      { id: '10-300', tickets: 10, price: 300 },
      { id: '30-800', tickets: 30, price: 800 },
      { id: '60-1500', tickets: 60, price: 1500 },
    ];
    render(<Shop backend={createFakeBackend({ planMs: 0 })} packs={four} adultAt={1} onClose={() => undefined} go={() => undefined} />);
    expect(four.map((p) => screen.getByTestId(`shop-pack-${p.id}`).textContent)).toEqual(['5 枚180 円1 枚 36 円', '10 枚300 円1 枚 30 円', '30 枚800 円1 枚 27 円', '60 枚1,500 円1 枚 25 円']);
    expect(screen.queryByTestId('shop-plan')).toBeNull();
  });

  it('サブスクを選ぶと、確認に、毎月の代金・自動で続くこと・やめ方が出る。同意まで進めない。進むと subscribe で、番号を覚えて移る', async () => {
    const backend = createFakeBackend({ planMs: 0 });
    const subscribe = vi.spyOn(backend, 'subscribe');
    const checkout = vi.spyOn(backend, 'checkout');
    const go = vi.fn();
    render(<Shop backend={backend} packs={packs} plan={plan} adultAt={7} onClose={() => undefined} go={go} />);
    expect(screen.getByTestId('shop-plan').textContent).toBe('毎月 25 枚月 500 円1 枚 20 円');
    fireEvent.click(screen.getByTestId('shop-plan'));
    const confirm = screen.getByTestId('shop-confirm').textContent ?? '';
    for (const text of ['毎月 チケット 25 枚', '税込 月 500 円', '1 年 つづけると 6,000 円', '毎月 同じ日ごろ', '数日 早まる', '自動で つづきます', '「サブスクをやめる」', '日割りの 返金は ありません', '返品・返金はできません']) expect(confirm).toContain(text);
    expect(screen.getByTestId('shop-until').textContent).toContain(`${formatJstDate(addMonthsJst(Date.now(), 6))}まで`);
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(subscribe).toHaveBeenCalledWith('25-500', 7, expect.any(Number));
    expect(checkout).not.toHaveBeenCalled();
    expect(pendingSession()).toMatch(/^fake-pay-/);
  });

  it('サブスクの確認から「もどる」で、パックを選び直すと、ふつうの支払いになる', async () => {
    const backend = createFakeBackend({ planMs: 0 });
    const subscribe = vi.spyOn(backend, 'subscribe');
    const go = vi.fn();
    render(<Shop backend={backend} packs={packs} plan={plan} adultAt={1} onClose={() => undefined} go={go} />);
    fireEvent.click(screen.getByTestId('shop-plan'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-back'));
    fireEvent.click(screen.getByTestId('shop-pack-10-300'));
    expect(screen.getByTestId('shop-confirm').textContent).not.toContain('自動で つづきます');
    expect((screen.getByTestId('shop-pay') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('もう申し込んでいると断られたら、そう出す', async () => {
    render(<Shop backend={createFakeBackend({ planMs: 0, sub: 'active' })} packs={packs} plan={plan} adultAt={1} onClose={() => undefined} go={() => undefined} />);
    fireEvent.click(screen.getByTestId('shop-plan'));
    fireEvent.click(screen.getByTestId('shop-agree'));
    fireEvent.click(screen.getByTestId('shop-pay'));
    await waitFor(() => expect(screen.getByTestId('shop-message').textContent).toContain('もう サブスクに もうしこんでいます'));
  });
});

type PayReturnProp = Parameters<typeof Tickets>[0]['payReturn'];
const onLogin = vi.fn(); // ログインの案内から、ホームのアカウントの窓へ
const ticketsEl = (session: ReturnType<typeof createSession>, payReturn: PayReturnProp = null, copy?: (text: string) => Promise<boolean>) => <Tickets session={session} onClose={() => undefined} onLogin={onLogin} payReturn={payReturn} copy={copy} />;
const studioEl = (session: ReturnType<typeof createSession>) => <AppStudio session={session} dolls={[doll]} categoriesByDoll={{ girl: [] }} initialDollId="girl" onClose={() => undefined} />;

// 「チケット」の画面を開く（起動のときのログインは、開くより前に済んでいる）
async function open(options: Parameters<typeof createFakeBackend>[0] = {}, payReturn: PayReturnProp = null, copy?: (text: string) => Promise<boolean>) {
  const backend = createFakeBackend({ planMs: 0, ...options });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  await act(async () => {
    await session.connect();
    render(ticketsEl(session, payReturn, copy));
  });
  return { backend, session };
}
async function openStudio(options: Parameters<typeof createFakeBackend>[0] = {}) {
  const backend = createFakeBackend({ planMs: 0, ...options });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  await act(async () => {
    await session.connect();
    render(studioEl(session));
  });
  return { backend, session };
}

describe('「チケット」の画面', () => {
  it('残りの枚数と、売っているときは「チケットを買う」が出る', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
    expect(screen.getByTestId('tickets-count').textContent).toBe('のこり 5 まい');
    expect(screen.getByTestId('tickets-buy').textContent).toBe('チケットを買う');
  });

  it('ログインしていなければ、押してすぐ案内が出る（保護者の確認の前）。ログインしていれば、確認 → パックを選ぶ', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
    fireEvent.click(screen.getByTestId('tickets-buy'));
    await waitFor(() => expect(screen.getByTestId('shop-login-message').textContent).toContain('Google で ログインすると かえます'));
    expect(screen.queryByTestId('adult-gate')).toBeNull();
    // ログイン・ログアウトの欄は、この画面には無い。「ログインへ」は、ホームのアカウントの窓へ案内する
    expect(screen.queryByTestId('account-section')).toBeNull();
    onLogin.mockClear();
    fireEvent.click(screen.getByTestId('shop-login-go'));
    expect(screen.queryByTestId('shop-login-guide')).toBeNull();
    expect(onLogin).toHaveBeenCalledTimes(1);
    cleanup();
    localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true }));
    await open();
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
    fireEvent.click(screen.getByTestId('tickets-buy'));
    await waitFor(() => expect(screen.getByTestId('adult-gate')).toBeTruthy());
  });

  it('売っていないときは、買うボタンを出さず、「買えません」と出す。管理者には、買うボタンが出る', async () => {
    await open({ shop: { open: false } });
    await waitFor(() => expect(screen.getByTestId('tickets-closed')).toBeTruthy());
    expect(screen.queryByTestId('tickets-buy')).toBeNull();
    cleanup();
    localStorage.clear();
    await open({ shop: { open: false }, admin: true });
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
  });

  it('買った分の期限が、残りの下に、ぜんぶ出る', async () => {
    await open({ tickets: 2, fakeLots: [{ count: 10, daysLeft: 100 }, { count: 30, daysLeft: 150 }] });
    await waitFor(() => expect(screen.getByTestId('tickets-lots').textContent).toContain('うち 10 まいは'));
    expect(screen.getByTestId('tickets-lots').textContent).toContain('うち 30 まいは');
    expect(screen.getByTestId('tickets-count').textContent).toBe('のこり 42 まい');
  });

  it('利用者コードが出て、「コピー」でコピーできる。コードの文字は、選べる', async () => {
    const copy = vi.fn(async () => true);
    const { session } = await open({}, null, copy);
    await waitFor(() => expect(screen.getByTestId('tickets-user-code')).toBeTruthy());
    const code = session.getState().user!.userCode;
    expect(screen.getByTestId('tickets-user-code').textContent).toBe(code);
    expect(screen.getByTestId('tickets-user-code').className).toContain('tickets-code-text');
    expect(screen.queryByTestId('tickets-code-status')).toBeNull();
    fireEvent.click(screen.getByTestId('tickets-code-copy'));
    await waitFor(() => expect(screen.getByTestId('tickets-code-status').textContent).toBe('コピーしたよ'));
    expect(copy).toHaveBeenCalledWith(code);
  });

  it('コピーできなかったときは、長押しの案内', async () => {
    await open({}, null, async () => false);
    await waitFor(() => expect(screen.getByTestId('tickets-user-code')).toBeTruthy());
    fireEvent.click(screen.getByTestId('tickets-code-copy'));
    await waitFor(() => expect(screen.getByTestId('tickets-code-status').textContent).toContain('コピーできなかったよ'));
  });

  it('管理者でなければ、チケットを配る欄・ぶんせきは出ない。管理者なら出て、自分のコードに配れる（偽物の世界）', async () => {
    await open();
    await waitFor(() => expect(screen.getByTestId('tickets-user-code')).toBeTruthy());
    expect(screen.queryByTestId('gift-section')).toBeNull();
    expect(screen.queryByTestId('stats-open')).toBeNull();
    cleanup();
    localStorage.clear();
    const { session } = await open({ admin: true, tickets: 0 });
    await waitFor(() => expect(screen.getByTestId('gift-section')).toBeTruthy());
    expect(screen.getByTestId('stats-open')).toBeTruthy();
    const code = session.getState().user!.userCode;
    fireEvent.change(screen.getByTestId('gift-code'), { target: { value: code.toLowerCase() } });
    fireEvent.change(screen.getByTestId('gift-count'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('gift-give'));
    await waitFor(() => expect(screen.getByTestId('gift-message').textContent).toContain(`${code} さんに 3 枚 配りました（いま 3 枚）`));
    await waitFor(() => expect(screen.getByTestId('tickets-count').textContent).toBe('のこり 3 まい'));
    fireEvent.change(screen.getByTestId('gift-code'), { target: { value: 'ZZZZZZZZ' } });
    fireEvent.click(screen.getByTestId('gift-give'));
    await waitFor(() => expect(screen.getByTestId('gift-message').textContent).toContain('見つかりません'));
    fireEvent.change(screen.getByTestId('gift-count'), { target: { value: '0' } });
    expect((screen.getByTestId('gift-give') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('stats-open'));
    await waitFor(() => expect(screen.getByTestId('admin-stats')).toBeTruthy());
  });

  it('14 日いないに切れる分は、1 回だけ知らせる（その端末で）', async () => {
    await open({ fakeLots: [{ count: 10, daysLeft: 5 }] });
    await waitFor(() => expect(screen.getByTestId('pay-notice').textContent).toContain('10 枚の チケットが'));
    expect(screen.getByTestId('pay-notice').textContent).toContain('で つかえなくなります');
    cleanup();
    await open({ fakeLots: [{ count: 10, daysLeft: 5 }] });
    await waitFor(() => expect(screen.getByTestId('tickets-lots')).toBeTruthy());
    await act(async () => undefined);
    expect(screen.queryByTestId('pay-notice')).toBeNull();
  });

  it('戻り done: 払い済みなら「ふえました」', async () => {
    const backend = createFakeBackend({ planMs: 0 });
    const made = await backend.checkout('10-300', 1, 1);
    backend.fakePay(made.session, 'paid');
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    render(ticketsEl(session, { kind: 'done', session: made.session }));
    await waitFor(() => expect(screen.getByTestId('pay-return').getAttribute('data-status')).toBe('paid'));
    expect(screen.getByTestId('pay-return').textContent).toContain('チケットが 10 枚 ふえました');
    await waitFor(() => expect(screen.getByTestId('tickets-count').textContent).toBe('のこり 15 まい'));
  });

  it('戻り done: 足されないまま 30 秒たつと「じかんが かかっています」。cancel は「やめました」', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const backend = createFakeBackend({ planMs: 0, payResult: 'slow' });
    const made = await backend.checkout('10-300', 1, 1);
    backend.fakePay(made.session, 'paid');
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    render(ticketsEl(session, { kind: 'done', session: made.session }));
    await waitFor(() => expect(screen.getByTestId('pay-return').getAttribute('data-status')).toBe('checking'));
    expect(screen.getByTestId('pay-return').textContent).toContain('お支払いを たしかめています');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(34_000);
    });
    expect(screen.getByTestId('pay-return').getAttribute('data-status')).toBe('slow');
    expect(screen.getByTestId('pay-return').textContent).toContain('じかんが かかっています');
    cleanup();
    await open({}, { kind: 'cancel' });
    await waitFor(() => expect(screen.getByTestId('pay-return').textContent).toContain('お支払いを やめました'));
  });

  it('戻り done: ほかの人の支払い（pay:other）は、ホーム画面のアプリを開く案内', async () => {
    await open({}, { kind: 'done', session: 'not-mine' });
    await waitFor(() => expect(screen.getByTestId('pay-return').getAttribute('data-status')).toBe('other'));
    expect(screen.getByTestId('pay-return').textContent).toContain('ホーム画面の アプリを ひらくと');
  });

  it('まだ伝えていない足された支払いは、開いたときに 1 回だけ知らせる', async () => {
    const backend = createFakeBackend({ planMs: 0 });
    const made = await backend.checkout('30-800', 1, 1);
    backend.fakePay(made.session, 'paid');
    render(ticketsEl(createSession({ backend, library, onLibraryChanged: () => undefined })));
    await waitFor(() => expect(screen.getByTestId('pay-notice').textContent).toContain('チケットが 30 枚 ふえました'));
    cleanup();
    render(ticketsEl(createSession({ backend, library, onLibraryChanged: () => undefined })));
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
    expect(screen.queryByTestId('pay-notice')).toBeNull();
  });
});

describe('「チケット」の画面のサブスク', () => {
  // 保護者の確認を通って、買う画面まで
  const toShop = async () => {
    await waitFor(() => expect(screen.getByTestId('tickets-buy')).toBeTruthy());
    fireEvent.click(screen.getByTestId('tickets-buy'));
    await waitFor(() => expect(screen.getByTestId('adult-gate')).toBeTruthy());
  };

  it('申し込んで戻ると、「25 枚 ふえました」と、サブスクの欄（次の日）が出る', async () => {
    const backend = createFakeBackend({ planMs: 0 });
    const made = await backend.subscribe('25-500', 1, 1);
    backend.fakePay(made.session, 'paid');
    render(ticketsEl(createSession({ backend, library, onLibraryChanged: () => undefined }), { kind: 'done', session: made.session }));
    await waitFor(() => expect(screen.getByTestId('pay-return').textContent).toContain('チケットが 25 枚 ふえました'));
    await waitFor(() => expect(screen.getByTestId('sub-section').textContent).toContain('まいつき 25 まい（月 500 円）'));
    expect(screen.getByTestId('sub-next').textContent).toContain(formatJstDate(addMonthsJst(Date.now(), 1)));
    await waitFor(() => expect(screen.getByTestId('tickets-count').textContent).toBe('のこり 30 まい'));
    expect(screen.getAllByText(/25 枚 ふえました/)).toHaveLength(1);
  });

  it('やめる: 確かめてから。「つづける」なら何もしない。やめると、終わる日が出て、「やめる」は消える', async () => {
    const { backend } = await open({ sub: 'active' });
    const cancel = vi.spyOn(backend, 'cancelSub');
    await waitFor(() => expect(screen.getByTestId('sub-section')).toBeTruthy());
    fireEvent.click(screen.getByTestId('sub-cancel'));
    expect(screen.getByTestId('sub-confirm').textContent).toContain('から 止まります');
    fireEvent.click(screen.getByTestId('sub-keep'));
    expect(screen.queryByTestId('sub-confirm')).toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('sub-cancel'));
    fireEvent.click(screen.getByTestId('sub-stop'));
    await waitFor(() => expect(screen.getByTestId('sub-next').textContent).toMatch(/日で おわります/));
    expect(screen.queryByTestId('sub-cancel')).toBeNull();
    expect(screen.getByTestId('pay-notice').textContent).toContain('サブスクを やめました');
  });

  it('やめられなかったときは、そう出して、もう一度 押せる', async () => {
    const { backend } = await open({ sub: 'active' });
    await waitFor(() => expect(screen.getByTestId('sub-section')).toBeTruthy());
    vi.spyOn(backend, 'cancelSub').mockRejectedValueOnce(new BackendError('offline', 'x'));
    fireEvent.click(screen.getByTestId('sub-cancel'));
    fireEvent.click(screen.getByTestId('sub-stop'));
    await waitFor(() => expect(screen.getByTestId('sub-error').textContent).toContain('やめられませんでした'));
    fireEvent.click(screen.getByTestId('sub-stop'));
    await waitFor(() => expect(screen.getByTestId('sub-next').textContent).toMatch(/日で おわります/));
  });

  it('支払いができていないとき: わけと、カードの変え方。やめると、その場で終わって、欄が消える', async () => {
    await open({ sub: 'late' });
    await waitFor(() => expect(screen.getByTestId('sub-next').textContent).toContain('お支払いが できませんでした'));
    expect(screen.getByTestId('sub-next').textContent).toContain('カードを かえるときは');
    fireEvent.click(screen.getByTestId('sub-cancel'));
    expect(screen.getByTestId('sub-confirm').textContent).toContain('いますぐ 止まります');
    fireEvent.click(screen.getByTestId('sub-stop'));
    await waitFor(() => expect(screen.queryByTestId('sub-section')).toBeNull());
  });

  it('売るのを止めても、申し込んでいる人には欄が出て、やめられる', async () => {
    await open({ sub: 'active', shop: { open: false } });
    await waitFor(() => expect(screen.getByTestId('sub-section')).toBeTruthy());
    expect(screen.getByTestId('sub-cancel')).toBeTruthy();
    expect(screen.queryByTestId('tickets-buy')).toBeNull();
  });

  it('パックが無くサブスクだけのとき: 申し込む前は買うボタンが出る。申し込んだら、買うボタンも「買えません」も出ない', async () => {
    localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true }));
    await open({ shop: { packs: '' } });
    await toShop();
    cleanup();
    localStorage.clear();
    await open({ sub: 'active', shop: { packs: '' } });
    await waitFor(() => expect(screen.getByTestId('sub-section')).toBeTruthy());
    expect(screen.queryByTestId('tickets-buy')).toBeNull();
    expect(screen.queryByTestId('tickets-closed')).toBeNull();
  });
});

describe('「つくる」の支払いまわり', () => {
  it('チケットの残りは、ただの文（押せない）。買う入口・利用者コードは、ここには無い', async () => {
    await openStudio();
    await waitFor(() => expect(screen.getByTestId('studio-tickets').textContent).toBe('🎫 のこり 5 まい'));
    await act(async () => undefined);
    expect(screen.getByTestId('studio-tickets').tagName).toBe('SPAN');
    expect(screen.queryByTestId('studio-buy')).toBeNull();
    expect(screen.queryByTestId('tickets-buy')).toBeNull();
    expect(screen.queryByTestId('studio-user-code')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-tickets'));
    expect(screen.queryByTestId('shop-login-guide')).toBeNull();
    expect(screen.queryByTestId('adult-gate')).toBeNull();
    expect(screen.queryByTestId('shop')).toBeNull();
  });

  it('買った分の期限が、残りの下に出る（2 つ以上なら、ほか）', async () => {
    await openStudio({ tickets: 2, fakeLots: [{ count: 10, daysLeft: 100 }, { count: 30, daysLeft: 150 }] });
    await waitFor(() => expect(screen.getByTestId('studio-lot').textContent).toContain('うち 10 まいは'));
    expect(screen.getByTestId('studio-tickets').textContent).toContain('のこり 42 まい');
    expect(screen.queryByTestId('studio-lots-list')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-lots-more'));
    expect(screen.getByTestId('studio-lots-list').textContent).toContain('うち 30 まいは');
  });

  it('ようこそは、「つくる」を開く前のログインで届いていても、1 回だけ出る', async () => {
    await openStudio({ welcome: 3 });
    await waitFor(() => expect(screen.getByTestId('pay-notice').textContent).toContain('ようこそ！ チケットを 3 まい プレゼント'));
    expect(screen.getAllByTestId('pay-notice')).toHaveLength(1);
  });
});
