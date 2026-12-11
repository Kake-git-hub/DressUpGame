/**
 * 顔（かお）の色スライダー: 肌の色は変わらず、目・くちだけ変わる。
 * テスト用の素材に、顔のカテゴリと、顔の絵（肌・青い目・赤いくち）を足して確かめる
 */
import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { applyHue } from '../src/pipeline/hue';

type Rgb = [number, number, number];

const VIEW_W = 1180;
const VIEW_H = 820;
const BASE_SCALE = (VIEW_H * 0.9) / 1024;
const DOLL_X = 244 + (VIEW_W - 244 - 60) / 2;
const DOLL_Y = VIEW_H / 2;
const at = (x: number, y: number) => ({ x: DOLL_X + (x - 512) * BASE_SCALE, y: DOLL_Y + (y - 512) * BASE_SCALE });

// 顔の絵（ドールのキャンバスの上の位置）: 肌の四角の中に、目とくち
const BOX = { x: 400, y: 130, w: 224, h: 240 };
const SKIN: Rgb = [240, 200, 180];
const EYE: Rgb = [60, 120, 220];
const LIPS: Rgb = [225, 70, 90];
const SKIN_AT = at(512, 160);
const EYE_AT = at(470, 220);
const LIPS_AT = at(512, 315);

const turned = (color: Rgb, degrees: number): Rgb => {
  const out = new Uint8ClampedArray(4);
  applyHue(new Uint8ClampedArray([...color, 255]), out, degrees);
  return [out[0], out[1], out[2]];
};
const near = (a: number[], b: number[], tolerance = 10) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tolerance);

async function faceImage(): Promise<Buffer> {
  const block = (w: number, h: number, color: Rgb) => sharp({ create: { width: w, height: h, channels: 4, background: { r: color[0], g: color[1], b: color[2], alpha: 1 } } }).png().toBuffer();
  return sharp({ create: { width: BOX.w, height: BOX.h, channels: 4, background: { r: SKIN[0], g: SKIN[1], b: SKIN[2], alpha: 1 } } })
    .composite([
      { input: await block(60, 40, EYE), left: 440 - BOX.x, top: 200 - BOX.y },
      { input: await block(80, 30, LIPS), left: 472 - BOX.x, top: 300 - BOX.y },
    ])
    .webp({ lossless: true })
    .toBuffer();
}

// サービスワーカーを通さない（素材の差し替えを、確実に効かせる）
test.use({ serviceWorkers: 'block' });

async function openWithFace(page: Page): Promise<void> {
  const image = await faceImage();
  await page.route('**/e2e-content/files/e2e-face.webp', (route) => route.fulfill({ body: image, contentType: 'image/webp' }));
  await page.route('**/e2e-content/manifest.json', async (route) => {
    const manifest = await (await route.fetch()).json();
    const doll = manifest.dolls[0];
    doll.categories.push({ id: 'かお', label: 'かお', layer: 9, menuOrder: 9, overlap: false, movable: false });
    doll.items.push({ id: `${doll.id}/かお/face`, name: 'face', category: 'かお', image: { file: 'files/e2e-face.webp', canvasW: 1024, canvasH: 1024, box: BOX }, thumb: 'files/e2e-face.webp' });
    await route.fulfill({ json: manifest });
  });
  await page.goto('/DressUpGame/?content=e2e-content/&home=0');
  await page.waitForSelector('.app');
  await page.locator('.palette-section button', { hasText: 'かお' }).first().click();
  const tile = (await page.locator('.palette-section img[alt="face"]').first().boundingBox())!;
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.mouse.move(DOLL_X, DOLL_Y, { steps: 4 });
  await page.mouse.up();
}

async function screenPixel(page: Page, point: { x: number; y: number }): Promise<number[]> {
  const shot = await page.screenshot({ clip: { x: Math.round(point.x), y: Math.round(point.y), width: 1, height: 1 } });
  const { data } = await sharp(shot).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return [data[0], data[1], data[2]];
}

test('かお の色スライダー: 肌の色は変わらず、目とくちの色だけ変わる（調整中も、決めたあとも）', async ({ page }) => {
  await openWithFace(page);
  await expect.poll(() => screenPixel(page, EYE_AT).then((p) => near(p, EYE)), { timeout: 10_000, message: '顔を着せた' }).toBe(true);

  await page.locator('.tool-button').first().click();
  await expect(page.getByTestId('adjust-preview')).toBeVisible();

  for (const degrees of [120, -90]) {
    await page.locator('.hue-slider-vertical').fill(String(degrees));
    await expect.poll(() => screenPixel(page, EYE_AT).then((p) => near(p, turned(EYE, degrees))), { timeout: 5000, message: `調整中: 目の色が変わる（${degrees}）` }).toBe(true);
    expect(near(await screenPixel(page, LIPS_AT), turned(LIPS, degrees)), `調整中: くちの色が変わる（${degrees}）`).toBe(true);
    expect(near(await screenPixel(page, SKIN_AT), SKIN), `調整中: 肌は変わらない（${degrees}）`).toBe(true);
  }
  await expect(page.getByTestId('adjust-preview')).toHaveAttribute('data-skin', SKIN.join(','));

  // 決めたあと（ゲームの描画）も同じ
  await page.locator('.item-adjust-done-btn-small').click();
  await expect(page.getByTestId('adjust-preview')).toHaveCount(0);
  await expect.poll(() => screenPixel(page, EYE_AT).then((p) => near(p, turned(EYE, -90))), { timeout: 10_000, message: '決めたあと: 目の色' }).toBe(true);
  expect(near(await screenPixel(page, LIPS_AT), turned(LIPS, -90)), '決めたあと: くちの色').toBe(true);
  expect(near(await screenPixel(page, SKIN_AT), SKIN), '決めたあと: 肌は変わらない').toBe(true);
});
