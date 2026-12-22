/**
 * E2Eテスト: iPhone のホーム画面から開いたときの、画面の高さ（下の白い帯）。
 * iOS は、html・body が ふつうの配置（fixed でない）で 100vh あると、時計の分だけ低く始めた画面を、下まで広げる。
 * 広げる動きそのものは、Chromium では まねられないので、広げてもらえる形か・広がったときに ついていくか・広がる前でも欄が切れないか を見る
 */
import { test, expect } from '@playwright/test';
import { FAKE, openHome } from './helpers';

test.use({ viewport: { width: 393, height: 793 } });

for (const standalone of [true, false]) {
  test(`${standalone ? 'ホーム画面から' : 'ふつうのブラウザ'}: html・body の置き方と、ひろばの高さ`, async ({ page }) => {
    await page.addInitScript((on) => Object.defineProperty(navigator, 'standalone', { value: on }), standalone);
    await openHome(page, {}, `${FAKE}&plaza=FAKEROOM&openExternalBrowser=1`);
    await expect(page.getByTestId('plaza-canvas')).toHaveAttribute('data-ready', '1', { timeout: 30_000 });
    const root = () => page.evaluate(() => [document.documentElement, document.body].map((el) => `${getComputedStyle(el).position} ${el.getBoundingClientRect().height}`));
    const bottom = (id: string) => page.getByTestId(id).evaluate((el) => el.getBoundingClientRect().bottom);
    expect(await root()).toEqual(standalone ? ['static 793', 'static 793'] : ['fixed 793', 'fixed 793']);
    expect(await bottom('plaza-screen')).toBe(793);
    // 広がったら、画面も下まで
    await page.setViewportSize({ width: 393, height: 852 });
    await expect.poll(() => bottom('plaza-canvas')).toBe(852);
    await expect.poll(root).toEqual(standalone ? ['static 852', 'static 852'] : ['fixed 852', 'fixed 852']);
    // 画面は、スクロールしない
    await page.mouse.wheel(0, 300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}
