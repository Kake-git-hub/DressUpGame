/**
 * E2Eテスト: リメイク（クローゼットの服を、コメントを付けて作り直す。新しい 1 点が届き、もとは残る）。裏側は、端末の中だけで動く偽物
 */
import { test, expect, type Page } from '@playwright/test';
import { dismissReveal, fakeState, openHome, openStudio, order, openMore } from './helpers';

const items = (page: Page) => page.getByTestId('closet-item');
async function makeTop(page: Page) {
  await openStudio(page);
  await order(page, { label: 'トップス' }, 'うみ');
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
}
async function openCloset(page: Page) {
  await page.getByTestId('home-closet').click();
  await expect(page.getByTestId('closet')).toBeVisible({ timeout: 60_000 });
}

test('リメイク: コメントを書いて頼む → チケット 1 枚 → クローゼットに残る → 同じ名前の服が、もう 1 点届く（もとは残る）', async ({ page }) => {
  await openHome(page, { tickets: 3 });
  await makeTop(page);
  await openCloset(page);
  await expect(items(page)).toHaveCount(1);
  await items(page).first().click();
  await expect(page.getByTestId('closet-item-sheet')).toBeVisible();
  await page.getByTestId('closet-remake').click();
  const card = page.getByTestId('closet-remake-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('うみのトップス');
  await expect(page.getByTestId('closet-remake-tickets')).toContainText('のこり 2 まい');
  // やめる: 何も起きない
  await page.getByTestId('closet-remake-cancel').click();
  await expect(card).toHaveCount(0);
  expect((await fakeState(page))!.user.tickets).toBe(2);
  // 頼む
  await page.getByTestId('closet-remake').click();
  await page.getByTestId('closet-remake-comment').fill('そでを みじかく');
  await page.getByTestId('closet-remake-go').click();
  // 注文の演出（「つくる」と同じ）: 伝票 → チケットを切る
  const show = page.getByTestId('order-show');
  await expect(show).toBeVisible();
  await expect(show).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await expect(page.getByTestId('order-ticket')).toHaveCount(1);
  await expect(page.getByTestId('order-ticket-count')).toContainText('チケット 1 まい つかったよ（のこり 1 まい）');
  await page.getByTestId('order-ok').click();
  // チケットを切ったら、服の画面だけ閉じて、クローゼットに残る（v0.78.0。その前は、ホームへ）
  await expect(page.getByTestId('closet-item-sheet')).toHaveCount(0);
  await expect(page.getByTestId('closet')).toBeVisible();
  expect((await fakeState(page))!.user.tickets).toBe(1);
  // 届く（ホームでは、30 秒おきの聞き直しを待つ）: 同じ名前の服が 2 点
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await dismissReveal(page);
  if ((await page.getByTestId('closet').count()) === 0) await openCloset(page);
  await expect(items(page)).toHaveCount(2, { timeout: 20_000 });
  await expect(items(page).nth(0)).toContainText('うみのトップス');
  await expect(items(page).nth(1)).toContainText('うみのトップス');
});

test('リメイク: チケットが無いときは、押せない。サーバーが古いときは、ボタンの代わりに、理由が出る', async ({ page }) => {
  await openHome(page, { tickets: 1 });
  await makeTop(page);
  await openCloset(page);
  await items(page).first().click();
  await page.getByTestId('closet-remake').click();
  await expect(page.getByTestId('closet-remake-tickets')).toContainText('のこり 0 まい');
  await expect(page.getByTestId('closet-remake-go')).toBeDisabled();
  // 古いサーバー
  await page.evaluate(() => localStorage.setItem('dressup_fake_options', JSON.stringify({ delayMs: 300, planMs: 200, noRemake: true })));
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await openCloset(page);
  await items(page).first().click();
  await expect(page.getByTestId('closet-name')).toBeVisible();
  await openMore(page);
  await expect(page.getByTestId('closet-fit')).toBeEnabled();
  await expect(page.getByTestId('closet-remake')).toHaveCount(0);
  // だまって消さずに、理由を出す
  await expect(page.getByTestId('closet-remake-old')).toContainText('サーバーが ふるい');
});
