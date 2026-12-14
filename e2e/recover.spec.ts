/**
 * E2Eテスト: 本体のファイルが こわれて届いたとき（v0.95.2）。
 * 公開のときに、本体のファイルが 0 バイトで配られて、開くと真っ白のままになったことがある。
 * アプリが始まらなければ、覚えているファイルを捨てて、ひとりでに読み直す（index.html の中の見張り）
 */
import { test, expect } from '@playwright/test';

test('本体のファイルが空で届いても、少し待つと、ひとりでに読み直して開く', async ({ page }) => {
  let first = true;
  await page.route('**/assets/main-*.js', (route) => {
    if (!first) return route.continue();
    first = false;
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  await page.goto('./');
  await expect(page.getByTestId('home-play')).toBeVisible({ timeout: 40_000 });
});

test('ふつうに開けたときは、読み直さない', async ({ page }) => {
  let loads = 0;
  page.on('load', () => loads++);
  await page.goto('./');
  await expect(page.getByTestId('home-play')).toBeVisible({ timeout: 40_000 });
  await page.waitForTimeout(17_000);
  expect(loads).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('dressup_boot_fix'))).toBeNull();
});
