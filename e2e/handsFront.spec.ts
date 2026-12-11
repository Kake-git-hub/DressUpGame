/**
 * E2Eテスト: 手の前後（ひじから先の無い型紙で描いた服は、調整画面で、手を前にも後ろにもできる）。裏側は、端末の中だけで動く偽物
 */
import { test, expect, type Page } from '@playwright/test';
import { dismissReveal, openHome, openStudio, order, play, wear } from './helpers';

const menu = (page: Page, text: string) => page.locator('.palette-section button', { hasText: text }).first();
async function openCategory(page: Page, category: string) {
  await menu(page, category).click();
  await expect(menu(page, category)).toHaveAttribute('aria-pressed', 'true');
}
const saved = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('dressup_outfit') ?? '[]') as { id: string; handsBack?: number }[]).filter((e) => e.id.startsWith('my:')).map((e) => e.handsBack ?? null));
const mask = (page: Page) => page.getByTestId('adjust-preview').evaluate((el) => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage);

test('スカート（腕の無い型紙の服）: 調整画面に「て まえ／うしろ」が出て、切り替えると、服から腕の形を消す・消さないが変わり、覚える', async ({ page }) => {
  await openHome(page, { tickets: 3 });
  await openStudio(page);
  await order(page, { label: 'ボトムス' }, 'スカート');
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await play(page);
  await openCategory(page, 'ボトムス');
  await wear(page, 'スカートのボトムス');
  await page.locator('.tool-button').first().click();
  await expect(page.getByTestId('sticker-frame')).toBeVisible();
  const hands = page.getByTestId('adjust-hands');
  // はじめは、手が前: 服を、腕の形に消して見せる
  await expect(hands).toHaveAttribute('data-hands', 'front');
  await expect.poll(() => mask(page)).toContain('url(');
  // 手を後ろに: 消さない
  await hands.click();
  await expect(hands).toHaveAttribute('data-hands', 'back');
  await expect.poll(() => mask(page)).toBe('none');
  await page.locator('.item-adjust-done-btn-small').click();
  await expect(page.getByTestId('sticker-frame')).toHaveCount(0);
  await expect.poll(() => saved(page)).toEqual([1]);
  // 読み込み直しても、覚えている
  await page.reload();
  await play(page);
  await page.locator('.tool-button').first().click();
  await expect(page.getByTestId('adjust-hands')).toHaveAttribute('data-hands', 'back');
  // リセットで、前にもどる
  await page.getByTestId('adjust-reset').click();
  await expect(page.getByTestId('adjust-hands')).toHaveAttribute('data-hands', 'front');
});

test('ふつうの服（トップス）には、「て まえ／うしろ」は出ない', async ({ page }) => {
  await openHome(page, { tickets: 3 });
  await openStudio(page);
  await order(page, { label: 'トップス' }, 'うみ');
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await play(page);
  await openCategory(page, 'トップス');
  await wear(page, 'うみのトップス');
  await page.locator('.tool-button').first().click();
  await expect(page.getByTestId('sticker-frame')).toBeVisible();
  await expect(page.getByTestId('adjust-hands')).toHaveCount(0);
});
