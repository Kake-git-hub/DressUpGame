/**
 * E2Eテスト: ポーズ（カメラ → 選ぶ → 頼む → 届く → アルバム）。裏側は、端末の中だけで動く偽物
 *
 * 保護者の確認は、いまは出ない（App の ASK_ADULT が false）。本物の AI は呼ばない。
 */
import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { APP, fakeState, firebaseFiles, gameReady, openHome, openStudio, order, play, studioFiles, wear, watch } from './helpers';

const choose = (page: Page, id: string) => page.locator(`[data-testid="pose-tile"][data-pose="${id}"]`).click();
// トップスのカテゴリを開いて、red を着せて、カテゴリの一覧にもどる（公開の服は、偽物の裏側でも同じ）
async function dress(page: Page) {
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await expect(page.locator('.palette-section button', { hasText: 'トップス' })).toBeVisible();
}
// ホーム → あそぶ → 服を着る → カメラ
async function toPose(page: Page, options: Parameters<typeof openHome>[1] = { tickets: 2 }, url?: string) {
  await openHome(page, options, url);
  await play(page);
  await dress(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
}
// 「🎫 1 つくる」→ 注文の演出（写真屋さん）→ チケットを切る → OK（ポーズの画面ごと閉じて、アルバムへ）
async function makeAndOk(page: Page) {
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
}
async function savedWidth(download: import('@playwright/test').Download) {
  return (await sharp(await download.path()).metadata()).width!;
}

test('カメラ → おまかせ → 頼む → 届く → アルバム → ほぞん → けす（保護者の確認は出ない）', async ({ page }) => {
  await toPose(page);
  await choose(page, 'random');
  await expect(page.getByTestId('pose-tickets')).toContainText('のこり 2 まい');
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  // 注文の演出（写真屋さん）: 伝票にポーズの呼び名。まだ、チケットは減っていない。ポーズの画面は、うしろに残っている
  const show = page.getByTestId('order-show');
  await expect(show).toHaveAttribute('data-phase', 'ordering');
  await expect(show.locator('.order-shop-name')).toHaveText('📷 しゃしんやさん');
  await expect(page.getByTestId('order-slip')).toContainText('おまかせ');
  await expect(show).toContainText('この がめんを とじないでね');
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  // チケットを切る演出: 使った枚数と、残り。できたらアルバムに届く
  await expect(show).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await expect(page.getByTestId('order-ticket-count')).toHaveText('チケット 1 まい つかったよ（のこり 1 まい）');
  await expect(show).toContainText('できたら アルバムに とどくよ');
  await expect(show).not.toContainText('クローゼット');
  await expect(page.getByTestId('pose-screen')).toBeVisible(); // OK を押すまでは閉じない
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  await expect(page.getByTestId('album')).toBeVisible(); // 閉じて、できた写真が届く アルバムへ（v0.78.0）
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('reveal')).toContainText('あたらしい しゃしんが とどいたよ！');
  await expect(page.locator('img.reveal-clerk')).toHaveAttribute('src', /deliver-.*\.webp$/); // 届けてくれたのは、写真屋さん
  await expect(page.getByTestId('reveal-try')).toHaveCount(0);
  const state = (await fakeState(page))!;
  expect([state.user.tickets, state.jobs[0].pose!.id]).toEqual([1, 'random']);
  expect(Math.max(...state.jobs[0].pose!.size)).toBeLessThanOrEqual(1024);
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(1);
  await page.getByTestId('album-item').click();
  await expect(page.getByTestId('album-download')).toHaveText('ダウンロード');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('album-download').click()]);
  expect(download.suggestedFilename()).toMatch(/^dressup-pose-\d+\.png$/);
  expect(await savedWidth(download)).toBeGreaterThan(100); // PNG として、そのまま保存される
  await expect(page.getByTestId('album-count')).toHaveText('1 / 1');
  await expect(page.getByTestId('album-prev')).toHaveCount(0);
  await expect(page.getByTestId('album-next')).toHaveCount(0);
  await page.getByTestId('album-delete').click();
  await page.getByTestId('album-delete-yes').click();
  await expect(page.getByTestId('album-empty')).toBeVisible();
  expect((await fakeState(page))!.items.length).toBe(0);
});

// ポーズの絵を 1 枚作る（ゲームの画面から）。届いた演出を閉じるところまで
async function makePose(page: Page, id: string) {
  // 前の写真のチケットを切ったあとは、アルバムにいる（v0.78.0。ホームの上）: 閉じて、遊ぶ画面へもどる
  if (await page.getByTestId('album').isVisible()) await page.getByTestId('album-close').click();
  if (await page.getByTestId('home-screen').isVisible()) await play(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await choose(page, id);
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
}
const shownId = (page: Page) => page.getByTestId('album-big-image').getAttribute('data-item');

test('アルバム: 2 枚あると、ボタン・キー・マウスのスライドで次々に見られる（何枚めか・はしでは進まない）。ダウンロードは、見ている絵', async ({ page }) => {
  await toPose(page, { tickets: 3 });
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-close').click();
  await makePose(page, 'random');
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await page.getByTestId('album-item').first().click();
  const picture = page.getByTestId('album-big-image');
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  await expect(page.getByTestId('album-prev')).toHaveCount(0);
  const first = await shownId(page);
  // なぞる・つまむ（ズーム。v0.69.0）は、こちらで受ける（大きい画面は、縦に動かない）
  expect(await picture.evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
  // ボタン
  await page.getByTestId('album-next').click();
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  const second = await shownId(page);
  expect(second).not.toBe(first);
  await expect(page.getByTestId('album-next')).toHaveCount(0);
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('album-download').click()]);
  expect(saved.suggestedFilename()).toMatch(/^dressup-pose-\d+\.png$/);
  await page.getByTestId('album-prev').click();
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  expect(await shownId(page)).toBe(first);
  // キー
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await page.keyboard.press('ArrowRight'); // はし
  await page.waitForTimeout(500);
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  // マウスで、絵をつかんで左へ（半分より多く）→ 次の絵。少しだけなら、もどる。右へ → 前の絵
  const box = (await picture.boundingBox())!;
  const y = box.y + box.height / 2;
  const dragFrom = async (fromX: number, toX: number, holdMs = 0) => {
    await page.mouse.move(fromX, y);
    await page.mouse.down();
    await page.mouse.move((fromX + toX) / 2, y, { steps: 2 });
    await page.mouse.move(toX, y, { steps: 2 });
    if (holdMs) await page.waitForTimeout(holdMs);
    await page.mouse.up();
  };
  const drag = (from: number, to: number, holdMs = 0) => dragFrom(box.x + box.width * from, box.x + box.width * to, holdMs);
  // 決まり: 幅の 2 割より多く動かすか、すばやくはじく（0.3 秒より短く 30px より多く）と進む。そうでなければ、もどる
  await drag(0.55, 0.45, 450); // ゆっくり 1 割: もどる
  await page.waitForTimeout(500);
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  await drag(0.8, 0.62, 450); // ゆっくり 18%: まだ
  await page.waitForTimeout(500);
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  await drag(0.55, 0.42); // すばやく 13%: はじいたので、進む
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  expect(await shownId(page)).toBe(second);
  await drag(0.85, 0.1); // はしより先は無い
  await page.waitForTimeout(500);
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await drag(0.1, 0.85);
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  expect(await shownId(page)).toBe(first);
  await drag(0.3, 0.05, 450); // ゆっくり 25%: 進む
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await drag(0.4, 0.7);
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  // 「›」の上から始めても、なぞればスライド（押したことにはならない）。ちょっと動いただけなら、押したことになる
  const arrow = (await page.getByTestId('album-next').boundingBox())!;
  const ax = arrow.x + arrow.width / 2;
  const ay = arrow.y + arrow.height / 2;
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(ax - box.width * 0.15, ay, { steps: 4 });
  await page.mouse.move(ax - box.width * 0.4, ay, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await page.waitForTimeout(500);
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2'); // クリックが、もう 1 回は進めない
  await page.getByTestId('album-prev').click(); // ちょっと動いて（3px）押す
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  const arrow2 = (await page.getByTestId('album-next').boundingBox())!;
  await page.mouse.move(arrow2.x + arrow2.width / 2, arrow2.y + arrow2.height / 2);
  await page.mouse.down();
  await page.mouse.move(arrow2.x + arrow2.width / 2 - 3, arrow2.y + arrow2.height / 2);
  await page.mouse.up();
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await page.getByTestId('album-prev').click();
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  // 大きい画面のうしろは、すけない
  expect(await page.getByTestId('album-big').evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
  // 消すと、次の絵へ
  await page.getByTestId('album-delete').click();
  await page.getByTestId('album-delete-yes').click();
  await expect(page.getByTestId('album-count')).toHaveText('1 / 1');
  expect(await shownId(page)).toBe(second);
});

test('アルバム: スマホで、指でなぞって次の絵へ（タッチ）。見ている途中は、絵が指に付いて動く', async ({ browser }) => {
  const seen = [{ name: 'dressup_guide_seen', value: '["play","worn","adjust","studio"]' }, { name: 'dressup_install_hint', value: '{"closed":0,"done":true}' }, { name: 'dressup_push_off', value: '1' }];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, baseURL: 'http://localhost:4173', storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: seen }] } });
  const page = await context.newPage();
  await openHome(page, { tickets: 3 });
  await page.getByTestId('home-play').click();
  await gameReady(page);
  // 画面が狭いので、タップで着る
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  const red = (await page.locator('.palette-section img[alt="red"]').first().boundingBox())!;
  await page.mouse.click(red.x + red.width / 2, red.y + red.height / 2);
  await expect(page.locator('.palette-section img[alt="red"]').locator('xpath=..')).toContainText('✓');
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-close').click();
  await makePose(page, 'random');
  await page.getByTestId('reveal-album').click();
  await page.getByTestId('album-item').first().click();
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  const box = (await page.getByTestId('album-big-image').boundingBox())!;
  const y = Math.round(box.y + box.height / 2);
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await touch('touchStart', 300);
  await touch('touchMove', 250);
  await touch('touchMove', 170);
  // 途中: 絵の列が、指といっしょに左へ動いている
  await expect.poll(async () => page.getByTestId('album-track').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41)).toBeLessThan(-80);
  await touch('touchMove', 40);
  await touch('touchEnd');
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await context.close();
});

test('カメラ → そのまま: 確認なし・チケットなしで、アルバムに入る（ダウンロードはしない）。「アルバムで みる」で、アルバムに 1 枚（1 / 20）', async ({ page }) => {
  await toPose(page);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.getByTestId('pose-asis').click();
  await expect(page.getByTestId('pose-asis-done')).toContainText('アルバムに いれたよ！', { timeout: 30_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/o-asis-done.png` });
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  const state = (await fakeState(page))!;
  expect([state.user.tickets, state.jobs.length, state.items.map((i) => i.name)]).toEqual([2, 0, ['そのまま']]);
  await page.getByTestId('pose-asis-album').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  await expect(page.getByTestId('album-item')).toHaveCount(1);
  await expect(page.getByTestId('album-new')).toHaveCount(1);
  await expect(page.getByTestId('album-total')).toHaveText('1 / 20 まい');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/p-album-total.png` });
  // アルバムからは、いままでどおりダウンロードできる
  await page.getByTestId('album-item').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('album-download').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  expect(downloads).toBe(1);
});

test('そのまま → OK: ポーズの画面が閉じて、遊び続けられる。ホームのアルバムに ●', async ({ page }) => {
  await toPose(page);
  await page.getByTestId('pose-asis').click();
  await expect(page.getByTestId('pose-asis-done')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('pose-asis-ok').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  await expect(page.getByTestId('screenshot-button')).toBeVisible();
  await page.getByTestId('home-back-button').click();
  await expect(page.getByTestId('home-album-dot')).toBeVisible();
});

test('古いサーバー（noAsIs）: そのまま は、いままでどおり PNG が端末に保存されて、画面は閉じる', async ({ page }) => {
  await toPose(page, { tickets: 2, noAsIs: true });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('pose-asis').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  expect((await fakeState(page))?.items.length ?? 0).toBe(0);
});

test('じゆうに: 文を書いて頼むと、その文が届く。欄は 60 文字まで。空では押せない', async ({ page }) => {
  await toPose(page);
  await choose(page, 'custom');
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  const input = page.getByTestId('pose-text');
  await input.fill('あ'.repeat(70));
  expect((await input.inputValue()).length).toBe(60);
  await input.fill('   ');
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  await input.fill('ねこの まね');
  await expect(page.getByTestId('pose-make')).toBeEnabled();
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-slip')).toContainText('ねこの まね'); // 伝票には、書いた文
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  const pose = (await fakeState(page))!.jobs[0].pose!;
  expect(pose).toMatchObject({ id: 'custom', text: 'ねこの まね' });
});

test('服を着ていないと、ポーズは選べない（そのまま は、アルバムに入れられる）', async ({ page }) => {
  await openHome(page, { tickets: 2 });
  await play(page);
  await page.getByTestId('screenshot-button').click();
  const tiles = page.getByTestId('pose-tile');
  await expect(tiles).toHaveCount(2);
  for (let i = 0; i < 2; i++) await expect(tiles.nth(i)).toBeDisabled();
  await page.getByTestId('pose-asis').click();
  await expect(page.getByTestId('pose-asis-done')).toBeVisible({ timeout: 30_000 });
});

test('古いサーバー（noPose）: タイルを選んだ所で「まだ つかえないよ」。そのまま は使える', async ({ page }) => {
  await toPose(page, { tickets: 2, noPose: true });
  await choose(page, 'random');
  await expect(page.getByTestId('pose-old')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pose-make')).toBeDisabled();
  await page.getByTestId('pose-asis').click();
  await expect(page.getByTestId('pose-asis-done')).toBeVisible({ timeout: 30_000 });
});

test('できなかったら、チケットが戻る（「しゃしん」として知らせる）', async ({ page }) => {
  await toPose(page, { tickets: 2, failCategories: ['__pose'] });
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('reveal')).toHaveAttribute('data-kind', 'failed-only');
  await expect(page.getByTestId('reveal-failed')).toContainText('しゃしん');
  await expect.poll(async () => (await fakeState(page))!.user.tickets).toBe(2);
});

test('ポーズの絵は、ゲームのメニュー・クローゼット・こうかんの一覧に出ない（ふつうの服は出る）。ホームの印は、アルバムだけ', async ({ page }) => {
  const MINE = 'うみのトップス';
  await openHome(page, { tickets: 3 });
  // ふつうの服を 1 点作っておく（「出ない」が、本当に見えている画面で確かめられるように）
  await openStudio(page);
  await order(page, { label: 'トップス' }, 'うみ');
  await expect(page.getByTestId('studio-job')).toHaveCount(0, { timeout: 15_000 });
  await page.getByTestId('reveal-close').click();
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await page.getByTestId('home-closet').click(); // ふつうの服の「あたらしい」の印は、見て消しておく
  await expect(page.getByTestId('closet')).toBeVisible();
  await page.getByTestId('closet-item').first().click();
  await page.getByTestId('closet-item-done').click();
  await page.getByTestId('closet-close').click();
  await expect(page.getByTestId('home-closet-dot')).toHaveCount(0);
  await page.getByTestId('home-album').click(); // ふつうの服では、アルバムの印は付かない
  await page.getByTestId('album-close').click();
  await expect(page.getByTestId('home-album-dot')).toHaveCount(0);
  await play(page);
  await dress(page);
  await page.getByTestId('screenshot-button').click();
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-close').click();
  await expect(page.getByTestId('reveal')).toHaveCount(0);
  await page.getByTestId('album-close').click(); // チケットを切ったあとは、アルバムにいる（v0.78.0）
  await play(page);
  const poseName = (await fakeState(page))!.items.find((item) => item.name !== MINE)!.name;
  // ゲームのメニュー: カテゴリのボタンに、ポーズ・そのほかは無い。トップスには、ふつうの服だけ
  const categories = page.locator('.palette-section button');
  const labels = await categories.allTextContents();
  expect(labels.some((label) => label.includes('トップス'))).toBe(true);
  for (const label of labels) expect(label).not.toMatch(/__pose|しゃしん|ポーズ|そのほか|ピース/);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await expect(page.locator(`.palette-section img[alt="${MINE}"]`)).toBeVisible(); // 同じ探し方で、ふつうの服は見つかる
  await expect(page.locator(`.palette-section img[alt="${poseName}"]`)).toHaveCount(0);
  await page.getByTestId('home-back-button').click();
  // 写真は、アルバムを開いている間に届いた（チケットのあとは、アルバムにいる。v0.78.0）ので、もう見てある: 印は、どちらにも付かない
  await expect(page.getByTestId('home-album-dot')).toHaveCount(0);
  await expect(page.getByTestId('home-closet-dot')).toHaveCount(0);
  // クローゼット: ふつうの服だけ
  await page.getByTestId('home-closet').click();
  await expect(page.getByTestId('closet')).toBeVisible();
  await expect(page.getByTestId('closet-item')).toHaveCount(1);
  await expect(page.getByTestId('closet-item')).toContainText(MINE);
  // こうかん: 服を開いた中から（ポーズの写真は、クローゼットに無いので、出せない）
  await page.getByTestId('closet-item').first().click();
  await page.getByTestId('closet-trade').click();
  await expect(page.getByTestId('trade')).toBeVisible();
  await expect(page.getByTestId('trade-offer')).toContainText(MINE);
  await expect(page.getByTestId('trade-offer')).not.toContainText(poseName);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await page.getByTestId('home-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(1);
  await page.getByTestId('album-close').click();
  await expect(page.getByTestId('home-album-dot')).toHaveCount(0);
});

test('解像度 2 倍の端末でも、送る絵は長い辺 1024 以下', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await toPose(page);
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  const [w, h] = (await fakeState(page))!.jobs[0].pose!.size;
  expect(Math.max(w, h)).toBeLessThanOrEqual(1024);
  expect(Math.max(w, h)).toBeGreaterThan(512);
  await context.close();
});

test('スマホの縦（390×844）でも、タイルが画面の幅に収まり、頼める', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, { tickets: 2 });
  await page.getByTestId('home-play').click();
  await gameReady(page);
  // 画面が狭いので、ドラッグでなく、タップで着る
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  const red = (await page.locator('.palette-section img[alt="red"]').first().boundingBox())!;
  await page.mouse.click(red.x + red.width / 2, red.y + red.height / 2);
  await expect(page.locator('.palette-section img[alt="red"]').locator('xpath=..')).toContainText('✓');
  await page.getByTestId('screenshot-button').click();
  const tiles = page.locator('[data-testid="pose-asis"], [data-testid="pose-tile"]');
  await expect(tiles).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const box = (await tiles.nth(i).boundingBox())!;
    expect(box.x, `タイル ${i}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `タイル ${i}`).toBeLessThanOrEqual(390);
  }
  await choose(page, 'random');
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  // 演出のボタンも、画面の中に収まる
  await page.getByTestId('pose-make').click();
  await expect(page.getByTestId('order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  const ok = (await page.getByTestId('order-ok').boundingBox())!;
  expect([ok.x >= 0, ok.x + ok.width <= 390, ok.y >= 0, ok.y + ok.height <= 844]).toEqual([true, true, true, true]);
  await page.getByTestId('order-ok').click();
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
});

test('?studio=0 の端末では、カメラを押すと、すぐ保存する（ポーズの画面は開かない）', async ({ page }) => {
  await page.goto(`${APP}&studio=0`);
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await dress(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('screenshot-button').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
});

test('はじめての端末（本物の裏側）で、ポーズの画面を開いただけなら、Firebase の部品もつなぎ役も読み込まない。そのまま を押すと、そのとき読み込む（つながらないので、端末に保存する）', async ({ page }) => {
  const { scripts, outside } = await watch(page);
  await page.goto(APP);
  await expect(page.getByTestId('home-play')).toBeVisible();
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await dress(page);
  await page.getByTestId('screenshot-button').click();
  await expect(page.getByTestId('pose-screen')).toBeVisible();
  await page.waitForTimeout(1500);
  const forbidden = studioFiles();
  expect(scripts.filter((file) => firebaseFiles().includes(file))).toEqual([]);
  expect(scripts.filter((file) => forbidden.includes(file))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('dressup_studio_used'))).toBeNull();
  expect(outside).toEqual([]);
  // そのまま: 外へは出られないので、つながらない → いままでどおり、端末に保存して閉じる
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('pose-asis').click()]);
  expect(await savedWidth(download)).toBeGreaterThan(100);
  await expect(page.getByTestId('pose-screen')).toHaveCount(0);
  // つづけて、タイルを選ぶと、そのとき読み込む（外へは出られないので、つながらない。それでも、落ちない）
  await page.getByTestId('screenshot-button').click();
  await choose(page, 'random');
  await expect.poll(() => scripts.filter((file) => firebaseFiles().includes(file)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.getItem('dressup_studio_used'))).toBe('1');
});

test('写真の画風（v0.64.0）: ポーズを選ぶと 8 つのタイル。えらんで頼める。せまい画面でも、はみ出さない', async ({ page }) => {
  await toPose(page, { tickets: 2 });
  await page.setViewportSize({ width: 360, height: 740 }); // 画面を開いてから、せまくする
  await expect(page.getByTestId('pose-looks')).toHaveCount(0);
  await choose(page, 'random');
  const looks = page.getByTestId('pose-look');
  await expect(looks).toHaveCount(8);
  await expect(page.locator('[data-testid="pose-look"][aria-pressed="true"]')).toHaveAttribute('data-look', 'same');
  await page.locator('[data-testid="pose-look"][data-look="felt"]').click();
  await expect(page.locator('[data-testid="pose-look"][aria-pressed="true"]')).toHaveAttribute('data-look', 'felt');
  // どのタイルも、画面の幅の中。字が 1 行で切れていない
  for (const box of await looks.evaluateAll((els) => els.map((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, over: el.scrollWidth > el.clientWidth + 1 })))) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(360);
    expect(box.over).toBe(false);
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pose-looks.png` });
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await makeAndOk(page);
  expect((await fakeState(page))!.jobs.at(-1)!.pose).toMatchObject({ id: 'random', look: 'felt' });
});

test('写真の画風: 画風を知らないサーバーでは、タイルを出さない（いままでどおり頼める）', async ({ page }) => {
  await toPose(page, { tickets: 2, noPhotoLook: true });
  await choose(page, 'random');
  await expect(page.getByTestId('pose-make')).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId('pose-looks')).toHaveCount(0);
  await makeAndOk(page);
  expect((await fakeState(page))!.jobs.at(-1)!.pose!.look).toBeUndefined();
});

// v0.96.3: すべって入った絵が、切り替えのしゅんかんに、もう 1 回よこから入り直していた（2 度出て見える）
test('アルバム: なぞって次の絵へ進むとき、絵は 1 回だけすべって入る（入り直さない）', async ({ page }) => {
  await toPose(page, { tickets: 3 });
  await choose(page, 'random');
  await makeAndOk(page);
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('reveal-close').click();
  await makePose(page, 'random');
  await page.getByTestId('reveal-album').click();
  await expect(page.getByTestId('album-item')).toHaveCount(2);
  await page.getByTestId('album-item').first().click();
  await expect(page.getByTestId('album-count')).toHaveText('1 / 2');
  const picture = page.getByTestId('album-big-image');
  const box = (await picture.boundingBox())!;
  const y = box.y + box.height / 2;
  // 次の絵（右どなり）の、窓からのずれを、1 コマずつ記録する
  await page.evaluate(() => {
    const win = document.querySelector('[data-testid="album-big-image"]')!;
    const pane = document.querySelector('.album-pane.next')!;
    const log: number[] = [];
    (window as unknown as { __slideLog: number[] }).__slideLog = log;
    const tick = () => {
      log.push(Math.round(pane.getBoundingClientRect().left - win.getBoundingClientRect().left));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(box.x + box.width * 0.7, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 3 });
  await page.mouse.move(box.x + box.width * 0.3, y, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId('album-count')).toHaveText('2 / 2');
  await page.waitForTimeout(600);
  const log = await page.evaluate(() => (window as unknown as { __slideLog: number[] }).__slideLog);
  expect(log[log.length - 1]).toBe(0); // 最後は、窓にぴったり
  // 近づく一方（いちど入った絵が、また はなれない）
  let nearest = Infinity;
  for (const left of log) {
    expect(Math.abs(left), `ずれの記録: ${log.join(',')}`).toBeLessThanOrEqual(nearest + 2);
    nearest = Math.min(nearest, Math.abs(left));
  }
});
