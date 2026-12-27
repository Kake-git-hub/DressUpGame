/**
 * E2Eテスト: ひろばの言葉（v0.96.0）。フレンドひろば の チャット・ドールへのハート・おてがみ。
 * 裏側は、端末の中だけで動く偽物（FAKEROOM に にせの子が 2 体。1 体めが返事をする）
 */
import { test, expect, type Page } from '@playwright/test';
import { FAKE, openHome } from './helpers';

const DOLL = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="250"><rect width="100" height="250" rx="40" fill="#9b6bff"/></svg>')}`;
const canvas = (page: Page) => page.getByTestId('plaza-canvas');
type Spot = { x: number; y: number; mine: boolean };
const spots = (page: Page) => canvas(page).evaluate((el) => (el as HTMLCanvasElement & { plazaSpots: () => Spot[] }).plazaSpots());

// Google でログインして、FAKEROOM に自分のドールを出した利用者として、その ひろば を開く（doll = false なら、出していない）
async function openRoom(page: Page, { doll = true, rules = true } = {}) {
  await page.addInitScript(
    ([picture, withDoll, seen]) => {
      localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true }));
      if (seen) localStorage.setItem('dressup_plaza_rules', '1');
      if (withDoll && !localStorage.getItem('dressup_fake_backend')) {
        localStorage.setItem('dressup_fake_backend', JSON.stringify({ user: { userCode: 'ABCD2345', tickets: 5, free: 5, lots: [], admin: false, albumMax: 20 }, jobs: [], items: [], seen: [], counter: 0, roomDolls: { FAKEROOM: picture } }));
      }
    },
    [DOLL, doll, rules] as const,
  );
  await openHome(page, {}, `${FAKE}&plaza=FAKEROOM&openExternalBrowser=1`);
  await expect(page.getByTestId('plaza-screen')).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute('data-ready', '1', { timeout: 30_000 });
}
// ほかの子のドールを押して、札を出す（歩いているので、外れたら やり直す）
async function pressOther(page: Page) {
  await expect(async () => {
    if (await page.getByTestId('plaza-card').count()) await page.getByTestId('plaza-card-layer').click({ position: { x: 5, y: 300 } });
    const spot = (await spots(page)).find((s) => !s.mine)!;
    await canvas(page).click({ position: { x: spot.x, y: spot.y }, timeout: 2000 });
    await expect(page.getByTestId('plaza-card-heart')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
}

test('チャット: はじめに きまりの札。送ると、自分と にせの子の言葉が、吹き出しと一覧に出る', async ({ page }) => {
  await openRoom(page, { rules: false });
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  await page.getByTestId('plaza-chat-input').fill('こんにちは');
  await page.getByTestId('plaza-chat-send').click();
  await expect(page.getByTestId('plaza-rules')).toBeVisible();
  await page.getByTestId('plaza-rules-ok').click();
  await expect(canvas(page)).toHaveAttribute('data-lines', '2', { timeout: 10_000 });
  await expect(canvas(page)).toHaveAttribute('data-bubbles', '2');
  await page.screenshot({ path: 'test-results/plaza-chat-bubbles.png' });
  // v0.96.1: 吹き出しは、時間がたっても残る（前は 6 秒で消えた）。押すと、その吹き出しだけ閉じる
  await page.waitForTimeout(7000);
  await expect(canvas(page)).toHaveAttribute('data-bubbles', '2');
  type Said = { pid: string; x: number; y: number; mine: boolean };
  const said = await canvas(page).evaluate((el) => (el as HTMLCanvasElement & { plazaBubbles: () => Said[] }).plazaBubbles());
  const mineBubble = said.find((b) => b.mine)!;
  await canvas(page).click({ position: { x: mineBubble.x, y: mineBubble.y } });
  await expect(canvas(page)).toHaveAttribute('data-bubbles', '1');
  await expect(page.getByTestId('plaza-card')).toHaveCount(0);
  await page.getByTestId('plaza-chat-log-open').click();
  await expect(page.getByTestId('plaza-chat-line')).toHaveCount(2);
  await expect(page.getByTestId('plaza-chat-line').first()).toContainText('こんにちは');
  await page.screenshot({ path: 'test-results/plaza-chat-log.png' });
  // 言葉の中身では、断られない（v0.102.0）
  await page.getByTestId('plaza-chat-log-close').click();
  await page.getByTestId('plaza-chat-input').fill('ばか 090-1234-5678');
  await page.getByTestId('plaza-chat-input').press('Enter');
  await expect(canvas(page)).toHaveAttribute('data-lines', '4', { timeout: 10_000 });
  await expect(page.getByTestId('plaza-chat-error')).toHaveCount(0);
  await expect(page.getByTestId('plaza-chat-input')).toHaveValue('');
});

test('ドールを押して ハートを贈ると、もらった数が増える', async ({ page }) => {
  await openRoom(page);
  await pressOther(page);
  await expect(page.getByTestId('plaza-card-hearts')).toHaveText('♥ 0');
  await page.screenshot({ path: 'test-results/plaza-card.png' });
  await page.getByTestId('plaza-card-heart').click();
  await expect(page.getByTestId('plaza-card-hearts')).toHaveText('♥ 1', { timeout: 10_000 });
  // 札は、画面の中に収まっている
  const card = (await page.getByTestId('plaza-card').boundingBox())!;
  const screen = (await page.getByTestId('plaza-screen').boundingBox())!;
  expect(card.x).toBeGreaterThanOrEqual(screen.x);
  expect(card.y).toBeGreaterThanOrEqual(screen.y);
  expect(card.x + card.width).toBeLessThanOrEqual(screen.x + screen.width);
  expect(card.y + card.height).toBeLessThanOrEqual(screen.y + screen.height);
});

test('おてがみ: ドールの札から送ると、返事が届く。上の ✉ から、相手の一覧を開ける', async ({ page }) => {
  await openRoom(page);
  await pressOther(page);
  await page.getByTestId('plaza-card-mail').click();
  await page.getByTestId('plaza-mail-input').fill('あそぼう');
  await page.getByTestId('plaza-mail-send').click();
  await expect(page.getByTestId('plaza-mail-line')).toHaveCount(2, { timeout: 10_000 });
  await expect(page.getByTestId('plaza-mail-line').last()).toHaveText('おてがみ ありがとう！');
  await page.screenshot({ path: 'test-results/plaza-mail.png' });
  await page.getByTestId('plaza-mail-close').click();
  await page.getByTestId('plaza-mail-open').click();
  await expect(page.getByTestId('plaza-mail-row')).toHaveCount(1);
});

test('ドールを出していない子には、チャットの欄のかわりに ひとこと。札に おてがみ は出ない', async ({ page }) => {
  await openRoom(page, { doll: false });
  await expect(page.getByTestId('plaza-chat-hint')).toBeVisible();
  await expect(page.getByTestId('plaza-chat-bar')).toHaveCount(0);
  await pressOther(page);
  await expect(page.getByTestId('plaza-card-mail')).toHaveCount(0);
});

test.describe('スマホの縦', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('チャットの欄と一覧が、画面に収まる', async ({ page }) => {
    await openRoom(page);
    const bar = (await page.getByTestId('plaza-chat-bar').boundingBox())!;
    expect(bar.x).toBeGreaterThanOrEqual(0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(390);
    expect(bar.y + bar.height).toBeLessThanOrEqual(844);
    await page.getByTestId('plaza-chat-input').fill('やあ');
    await page.getByTestId('plaza-chat-send').tap();
    await expect(canvas(page)).toHaveAttribute('data-lines', '2', { timeout: 10_000 });
    await page.screenshot({ path: 'test-results/plaza-chat-phone.png' });
  });
});
