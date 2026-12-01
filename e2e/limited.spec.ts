/**
 * 限定公開（v0.61.0）: 一覧ファイルの onlyFor に利用者コードがある服は、その利用者のゲームにだけ出る
 */
import { expect, test } from '@playwright/test';
import { openHome, openTickets, play } from './helpers';

// 一覧ファイルを書き換えて返すので、サービスワーカー（一覧を自分で取りに行く）は止める
test.use({ serviceWorkers: 'block' });

test('限定公開の服は、相手の利用者にだけ出る（つないで利用者コードが分かったら出る。次からは、起動のときから出る）', async ({ page }) => {
  let codes = ['ZZZZ9999'];
  await page.route('**/e2e-content/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as { dolls: { items: { name: string; hidden?: boolean; onlyFor?: string[] }[] }[] };
    const red = manifest.dolls[0].items.find((i) => i.name === 'red')!;
    red.hidden = true;
    red.onlyFor = codes;
    await route.fulfill({ response, json: manifest });
  });
  // ホーム → あそぶ → トップスを開く
  const playTops = async () => {
    await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
    await play(page);
    await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
    await expect(page.locator('.palette-section button', { hasText: 'もどる' })).toBeVisible();
  };
  const red = page.locator('.palette-section img[alt="red"]');
  const blue = page.locator('.palette-section img[alt="blue"]');

  // ほかの人あての服は、出ない（つないでも出ない）
  await openHome(page);
  await openTickets(page);
  const code = ((await page.getByTestId('tickets-user-code').textContent()) ?? '').trim();
  expect(code.length).toBeGreaterThanOrEqual(4);
  await page.reload();
  await playTops();
  await expect(blue.first()).toBeVisible();
  await expect(red).toHaveCount(0);

  // 自分あてにすると、出る（利用者コードは、端末が覚えている）
  codes = ['ZZZZ9999', code];
  await page.reload();
  await playTops();
  await expect(red.first()).toBeVisible();

  // 覚えが無くても、裏でつないで利用者コードが分かったら、出る
  await page.evaluate(() => localStorage.removeItem('dressup_viewer_code'));
  await page.reload();
  await playTops();
  await expect(red.first()).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('dressup_viewer_code'))).toBeTruthy();
});
