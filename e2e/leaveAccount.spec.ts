/**
 * E2Eテスト: アカウントを消す（v0.110.0）。裏側は、端末の中だけで動く偽物（本物のサーバーの消し方は、tools/cloud/leave.test.ts とエミュレーター）。
 */
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { fakeState, openHome } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: false });
};
const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const openLeave = async (page: Page) => {
  await page.getByTestId('home-account').click();
  await page.getByTestId('account-leave').click({ timeout: 60_000 });
  await expect(page.getByTestId('leave-gone')).toBeVisible({ timeout: 30_000 });
};
const answer = async (page: Page) => {
  const m = /^十(.) かける (.) は/.exec((await page.getByTestId('leave-question').textContent()) ?? '')!;
  await page.getByTestId('leave-answer').fill(String((10 + KANJI.indexOf(m[1])) * KANJI.indexOf(m[2])));
};
const login = async (page: Page, button: string) => {
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId(button)).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId(button).click();
  await expect(page.getByTestId('login-notice')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('login-notice-ok').click();
};
const notice = (page: Page) => page.getByTestId('login-notice');
const tickets = async (page: Page) => (await fakeState(page))?.user.tickets;

test('Google の人: 数を見て、答えて、消す → ゲストの最初の状態。同じ Google で入り直しても空', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openHome(page, { tickets: 5 });
  await login(page, 'account-login-redirect');
  await page.evaluate(() => localStorage.removeItem('dressup_push_off'));
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId('account-leave')).toHaveText('アカウントを消す', { timeout: 30_000 });
  await shot(page, 'leave-account');
  await page.getByTestId('account-leave').click();
  await expect(page.getByTestId('leave-gone')).toContainText('チケット 5 枚');
  await shot(page, 'leave-confirm');
  // 360px でも、横にはみ出さない
  expect(await page.getByTestId('leave-account').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByTestId('leave-cancel').click();
  await expect(page.getByTestId('account-section')).toBeVisible();
  await page.getByTestId('account-leave').click();
  await answer(page);
  await page.getByTestId('leave-yes').click();
  await expect(notice(page)).toContainText('アカウントを消しました', { timeout: 30_000 });
  await page.getByTestId('login-notice-ok').click();
  expect(await tickets(page)).toBe(0);
  await login(page, 'account-login-redirect');
  expect(await tickets(page)).toBe(0);
});

test('Apple の人: Apple の画面へ行き、戻って消える（許可も取り消す）', async ({ page }) => {
  await openHome(page, { tickets: 5, apple: true });
  await login(page, 'account-login-apple');
  await openLeave(page);
  await answer(page);
  await page.getByTestId('leave-yes').click();
  await expect(notice(page)).toHaveText(/^アカウントを消しました\s*OK$/, { timeout: 30_000 });
  expect(page.url()).not.toContain('#');
  expect(await page.evaluate(() => localStorage.getItem('dressup_fake_revoked'))).toBe('fake-code');
  expect(await tickets(page)).toBe(0);
});

for (const [name, option, text] of [
  ['やめた', { loginFail: 'access_denied' }, '何も消していません'],
  ['別の Apple の人だった', { appleOther: true }, 'ちがう Apple でした'],
] as const) {
  test(`Apple の画面で${name}: 何も消えない`, async ({ page }) => {
    await openHome(page, { tickets: 5, apple: true });
    await login(page, 'account-login-apple');
    await page.evaluate((extra) => localStorage.setItem('dressup_fake_options', JSON.stringify({ ...(JSON.parse(localStorage.getItem('dressup_fake_options') ?? '{}') as object), ...extra })), option);
    await page.reload();
    await openLeave(page);
    await answer(page);
    await page.getByTestId('leave-yes').click();
    await expect(notice(page)).toContainText(text, { timeout: 30_000 });
    expect(await tickets(page)).toBe(5);
  });
}

test('ゲスト: 「この端末で作ったものを消す」。規約の道がある。古いサーバーでは、消すボタンを出さない', async ({ page }) => {
  await openHome(page, { tickets: 3 });
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId('account-leave')).toHaveText('この端末で作ったものを消す', { timeout: 60_000 });
  for (const [id, path] of [['privacy', /legal\/privacy\.html$/], ['terms', /legal\/terms\.html$/], ['contact', /legal\/privacy\.html#contact$/]] as const) await expect(page.getByTestId(`account-link-${id}`)).toHaveAttribute('href', path);
  await page.getByTestId('account-leave').click();
  await answer(page);
  await page.getByTestId('leave-yes').click();
  await expect(notice(page)).toContainText('消しました', { timeout: 30_000 });
  await page.evaluate(() => localStorage.setItem('dressup_fake_options', JSON.stringify({ noLeave: true })));
  await page.reload();
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId('account-login-redirect')).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId('account-leave')).toHaveCount(0);
});

for (const used of [true, false]) test(`ほかの端末で消された（${used ? '開いたとき、裏でつながって分かる' : 'アカウントの窓を開いて分かる'}）: 片付けて、知らせて、はじめから`, async ({ page }) => {
  if (used) await page.addInitScript(() => localStorage.setItem('dressup_cloud_used', '1'));
  await openHome(page, { tickets: 3, gone: true });
  if (!used) await page.getByTestId('home-account').click();
  await expect(notice(page)).toContainText('このアカウントは、消してあります', { timeout: 60_000 });
  await page.getByTestId('login-notice-ok').click();
  await page.waitForTimeout(1500);
  await expect(notice(page)).toHaveCount(0);
});

test('「通知を受け取る」は、はじめからチェックが付いている。届かない端末では、わけが出る（v0.110.0）', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('dressup_push_off'));
  await openHome(page, {});
  await page.getByTestId('home-account').click();
  await expect(page.getByTestId('account-push-label')).toHaveText('🔔 通知を受け取る', { timeout: 60_000 });
  await expect(page.getByTestId('account-push')).toBeChecked();
  await expect(page.getByTestId('account-push-message')).toBeVisible(); // テストのブラウザは、通知を断っている
});
