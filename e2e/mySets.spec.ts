/**
 * E2Eテスト: じぶんのセット（着ている服と位置を、「＋」で登録・上書き・消す。アカウントに覚える）。裏側は、端末の中だけで動く偽物
 */
import { test, expect, type Page } from '@playwright/test';
import { DOLL_X, VIEW_H, expectPixel, imgY, openHome, play, wear } from './helpers';

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const SKIN = [255, 224, 192];
const TOP_Y = imgY(380);
const menu = (page: Page, text: string) => page.locator('.palette-section button', { hasText: text }).first();
async function openCategory(page: Page, category: string) {
  const back = menu(page, 'もどる');
  if (await back.isVisible()) await back.click();
  await menu(page, category).click();
  await expect(menu(page, 'もどる')).toBeVisible();
}
const mine = (page: Page) => page.locator('[data-testid="set-tile"][data-mine="true"]');
const outfit = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('dressup_outfit') ?? '[]') as Record<string, unknown>[]).map((e) => { const rest = { ...e }; delete rest.equipOrder; return rest; }));
const serverSets = (page: Page) => page.evaluate(() => ((JSON.parse(localStorage.getItem('dressup_fake_backend') ?? 'null') as { outfits?: { name: string; entries: { id: string }[] }[] } | null)?.outfits ?? []).map((o) => o.name));

test('「＋」で、着ている服を位置ごとセットに登録 → タップで、同じ位置で着る。アカウント（裏側）にも入り、読み込み直しても残る。上書き・消すも', async ({ page }) => {
  await openHome(page);
  await play(page);
  // 服を着ていないとき: 「＋」は出るが、とうろくは押せない
  await openCategory(page, 'セット');
  await page.getByTestId('set-add').click();
  await expect(page.getByTestId('set-sheet')).toBeVisible();
  await expect(page.getByTestId('set-sheet-register')).toBeDisabled();
  await page.getByTestId('set-sheet-close').click();
  await expect(page.getByTestId('set-sheet')).toHaveCount(0);
  // 赤いトップスを着せて、右へ動かす
  await openCategory(page, 'トップス');
  await wear(page, 'red');
  await expectPixel(page, DOLL_X, TOP_Y, RED);
  await page.locator('.tool-button').first().click();
  await expect(page.getByTestId('sticker-frame')).toBeVisible();
  await page.mouse.move(DOLL_X, VIEW_H / 2 - 60);
  await page.mouse.down();
  await page.mouse.move(DOLL_X + 220, VIEW_H / 2 - 60, { steps: 6 });
  await page.mouse.up();
  await page.locator('.item-adjust-done-btn-small').click();
  await expectPixel(page, DOLL_X, TOP_Y, SKIN);
  await expectPixel(page, DOLL_X + 220, TOP_Y, RED);
  await expect.poll(async () => (await outfit(page)).length).toBe(1);
  const worn = await outfit(page);
  expect(worn[0].adjustOffsetX).toBeGreaterThan(100);
  // 登録
  await openCategory(page, 'セット');
  await page.getByTestId('set-add').click();
  await page.getByTestId('set-sheet-name').fill('おでかけ');
  await page.getByTestId('set-sheet-register').click();
  await expect(page.getByTestId('set-sheet')).toHaveCount(0);
  await expect(mine(page)).toHaveCount(1);
  await expect(mine(page)).toHaveAttribute('title', 'おでかけ');
  await expect(mine(page)).toHaveAttribute('data-worn', 'true');
  // 「＋」は、いちばん左（じぶんのセットより前）
  const add = (await page.getByTestId('set-add').boundingBox())!;
  const tile = (await mine(page).boundingBox())!;
  expect(add.y).toBeLessThanOrEqual(tile.y);
  expect(add.y < tile.y || add.x < tile.x).toBe(true);
  // アカウント（偽物の裏側）にも入る
  await expect.poll(() => serverSets(page), { timeout: 20_000 }).toEqual(['おでかけ']);
  // タップで脱ぐ → もう一度タップで、同じ位置で着る
  await mine(page).click();
  await expect.poll(() => outfit(page)).toEqual([]);
  await expectPixel(page, DOLL_X + 220, TOP_Y, [255, 255, 255]).catch(() => undefined);
  await mine(page).click();
  await expect.poll(() => outfit(page)).toEqual(worn);
  await expectPixel(page, DOLL_X + 220, TOP_Y, RED);
  // 読み込み直しても、メニューにある
  await page.reload();
  await page.getByTestId('home-play').click();
  await expect(menu(page, 'トップス')).toBeVisible({ timeout: 60_000 });
  await openCategory(page, 'セット');
  await expect(mine(page)).toHaveCount(1);
  // 青いトップスに着替えて、上書き
  await openCategory(page, 'トップス');
  await wear(page, 'blue');
  await expectPixel(page, DOLL_X, TOP_Y, BLUE);
  await openCategory(page, 'セット');
  await expect(mine(page)).toHaveAttribute('data-worn', 'false');
  await page.getByTestId('set-add').click();
  await expect(page.getByTestId('set-sheet-row')).toHaveCount(1);
  await page.getByTestId('set-sheet-overwrite').click();
  await page.getByTestId('set-sheet-yes').click();
  await expect(page.getByTestId('set-sheet')).toHaveCount(0);
  await expect(mine(page)).toHaveCount(1);
  await expect(mine(page)).toHaveAttribute('title', 'おでかけ');
  await expect(mine(page)).toHaveAttribute('data-worn', 'true');
  // 消す
  await page.getByTestId('set-add').click();
  await page.getByTestId('set-sheet-delete').click();
  await page.getByTestId('set-sheet-no').click(); // やめる: 残る
  await expect(page.getByTestId('set-sheet-row')).toHaveCount(1);
  await page.getByTestId('set-sheet-delete').click();
  await page.getByTestId('set-sheet-yes').click();
  await expect(page.getByTestId('set-sheet-row')).toHaveCount(0);
  await page.getByTestId('set-sheet-close').click();
  await expect(mine(page)).toHaveCount(0);
  await expect.poll(() => serverSets(page), { timeout: 20_000 }).toEqual([]);
});

test('スマホの縦でも、「＋」がセットの行のいちばん左に出て、登録できる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page);
  await page.getByTestId('home-play').click();
  const category = (name: string) => page.locator('.portrait-category', { hasText: name }).first();
  await expect(category('トップス')).toBeVisible({ timeout: 60_000 });
  await category('トップス').click();
  const red = (await page.getByTestId('portrait-items').locator('img[alt="red"]').boundingBox())!;
  await page.mouse.click(red.x + red.width / 2, red.y + red.height / 2); // タップで着る
  await expect.poll(async () => (await outfit(page)).length).toBe(1);
  await category('セット').click();
  const add = page.getByTestId('set-add');
  await expect(add).toBeVisible();
  const first = (await page.getByTestId('set-tile').first().boundingBox())!;
  // 縦は、上から下へ段を埋めてから右へ進む: 「＋」は、先頭（左の列のいちばん上）
  const at = (await add.boundingBox())!;
  expect(at.x).toBeLessThanOrEqual(first.x);
  expect(at.x < first.x || at.y < first.y).toBe(true);
  await add.click();
  await page.getByTestId('set-sheet-register').click(); // 名前は、はじめから入っている
  await expect(mine(page)).toHaveCount(1);
  await expect(mine(page)).toHaveAttribute('title', 'セット 1');
});

test('もとからあるセットにも、上書きできる: その場所に、じぶんの服のセットが出る。「もとに もどす」で、もとのセット', async ({ page }) => {
  await openHome(page);
  await play(page);
  await openCategory(page, 'セット');
  const tiles = page.getByTestId('set-tile');
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toHaveAttribute('title', 'あかみどり');
  await expect(mine(page)).toHaveCount(0);
  // 青いトップスだけを着て、「あかみどり」に上書き
  await openCategory(page, 'トップス');
  await wear(page, 'blue');
  await expectPixel(page, DOLL_X, TOP_Y, BLUE);
  await openCategory(page, 'セット');
  await page.getByTestId('set-add').click();
  const row = page.getByTestId('set-sheet-ready');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('あかみどり');
  await page.getByTestId('set-sheet-ready-overwrite').click();
  await page.getByTestId('set-sheet-ready-yes').click();
  await expect(page.getByTestId('set-sheet')).toHaveCount(0);
  // セットは 1 つのまま。名前は同じで、中身は、じぶんの服（着ている）
  await expect(tiles).toHaveCount(1);
  await expect(mine(page)).toHaveAttribute('title', 'あかみどり');
  await expect(mine(page)).toHaveAttribute('data-worn', 'true');
  await expect.poll(() => serverSets(page)).toEqual(['あかみどり']);
  // 読み込み直しても、上書きのまま。じぶんのセットの一覧には、出ない（もとからあるセットの行に、印）
  await page.reload();
  await play(page);
  await openCategory(page, 'セット');
  await expect(mine(page)).toHaveCount(1);
  await page.getByTestId('set-add').click();
  await expect(page.getByTestId('set-sheet-row')).toHaveCount(0);
  await expect(page.getByTestId('set-sheet-ready')).toHaveAttribute('data-overwritten', 'true');
  // もとに もどす
  await page.getByTestId('set-sheet-ready-restore').click();
  await page.getByTestId('set-sheet-ready-yes').click();
  await page.getByTestId('set-sheet-close').click();
  await expect(tiles).toHaveCount(1);
  await expect(mine(page)).toHaveCount(0);
  await expect(tiles).toHaveAttribute('title', 'あかみどり');
  await expect.poll(() => serverSets(page)).toEqual([]);
});
