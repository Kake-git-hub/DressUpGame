/**
 * E2E: 操作ガイド（v0.63.0）。文字は出さず、指と矢印の動きで、その場面の代表的な操作を 1 つだけ見せる。
 * 幕はかけない（出ていても触れる）。その操作をしたら終わりで、もう出ない
 */
import { test, expect, type Page } from '@playwright/test';
import { openHome, openStudio } from './helpers';

// このファイルだけ、ガイドを見ていない端末で開く（ホーム画面への追加の案内は、ここでは出さない）
test.use({
  storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'dressup_install_hint', value: '{"closed":0,"done":true}' }] }] },
});

const APP_URL = '/DressUpGame/?content=e2e-content/&home=0';
const guide = (page: Page) => page.getByTestId('guide');
const seen = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('dressup_guide_seen') ?? '[]') as string[]);

async function showing(page: Page, name: string, kind: 'tap' | 'drag') {
  await expect(guide(page)).toHaveAttribute('data-guide', name, { timeout: 20_000 });
  await expect(guide(page)).toHaveAttribute('data-kind', kind);
  await expect(page.getByTestId('guide-finger')).toBeVisible();
  // 文字・ボタンは無い
  await expect(guide(page)).toHaveText('');
  await expect(guide(page).locator('button')).toHaveCount(0);
}

test('横: カテゴリを指さす → 服からドールへの矢印 → 着たら終わり。調整は、なぞる指。読み込み直しても、もう出ない', async ({ page }) => {
  await page.goto(APP_URL);
  await showing(page, 'play', 'tap');
  // 指は、服のカテゴリの上
  const category = (await page.locator('[data-guide="category"]').first().boundingBox())!;
  const ring = (await guide(page).locator('.guide-ring').boundingBox())!;
  expect(Math.abs(ring.x + ring.width / 2 - (category.x + category.width / 2))).toBeLessThan(category.width / 2);
  expect(await seen(page)).toEqual([]);
  // 幕は無い: ガイドが出たまま、カテゴリをおせる → 服が出て、ひっぱる矢印に変わる
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await showing(page, 'play', 'drag');
  await expect(guide(page).locator('.guide-arrow')).toBeVisible();
  // 着たら終わり（「着たあと」のガイドは、もう無い）
  const b = (await page.locator('.palette-section img[alt="red"]').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(guide(page)).toHaveCount(0);
  expect(await seen(page)).toEqual(['play']);
  await page.waitForTimeout(1200);
  await expect(guide(page)).toHaveCount(0);
  // 調整: 服の枠の中を、なぞる指。枠に触ったら終わり
  await page.getByTestId('adjust-button').click();
  await showing(page, 'adjust', 'drag');
  const frame = (await page.getByTestId('sticker-frame').boundingBox())!;
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await expect(guide(page)).toHaveCount(0);
  expect((await seen(page)).sort()).toEqual(['adjust', 'play']);
  await page.locator('.item-adjust-done-btn-small').click();
  await page.reload();
  await expect(page.getByTestId('adjust-button')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1200);
  await expect(guide(page)).toHaveCount(0);
});

test('スマホの縦: はじめから、服からドールへの矢印。調整は、虫めがねの中をなぞる指', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(APP_URL);
  await expect(page.getByTestId('portrait-categories')).toBeVisible({ timeout: 60_000 });
  await showing(page, 'play', 'drag');
  // 触っているあいだは、指を隠す
  const b = (await page.getByTestId('portrait-items').locator('img[alt="red"]').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await expect(guide(page)).toHaveCount(0);
  await page.mouse.up();
  // タップで着た → 終わり
  await expect(guide(page)).toHaveCount(0);
  expect(await seen(page)).toEqual(['play']);
  await page.getByTestId('adjust-button').click();
  await showing(page, 'adjust', 'drag');
  const loupe = (await page.getByTestId('adjust-loupe').boundingBox())!;
  const ring = (await guide(page).locator('.guide-ring').boundingBox())!;
  expect(ring.y + ring.height / 2).toBeGreaterThan(loupe.y);
  expect(ring.y + ring.height / 2).toBeLessThan(loupe.y + loupe.height);
  await page.mouse.move(loupe.x + loupe.width / 2, loupe.y + loupe.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await expect(guide(page)).toHaveCount(0);
  expect((await seen(page)).sort()).toEqual(['adjust', 'play']);
});

test('ホームの「つかいかた」で、ガイドがまた出る', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('guide-test')) localStorage.setItem('dressup_guide_seen', '["play","adjust","studio"]');
    sessionStorage.setItem('guide-test', '1');
  });
  await page.goto(APP_URL);
  await expect(page.getByTestId('adjust-button')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1200);
  await expect(guide(page)).toHaveCount(0);
  await page.getByTestId('home-back-button').click();
  await page.getByTestId('home-guide').click();
  await expect(page.getByTestId('home-guide')).toHaveText('つかいかたを また だすよ');
  expect(await seen(page)).toEqual([]);
  await page.getByTestId('home-play').click();
  await showing(page, 'play', 'tap');
});

test('はじめて「つくる」を開いたとき: 絵をおす指。おしたら終わり', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('dressup_guide_seen')) localStorage.setItem('dressup_guide_seen', '["play","adjust"]');
  });
  await openHome(page);
  await openStudio(page);
  await showing(page, 'studio', 'tap');
  await page.getByTestId('studio-step').locator('.studio-tile').first().click();
  await expect(guide(page)).toHaveCount(0);
  expect((await seen(page)).sort()).toEqual(['adjust', 'play', 'studio']);
});
