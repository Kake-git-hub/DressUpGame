// ホームの絵のボタンと、といあわせ の吹き出し（v0.112.0）: どの画面でも 1 画面に収まり、重ならない
import { expect, test } from '@playwright/test';
import { FAKE, openHome } from './helpers';

const SHOTS = process.env.SHOTS;
const SIZES = [
  ['phone', 390, 844],
  ['safari', 390, 664],
  ['small', 320, 568],
  ['phone-wide', 844, 390],
  ['safari-wide', 667, 331],
  ['small-wide', 568, 320],
  ['split', 600, 500],
  ['ipad', 820, 1180],
  ['ipad-wide', 1180, 820],
  ['pc', 1440, 900],
] as const;

for (const lang of ['ja', 'en']) test(`大きな絵 6 つは同じ大きさ。全部が 1 画面に収まり、重ならない。いちばん下が吹き出し（${lang}）`, async ({ page }) => {
  await openHome(page, {}, `${FAKE}&lang=${lang}`);
  for (const [name, width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    // 「つかいかた」を押したあとの字でも、収まる
    if (await page.getByTestId('home-guide').getByText(/^(つかいかた|How to use)$/).count()) await page.getByTestId('home-guide').click();
    // ログイン中の長い名前でも、収まる
    await page.locator('.home-small-name').evaluate((el) => (el.textContent = 'ながいなまえの ためしさん はなこ'));
    const look = await page.getByTestId('home-screen').evaluate((home) => {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-testid') ?? el.className, l: r.left, t: r.top, r: r.right, b: r.bottom };
      };
      return { over: home.scrollHeight - home.clientHeight, title: box(home.querySelector('.home-title')!), big: [...home.querySelectorAll('.home-button')].map(box), rest: [...home.querySelectorAll('.home-small-button, .home-guide-button, .home-inquiry-button')].map(box) };
    });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-${lang}-${name}.png` });
    const all = [look.title, ...look.big, ...look.rest];
    expect(look.over, name).toBeLessThanOrEqual(0);
    for (const a of all) expect(a.l >= 0 && a.t >= 0 && a.r <= width && a.b <= height, `${name} ${a.id} ${JSON.stringify(a)}`).toBe(true);
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1, `${name}: ${a.id} と ${b.id} が重なる`).toBe(true);
    expect(look.big, name).toHaveLength(6);
    expect(Math.max(...look.big.map((b) => b.r - b.l)) - Math.min(...look.big.map((b) => b.r - b.l)), name).toBeLessThan(1);
    expect(look.big[0].r - look.big[0].l, name).toBeGreaterThanOrEqual(105);
    // 並び: 縦は 2 列、横は 3 列
    expect(new Set(look.big.map((b) => Math.round(b.l))).size, name).toBe(width > height ? 3 : 2);
    expect(Math.max(...all.map((b) => b.b)), name).toBeLessThanOrEqual(look.rest.at(-1)!.b + 6);
  }
});

test('といあわせ・ようぼう: 吹き出しから送れる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openHome(page);
  await page.getByTestId('home-inquiry').click();
  await page.getByTestId('inquiry-text').fill('アルバムの しゃしんが ひらけません。', { timeout: 60_000 });
  await expect(page.getByTestId('inquiry-mail')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-inquiry.png` });
  await page.getByTestId('inquiry-send').click();
  await expect(page.getByTestId('inquiry-sent')).toBeVisible();
  await page.getByTestId('inquiry-done').click();
  await expect(page.getByTestId('inquiry')).toHaveCount(0);
});
