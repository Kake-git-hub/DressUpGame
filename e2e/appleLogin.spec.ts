/**
 * E2Eテスト: Apple でも ログイン（v0.109.0）。裏側は、端末の中だけで動く偽物。設定が済んだことにする（apple: true）。
 * 本物の Apple の画面は通らない（Apple の戻り先に localhost は使えない）。設定がまだのときは account.spec.ts（Google だけが出る）。
 */
import { test, expect, type Page } from '@playwright/test';
import { dismissReveal, fakeState, openHome, openStudio, order } from './helpers';

const openAccount = async (page: Page) => {
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId('account-section')).toBeVisible({ timeout: 60_000 });
};
// 押す → にせの画面へ移って戻る → ホームの知らせ
const go = async (page: Page, button: string, text: string) => {
  await openAccount(page);
  await expect(page.getByTestId(button)).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId(button).click();
  await expect(page.getByTestId('login-notice')).toContainText(text, { timeout: 30_000 });
  expect(page.url()).not.toContain('#');
  await page.getByTestId('login-notice-ok').click();
  await expect(page.getByTestId('login-notice')).toHaveCount(0);
};
const logout = async (page: Page) => {
  await openAccount(page);
  await page.getByTestId('account-logout').click();
  await page.getByTestId('account-logout-yes').click();
  await expect(page.getByTestId('account-dialog')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 30_000 });
};
const makeOne = async (page: Page, theme: string) => {
  await openStudio(page);
  await order(page, { label: 'トップス' }, theme);
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
};
const expectTickets = (page: Page, count: number) => expect.poll(async () => (await fakeState(page))?.user.tickets, { timeout: 15_000 }).toBe(count);

test('Apple で結び付ける → 出る → 入り直す: チケットが戻る。名前とメールは出ない。まちがえて Google で入ると空で、戻り方が出る', async ({ page }) => {
  await openHome(page, { tickets: 5, apple: true });
  await go(page, 'account-login-apple', 'Apple のアカウントでログインしました');
  await expect(page.getByTestId('account-badge')).toHaveText('👤 ログイン中');
  await openAccount(page);
  await expect(page.getByTestId('account-section')).toContainText('ログイン中の Apple アカウント');
  await expect(page.getByTestId('account-address')).toHaveCount(0);
  await page.getByTestId('account-close').click();
  await expectTickets(page, 5);

  await logout(page);
  await expectTickets(page, 0);
  await go(page, 'account-login-redirect', 'まえの ふくが ない ときは、ログアウトして、まえと おなじ ほうで ログインしてね');
  await expectTickets(page, 0);
  await logout(page);
  await go(page, 'account-login-apple', 'Apple のアカウントでログインしました');
  await expectTickets(page, 5);
});

test('つなぐ: Google の人が Apple もつなぐ → 出て、Apple で入っても、同じチケット。つなぐ のボタンは消える', async ({ page }) => {
  await openHome(page, { tickets: 5, apple: true });
  await go(page, 'account-login-redirect', 'Google のアカウントでログインしました');
  await go(page, 'account-add-apple', 'Apple でも ログインできるように なりました');
  await openAccount(page);
  await expect(page.getByTestId('account-section')).toContainText('ログイン中の Google・Apple アカウント');
  await expect(page.getByTestId('account-add-apple')).toHaveCount(0);
  await expect(page.getByTestId('account-add-google')).toHaveCount(0);
  await page.getByTestId('account-close').click();
  await logout(page);
  await expectTickets(page, 0);
  await go(page, 'account-login-apple', 'Apple のアカウントでログインしました');
  await expectTickets(page, 5);
});

test('つなぐ: もう使われている Apple なら、つながらない。いまのアカウントも、チケットも、そのまま', async ({ page }) => {
  await openHome(page, { tickets: 5, apple: true, appleTaken: true });
  await go(page, 'account-login-redirect', 'Google のアカウントでログインしました');
  await go(page, 'account-add-apple', 'この Apple は、ほかの アカウントで つかっているよ。つなげませんでした');
  await expectTickets(page, 5);
  await openAccount(page);
  await expect(page.getByTestId('account-add-apple')).toBeEnabled();
});

// 証明が返らないとき（stashed: false）は、もう 1 回 Apple の画面を通る
for (const stashed of [true, false]) {
  test(`2 台めで合わさる（Apple。断りと一緒に証明が${stashed ? '返る' : '返らない'}）: チケット 5 と 3 → 8 枚・服 1 点`, async ({ page }) => {
    await openHome(page, { tickets: 5, apple: true, stashed });
    await go(page, 'account-login-apple', 'Apple のアカウントでログインしました');
    await logout(page);
    // 別の匿名の利用者（チケット 4）。1 点作って 3 枚
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('dressup_fake_backend')!) as { user: { tickets: number } };
      state.user.tickets = 4;
      localStorage.setItem('dressup_fake_backend', JSON.stringify(state));
    });
    await page.reload();
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await makeOne(page, 'ほし');
    await go(page, 'account-login-apple', 'Apple のアカウントでログインしました。この端末のチケットと服を、アカウントに合わせました');
    await expectTickets(page, 8);
    expect((await fakeState(page))!.items).toHaveLength(1);
  });
}

test('Apple の画面で やめた: 「ログインを やめました」。ログイン前のまま', async ({ page }) => {
  await openHome(page, { tickets: 5, apple: true, loginFail: 'access_denied' });
  await go(page, 'account-login-apple', 'ログインを やめました');
  await openAccount(page);
  await expect(page.getByTestId('account-login-apple')).toBeVisible();
  await expect(page.getByTestId('account-email')).toHaveCount(0);
  await expectTickets(page, 5);
});
