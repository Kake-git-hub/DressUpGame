/**
 * E2Eテスト: 集合写真（アルバム → しゅうごうしゃしん → 写真を選ぶ → 頼む → 届く → アルバム）。裏側は、端末の中だけで動く偽物
 *
 * 保護者の確認は、いまは出ない（App の ASK_ADULT が false）。本物の AI は呼ばない。
 * SHOTS=<フォルダ> を付けると、画面の写真を残す（作者に見せる用）。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fakeState, openHome, play, wear } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
// ポーズの絵を 1 枚作る（ゲームの画面から）。届いた演出が出るところまで
async function makePose(page: Page, id: string) {
  // 前の写真のチケットを切ったあとは、アルバムにいる（v0.78.0。ホームの上）: 閉じて、遊ぶ画面へもどる
  if (await page.getByTestId('album').isVisible()) await page.getByTestId('album-close').click();
  if (await page.getByTestId('home-screen').isVisible()) await play(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await page.locator(`[data-testid="pose-tile"][data-pose="${id}"]`).click();
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
}
// ホーム → あそぶ → 服を着る → ポーズの絵を count 枚 → アルバム
async function toAlbum(page: Page, count: number, options: Parameters<typeof openHome>[1]) {
  await openHome(page, options);
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  const poses = ['random', 'random', 'random', 'random', 'random'];
  for (let i = 0; i < count; i++) {
    await makePose(page, poses[i]);
    if (i < count - 1) await page.getByTestId('reveal-close').click();
  }
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(count);
}

test('アルバム → しゅうごうしゃしん → 2 枚選ぶ → 頼む → 届く → アルバムに集合写真（横長）。集合写真は、次には選べない', async ({ page }) => {
  await toAlbum(page, 3, { tickets: 5 });
  await shot(page, 'a-album');
  await page.getByTestId('album-group').click();
  await expect(page.getByTestId('album-group-tickets')).toContainText('のこり 2 まい');
  await expect(page.getByTestId('album-group-make')).toBeDisabled();
  const items = page.getByTestId('album-item');
  const ids = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-item')!));
  await items.nth(2).click();
  await expect(page.getByTestId('album-group-make')).toBeDisabled(); // 1 枚では頼めない
  await items.nth(0).click();
  await expect(items.nth(2).getByTestId('album-pick')).toHaveText('1');
  await expect(items.nth(0).getByTestId('album-pick')).toHaveText('2');
  await expect(page.getByTestId('album-group-count')).toContainText('2 / 4');
  await expect(page.getByTestId('album-big')).toHaveCount(0); // 選んでいる間は、大きく開かない
  await shot(page, 'b-picking');
  await page.getByTestId('album-group-make').click();
  // ポーズの札（v0.58.0）: 写真と同じ おまかせ・じゆうに（はじめは おまかせ）。じゆうに で、文を書く
  const style = page.getByTestId('album-group-style');
  await expect(style).toBeVisible();
  await expect(style.locator('[data-testid="album-group-pose"][aria-pressed="true"]')).toHaveAttribute('data-pose', 'random');
  await expect(style.getByTestId('album-group-theme')).toHaveCount(0);
  await style.locator('[data-pose="custom"]').click();
  await expect(page.getByTestId('album-group-style-make')).toBeDisabled();
  await page.getByTestId('album-group-pose-text').fill('うみで みんなで ジャンプ');
  await shot(page, 'b2-style');
  await page.getByTestId('album-group-style-make').click();
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  const show = page.getByTestId('order-show');
  await expect(show).toHaveAttribute('data-phase', 'ordering');
  await expect(show.locator('.order-shop-name')).toHaveText('📷 しゃしんやさん');
  await expect(page.getByTestId('order-slip')).toContainText('しゅうごうしゃしん（2にん）');
  await expect(page.getByTestId('order-slip')).toContainText('うみで みんなで ジャンプ');
  await shot(page, 'c-ordering');
  await expect(show).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await expect(page.getByTestId('order-ticket-count')).toHaveText('チケット 1 まい つかったよ（のこり 1 まい）');
  await expect(show).toContainText('できたら アルバムに とどくよ');
  await shot(page, 'd-ticket');
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('album-group-bar')).toHaveCount(0);
  // チケットを切ったあとの OK で、アルバムにもどる（v0.78.0。その前は、ホームへ）
  await expect(page.getByTestId('album')).toBeVisible();
  // できるまでは、一覧の先頭（できたら入る所）に、進み具合の円（v0.58.0）
  await expect(page.locator('.album-grid > *').first()).toHaveAttribute('data-testid', 'making-tile');
  await shot(page, 'd2-making');
  // 届く（写真屋さんが届ける。ポーズの写真と同じ知らせ）
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('reveal')).toContainText('あたらしい しゃしんが とどいたよ！');
  await expect(page.getByTestId('reveal-try')).toHaveCount(0);
  await shot(page, 'e-reveal');
  const state = (await fakeState(page))!;
  expect([state.user.tickets, state.jobs[0].group]).toEqual([1, { itemIds: [ids[2], ids[0]], pose: 'custom', poseText: 'うみで みんなで ジャンプ' }]); // 選んだ順
  await expect(page.getByTestId('making-tile')).toHaveCount(0);
  await page.getByTestId('reveal-album').click();
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toHaveAttribute('data-group', 'true'); // いちばん新しい = 集合写真
  await shot(page, 'f-album-after');
  // 大きく見る: 横長のまま
  await items.nth(0).click();
  const size = await page.locator('.album-pane:not(.prev):not(.next) img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(size[0]).toBeGreaterThan(size[1]);
  await shot(page, 'g-big');
  await page.getByTestId('album-back').click();
  // 集合写真は、次の集合写真には選べない（ほかは選べる）
  await page.getByTestId('album-group').click();
  await expect(items.nth(0)).toBeDisabled();
  await expect(items.nth(1)).toBeEnabled();
  await page.getByTestId('album-group-cancel').click();
  await expect(page.getByTestId('album-group-bar')).toHaveCount(0);
});

test('写真が 1 枚だけのときは、入り口のボタンが出ない', async ({ page }) => {
  await toAlbum(page, 1, { tickets: 2 });
  await expect(page.getByTestId('album-group')).toHaveCount(0);
});

test('古いサーバー（noGroup）: 「まだ つかえないよ」で、頼めない', async ({ page }) => {
  await toAlbum(page, 2, { tickets: 4, noGroup: true });
  await page.getByTestId('album-group').click();
  await page.getByTestId('album-item').nth(0).click();
  await page.getByTestId('album-item').nth(1).click();
  await expect(page.getByTestId('album-group-old')).toHaveText('まだ つかえないよ');
  await expect(page.getByTestId('album-group-make')).toBeDisabled();
});

test('できなかったら、チケットが戻る', async ({ page }) => {
  await toAlbum(page, 2, { tickets: 3 });
  // ここから先に作るものは、できないことにする（偽物の裏側の設定を書き換えて、読み込み直す）
  await page.evaluate(() => {
    const key = 'dressup_fake_options';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), failCategories: ['__pose'] }));
  });
  await page.reload();
  await page.getByTestId('home-album').click();
  await page.getByTestId('album-group').click();
  await page.getByTestId('album-item').nth(0).click();
  await page.getByTestId('album-item').nth(1).click();
  await page.getByTestId('album-group-make').click();
  await page.getByTestId('album-group-style-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal')).toHaveAttribute('data-kind', 'failed-only', { timeout: 45_000 });
  await expect.poll(async () => (await fakeState(page))!.user.tickets).toBe(1);
});

test('スマホの縦（390×844）でも、下の帯とボタンが画面の幅に収まり、頼める', async ({ page }) => {
  // 写真を作るまでは、いつもの大きさ（着せ替えの画面の操作が、縦では違うため）。アルバムを開いてから、スマホの縦にする
  await toAlbum(page, 2, { tickets: 4 });
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'h-phone-album');
  await page.getByTestId('album-group').click();
  await page.getByTestId('album-item').nth(0).click();
  await page.getByTestId('album-item').nth(1).click();
  await shot(page, 'i-phone-picking');
  for (const id of ['album-group-make', 'album-group-cancel', 'album-close']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
  await page.getByTestId('album-group-make').click();
  // ポーズの札も、画面の幅に収まる（はみ出す分は、札の中でスクロール）
  const card = (await page.locator('.album-style-card').boundingBox())!;
  expect([card.x >= 0, card.x + card.width <= 390, card.y >= 0, card.y + card.height <= 844]).toEqual([true, true, true, true]);
  await shot(page, 'j-phone-style');
  await page.getByTestId('album-group-style-make').scrollIntoViewIfNeeded();
  await page.getByTestId('album-group-style-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
});

test('ポーズを知らないサーバー（版 13）でも、おまかせ・じゆうに の札は出る。頼みには付けない', async ({ page }) => {
  await toAlbum(page, 2, { tickets: 4, noGroupStyle: true });
  await page.getByTestId('album-group').click();
  await page.getByTestId('album-item').nth(0).click();
  await page.getByTestId('album-item').nth(1).click();
  await page.getByTestId('album-group-make').click();
  await expect(page.getByTestId('album-group-pose')).toHaveCount(2);
  await page.getByTestId('album-group-style-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  expect((await fakeState(page))!.jobs[0].group).toEqual({ itemIds: expect.any(Array) });
});

test('写真の画風（v0.64.0）: 集合写真の札に 8 つのタイル。えらんで頼める。せまい画面でも、はみ出さない', async ({ page }) => {
  await toAlbum(page, 2, { tickets: 4 });
  await page.setViewportSize({ width: 360, height: 740 }); // アルバムを開いてから、せまくする
  await page.getByTestId('album-group').click();
  const items = page.getByTestId('album-item');
  await items.nth(0).click();
  await items.nth(1).click();
  await page.getByTestId('album-group-make').click();
  const looks = page.getByTestId('album-group-look');
  await expect(looks).toHaveCount(8);
  await expect(page.locator('[data-testid="album-group-look"][aria-pressed="true"]')).toHaveAttribute('data-look', 'same');
  await page.locator('[data-testid="album-group-look"][data-look="papercut"]').click();
  await expect(page.locator('[data-testid="album-group-look"][aria-pressed="true"]')).toHaveAttribute('data-look', 'papercut');
  for (const box of await looks.evaluateAll((els) => els.map((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, over: el.scrollWidth > el.clientWidth + 1 })))) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(360);
    expect(box.over).toBe(false);
  }
  // 「つくる」のボタンも、画面の中に見えている
  await expect(page.getByTestId('album-group-style-make')).toBeInViewport();
  await shot(page, 'q-looks');
  await page.getByTestId('album-group-style-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('dressup_fake_backend') ?? 'null') as { jobs: { group?: { look?: string } }[] });
  expect(state.jobs.find((job) => job.group)!.group!.look).toBe('papercut');
});

test('アルバム（v0.69.0）: ＋5 で上限をふやす → 大きい画面でズーム → えらんで けす', async ({ page }) => {
  await toAlbum(page, 3, { tickets: 5 });
  // チケット 1 枚で、20 → 25 まい
  await expect(page.getByTestId('album-total')).toHaveText('3 / 20 まい');
  await page.getByTestId('album-more').click();
  await expect(page.getByTestId('album-more-change')).toHaveText('20 まい → 25 まい');
  await expect(page.getByTestId('album-more-tickets')).toContainText('のこり 2 まい');
  await shot(page, 'm-more-card');
  await page.getByTestId('album-more-yes').click();
  await expect(page.getByTestId('album-total')).toHaveText('3 / 25 まい');
  expect((await fakeState(page))!.user).toMatchObject({ tickets: 1, albumMax: 25 });
  // 大きい画面: 2 回続けて押すと拡大。拡大中は、なぞっても次の写真へ進まない。もう一度で等倍
  const items = page.getByTestId('album-item');
  await items.nth(0).click();
  const big = page.getByTestId('album-big-image');
  const first = await big.getAttribute('data-item');
  await big.dblclick();
  await expect(big).toHaveAttribute('data-zoom', '2.50');
  await page.waitForTimeout(400);
  await shot(page, 'm-zoom');
  const box = (await big.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(big).toHaveAttribute('data-item', first!);
  await expect(big).toHaveAttribute('data-zoom', '2.50');
  await page.mouse.wheel(0, 3000);
  await expect(big).toHaveAttribute('data-zoom', '1.00');
  await page.getByTestId('album-back').click();
  // まとめて消す: 2 枚選んで消す
  await page.getByTestId('album-select').click();
  await items.nth(0).click();
  await items.nth(2).click();
  await expect(page.getByTestId('album-select-count')).toContainText('2 まい');
  await shot(page, 'm-select');
  await page.getByTestId('album-select-delete').click();
  await expect(page.getByTestId('album-select-confirm')).toContainText('えらんだ 2 まいの しゃしんを けす？');
  await shot(page, 'm-select-confirm');
  await page.getByTestId('album-select-yes').click();
  await expect(items).toHaveCount(1);
  await expect(page.getByTestId('album-select-bar')).toHaveCount(0);
  await expect(page.getByTestId('album-total')).toHaveText('1 / 25 まい');
});

test('アルバムの 🏠 は、入り口のボタンが全部出ても、どの画面の中にも収まる（タブレットで、右の外へ押し出されていた）', async ({ page }) => {
  await toAlbum(page, 2, { tickets: 4 });
  await expect(page.getByTestId('album-select')).toBeVisible();
  for (const [width, height] of [[1024, 768], [768, 1024], [744, 1133], [1180, 820], [390, 844], [667, 375]]) {
    await page.setViewportSize({ width, height });
    const box = (await page.getByTestId('album-close').boundingBox())!;
    expect([width, box.x >= 0, box.x + box.width <= width, box.y >= 0]).toEqual([width, true, true, true]);
  }
});
