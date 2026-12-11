/**
 * E2Eテスト: コラボ（べつの利用者 2 人の写真で、集合写真を 1 枚。v0.80.0）。裏側は、端末の中だけで動く偽物
 * さそう側: アルバム → コラボ → 写真を選ぶ → リンクを つくる → QR（にせの あいて が、collabJoinMs のあとに参加する）→ 届く
 * さそわれた側: ?collab=FAKECOLLAB を開く → 写真を選ぶ → つくる（チケットは使わない）→ 届く
 * SHOTS=<フォルダ> を付けると、画面の写真を残す（作者に見せる用）。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { FAKE, openHome, play, wear } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
// ホーム → あそぶ → 服を着る → ポーズの絵を 1 枚（チケット 1 枚）→ アルバム
async function toAlbum(page: Page, options: Parameters<typeof openHome>[1]) {
  await openHome(page, options);
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await page.locator('[data-testid="pose-tile"][data-pose="random"]').click();
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(1);
}
const inside = async (page: Page, testId: string, width: number, height: number) => {
  const box = (await page.getByTestId(testId).boundingBox())!;
  expect([box.x >= 0, box.x + box.width <= width, box.y >= 0, box.y + box.height <= height]).toEqual([true, true, true, true]);
};

test('さそう: アルバム → コラボ → 1 枚選ぶ → リンクを つくる（チケットは減らない）→ QR と「おくる」→ あいてが選ぶと 1 枚減って「つくっているよ」→ 届く → アルバムに 🤝', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __shared: unknown[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: unknown) => void (window as unknown as { __shared: unknown[] }).__shared.push(data) });
  });
  await toAlbum(page, { tickets: 3, collabJoinMs: 5000 });
  await shot(page, 'a-album');
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-tickets')).toContainText('のこり 2 まい');
  await expect(page.getByTestId('album-collab-make')).toBeDisabled();
  await page.getByTestId('album-item').first().click();
  await expect(page.getByTestId('album-collab-count')).toContainText('1 / 2');
  await shot(page, 'b-picking');
  await page.getByTestId('album-collab-make').click();
  await expect(page.getByTestId('album-collab-note')).toHaveText('あいてが しゃしんを えらんだら、🎫 1 まい つかうよ');
  await shot(page, 'c-style');
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-invite')).toBeVisible();
  await expect(page.getByTestId('collab-qr').locator('svg')).toBeVisible();
  await shot(page, 'd-invite');
  await page.getByTestId('collab-send').click();
  const shared = await page.evaluate(() => (window as unknown as { __shared: { url: string; text: string }[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].url).toMatch(/\/DressUpGame\/\?collab=FAKEMINE&openExternalBrowser=1$/);
  expect(shared[0].text).toBe('いっしょに コラボしゃしんを とろう！');
  // にせの あいて が、写真を選んだ
  await expect(page.getByTestId('collab-joined')).toContainText('あいてが えらんだよ！ つくっているよ', { timeout: 20_000 });
  await shot(page, 'e-joined');
  await page.getByTestId('collab-invite-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await expect(page.getByTestId('album-collab-mark')).toHaveCount(1);
  await shot(page, 'f-album-after');
  // チケットは、あいてが選んだ時に 1 枚（3 → 写真 1 → コラボ 1 = のこり 1）。コラボの写真は、次のコラボには選べない
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-tickets')).toContainText('のこり 1 まい');
  await expect(page.locator('[data-testid="album-item"]:has([data-testid="album-collab-mark"])')).toBeDisabled();
});

test('さそう: つくったリンクは、とじても のこる（もう一度「コラボ」で、同じ画面）。とりけす と、次は選ぶ画面', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await page.getByTestId('album-collab').click();
  await page.getByTestId('album-item').first().click();
  await page.getByTestId('album-collab-make').click();
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-invite')).toBeVisible();
  await page.getByTestId('collab-invite-close').click();
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('collab-invite')).toBeVisible();
  await page.getByTestId('collab-revoke').click();
  await expect(page.getByTestId('collab-invite')).toHaveCount(0);
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-bar')).toBeVisible();
});

test('さそわれた: リンクを開く → あいての写真と、自分の写真 → 選んで「つくる」（チケットは使わない）→ 届く → アルバムに 🤝。読み込み直しても、また出ない', async ({ page }) => {
  await toAlbum(page, { tickets: 1 });
  await page.goto(`${FAKE}&collab=FAKECOLLAB`);
  await expect(page.getByTestId('collab-join')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('collab-join-photos').locator('.collab-photo')).toHaveCount(1);
  await expect(page.getByTestId('collab-join-from')).toHaveText('にせの ともだち からの おさそいだよ'); // さそった人の なまえ（v0.89.0）
  expect(page.url()).not.toContain('collab='); // 読んだら、URL から消す
  await expect(page.getByTestId('collab-join-make')).toBeDisabled();
  await page.getByTestId('collab-join-pick').first().click();
  await shot(page, 'g-join');
  await page.getByTestId('collab-join-make').click();
  await expect(page.getByTestId('collab-join-done')).toContainText('つくっているよ！ できたら アルバムに とどくよ');
  await shot(page, 'h-join-done');
  await page.getByTestId('collab-join-close-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await expect(page.getByTestId('album-collab-mark')).toHaveCount(1);
  // 大きく見ると、だれとの コラボか（v0.89.0）
  await page.locator('[data-testid="album-item"]', { has: page.getByTestId('album-collab-mark') }).click();
  await expect(page.getByTestId('album-from')).toHaveText('🤝 にせの ともだち との コラボ');
  await page.getByTestId('album-back').click();
  // チケットは、減っていない（1 枚 → 写真で 0 枚のまま）。コラボの入り口は、チケットが無くても出る（作るときに足りないと言う）
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('collab-join')).toHaveCount(0);
});

test('さそわれた: もう使われたリンクは「もう つかわれたよ」。あいてのチケットが足りないときは、知らせて、そのまま', async ({ page }) => {
  await toAlbum(page, { tickets: 1 });
  await page.goto(`${FAKE}&collab=FAKEUSED`);
  await expect(page.getByTestId('collab-join-message')).toHaveText('この コラボは もう つかわれたよ', { timeout: 60_000 });
  await page.getByTestId('collab-join-ok').click();
  await expect(page.getByTestId('collab-join')).toHaveCount(0);
  await page.goto(`${FAKE}&collab=FAKENOTICKET`);
  await page.getByTestId('collab-join-pick').first().click({ timeout: 60_000 });
  await page.getByTestId('collab-join-make').click();
  await expect(page.getByTestId('collab-join-message')).toHaveText('あいての チケットが たりないよ。あいてに つたえてね');
  await expect(page.getByTestId('collab-join-make')).toBeEnabled();
});

test('古いサーバー（noCollab）: 「コラボ」のボタンが出ない。リンクを開くと「まだ つかえないよ」', async ({ page }) => {
  await toAlbum(page, { tickets: 1, noCollab: true });
  await expect(page.getByTestId('album-select')).toBeVisible();
  await expect(page.getByTestId('album-collab')).toHaveCount(0);
  await page.goto(`${FAKE}&collab=FAKECOLLAB`);
  await expect(page.getByTestId('collab-join-message')).toHaveText('コラボは まだ つかえないよ（サーバーが ふるい はんだよ）', { timeout: 60_000 });
});

test('スマホの縦（360×640）でも、帯・さそう画面・リンクの窓が、画面に収まる', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await page.setViewportSize({ width: 360, height: 640 });
  await shot(page, 'p-phone-album');
  for (const id of ['album-collab', 'album-group', 'album-select', 'album-close']) if (await page.getByTestId(id).count()) await inside(page, id, 360, 640);
  await page.getByTestId('album-collab').click();
  await page.getByTestId('album-item').first().click();
  for (const id of ['album-collab-make', 'album-collab-cancel']) await inside(page, id, 360, 640);
  await shot(page, 'q-phone-picking');
  await page.getByTestId('album-collab-make').click();
  await page.getByTestId('album-collab-style-make').scrollIntoViewIfNeeded();
  await shot(page, 'r-phone-style');
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-qr')).toBeVisible();
  for (const id of ['collab-qr', 'collab-send', 'collab-copy', 'collab-invite-close']) await inside(page, id, 360, 640);
  await page.getByTestId('collab-revoke').scrollIntoViewIfNeeded();
  await shot(page, 's-phone-invite');
  await page.goto(`${FAKE}&collab=FAKECOLLAB`);
  await page.getByTestId('collab-join-pick').first().click({ timeout: 60_000 });
  await page.getByTestId('collab-join-make').scrollIntoViewIfNeeded();
  for (const id of ['collab-join-make', 'collab-join-no', 'collab-join-close']) await inside(page, id, 360, 640);
  await shot(page, 't-phone-join');
});
