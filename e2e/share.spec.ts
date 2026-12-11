/**
 * E2Eテスト: くばる（服のコピーを、リンクで配る）と、もらう（リンクを開く）。裏側は、端末の中だけで動く偽物
 * 偽物の印: FAKEGIFT = にせの服が 1 点もらえる、FAKEFULL = いっぱい
 */
import { test, expect, type Page } from '@playwright/test';
import { dismissReveal, FAKE, openHome, openStudio, order, play } from './helpers';

const MINE = 'うみのトップス';
const GIFT = 'もらった ふく';

async function makeItem(page: Page) {
  await openStudio(page);
  await order(page, { label: 'トップス' }, 'うみ');
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
}
async function openItem(page: Page) {
  await page.getByTestId('home-closet').click();
  await expect(page.getByTestId('closet')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('closet-item').first().click();
  await expect(page.getByTestId('closet-item-sheet')).toBeVisible();
}

test('くばる: 服を開いて「くばる」→ QR と「おくる」。おくる は、端末の共有メニューに、?gift= のリンクを渡す。服は、のこる', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __shared: unknown[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: unknown) => void (window as unknown as { __shared: unknown[] }).__shared.push(data) });
  });
  await openHome(page);
  await makeItem(page);
  await openItem(page);
  await page.getByTestId('closet-share').click();
  await expect(page.getByTestId('share-give')).toBeVisible();
  await expect(page.getByTestId('share-give')).toContainText(MINE);
  await expect(page.getByTestId('share-qr').locator('svg')).toBeVisible();
  await expect(page.getByTestId('share-left')).toContainText('あと 10 にん');
  await page.getByTestId('share-send').click();
  const shared = await page.evaluate(() => (window as unknown as { __shared: { url: string; text: string }[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].url).toMatch(/\/DressUpGame\/\?gift=FAKE-GIFT-[A-Za-z0-9]+&openExternalBrowser=1$/);
  expect(shared[0].text).toContain(MINE);
  await page.getByTestId('share-close').click();
  await expect(page.getByTestId('share-give')).toHaveCount(0);
  await expect(page.getByTestId('closet-item')).toHaveCount(1);
  await expect(page.getByTestId('closet-item').first()).toContainText(MINE);
});

test('もらう: リンクを開くと「もらう？」→ クローゼットに NEW で入り、ゲームのメニューにも出る。読み込み直しても、また出ない', async ({ page }) => {
  await openHome(page);
  await makeItem(page);
  await page.goto(`${FAKE}&gift=FAKEGIFT`);
  await expect(page.getByTestId('share-take')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('share-take-ask')).toContainText(`${GIFT}を もらう？`);
  expect(page.url()).not.toContain('gift='); // 読んだら、URL から消す
  await expect(page.getByTestId('share-take-from')).toHaveText('にせの ともだち からの プレゼントだよ'); // 配った人の なまえ（v0.89.0）
  await page.getByTestId('share-take-yes').click();
  await expect(page.getByTestId('share-take-done')).toContainText('もらったよ');
  await page.getByTestId('share-take-closet').click();
  await expect(page.getByTestId('share-take')).toHaveCount(0);
  const items = page.getByTestId('closet-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText(GIFT);
  await expect(items.first().getByTestId('closet-new')).toHaveCount(1);
  // クローゼットで開くと、だれから もらったか（v0.89.0）
  await items.first().click();
  await expect(page.getByTestId('closet-from')).toHaveText('🎁 にせの ともだち から もらったよ');
  await page.getByTestId('closet-item-done').click();
  await expect(page.getByTestId('closet-item-sheet')).toHaveCount(0);
  await page.getByTestId('closet-close').click();
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await expect(page.locator(`.palette-section img[alt="${GIFT}"]`)).toBeVisible();
  await expect(page.locator(`.palette-section img[alt="${MINE}"]`)).toBeVisible();
  // もう一度 同じリンク: 「もう もらったよ」。服は増えない
  await page.goto(`${FAKE}&gift=FAKEGIFT`);
  await expect(page.getByTestId('share-take-message')).toContainText('もう もらったよ', { timeout: 60_000 });
  await expect(page.getByTestId('share-take-yes')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await expect(page.getByTestId('share-take')).toHaveCount(0);
});

test('もらえないリンク: いっぱい・よめない は、その文だけ', async ({ page }) => {
  await openHome(page, {}, `${FAKE}&gift=FAKEFULL`);
  await expect(page.getByTestId('share-take-message')).toContainText('くばりおわった', { timeout: 60_000 });
  await page.getByTestId('share-take-ok').click();
  await expect(page.getByTestId('share-take')).toHaveCount(0);
  await page.goto(`${FAKE}&gift=nanikore`);
  await expect(page.getByTestId('share-take-message')).toContainText('よめない リンク', { timeout: 60_000 });
});

test('サーバーが古いとき: 「くばる」は出ない（こうかん は、出る）', async ({ page }) => {
  await openHome(page, { noShare: true });
  await makeItem(page);
  await openItem(page);
  await expect(page.getByTestId('closet-trade')).toBeVisible();
  await expect(page.getByTestId('closet-share')).toHaveCount(0);
});

test.describe('アプリの中のブラウザ（LINE・インスタなど）', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0' });
  test('もらう前に「いつもの ブラウザで ひらいてね」。ブラウザで開くリンク・コピー・このまま もらう', async ({ page }) => {
    await openHome(page, {}, `${FAKE}&gift=FAKEGIFT`);
    await expect(page.getByTestId('share-inapp')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('share-inapp')).toContainText('Instagram');
    await expect(page.getByTestId('share-take')).toHaveCount(0);
    const href = await page.getByTestId('share-inapp-open').getAttribute('href');
    expect(href).toContain('?gift=FAKEGIFT&openExternalBrowser=1'); // https の本番では、x-safari-https:（単体テストで見る）
    await page.getByTestId('share-inapp-here').click();
    await expect(page.getByTestId('share-take-ask')).toContainText(`${GIFT}を もらう？`, { timeout: 60_000 });
  });
});

test('ログインしていない人には「この ブラウザにだけ はいるよ」と「ログイン」。ログインの窓を閉じると、もどる', async ({ page }) => {
  await openHome(page, {}, `${FAKE}&gift=FAKEGIFT`);
  await expect(page.getByTestId('share-take-guest')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('share-take-login').click();
  await expect(page.getByTestId('share-take')).toHaveCount(0);
  await expect(page.getByTestId('account-dialog')).toBeVisible();
  await page.getByTestId('account-close').click();
  await expect(page.getByTestId('share-take-ask')).toBeVisible();
});

test('開いたときの幕: 前の版が入っている端末では、更新の確認が済むまで出て、済んだら消える', async ({ page }) => {
  await openHome(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 30_000 });
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await expect(page.getByTestId('boot-curtain')).toBeHidden({ timeout: 10_000 });
  await page.getByTestId('home-closet').click(); // 幕が、押すのを じゃましない
  await expect(page.getByTestId('closet')).toBeVisible({ timeout: 60_000 });
});
