/**
 * E2Eテスト: 絵の通報（v0.111.0）。ひろばのドール（ドールを出していない人からも）と、自分が作った服・写真。裏側は偽物
 */
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { dismissReveal, openHome, openMore, openStudio, order, play, wear } from './helpers';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
const inside = async (page: Page, id: string) => {
  const box = (await page.getByTestId(id).boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
};
test.beforeEach(async ({ page }) => page.setViewportSize({ width: 360, height: 740 }));

test('ひろば: ドールを出していなくても、ほかの子のドールを つうほう できる', async ({ page }) => {
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await page.getByTestId('plaza-lobby-code').fill('fake-room', { timeout: 60_000 });
  await page.getByTestId('plaza-lobby-enter').click();
  const canvas = page.getByTestId('plaza-canvas');
  await expect(canvas).toHaveAttribute('data-ready', '1', { timeout: 60_000 });
  // ドールは歩いているので、場所を聞いて すぐ押す（外れたら、もう一度）
  await expect(async () => {
    const [spot] = await canvas.evaluate((el) => (el as HTMLCanvasElement & { plazaSpots: () => { x: number; y: number; mine: boolean }[] }).plazaSpots().filter((d) => !d.mine));
    await canvas.click({ position: { x: spot.x, y: spot.y }, timeout: 2000 });
    await expect(page.getByTestId('plaza-card-more')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await page.getByTestId('plaza-card-more').click();
  await expect(page.getByTestId('plaza-card-report')).toContainText('つうほう（え・なまえ・ことば）');
  await inside(page, 'plaza-card');
  await shot(page, 'report-doll');
  await page.getByTestId('plaza-card-report').click();
  await expect(page.getByTestId('plaza-talk-note')).toContainText('つうほう したよ');
});

test('クローゼットの服: 1 回たずねてから、しらせる', async ({ page }) => {
  await openHome(page);
  await openStudio(page);
  await order(page, { label: 'トップス' }, 'うみ');
  await dismissReveal(page);
  await page.getByTestId('studio-close').click();
  await page.getByTestId('home-closet').click();
  await page.getByTestId('closet-item').first().click({ timeout: 60_000 });
  await openMore(page);
  await page.getByTestId('report-picture-open').click();
  await page.getByTestId('report-picture-ask').scrollIntoViewIfNeeded();
  await inside(page, 'report-picture-ask');
  await shot(page, 'report-closet');
  await page.getByTestId('report-picture-yes').click();
  await expect(page.getByTestId('report-picture-said')).toContainText('しらせたよ');
});

test('アルバムの写真: 下の札が画面に収まり、絵の大きさは変わらない', async ({ page }) => {
  await openHome(page);
  await play(page);
  await page.getByTestId('portrait-categories').locator('button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await page.getByTestId('screenshot-button').click();
  await page.getByTestId('pose-asis').click();
  await page.getByTestId('pose-asis-album').click({ timeout: 30_000 });
  await page.getByTestId('album-item').first().click();
  await expect(page.getByTestId('report-picture-open')).toBeVisible();
  await inside(page, 'report-picture-open');
  const picture = await page.getByTestId('album-big-image').boundingBox();
  await shot(page, 'report-album');
  await page.getByTestId('report-picture-open').click();
  await inside(page, 'report-picture-ask');
  expect(await page.getByTestId('album-big-image').boundingBox()).toEqual(picture);
  await shot(page, 'report-album-ask');
  await page.getByTestId('report-picture-no').click();
  await page.getByTestId('report-picture-open').click();
  await page.getByTestId('report-picture-yes').click();
  await expect(page.getByTestId('report-picture-said')).toContainText('しらせたよ');
});
