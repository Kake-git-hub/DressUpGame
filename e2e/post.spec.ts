/**
 * E2Eテスト: アルバムの写真を、X・Instagram に投稿する（v0.55.0）。裏側は、端末の中だけで動く偽物
 *
 * テストのブラウザ（PC の Chromium）は、共有の窓で絵を渡せないので、「絵をダウンロードして、投稿の画面を開く」道を通る。
 * X・Instagram には、つながない（開いた窓の行き先だけを見る）。SHOTS=<フォルダ> を付けると、画面の写真と、帯を入れた絵を残す。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import jsQR from 'jsqr';
import sharp from 'sharp';
import { openHome, play, wear } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
// ホーム → あそぶ → 服を着る → ポーズの絵を 1 枚 → アルバム → 大きい画面 → とうこう
async function toPostCard(page: Page) {
  // X・Instagram には、つながない
  await page.context().route(/https:\/\/(x\.com|www\.instagram\.com)\//, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' }));
  await openHome(page, { tickets: 2 });
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.locator('.palette-section button', { hasText: 'もどる' }).click();
  await page.getByTestId('screenshot-button').click();
  await page.locator('[data-testid="pose-tile"][data-pose="random"]').click();
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await page.getByTestId('album-item').click();
  await page.getByTestId('album-post').click();
  await expect(page.getByTestId('album-post-card')).toBeVisible();
}

test('とうこう → X: 絵（下に、アプリの名前と URL の帯）をダウンロードして、X の投稿画面を、文とこのアプリの URL 入りで開く', async ({ page }) => {
  await toPostCard(page);
  await shot(page, 'j-post-card');
  const [download, popup] = await Promise.all([page.waitForEvent('download'), page.waitForEvent('popup'), page.getByTestId('album-post-x').click()]);
  expect(download.suggestedFilename()).toMatch(/^dressup-pose-\d+\.png$/);
  // にせのポーズの絵は 512×512。下に帯（高さ 120）が足される。帯の QR コードを読むと、このアプリの URL
  const file = await download.path();
  const meta = await sharp(file).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(['png', 512, 632]);
  const band = await sharp(file).extract({ left: 0, top: 512, width: 512, height: 120 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(jsQR(new Uint8ClampedArray(band.data), band.info.width, band.info.height)?.data).toBe('http://localhost:4173/DressUpGame/');
  // QR コードの左には、字がある（白でない画素）
  let ink = 0;
  for (let y = 0; y < 120; y++) for (let x = 0; x < 380; x++) if (band.data[(y * 512 + x) * 4] < 200) ink++;
  expect(ink).toBeGreaterThan(200);
  if (process.env.SHOTS) await sharp(file).toFile(path.join(process.env.SHOTS, 'k-stamped.png'));
  await expect.poll(() => popup.url()).toContain('x.com');
  const intent = new URL(popup.url());
  expect(intent.origin + intent.pathname).toBe('https://x.com/intent/post');
  expect(intent.searchParams.get('text')).toContain('きせかえゲームで つくったよ！');
  expect(intent.searchParams.get('url')).toBe('http://localhost:4173/DressUpGame/');
  await expect(page.getByTestId('album-post-hint')).toContainText('しゃしんを つけてね');
  await shot(page, 'l-post-x-hint');
  await page.getByTestId('album-post-close').click();
  await expect(page.getByTestId('album-post-card')).toHaveCount(0);
  await expect(page.getByTestId('album-big')).toBeVisible(); // 大きい画面のまま
});

test('とうこう → Instagram: 絵をダウンロードして、Instagram を開く。URL をコピーした、と出る', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await toPostCard(page);
  const [download, popup] = await Promise.all([page.waitForEvent('download'), page.waitForEvent('popup'), page.getByTestId('album-post-instagram').click()]);
  expect((await sharp(await download.path()).metadata()).height).toBe(632);
  await expect.poll(() => popup.url()).toBe('https://www.instagram.com/');
  await expect(page.getByTestId('album-post-hint')).toContainText('コピーしました');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('http://localhost:4173/DressUpGame/'); // URL だけ（リンクのスタンプに、そのまま貼れる）
});

test('スマホの縦（390×844）でも、札とボタンが画面に収まる', async ({ page }) => {
  await toPostCard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ['album-post-x', 'album-post-instagram', 'album-post-close']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
  await shot(page, 'm-phone-post-card');
  await page.getByTestId('album-post-close').click();
  // 下のボタンの列（ダウンロード・とうこう・もどる）も、幅に収まる
  for (const id of ['album-download', 'album-post', 'album-back']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await shot(page, 'n-phone-big');
});
