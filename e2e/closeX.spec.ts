/**
 * E2Eテスト（v0.58.0）: 背景の「なし」はいつも先頭にある（選んでも絵がずれない）／画面を閉じるのは右上の ✕
 * SHOTS=<フォルダ> を付けると、画面の写真を残す。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { openHome, play } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
// ✕ が、画面の右上の角のあたり（右から 80px・上から 140px の中）にある
async function expectTopRight(page: Page, testId: string) {
  await expect(page.getByTestId(testId)).toBeVisible();
  const box = (await page.getByTestId(testId).boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x + box.width).toBeGreaterThan(view.width - 80);
  expect(box.y).toBeLessThan(140);
}

test('横: 背景の「なし」は、はじめから先頭にあり（選んでいる）。背景をタップしても、絵がずれずに、その背景になる', async ({ page }) => {
  await openHome(page);
  await play(page);
  await page.locator('.palette-section button', { hasText: 'はいけい' }).first().click();
  const none = page.getByTestId('background-none');
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  const tile = page.getByTestId('menu-items').locator('img').first();
  const before = (await tile.boundingBox())!;
  await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  await expect(none).toHaveAttribute('aria-pressed', 'false');
  expect((await tile.boundingBox())!.y).toBe(before.y);
  await shot(page, 'q-bg-landscape');
  await none.click();
  await expect(none).toHaveAttribute('aria-pressed', 'true');
});

test('縦: 背景の「なし」は、はじめから先頭。背景をタップしても、絵がずれずに、その背景になる', async ({ page }) => {
  await openHome(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('home-play').click();
  await page.getByTestId('portrait-categories').getByRole('button', { name: /はいけい/ }).click();
  const none = page.getByTestId('background-none');
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  const tile = page.getByTestId('portrait-items').locator('img').first();
  const before = (await tile.boundingBox())!;
  await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  await expect(none).toHaveAttribute('aria-pressed', 'false');
  expect((await tile.boundingBox())!.x).toBe(before.x);
  await shot(page, 'r-bg-portrait');
});

test('あそぶ画面: ホームへは右上の 🏠（v0.84.0。その前は ✕。横・縦とも）。押すとホーム', async ({ page }) => {
  await openHome(page);
  await play(page);
  await expect(page.getByTestId('home-back-button')).toHaveText('🏠');
  await expectTopRight(page, 'home-back-button');
  await shot(page, 's-play-landscape');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('portrait-tools').getByTestId('home-back-button')).toHaveCount(0);
  await expectTopRight(page, 'home-back-button');
  await shot(page, 't-play-portrait');
  await page.getByTestId('home-back-button').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});
