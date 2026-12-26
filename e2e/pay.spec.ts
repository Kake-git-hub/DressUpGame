/**
 * E2Eテスト: チケットを買う（裏側は、端末の中だけで動く偽物。にせの支払いページ）
 *
 * ホームの「チケット」→ チケットを買う → 保護者の確認 → パック → 最終確認（同意の印）→ にせの支払いページ → 戻って「ふえました」。
 * 本物の Stripe には行かない。
 */
import { test, expect, type Page } from '@playwright/test';
import { fakeState, openHome, openStudio, openTickets } from './helpers';

const KANJI: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 保護者の確認（漢数字の掛け算）を解く: 「十七 かける 三 は？」
async function passGate(page: Page) {
  const text = (await page.getByTestId('adult-question').textContent()) ?? '';
  const m = /十(.?) かける (.) は/.exec(text)!;
  const a = 10 + (m[1] ? KANJI[m[1]] : 0);
  await page.getByTestId('adult-answer').fill(String(a * KANJI[m[2]]));
  await page.getByTestId('adult-18').check();
  await page.getByTestId('adult-open').click();
}
const tickets = (page: Page) => page.getByTestId('tickets-count');
const buy = (page: Page) => page.getByTestId('tickets-buy');
// 「チケットを買う」を押す → 保護者の確認 → パック → 同意（支払いへ進む の前まで）
async function toConfirm(page: Page, pack = '10-300') {
  await buy(page).click();
  await passGate(page);
  await page.getByTestId(`shop-pack-${pack}`).click();
  await expect(page.getByTestId('shop-confirm')).toContainText('税込 300 円');
  await page.getByTestId('shop-agree').check();
}
// Google でログインしている端末にする（偽物の既定は、ログインしていない端末）
const loggedIn = (page: Page) =>
  page.addInitScript(() => {
    if (!localStorage.getItem('dressup_fake_account')) localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true }));
  });

test('売っていないときは、「チケットを買う」のボタンは無く、「買えません」と出る', async ({ page }) => {
  await openHome(page, { shop: { open: false } });
  await openTickets(page);
  await expect(tickets(page)).toHaveText('のこり 5 まい');
  await expect(page.getByTestId('tickets-closed')).toBeVisible();
  await expect(buy(page)).toHaveCount(0);
});

test('売っているときは、ホームの「チケット」の画面に、残りと「チケットを買う」が出る', async ({ page }) => {
  await openHome(page);
  await openTickets(page);
  await expect(tickets(page)).toHaveText('のこり 5 まい');
  await expect(buy(page)).toBeVisible();
  // ホームのボタンは、うしろに無い（ひとつの画面）。閉じると、ホーム
  await expect(page.getByTestId('home-screen')).toHaveCount(0);
  await page.getByTestId('tickets-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('売っていなくても、管理者には、買う入口が出る', async ({ page }) => {
  await openHome(page, { shop: { open: false }, admin: true });
  await openTickets(page);
  // 管理者にも、試しに買った結果（枚数）が見える
  await expect(tickets(page)).toHaveText('のこり 5 まい');
  await expect(page.getByTestId('tickets-screen')).toContainText('管理者（制限なし）');
  await expect(buy(page)).toBeVisible();
});

test('「つくる」のチケットの残りは、ただの文。押しても、買う画面へは移らない。利用者コードも無い', async ({ page }) => {
  await openHome(page);
  await openStudio(page);
  const left = page.getByTestId('studio-tickets');
  await expect(left).toHaveText('🎫 のこり 5 まい');
  await page.waitForTimeout(1000);
  expect(await left.evaluate((el) => el.tagName)).toBe('SPAN');
  await left.click();
  await expect(page.getByTestId('shop-login-guide')).toHaveCount(0);
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  await expect(page.getByTestId('shop')).toHaveCount(0);
  await expect(page.getByTestId('studio-user-code')).toHaveCount(0);
});

test('利用者コード: 「コピー」でクリップボードに入る。文字は、選べる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openHome(page);
  await openTickets(page);
  const code = page.getByTestId('tickets-user-code');
  await expect(code).toHaveText(/^[A-Z0-9]{8}$/);
  expect(await code.evaluate((el) => getComputedStyle(el).userSelect)).toBe('all');
  await page.getByTestId('tickets-code-copy').click();
  await expect(page.getByTestId('tickets-code-status')).toHaveText('コピーしたよ');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await code.textContent());
});

test('ログインしていないと、押してすぐ、ログインの案内が出る（保護者の確認の前）', async ({ page }) => {
  await openHome(page);
  await openTickets(page);
  await buy(page).click();
  await expect(page.getByTestId('shop-login-message')).toContainText('Google で ログインすると かえます');
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  await page.getByTestId('shop-login-go').click();
  await expect(page.getByTestId('shop-login-guide')).toHaveCount(0);
  // チケットの画面は閉じて、ホームのアカウントの窓（「Google で ログイン」のボタン）が開く
  await expect(page.getByTestId('tickets-screen')).toHaveCount(0);
  await expect(page.getByTestId('account-login-redirect')).toBeVisible();
});

test('サーバーが「ログインが要る」と断ったときも、案内が出る（保険）', async ({ page }) => {
  await loggedIn(page);
  await openHome(page, { anonymous: true });
  await openTickets(page);
  await toConfirm(page);
  await page.getByTestId('shop-pay').click();
  await expect(page.getByTestId('shop-message')).toContainText('Google で ログインすると かえます');
  await expect(page.getByTestId('shop-login')).toBeVisible();
  await page.getByTestId('shop-login').click();
  await expect(page.getByTestId('shop')).toHaveCount(0);
});

test('「つくる」を隠した端末（?studio=0）に戻ったときは、小さな知らせだけ。つくるは開かず、URL は消える', async ({ page }) => {
  await page.goto('/DressUpGame/?content=e2e-content/&studio=0');
  await expect(page.getByTestId('home-play')).toBeVisible();
  await page.goto('/DressUpGame/?content=e2e-content/&pay=done&session=cs_test_1');
  await expect(page.getByTestId('pay-notice-plain')).toContainText('ホーム画面の アプリで 「チケット」を ひらくと、チケットが ふえています');
  await expect(page.getByTestId('app-studio')).toHaveCount(0);
  await expect(page.getByTestId('home-create')).toHaveCount(0);
  expect(page.url()).not.toMatch(/pay=|session=/);
  await page.getByTestId('pay-notice-plain-close').click();
  await expect(page.getByTestId('pay-notice-plain')).toHaveCount(0);
  await page.goto('/DressUpGame/?content=e2e-content/&pay=cancel');
  await expect(page.getByTestId('pay-notice-plain')).toContainText('お支払いを やめました');
});

test('買う: 確認 → 同意 → にせの支払いページ → 払う → ふえました。残りが +10、期限が出る。戻りの URL は消える', async ({ page }) => {
  await loggedIn(page);
  await openHome(page);
  await openTickets(page);
  await expect(tickets(page)).toContainText('のこり 5 まい');
  await buy(page).click();
  await passGate(page);
  await page.getByTestId('shop-pack-10-300').click();
  // 最終確認: 同意の印が無いと進めない
  const confirm = page.getByTestId('shop-confirm');
  await expect(confirm).toContainText('税込 300 円');
  await expect(confirm).toContainText('返品・返金');
  await expect(page.getByTestId('shop-until')).toContainText(/20\d\d年\d+月\d+日まで/);
  await expect(page.getByTestId('shop-pay')).toBeDisabled();
  await page.getByTestId('shop-agree').check();
  await page.getByTestId('shop-pay').click();

  await expect(page.getByTestId('fake-pay')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('fake-pay-ok').click();

  await expect(page.getByTestId('pay-return')).toContainText('チケットが 10 枚 ふえました', { timeout: 30_000 });
  await expect(tickets(page)).toContainText('のこり 15 まい');
  await expect(page.getByTestId('tickets-lots')).toContainText(/うち 10 まいは 20\d\d年\d+月\d+日まで/);
  expect(page.url()).not.toMatch(/pay=|session=/);
  expect(page.url()).toContain('studio=fake');
  expect((await fakeState(page))!.user.tickets).toBe(15);
  // 支払いから戻ったときは、「チケット」の画面（「つくる」ではない）。ひとつの画面（遊ぶ画面には入っていない）。閉じると、ホーム
  await expect(page.getByTestId('app-studio')).toHaveCount(0);
  await expect(page.locator('#avatar-canvas')).toHaveCount(0);
  await page.getByTestId('tickets-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await expect(page.locator('#avatar-canvas')).toHaveCount(0);
  // 読み込み直しても、もう知らせない
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
  await openTickets(page);
  await expect(tickets(page)).toContainText('のこり 15 まい');
  await expect(page.getByTestId('pay-notice')).toHaveCount(0);
});

test('サブスク: 毎月の内容を確かめて申し込む → 25 枚と、次の日が出る → 買う画面からは消える → やめると、終わる日が出る', async ({ page }) => {
  await loggedIn(page);
  await openHome(page, { shop: { packs: '5:180,10:300,30:800,60:1500' } });
  await openTickets(page);
  await buy(page).click();
  await passGate(page);
  await expect(page.locator('[data-testid^="shop-pack-"]')).toHaveCount(4);
  await expect(page.getByTestId('shop-pack-60-1500')).toContainText('1 枚 25 円');
  await page.getByTestId('shop-plan').click();
  await expect(page.getByTestId('shop-confirm')).toContainText('税込 月 500 円');
  await expect(page.getByTestId('shop-confirm')).toContainText('自動で つづきます');
  await expect(page.getByTestId('shop-pay')).toBeDisabled();
  await page.getByTestId('shop-agree').check();
  await page.getByTestId('shop-pay').click();
  await expect(page.getByTestId('fake-pay')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('fake-pay-ok').click();

  await expect(page.getByTestId('pay-return')).toContainText('チケットが 25 枚 ふえました', { timeout: 30_000 });
  await expect(tickets(page)).toContainText('のこり 30 まい');
  await expect(page.getByTestId('sub-next')).toContainText(/つぎは 20\d\d年\d+月\d+日/);
  // もう申し込んでいるので、買う画面には、パックだけ
  await buy(page).click();
  await passGate(page);
  await expect(page.getByTestId('shop-pack-5-180')).toBeVisible();
  await expect(page.getByTestId('shop-plan')).toHaveCount(0);
  await page.getByTestId('shop-close').click();

  await page.getByTestId('sub-cancel').click();
  await page.getByTestId('sub-stop').click();
  await expect(page.getByTestId('sub-next')).toContainText('おわります');
  await expect(page.getByTestId('sub-cancel')).toHaveCount(0);
  await expect(tickets(page)).toContainText('のこり 30 まい');
  // 開き直しても、同じ
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
  await openTickets(page);
  await expect(page.getByTestId('sub-next')).toContainText('おわります');
});

test('にせの支払いページで「やめる」: ふえない', async ({ page }) => {
  await loggedIn(page);
  await openHome(page);
  await openTickets(page);
  await toConfirm(page);
  await page.getByTestId('shop-pay').click();
  await expect(page.getByTestId('fake-pay')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('fake-pay-cancel').click();
  await expect(page.getByTestId('pay-return')).toContainText('お支払いを やめました', { timeout: 30_000 });
  await expect(tickets(page)).toContainText('のこり 5 まい');
  await expect(page.getByTestId('tickets-lots')).toHaveCount(0);
  expect(page.url()).not.toMatch(/pay=/);
});

test('なかなか足されない（slow）: 30 秒で「じかんが かかっています」→ 開き直すと「ふえました」', async ({ page }) => {
  test.setTimeout(120_000);
  await loggedIn(page);
  // 偽物は、払ってから 38 秒あとに足す（アプリは 30 秒で諦める。どちらにも 5 秒ほどの余裕）
  await openHome(page, { payResult: 'slow', paySlowMs: 38_000 });
  await openTickets(page);
  await toConfirm(page);
  await page.getByTestId('shop-pay').click();
  await expect(page.getByTestId('fake-pay')).toBeVisible({ timeout: 20_000 });
  const paidAt = Date.now();
  await page.getByTestId('fake-pay-ok').click();
  await expect(page.getByTestId('pay-return')).toContainText('たしかめています', { timeout: 30_000 });
  await expect(page.getByTestId('pay-return')).toContainText('じかんが かかっています', { timeout: 45_000 });
  await expect(tickets(page)).toContainText('のこり 5 まい');
  await page.waitForTimeout(Math.max(0, paidAt + 44_000 - Date.now()));
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
  await openTickets(page);
  await expect(page.getByTestId('pay-notice')).toContainText('チケットが 10 枚 ふえました', { timeout: 30_000 });
  await expect(tickets(page)).toContainText('のこり 15 まい');
});

test('最終確認の 3 つのリンクが、開ける（200）', async ({ page }) => {
  await loggedIn(page);
  await openHome(page);
  await openTickets(page);
  await toConfirm(page);
  for (const id of ['tokushoho', 'terms', 'privacy']) {
    const href = await page.getByTestId(`shop-link-${id}`).evaluate((a) => (a as HTMLAnchorElement).href);
    const res = await page.request.get(href);
    expect(res.status(), href).toBe(200);
    expect(await res.text()).toContain('<h1>');
  }
});

test('期限まで 14 日いないの分は、お知らせが 1 回だけ出る。ようこそも 1 回', async ({ page }) => {
  await openHome(page, { fakeLots: [{ count: 10, daysLeft: 5 }], welcome: 3 });
  await openTickets(page);
  const notices = page.getByTestId('pay-notice');
  await expect(notices.filter({ hasText: '10 枚の チケットが' })).toContainText('で つかえなくなります');
  await expect(notices.filter({ hasText: 'ようこそ！ チケットを 3 まい プレゼント' })).toHaveCount(1);
  await expect(page.getByTestId('tickets-lots')).toContainText('うち 10 まいは');
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
  await openTickets(page);
  await expect(page.getByTestId('tickets-lots')).toBeVisible();
  await expect(notices).toHaveCount(0);
});
