/**
 * E2Eテスト: 作りかけの「進み具合の円」（v0.58.0）。服を頼んだあと、できるまで、クローゼットの組の先頭と、あそぶ画面のメニュー（カテゴリの角・服の一覧の先頭）に出る。
 * 裏側は、端末の中だけで動く偽物（できるまでを長くしてある）。SHOTS=<フォルダ> を付けると、画面の写真を残す。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { gameReady, openHome, openStudio, order } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};

async function orderTops(page: Page) {
  await openHome(page, { tickets: 3, delayMs: 120_000 });
  await openStudio(page);
  await order(page, { label: 'トップス' });
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-play')).toBeVisible();
}

test('服を頼むと、できるまで、クローゼットのトップスの組の先頭に、進み具合の円', async ({ page }) => {
  await orderTops(page);
  await page.getByTestId('home-closet').click();
  const group = page.locator('[data-testid="closet-group"][data-category="トップス"]');
  await expect(group).toBeVisible();
  await expect(group.locator('.closet-grid > *').first()).toHaveAttribute('data-testid', 'closet-making');
  await expect(group.getByTestId('making-ring')).toHaveAttribute('role', 'progressbar');
  await shot(page, 'm-closet');
});

test('あそぶ画面（横）: トップスのカテゴリの角に小さな円。開くと、服の一覧の先頭に円', async ({ page }) => {
  await orderTops(page);
  await page.getByTestId('home-play').click();
  await gameReady(page);
  const category = page.locator('.palette-section button', { hasText: 'トップス' }).first();
  await expect(category.getByTestId('making-badge')).toBeVisible();
  await expect(page.locator('.palette-section button', { hasText: 'ボトムス' }).first().getByTestId('making-badge')).toHaveCount(0);
  await shot(page, 'n-menu-categories');
  await category.click();
  const first = page.locator('.palette-section [data-testid="making-tile"]');
  await expect(first).toHaveCount(1);
  // 先頭: 一覧のいちばん上（ほかの服より上）
  const tileBox = (await first.boundingBox())!;
  const itemBox = (await page.locator('.palette-section img').first().boundingBox())!;
  expect(tileBox.y).toBeLessThan(itemBox.y);
  await shot(page, 'o-menu-items');
});

test('あそぶ画面（スマホの縦）: カテゴリの角と、服の行の先頭に円', async ({ page }) => {
  await orderTops(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('home-play').click();
  const tops = page.getByTestId('portrait-categories').getByRole('button', { name: /トップス/ });
  await expect(tops).toBeVisible({ timeout: 60_000 });
  await expect(tops.getByTestId('making-badge')).toBeVisible();
  await tops.click();
  await expect(page.locator('[data-testid="portrait-items"] > *').first()).toHaveAttribute('data-testid', 'making-tile');
  await shot(page, 'p-phone-menu');
});
