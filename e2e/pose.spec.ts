/**
 * E2Eテスト: ポーズ（カメラ → 選ぶ → 頼む → 届く → アルバム）。裏側は、端末の中だけで動く偽物
 *
 * 保護者の確認は、いまは出ない（App の ASK_ADULT が false）。本物の AI は呼ばない。
 */
import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { APP, fakeState, firebaseFiles, gameReady, openHome, play, studioFiles, wear, watch } from './helpers';

const choose = (page: Page, id: string) => page.locator(`[data-testid="pose-tile"][data-pose="${id}"]`).click();
// トップスのカテゴリを開いて、red を着せて、カテゴリの一覧にもどる（公開の服は、偽物の裏側でも同じ）
async function dress(page: Page) {
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.locator('.palette-section button', { hasText: 'もどる' }).click();
  await expect(page.locator('.palette-section button', { hasText: 'トップス' })).toBeVisible();
}
// ホーム → あそぶ → 服を着る → カメラ
async function toPose(page: Page, options: Parameters<typeof openHome>[1] = { tickets: 2 }, url?: string) {
  await openHome(page, options, url);
  await play(page);
  await dress(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
}
async function savedWidth(download: import('@playwright/test').Download) {
  return (await sharp(await download.path()).metadata()).width!;
}

test('カメラ → ピース → 頼む → 届く → アルバム → ほぞん → けす（保護者の確認は出ない）', async ({ page }) => {
  await toPose(page);
  await choose(page, 'peace');
  await expect(page.getByTestId('pose-tickets')).toContainText('のこり 2 枚');
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0); // 閉じて、遊び続けられる
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('reveal')).toContainText('あたらしい しゃしんが とどいたよ！');
  await expect(page.getByTestId('reveal-try')).toHaveCount(0);
  const state = (await fakeState(page))!;
  expect([state.user.tickets, state.jobs[0].pose!.id]).toEqual([1, 'peace']);
  expect(Math.max(...state.jobs[0].pose!.size)).toBeLessThanOrEqual(1024);
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(1);
  await page.getByTestId('album-item').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('album-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^dressup-pose-\d+\.png$/);
  await page.getByTestId('album-delete').click();
  await page.getByTestId('album-delete-yes').click();
  await expect(page.getByTestId('album-empty')).toBeVisible();
  expect((await fakeState(page))!.items.length).toBe(0);
});

test('カメラ → そのまま: 確認なしで、いままでどおり PNG が保存される。画面は閉じる', async ({ page }) => {
  await toPose(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pose-asis').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  expect((await fakeState(page))?.user.tickets ?? 2).toBe(2);
  expect((await fakeState(page))?.jobs.length ?? 0).toBe(0);
});

test('じゆうに: 文を書いて頼むと、その文が届く。欄は 60 文字まで。空では押せない', async ({ page }) => {
  await toPose(page);
  await choose(page, 'custom');
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  const input = page.getByTestId('pose-text');
  await input.fill('あ'.repeat(70));
  expect((await input.inputValue()).length).toBe(60);
  await input.fill('   ');
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  await input.fill('ねこの まね');
  await expect(page.getByTestId('pose-make')).toBeEnabled();
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  const pose = (await fakeState(page))!.jobs[0].pose!;
  expect(pose).toMatchObject({ id: 'custom', text: 'ねこの まね' });
});

test('服を着ていないと、ポーズは選べない（そのまま は保存できる）', async ({ page }) => {
  await openHome(page, { tickets: 2 });
  await play(page);
  await page.getByTestId('screenshot-button').click();
  const tiles = page.getByTestId('pose-tile');
  await expect(tiles).toHaveCount(10);
  for (let i = 0; i < 10; i++) await expect(tiles.nth(i)).toBeDisabled();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pose-asis').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(0);
});

test('古いサーバー（noPose）: タイルを選んだ所で「まだ つかえません」。そのまま は使える', async ({ page }) => {
  await toPose(page, { tickets: 2, noPose: true });
  await choose(page, 'peace');
  await expect(page.getByTestId('pose-old')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pose-asis').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
});

test('できなかったら、チケットが戻る（「しゃしん」として知らせる）', async ({ page }) => {
  await toPose(page, { tickets: 2, failCategories: ['__pose'] });
  await choose(page, 'peace');
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('reveal')).toHaveAttribute('data-kind', 'failed-only');
  await expect(page.getByTestId('reveal-failed')).toContainText('しゃしん');
  await expect.poll(async () => (await fakeState(page))!.user.tickets).toBe(2);
});

test('ポーズの絵は、ゲームのメニュー・クローゼット・こうかんの一覧に出ない。ホームの印は、アルバムだけ', async ({ page }) => {
  await toPose(page);
  await choose(page, 'peace');
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-close').click();
  await expect(page.getByTestId('reveal')).toHaveCount(0);
  // ゲームのメニュー: 服の名前に、ポーズの絵は混ざらない
  const name = (await fakeState(page))!.items[0].name;
  await expect(page.locator(`.palette-section img[alt="${name}"]`)).toHaveCount(0);
  await page.getByTestId('home-back-button').click();
  await expect(page.getByTestId('home-album-dot')).toHaveCount(1);
  await expect(page.getByTestId('home-closet-dot')).toHaveCount(0);
  await page.getByTestId('home-closet').click();
  await expect(page.getByTestId('closet')).toBeVisible();
  await expect(page.getByTestId('closet-item')).toHaveCount(0);
  await page.getByTestId('closet-close').click();
  await page.getByTestId('home-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(1);
  await page.getByTestId('album-close').click();
  await expect(page.getByTestId('home-album-dot')).toHaveCount(0);
});

test('解像度 2 倍の端末でも、送る絵は長い辺 1024 以下', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await toPose(page);
  await choose(page, 'peace');
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  const [w, h] = (await fakeState(page))!.jobs[0].pose!.size;
  expect(Math.max(w, h)).toBeLessThanOrEqual(1024);
  expect(Math.max(w, h)).toBeGreaterThan(512);
  await context.close();
});

test('スマホの縦（390×844）でも、タイルが画面の幅に収まり、頼める', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, { tickets: 2 });
  await page.getByTestId('home-play').click();
  await gameReady(page);
  // 画面が狭いので、ドラッグでなく、タップで着る
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  const red = (await page.locator('.palette-section img[alt="red"]').first().boundingBox())!;
  await page.mouse.click(red.x + red.width / 2, red.y + red.height / 2);
  await expect(page.locator('.palette-section img[alt="red"]').locator('xpath=..')).toContainText('✓');
  await page.getByTestId('screenshot-button').click();
  const tiles = page.locator('[data-testid="pose-asis"], [data-testid="pose-tile"]');
  await expect(tiles).toHaveCount(11);
  for (let i = 0; i < 11; i++) {
    const box = (await tiles.nth(i).boundingBox())!;
    expect(box.x, `タイル ${i}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `タイル ${i}`).toBeLessThanOrEqual(390);
  }
  await choose(page, 'peace');
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
});

test('?studio=0 の端末では、カメラを押すと、すぐ保存する（ポーズの画面は開かない）', async ({ page }) => {
  await page.goto(`${APP}&studio=0`);
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await dress(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('screenshot-button').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
});

test('はじめての端末（本物の裏側）で、カメラ → そのまま だけなら、Firebase の部品もつなぎ役も読み込まない。ポーズのタイルを選ぶと、そのとき読み込む', async ({ page }) => {
  const { scripts, outside } = await watch(page);
  await page.goto(APP);
  await expect(page.getByTestId('home-play')).toBeVisible();
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await dress(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await Promise.all([page.waitForEvent('download'), page.getByTestId('pose-asis').click()]);
  await page.waitForTimeout(1500);
  const forbidden = studioFiles();
  expect(scripts.filter((file) => firebaseFiles().includes(file))).toEqual([]);
  expect(scripts.filter((file) => forbidden.includes(file))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('dressup_studio_used'))).toBeNull();
  expect(outside).toEqual([]);
  // つづけて、タイルを選ぶと、そのとき読み込む（外へは出られないので、つながらない。それでも、落ちない）
  await page.getByTestId('screenshot-button').click();
  await choose(page, 'peace');
  await expect.poll(() => scripts.filter((file) => firebaseFiles().includes(file)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.getItem('dressup_studio_used'))).toBe('1');
});
