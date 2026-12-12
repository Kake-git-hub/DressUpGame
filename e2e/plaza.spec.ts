/**
 * E2Eテスト: ひろば（v0.89.0）。みんなのドールが歩き回るのを眺める・自分のドールを出す・やめる。
 * 裏側は、端末の中だけで動く偽物（ほかの子は、いつも にせの 3 体）
 */
import { test, expect, type Page } from '@playwright/test';
import { fakeState, openHome, play, wear } from './helpers';

// Google でログインした利用者として始める（偽物の裏側の印）
const asGoogle = (page: Page) => page.addInitScript(() => localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true })));
// 偽物の裏側が覚えている、自分のドールの絵
const myPicture = async (page: Page) => ((await fakeState(page)) as unknown as { plaza?: string } | null)?.plaza;
const canvas = (page: Page) => page.getByTestId('plaza-canvas');
// ひろばが出て、ドールを読み終えるまで待つ
async function plazaReady(page: Page) {
  await expect(page.getByTestId('plaza-screen')).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute('data-ready', '1', { timeout: 30_000 });
}
// ホーム → あそぶ → 服を 1 つ着る → ⛲ → 札
async function toSheet(page: Page) {
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.getByTestId('plaza-button').click();
  await expect(page.getByTestId('plaza-sheet')).toBeVisible();
}

test('ログインなしで、ひろばを眺められる', async ({ page }) => {
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await plazaReady(page);
  await expect(canvas(page)).toHaveAttribute('data-dolls', '3');
  await expect(canvas(page)).toHaveAttribute('data-mine', '0');
  await expect(page.getByTestId('plaza-leave')).toHaveCount(0);
  await expect(page.getByTestId('plaza-error')).toHaveCount(0);
  // ステージに、絵が描かれている（空の色ひといろ ではない）
  const colors = await canvas(page).evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });
  expect(colors).toBeGreaterThan(20);
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('plaza-screen')).toHaveCount(0);
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('ログインして「ひろばに だす」→ 自分のドールが出る → 「やめる」で消える', async ({ page }) => {
  await asGoogle(page);
  await openHome(page);
  await toSheet(page);
  await expect(page.getByTestId('plaza-login')).toHaveCount(0);
  await page.getByTestId('plaza-post').click();
  await plazaReady(page);
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '4');
  // 送った絵は、背景なしで、余白を落として、高さ 384px まで・200KB まで
  const picture = (await myPicture(page))!;
  expect(picture).toMatch(/^data:image\/(webp|png);base64,/);
  const size = await page.evaluate(
    (src) =>
      new Promise<{ w: number; h: number; corner: number }>((resolve) => {
        const image = new Image();
        image.onload = () => {
          const c = document.createElement('canvas');
          c.width = image.naturalWidth;
          c.height = image.naturalHeight;
          const g = c.getContext('2d')!;
          g.drawImage(image, 0, 0);
          resolve({ w: image.naturalWidth, h: image.naturalHeight, corner: g.getImageData(0, 0, 1, 1).data[3] });
        };
        image.src = src;
      }),
    picture,
  );
  expect(size.h).toBeLessThanOrEqual(384);
  expect(size.h).toBeGreaterThan(100);
  expect(size.w).toBeLessThan(size.h); // 立っているドールは、縦長（余白が落ちている）
  expect(size.corner).toBe(0); // すみは透明（背景が入っていない）
  expect(picture.length * 0.75).toBeLessThanOrEqual(200_000);
  // 閉じて開き直しても、自分のドールがいる
  await page.getByTestId('plaza-close').click();
  await page.getByTestId('home-plaza').click();
  await plazaReady(page);
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  // やめる
  await page.getByTestId('plaza-leave').click();
  await expect(canvas(page)).toHaveAttribute('data-mine', '0');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '3');
  await expect(page.getByTestId('plaza-leave')).toHaveCount(0);
  expect(await myPicture(page)).toBeUndefined();
});

test('ログインなしで「ひろばに だす」→ ログインの案内が出て、投稿されない', async ({ page }) => {
  await openHome(page);
  await toSheet(page);
  // まだログインしていないと分かる前に押しても、サーバーが断って、案内に切り替わる
  const login = page.getByTestId('plaza-login');
  const post = page.getByTestId('plaza-post');
  await expect(login.or(post)).toBeVisible();
  if (await post.isVisible()) await post.click().catch(() => undefined);
  await expect(login).toBeVisible({ timeout: 30_000 });
  await expect(login).toHaveText('Google で ログイン');
  expect(await myPicture(page)).toBeUndefined();
  // 案内を押すと、ホームのアカウントの窓へ
  await login.click();
  await expect(page.getByTestId('account-section')).toBeVisible({ timeout: 60_000 });
});

test('札は ✕ で閉じられ、遊ぶ画面にもどる', async ({ page }) => {
  await asGoogle(page);
  await openHome(page);
  await toSheet(page);
  await page.getByTestId('plaza-sheet-close').click();
  await expect(page.getByTestId('plaza-sheet')).toHaveCount(0);
  await expect(page.getByTestId('screenshot-button')).toBeVisible();
});

test('サーバーが古いとき: ひろばは知らせを出して、✕ で閉じられる', async ({ page }) => {
  await openHome(page, { oldServer: true });
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-error')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test.describe('縦画面', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('ひろばが画面いっぱいに出て、「ひろばに だす」のボタンも押せる', async ({ page }) => {
    await asGoogle(page);
    await openHome(page);
    await toSheet(page);
    await page.getByTestId('plaza-post').click();
    await plazaReady(page);
    const box = await canvas(page).boundingBox();
    expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([390, 844]);
    await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  });
});

test('つなぎ役を読み込めないときも、ひろばの「よみこみちゅう」を閉じて、ホームに戻れる', async ({ page }) => {
  // つなぎ役（boot）が届かない → 「よみこみちゅう」のまま（偽物の裏側は、起動のときに読むので、開く前に止める）
  await page.route(/\/assets\/boot-[^/]*\.js/, (route) => route.abort());
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-loading-close')).toBeVisible();
  await page.getByTestId('plaza-loading-close').click();
  await expect(page.getByTestId('plaza-loading-close')).toHaveCount(0);
  await expect(page.getByTestId('home-plaza')).toBeVisible();
});

test('ホームへ戻る 🏠 は、画面の上の あけておく高さ（時計・電池の分）より下に出て、押せる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page);
  // ホーム画面から開いた iPhone と同じ印（上を 24px 以上あける）
  await page.evaluate(() => document.documentElement.classList.add('standalone'));
  await page.getByTestId('home-plaza').click();
  await plazaReady(page);
  const box = (await page.getByTestId('plaza-close').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(24 + 8);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('plaza-screen')).toHaveCount(0);
});
