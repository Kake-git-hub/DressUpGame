/**
 * E2Eテスト: ぶんせき（管理者だけ。Google でログインした管理者の端末）。裏側は偽物（この端末の利用者と、見本の利用者 3 人）
 */
import { test, expect, type Page } from '@playwright/test';
import { openHome, openStudio, order } from './helpers';

const loggedIn = (page: Page) =>
  page.addInitScript(() => {
    if (!localStorage.getItem('dressup_fake_account')) localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true }));
  });

test('管理者でなければ、ぶんせきのボタンは出ない', async ({ page }) => {
  await loggedIn(page);
  await openHome(page);
  await openStudio(page);
  await expect(page.getByTestId('studio-tickets')).toContainText('のこり');
  await expect(page.getByTestId('account-section')).toBeVisible();
  await expect(page.getByTestId('stats-open')).toHaveCount(0);
});

test('管理者でも、Google でログインしていなければ、中身は見せない', async ({ page }) => {
  await openHome(page, { admin: true });
  await openStudio(page);
  await page.getByTestId('stats-open').click();
  await expect(page.getByTestId('stats-error')).toContainText('Google で ログインした 管理者の端末だけ');
  await expect(page.getByTestId('stats-user-table')).toHaveCount(0);
  await page.getByTestId('stats-close').click();
  await expect(page.getByTestId('admin-stats')).toHaveCount(0);
});

test('管理者: 利用者ごとの頼んだ回数・画像の呼び出し・チケットの残りが見え、さがす・ならべかえ・しぼりこみができる', async ({ page }) => {
  await loggedIn(page);
  await openHome(page, { admin: true });
  await openStudio(page);
  await order(page);
  await page.getByTestId('stats-open').click();
  await expect(page.getByTestId('stats-users')).toContainText('4');
  await expect(page.getByTestId('stats-images')).toContainText('上限 100');
  await expect(page.getByTestId('stats-chart-jobs')).toBeVisible();
  const rows = page.getByTestId('stats-user');
  await expect(rows).toHaveCount(4);
  // 画像の呼び出しの多い順（見本 1 が 21 回でいちばん上）
  await expect(rows.first()).toContainText('sample1@example.com');
  await expect(rows.first().getByTestId('stats-user-images')).toContainText('21');
  // 自分の行: 頼んだ 1 回
  const me = rows.filter({ hasText: 'you@example.com' });
  await expect(me.getByTestId('stats-user-jobs')).toHaveText('1');
  await expect(me).toContainText('管理者');
  // チケットの残りの多い順
  await page.getByTestId('stats-sort').selectOption('tickets');
  await expect(rows.first().getByTestId('stats-user-tickets')).toContainText(/^\d+/);
  // さがす
  await page.getByTestId('stats-search').fill('sample2');
  await expect(rows).toHaveCount(1);
  await page.getByTestId('stats-search').fill('');
  // 匿名の利用者
  await expect(rows.filter({ hasText: '匿名（ログインなし）' })).toHaveCount(1);
  // 行を押すと、その人の頼みだけ
  await expect(page.getByTestId('stats-job')).toHaveCount(2);
  await me.click();
  await expect(page.getByTestId('stats-job')).toHaveCount(1);
  await expect(page.getByTestId('stats-job')).toContainText('you@example.com');
  await page.getByTestId('stats-unpick').click();
  await expect(page.getByTestId('stats-job')).toHaveCount(2);
  // AI の使用量（種類ごとの 1 点あたり・トークンの内訳）
  await expect(page.getByTestId('stats-ai-usd')).toHaveText('$0.8392');
  const clothes = page.locator('[data-testid="stats-ai-kind"][data-kind="clothes"]');
  await expect(clothes).toContainText('1.30'); // 絵の呼び出し 13 回 ÷ 10 点
  await expect(clothes).toContainText('1 / 13');
  await expect(page.getByTestId('stats-ai-row')).toHaveCount(7);
  await page.getByTestId('stats-reload').click();
  await expect(rows).toHaveCount(4);
  await page.getByTestId('stats-close').click();
  await expect(page.getByTestId('admin-stats')).toHaveCount(0);
});

test('サーバーが古いと、「サーバーが古い版です」', async ({ page }) => {
  await loggedIn(page);
  await openHome(page, { admin: true, oldServer: true });
  await openStudio(page);
  const open = page.getByTestId('stats-open');
  if ((await open.count()) === 0) return; // 古いサーバーでは、つくる自体が開かないことがある
  await open.click();
  await expect(page.getByTestId('stats-error')).toContainText('サーバーが古い版');
});
