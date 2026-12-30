/**
 * E2Eテスト: コラボ（べつの利用者 2 人の写真で、集合写真を 1 枚。v0.80.0）。裏側は、端末の中だけで動く偽物
 * さそう側: アルバム → コラボ → さそう → 写真を選ぶ → コードを つくる → 数字 4 けた（にせの あいて が、collabJoinMs のあとに参加する）→ 届く
 * さそわれた側: アルバム → コラボ → コードを いれる（1111）→ 写真を選ぶ → つくる（チケットは使わない）→ 届く。古いリンク（?collab=FAKECOLLAB）も開ける（v0.90.0）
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
// アルバムの「コラボ」→ 札の「さそう」
const invite = async (page: Page) => {
  await page.getByTestId('album-collab').click();
  await page.getByTestId('album-collab-invite').click();
};
const inside = async (page: Page, testId: string, width: number, height: number) => {
  const box = (await page.getByTestId(testId).first().boundingBox())!;
  expect([box.x >= 0, box.x + box.width <= width, box.y >= 0, box.y + box.height <= height]).toEqual([true, true, true, true]);
};

test('さそう: アルバム → コラボ → さそう → 1 枚選ぶ → コードを つくる（チケットは減らない）→ 4 けたのコードと「おくる」→ あいてが選ぶと 1 枚減って「つくっているよ」→ 届く → アルバムに 🤝', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __shared: unknown[] }).__shared = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: unknown) => void (window as unknown as { __shared: unknown[] }).__shared.push(data) });
  });
  await toAlbum(page, { tickets: 3, collabJoinMs: 5000 });
  await shot(page, 'a-album');
  await invite(page);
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
  await expect(page.getByTestId('collab-code')).toHaveText('1234');
  await expect(page.getByTestId('collab-qr')).toHaveCount(0);
  await shot(page, 'd-invite');
  await page.getByTestId('collab-send').click();
  const shared = await page.evaluate(() => (window as unknown as { __shared: { url?: string; text: string }[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].url).toBeUndefined(); // リンクは、送らない
  expect(shared[0].text).toBe('コラボ:1234');
  // にせの あいて が、写真を選んだ
  await expect(page.getByTestId('collab-joined')).toContainText('みおが えらんだよ！ つくっているよ', { timeout: 20_000 });
  await shot(page, 'e-joined');
  await page.getByTestId('collab-invite-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await expect(page.getByTestId('album-collab-mark')).toHaveCount(1);
  await shot(page, 'f-album-after');
  // チケットは、あいてが選んだ時に 1 枚（3 → 写真 1 → コラボ 1 = のこり 1）。コラボの写真は、次のコラボには選べない
  await invite(page);
  await expect(page.getByTestId('album-collab-tickets')).toContainText('のこり 1 まい');
  await expect(page.locator('[data-testid="album-item"]:has([data-testid="album-collab-mark"])')).toBeDisabled();
});

test('さそう: つくったコードは、とじても のこる（もう一度「コラボ」で、同じ画面）。とりけす と、次は選ぶ画面', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await invite(page);
  await page.getByTestId('album-item').first().click();
  await page.getByTestId('album-collab-make').click();
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-invite')).toBeVisible();
  await page.getByTestId('collab-invite-close').click();
  // まっている間は、「さそう」は押せない（v0.96.6）。出しているコラボの行から開く
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-invite')).toBeDisabled();
  await expect(page.getByTestId('album-collab-waiting')).toHaveText('まっている あいだは、あたらしく さそえないよ');
  await shot(page, 'waiting-menu');
  await page.getByTestId('album-collab-mine').click();
  await expect(page.getByTestId('collab-invite')).toBeVisible();
  await page.getByTestId('collab-revoke').click();
  await expect(page.getByTestId('collab-invite')).toHaveCount(0);
  await invite(page);
  await expect(page.getByTestId('album-collab-bar')).toBeVisible();
});

test('さそわれた: アルバム → コラボ → コードを いれる。ちがうコードは「コードが ちがうよ」。1111 → あいての写真（大きく）と お題 → 選んで「つくる」→ 届く → アルバムに 🤝', async ({ page }) => {
  await toAlbum(page, { tickets: 1 });
  await page.getByTestId('album-collab').click();
  await shot(page, 'u-menu');
  await page.getByTestId('album-collab-enter').click();
  await expect(page.getByTestId('collab-code-go')).toBeDisabled();
  await page.getByTestId('collab-code-input').fill('9876');
  await page.getByTestId('collab-code-go').click();
  await expect(page.getByTestId('collab-code-wrong')).toHaveText('コードが ちがうよ');
  await page.getByTestId('collab-code-input').fill('1111');
  await shot(page, 'v-enter');
  await page.getByTestId('collab-code-input').press('Enter');
  await expect(page.getByTestId('collab-join-style')).toContainText('おだい: みんなで ピース');
  await expect(page.getByTestId('collab-join-style')).toContainText('えの ふんいき: クレヨン');
  // あいての写真は、自分の写真（選ぶ札）より大きい
  const theirs = (await page.getByTestId('collab-join-photos').locator('.collab-photo').first().boundingBox())!;
  const mine = (await page.getByTestId('collab-join-pick').first().boundingBox())!;
  expect(theirs.width).toBeGreaterThan(mine.width * 1.5);
  await page.getByTestId('collab-join-pick').first().click();
  await shot(page, 'w-join-code');
  await page.getByTestId('collab-join-make').click();
  await expect(page.getByTestId('collab-join-done')).toContainText('つくっているよ！');
  await page.getByTestId('collab-join-close-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await expect(page.getByTestId('album-collab-mark')).toHaveCount(1);
  // 同じコードは、もう使えない。自分のコードは、入れられない
  await page.getByTestId('album-collab').click();
  await page.getByTestId('album-collab-enter').click();
  await page.getByTestId('collab-code-input').fill('1111');
  await page.getByTestId('collab-code-go').click();
  await expect(page.getByTestId('collab-join-message')).toHaveText('この コラボは もう つかわれたよ');
});

test('あいてに みせるもの（v0.107.0）: はじめは「ぜんぶ」。3 つから選べる（スマホの縦でも、1 列に収まる）。お題が ひみつ・写真が ひみつ の さそい', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await page.setViewportSize({ width: 360, height: 640 });
  await invite(page);
  await page.getByTestId('album-item').first().click();
  await page.getByTestId('album-collab-make').click();
  const shows = page.getByTestId('album-collab-show');
  await expect(shows).toHaveCount(3);
  await expect(shows.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await shows.nth(1).scrollIntoViewIfNeeded();
  const tops = await shows.evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await shows.nth(1).click();
  await expect(shows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await inside(page, 'album-collab-show', 360, 640);
  await shot(page, 'show-style');
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-code')).toHaveText('1234');
  await page.getByTestId('collab-invite-close').click();
  const enter = async (code: string) => {
    await page.getByTestId('album-collab').click();
    await page.getByTestId('album-collab-enter').click();
    await page.getByTestId('collab-code-input').fill(code);
    await page.getByTestId('collab-code-go').click();
  };
  await enter('5555');
  await expect(page.getByTestId('collab-join-secret')).toHaveText('おだい: ひみつ（できてからの おたのしみ）');
  await expect(page.getByTestId('collab-join-style')).toHaveCount(0);
  await page.getByTestId('collab-join-decline').click();
  await enter('6666');
  await expect(page.getByTestId('collab-join-hidden')).toContainText('あいての しゃしんは ひみつ');
  await expect(page.getByTestId('collab-join-photos')).toHaveCount(0);
  await expect(page.getByTestId('collab-join-style')).toContainText('おだい: みんなで ピース');
  await shot(page, 'hidden-join');
});

test('さそわれた → あそびに いって つくる（v0.107.0）: 「あとで」・読み込み直しでも さそいが残る → 遊ぶ画面で「コラボに もどる」→ そのまま の写真を撮って もどる → 2 枚から選んで つくる', async ({ page }) => {
  await toAlbum(page, { tickets: 1 });
  await page.getByTestId('album-collab').click();
  await page.getByTestId('album-collab-enter').click();
  await page.getByTestId('collab-code-input').fill('1111');
  await page.getByTestId('collab-code-go').click();
  await expect(page.getByTestId('collab-join-pick')).toHaveCount(1);
  await page.getByTestId('collab-join-no').click();
  await page.reload();
  await page.getByTestId('home-album').click();
  await page.getByTestId('album-collab').click({ timeout: 60_000 });
  await expect(page.getByTestId('album-collab-enter')).toContainText('さそいの つづき');
  await page.getByTestId('album-collab-enter').click();
  await expect(page.getByTestId('collab-join-pick')).toHaveCount(1);
  await shot(page, 'play-join');
  await page.getByTestId('collab-join-play').click();
  await expect(page.getByTestId('collab-back')).toBeVisible({ timeout: 60_000 });
  // 撮らなくても もどれる
  await page.getByTestId('collab-back').click();
  await expect(page.getByTestId('collab-join-pick')).toHaveCount(1);
  await page.getByTestId('collab-join-play').click();
  await expect(page.getByTestId('collab-back')).toBeVisible();
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await shot(page, 'play-back');
  await page.setViewportSize({ width: 390, height: 844 });
  await inside(page, 'collab-back', 390, 844);
  await shot(page, 'play-back-phone');
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.getByTestId('screenshot-button').click();
  await page.getByTestId('pose-asis').click();
  await expect(page.getByTestId('pose-asis-album')).toHaveText('コラボに もどる', { timeout: 30_000 });
  await page.getByTestId('pose-asis-album').click();
  await expect(page.getByTestId('collab-join-pick')).toHaveCount(2);
  await page.getByTestId('collab-join-pick').first().click();
  await page.getByTestId('collab-join-make').click();
  await expect(page.getByTestId('collab-join-done')).toBeVisible();
  await page.getByTestId('collab-join-close-ok').click();
  await expect(page.getByTestId('reveal-album')).toHaveText('アルバムで みる', { timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-enter')).toContainText('コードを いれる');
});

test('さそわれた → 遊ぶ画面で ポーズを頼む（v0.107.0）: 届いた写真の「コラボに もどる」で、参加の窓に もどる', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await page.goto(`${FAKE}&collab=FAKECOLLAB`);
  await page.getByTestId('collab-join-play').click({ timeout: 60_000 });
  await expect(page.getByTestId('collab-back')).toBeVisible({ timeout: 60_000 });
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.getByTestId('screenshot-button').click();
  await page.locator('[data-testid="pose-tile"][data-pose="random"]').click();
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal-album')).toHaveText('コラボに もどる', { timeout: 45_000 });
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('collab-join-pick')).toHaveCount(2);
});

test('さそわれた（古いリンク）: リンクを開く → あいての写真と、自分の写真 → 選んで「つくる」（チケットは使わない）→ 届く → アルバムに 🤝。読み込み直しても、また出ない', async ({ page }) => {
  await toAlbum(page, { tickets: 1 });
  await page.goto(`${FAKE}&collab=FAKECOLLAB`);
  await expect(page.getByTestId('collab-join')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('collab-join-photos').locator('.collab-photo')).toHaveCount(1);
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

test('スマホの縦（360×640）でも、帯・さそう画面・札・コードを入れる窓・参加の窓が、画面に収まる', async ({ page }) => {
  await toAlbum(page, { tickets: 2 });
  await page.setViewportSize({ width: 360, height: 640 });
  await shot(page, 'p-phone-album');
  for (const id of ['album-collab', 'album-group', 'album-select', 'album-close']) if (await page.getByTestId(id).count()) await inside(page, id, 360, 640);
  await invite(page);
  await page.getByTestId('album-item').first().click();
  for (const id of ['album-collab-make', 'album-collab-cancel']) await inside(page, id, 360, 640);
  await shot(page, 'q-phone-picking');
  await page.getByTestId('album-collab-make').click();
  await page.getByTestId('album-collab-style-make').scrollIntoViewIfNeeded();
  await shot(page, 'r-phone-style');
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-code')).toBeVisible();
  for (const id of ['collab-code', 'collab-send', 'collab-copy', 'collab-invite-close']) await inside(page, id, 360, 640);
  await page.getByTestId('collab-revoke').scrollIntoViewIfNeeded();
  await shot(page, 's-phone-invite');
  await page.getByTestId('collab-invite-close').click();
  await page.getByTestId('album-collab').click();
  for (const id of ['album-collab-invite', 'album-collab-enter', 'album-collab-menu-close']) await inside(page, id, 360, 640);
  await shot(page, 'x-phone-menu');
  await page.getByTestId('album-collab-enter').click();
  await page.getByTestId('collab-code-input').fill('1111');
  for (const id of ['collab-code-input', 'collab-code-go', 'collab-code-no']) await inside(page, id, 360, 640);
  await shot(page, 'y-phone-enter');
  await page.getByTestId('collab-code-go').click();
  await page.getByTestId('collab-join-pick').first().click();
  // 開いたままで、あいての写真（大きく）と お題 が見える。下の「つくる」は、スクロールして押す（前の版と同じ）
  await page.getByTestId('collab-join-close').scrollIntoViewIfNeeded();
  for (const id of ['collab-join-photos', 'collab-join-style', 'collab-join-close']) await inside(page, id, 360, 640);
  await shot(page, 't-phone-join');
  await page.getByTestId('collab-join-make').scrollIntoViewIfNeeded();
  for (const id of ['collab-join-make', 'collab-join-no']) await inside(page, id, 360, 640);
  await shot(page, 'z-phone-join-bottom');
});

test('いま だしている コラボ: コードを作って閉じる → コラボの札に 写真とコード → 押すと、さそう画面 → とりけす と「ないよ」（v0.96.4）', async ({ page }) => {
  await toAlbum(page, { tickets: 3, collabJoinMs: 600_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-mine-none')).toHaveText('いま だしている コラボは ないよ');
  await page.getByTestId('album-collab-invite').click();
  await page.getByTestId('album-item').first().click();
  await page.getByTestId('album-collab-make').click();
  await page.getByTestId('album-collab-style-make').click();
  await expect(page.getByTestId('collab-code')).toHaveText('1234');
  await page.getByTestId('collab-invite-close').click();
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-mine-code')).toHaveText('1234');
  await expect(page.getByTestId('album-collab-mine').locator('.collab-photo')).toHaveCount(1);
  await inside(page, 'album-collab-mine', 390, 844);
  await shot(page, 'mine-menu');
  await page.getByTestId('album-collab-mine').click();
  await expect(page.getByTestId('album-collab-menu')).toHaveCount(0);
  await expect(page.getByTestId('collab-code')).toHaveText('1234');
  await page.getByTestId('collab-revoke').click();
  await expect(page.getByTestId('collab-invite')).toHaveCount(0);
  await page.getByTestId('album-collab').click();
  await expect(page.getByTestId('album-collab-mine-none')).toBeVisible();
});
