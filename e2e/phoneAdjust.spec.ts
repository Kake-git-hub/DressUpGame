/**
 * E2E: スマホ縦の調整画面（v0.108.0: 虫めがねをやめて、ドールをまん中へ・つまみを小さく）と、タップで着せる（縦）
 */
import { test, expect, type Page } from '@playwright/test';

const APP_URL = '/DressUpGame/?content=e2e-content/&home=0';
type Box = { x: number; y: number; width: number; height: number };
const centerOf = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const box = async (page: Page, testId: string): Promise<Box> => (await page.getByTestId(testId).boundingBox())!;

async function openPhone(page: Page, width = 390, height = 844) {
  await page.setViewportSize({ width, height });
  await page.goto(APP_URL);
  await expect(page.getByTestId('portrait-categories')).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await page.getByTestId('avatar-canvas').boundingBox())?.y).toBe(0);
}
// 縦のメニューで、服のタイルをタップして着る
async function tapItem(page: Page, category: string, name: string) {
  await page.getByTestId('portrait-categories').getByRole('button', { name: category }).click();
  const b = (await page.getByTestId('portrait-items').locator(`img[alt="${name}"]`).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

test('縦のメニューでも、タップで着る', async ({ page }) => {
  await openPhone(page);
  await tapItem(page, 'トップス', 'red');
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('dressup_outfit') ?? '[]') as unknown[]).length)).toBe(1);
});

const HANDLES = ['sticker-remove', 'sticker-reset', 'sticker-rotate', 'sticker-scale'];

for (const [w, h] of [[390, 844], [375, 667]] as const) {
  test(`調整画面（${w}×${h}）: 拡大の窓は無い。ドールは、上の端と色の帯のまん中に来て、閉じると元の場所に戻る`, async ({ page }) => {
    await openPhone(page, w, h);
    await tapItem(page, 'トップス', 'red');
    const before = await box(page, 'avatar-canvas');
    await page.getByTestId('adjust-button').click();
    await expect(page.getByTestId('sticker-frame')).toBeVisible();
    await expect(page.getByTestId('adjust-loupe')).toHaveCount(0);
    const canvas = await box(page, 'avatar-canvas');
    const bar = (await page.locator('.item-adjust-top-buttons').boundingBox())!;
    expect(canvas.height).toBe(before.height); // ドールの大きさは変わらない
    expect(Math.abs(canvas.y - (bar.y - (canvas.y + canvas.height)))).toBeLessThanOrEqual(1);
    expect(canvas.y).toBeGreaterThan(50);
    // 枠は、動いたあとのドールの服に合っている（服の絵は、キャンバスの中のもとの場所から、同じだけ下がる）
    const frame = centerOf(await box(page, 'sticker-frame'));
    expect(Math.abs(frame.x - w / 2)).toBeLessThan(w * 0.1);
    expect(frame.y).toBeGreaterThan(canvas.y);
    expect(frame.y).toBeLessThan(canvas.y + canvas.height);
    await page.locator('.item-adjust-done-btn-small').click();
    await expect.poll(async () => (await box(page, 'avatar-canvas')).y).toBe(before.y);
  });
}

test('調整画面: つまみは 24px。見た目より外まで押せる。一覧・帯に重ならない', async ({ page }) => {
  await openPhone(page);
  await tapItem(page, 'トップス', 'red');
  await tapItem(page, 'ボトムス', 'green');
  await page.getByTestId('adjust-button').click();
  const picker = await box(page, 'adjust-picker');
  const bar = (await page.locator('.item-adjust-top-buttons').boundingBox())!;
  expect(picker.y + picker.height).toBeLessThanOrEqual(bar.y);
  expect(bar.y - (picker.y + picker.height)).toBeLessThanOrEqual(12); // 一覧は、帯のすぐ上（親指がとどく）
  const mid = centerOf(await box(page, 'sticker-frame'));
  for (const id of HANDLES) {
    const b = await box(page, id);
    expect(Math.round(b.width), id).toBe(24);
    const c = centerOf(b);
    expect(b.x, id).toBeGreaterThanOrEqual(picker.x + picker.width);
    // まん中から外へ 20px の所（見た目の丸の外）も、そのつまみ
    const out = { x: c.x + Math.sign(c.x - mid.x) * 20, y: c.y + Math.sign(c.y - mid.y) * 20 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'), out), id).toBe(id);
  }
});

test('調整画面: なぞると指と同じだけ動き、つまみで大きさ・向きを変えられる（ドールを動かしたあとの場所で）', async ({ page }) => {
  await openPhone(page);
  await tapItem(page, 'トップス', 'red');
  await page.getByTestId('adjust-button').click();
  const f0 = await box(page, 'sticker-frame');
  const c = centerOf(f0);
  // 右下のつまみを、中心から見て 1.2 倍の所へ
  const s = centerOf(await box(page, 'sticker-scale'));
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(c.x + (s.x - c.x) * 1.2, c.y + (s.y - c.y) * 1.2, { steps: 6 });
  await page.mouse.up();
  const f1 = await box(page, 'sticker-frame');
  expect(f1.width / f0.width).toBeCloseTo(1.2, 1);
  expect(f1.height / f0.height).toBeCloseTo(1.2, 1);
  // 左下のつまみを、中心のまわりに 90 度ほど回す → 枠の縦横が入れ替わる
  const r = centerOf(await box(page, 'sticker-rotate'));
  await page.mouse.move(r.x, r.y);
  await page.mouse.down();
  await page.mouse.move(c.x - (r.y - c.y), c.y + (r.x - c.x), { steps: 8 });
  await page.mouse.up();
  const f2 = await box(page, 'sticker-frame');
  expect(f2.width).toBeCloseTo(f1.height, -1);
  // 服をなぞる
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 30, c.y + 20, { steps: 6 });
  await page.mouse.up();
  const f3 = await box(page, 'sticker-frame');
  expect(f3.x - f2.x).toBeCloseTo(-30, 0);
  expect(f3.y - f2.y).toBeCloseTo(20, 0);
});

test('タブレットの縦では、調整してもドールの場所は変わらず、つまみは 40px', async ({ page }) => {
  await openPhone(page, 820, 1180);
  await tapItem(page, 'トップス', 'red');
  const before = await box(page, 'avatar-canvas');
  await page.getByTestId('adjust-button').click();
  await expect(page.getByTestId('sticker-frame')).toBeVisible();
  expect((await box(page, 'avatar-canvas')).y).toBe(before.y);
  expect(Math.round((await box(page, 'sticker-scale')).width)).toBe(40);
});
