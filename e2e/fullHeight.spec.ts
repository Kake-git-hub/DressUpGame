/**
 * E2Eテスト: iPhone のホーム画面から開いたとき（端末が教える高さが、時計の分だけ低い）でも、画面の下まで とどく
 */
import { test, expect } from '@playwright/test';
import { FAKE, openHome } from './helpers';

test.use({ viewport: { width: 393, height: 793 } });

for (const [name, standalone, full] of [['ホーム画面から', true, 852], ['ふつうのブラウザ', false, 793]] as const) {
  test(`${name}: ひろばと ホームの高さ`, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: 59, bottom: 34 } } as never);
    await page.addInitScript((on) => {
      Object.defineProperty(navigator, 'standalone', { value: on });
      Object.defineProperty(window.screen, 'width', { value: 393 });
      Object.defineProperty(window.screen, 'height', { value: 852 });
    }, standalone);
    const box = (id: string) => page.getByTestId(id).evaluate((el) => { const r = el.getBoundingClientRect(); return [r.top, r.bottom]; });
    await openHome(page);
    expect(await box('home-screen')).toEqual([0, full]);
    await page.goto(`${FAKE}&plaza=FAKEROOM&openExternalBrowser=1`);
    await expect(page.getByTestId('plaza-canvas')).toHaveAttribute('data-ready', '1', { timeout: 30_000 });
    expect(await box('plaza-screen')).toEqual([0, full]);
    expect(await box('plaza-canvas')).toEqual([0, full]);
  });
}
