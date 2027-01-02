/**
 * E2Eテスト: 英語の画面（v0.114.0）。?lang=en で全部の画面を開いて回り、どの大きさの画面でも
 *  - 日本語の字が残っていない（見える文・読み上げの名前・入力らんの例）
 *  - 文字が、画面の外へ はみ出さない・ボタンの中で切れない
 * SHOTS=<フォルダ> を付けると、画面の写真を残す（作者に見せる用）。
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { FAKE, openHome, DOLL_X, VIEW_H } from './helpers';

test.use({ actionTimeout: 15_000 }); // 見つからないボタンを、いつまでも待たない
const EN = `${FAKE}&lang=en`;
const SIZES = [
  [390, 844],
  [320, 568],
  [844, 390],
  [1180, 820],
] as const;

// 画面の中の、日本語の字と、はみ出した文字。遊ぶ人の名前・書いた言葉（偽物の裏側）は のぞく
const problems = (page: Page) =>
  page.evaluate(() => {
    const JAPANESE = /[ぁ-んァ-ヶ一-龠「」、。]/;
    const MADE_UP = /みお|そら|ためし はなこ|あかみどり|日本語/g;
    const out = new Set<string>();
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.opacity !== '0';
    };
    for (const el of document.querySelectorAll('body *')) {
      if (/^(SCRIPT|STYLE|CANVAS|svg|path)$/.test(el.tagName) || !shown(el)) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
      const names = ['aria-label', 'alt', 'title', 'placeholder'].map((a) => el.getAttribute(a) ?? '');
      for (const text of [own, ...names]) if (JAPANESE.test(text.replace(MADE_UP, ''))) out.add(`日本語: ${text.slice(0, 60)}`);
      if (!own) continue;
      // 「…」で切れた文字（遊ぶ人の名前は のぞく）
      if (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth && !own.includes('ためし')) out.add(`切れている: ${own.slice(0, 40)}`);
      // 文字そのものの はば で見る
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = range.getBoundingClientRect();
      // 横にすべらせて見る所（服の種類のタブ など）の中は、はみ出していてよい
      let slides = false;
      for (let up: Element | null = el; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth + 1) slides = true;
      if (!slides && box.width > 0 && (box.left < -1 || box.right > window.innerWidth + 1)) out.add(`画面の外: ${own.slice(0, 40)}（${Math.round(box.left)}〜${Math.round(box.right)}）`);
      const holder = el.closest('button, a');
      if (holder && !slides) {
        const b = holder.getBoundingClientRect();
        if (box.right > b.right + 1 || box.left < b.left - 1) out.add(`ボタンから はみ出し: ${own.slice(0, 40)}`);
      }
    }
    // 文と文のつなぎ目に、空白がある
    for (const hit of document.body.innerText.match(/.{0,20}[a-z)][.!?][A-Z][a-z].{0,10}/g) ?? []) out.add(`つながった文: ${hit}`);
    return [...out];
  });

const found: Record<string, string[]> = {};
async function look(page: Page, name: string, sizes: readonly (readonly [number, number])[] = SIZES) {
  const back = page.viewportSize()!;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const list = await problems(page);
    if (list.length) found[`${name} ${width}x${height}`] = list;
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `en-${name}-${width}.png`) });
  }
  await page.setViewportSize(back);
  await page.waitForTimeout(150);
}
const clean = () => {
  const list = { ...found };
  for (const key of Object.keys(found)) delete found[key];
  expect(list).toEqual({});
};
const id = (page: Page, testId: string) => page.getByTestId(testId);
const asGoogle = (page: Page) => page.addInitScript(() => localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true })));

// あそぶ → 上の服を着せる → 写真の札
async function dressAndPose(page: Page) {
  await id(page, 'home-play').click();
  const tops = page.locator('.palette-section button', { hasText: 'Tops' }).first();
  await expect(tops).toBeVisible({ timeout: 60_000 });
  await tops.click();
  const tile = page.locator('.palette-section img[alt="red"]').first();
  await expect(tile).toBeVisible();
  const box = (await tile.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(DOLL_X, VIEW_H / 2, { steps: 4 });
  await page.mouse.up();
}

// 写真の札で「おまかせ」を頼んで、できあがりが届くまで
async function posePhoto(page: Page) {
  await page.locator('[data-testid="pose-tile"][data-pose="random"]').click();
  await expect(id(page, 'pose-make')).toBeEnabled({ timeout: 30_000 });
  await id(page, 'pose-make').click();
  await expect(id(page, 'order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await id(page, 'order-ok').click();
  await expect(id(page, 'reveal')).toBeVisible({ timeout: 45_000 });
}

test('言葉の選び方: 英語の端末は英語。🌐 で日本語にすると、読み込み直しても日本語', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-US', baseURL: 'http://localhost:4173' });
  const page = await context.newPage();
  await openHome(page);
  await expect(id(page, 'home-play')).toHaveText('Play');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', /manifest\.en\.webmanifest$/);
  await id(page, 'lang-switch').click();
  await expect(id(page, 'home-play')).toHaveText('あそぶ');
  await page.reload();
  await expect(id(page, 'home-play')).toHaveText('あそぶ');
  await expect(id(page, 'lang-switch')).toContainText('English');
  await context.close();
});

test('ホーム・おしえる・といあわせ・つかいかた・アカウント・チケット・買う', async ({ page }) => {
  await openHome(page, { apple: true }, EN);
  await expect(page).toHaveTitle('Kisekae Dress-Up');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await look(page, 'home');
  await id(page, 'home-share').click();
  await look(page, 'home-share');
  await page.keyboard.press('Escape');
  await page.reload();
  await id(page, 'home-inquiry').click();
  await expect(id(page, 'inquiry')).toBeVisible();
  await look(page, 'inquiry');
  await page.reload();
  await id(page, 'home-account').click();
  await expect(id(page, 'account-dialog')).toBeVisible({ timeout: 60_000 });
  await expect(id(page, 'account-login-apple')).toBeVisible();
  await look(page, 'account');
  await id(page, 'account-leave').click();
  await expect(id(page, 'leave-gone')).toBeVisible();
  await look(page, 'leave');
  await page.reload();
  await id(page, 'home-tickets').click();
  await expect(id(page, 'tickets-count')).toBeVisible({ timeout: 60_000 });
  await look(page, 'tickets');
  clean();
});

test('ログインのあと: アカウント・買う・サブスク', async ({ page }) => {
  await asGoogle(page);
  await openHome(page, { apple: true, shop: { open: true }, tickets: 1 }, EN);
  await id(page, 'home-account').click();
  await expect(id(page, 'account-logout')).toBeVisible({ timeout: 60_000 });
  await look(page, 'account-in');
  await id(page, 'account-logout').click();
  await look(page, 'logout');
  await page.reload();
  await id(page, 'home-tickets').click();
  await expect(id(page, 'tickets-buy')).toBeEnabled({ timeout: 60_000 });
  await id(page, 'tickets-buy').click();
  const gate = id(page, 'adult-gate');
  if (await gate.isVisible().catch(() => false)) {
    await look(page, 'adult');
    const words = (await id(page, 'adult-question').textContent())!;
    const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    const [, a, b] = /What is (\w+) times (\w+)\?/.exec(words)!;
    await id(page, 'adult-answer').fill(String(NUM.indexOf(a) * NUM.indexOf(b)));
    if (await id(page, 'adult-18').count()) await id(page, 'adult-18').check();
    await id(page, 'adult-open').click();
  }
  await expect(id(page, 'shop')).toBeVisible();
  await look(page, 'shop');
  await id(page, 'shop-plan').click();
  await expect(id(page, 'shop-confirm')).toBeVisible();
  await look(page, 'shop-plan');
  await id(page, 'shop-back').click();
  await id(page, 'shop').getByRole('button', { name: /30 tickets/ }).click();
  await expect(id(page, 'shop-confirm')).toContainText('¥800 (Japanese yen), tax included');
  await look(page, 'shop-confirm');
  clean();
});

test('つくる: どの段も、英語。注文 → クローゼット → 届く → 服 1 点の画面', async ({ page }) => {
  await openHome(page, { delayMs: 2500 }, EN);
  await id(page, 'home-create').click();
  await expect(id(page, 'studio-tickets')).toContainText('left', { timeout: 60_000 });
  const step = id(page, 'studio-step');
  if ((await step.getAttribute('data-step')) === 'doll') {
    await look(page, 'create-doll');
    await id(page, 'studio-next').click();
  }
  await look(page, 'create-what');
  await id(page, 'studio-target').getByRole('button', { name: 'Tops', exact: true }).click();
  await expect(step).toHaveAttribute('data-step', 'theme');
  await look(page, 'create-theme');
  await id(page, 'studio-theme').fill('Princess');
  await id(page, 'studio-next').click();
  await look(page, 'create-style');
  await id(page, 'studio-next').click();
  await look(page, 'create-check');
  await id(page, 'studio-make').click();
  await expect(id(page, 'order-show')).toHaveAttribute('data-phase', 'ticket', { timeout: 15_000 });
  await look(page, 'order', [[390, 844], [844, 390]]);
  await id(page, 'order-ok').click();
  await expect(id(page, 'closet')).toBeVisible();
  await look(page, 'closet-making', [[390, 844]]);
  await expect(id(page, 'reveal')).toBeVisible({ timeout: 45_000 });
  await look(page, 'reveal');
  await id(page, 'reveal-close').click();
  if (!(await id(page, 'closet').isVisible())) await id(page, 'home-closet').click();
  await look(page, 'closet');
  await id(page, 'closet-item').first().click();
  await expect(id(page, 'closet-more')).toBeVisible();
  await look(page, 'closet-item');
  await id(page, 'closet-more').click();
  await look(page, 'closet-more');
  await id(page, 'closet-remake').click();
  await look(page, 'remake');
  await id(page, 'closet-remake-cancel').click();
  await id(page, 'closet-share').click();
  await expect(id(page, 'share-give')).toBeVisible();
  await page.waitForTimeout(800);
  await look(page, 'give');
  await id(page, 'share-close').click();
  await id(page, 'closet-item').first().click();
  await id(page, 'closet-trade').click();
  await expect(id(page, 'trade')).toBeVisible();
  await look(page, 'trade');
  clean();
});

test('あそぶ・セット・調整・写真・アルバム・集合写真・コラボ', async ({ page }) => {
  await asGoogle(page);
  await openHome(page, { tickets: 5, collabJoinMs: 60_000 }, EN);
  await dressAndPose(page);
  await look(page, 'play');
  // 本物のドールにある長い名前でも、カテゴリのボタンで切れない
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    const tab = page.locator('.palette-section button span', { hasText: /^Background$/ }).first();
    await expect(tab).toBeVisible();
    const cut = await tab.evaluate((el) => ['Accessories', 'One-pieces', 'Background'].filter((name) => ((el.textContent = name), el.scrollWidth > el.clientWidth)));
    expect(cut, `${width}x${height}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1180, height: 820 });
  await id(page, 'adjust-button').first().click();
  await look(page, 'adjust', [[1180, 820], [390, 844]]);
  await page.locator('.item-adjust-done-btn-small').first().click();
  await page.locator('.palette-section button', { hasText: 'Outfits' }).first().click();
  await id(page, 'set-add').first().click();
  await expect(id(page, 'set-sheet')).toBeVisible();
  await look(page, 'set-sheet');
  await id(page, 'set-sheet-close').click();
  await id(page, 'screenshot-button').first().click();
  await expect(id(page, 'pose-screen')).toBeVisible();
  await expect(page.locator('[data-testid="pose-tile"]').first()).toBeEnabled({ timeout: 30_000 });
  await look(page, 'pose');
  await posePhoto(page);
  // 2 枚め（集合写真は、2 枚から）
  await id(page, 'reveal-close').click();
  await id(page, 'album-close').click();
  await id(page, 'home-play').click();
  await id(page, 'screenshot-button').first().click();
  await posePhoto(page);
  await id(page, 'reveal-album').click();
  await expect(id(page, 'album-item')).toHaveCount(2);
  await look(page, 'album');
  await id(page, 'album-item').first().click();
  await look(page, 'album-big');
  await id(page, 'album-post').click();
  await look(page, 'album-post');
  await id(page, 'album-post-close').click();
  await id(page, 'album-delete').click();
  await look(page, 'album-delete');
  await id(page, 'album-delete-no').click();
  await id(page, 'album-back').click();
  await id(page, 'album-more').click();
  await look(page, 'album-more');
  await id(page, 'album-more-no').click();
  await id(page, 'album-group').click();
  await look(page, 'group-pick');
  await id(page, 'album-group-cancel').click();
  await id(page, 'album-collab').click();
  await look(page, 'collab-menu');
  await id(page, 'album-collab-invite').click();
  await id(page, 'album-item').first().click();
  await id(page, 'album-collab-make').click();
  await look(page, 'collab-style');
  await id(page, 'album-collab-style-make').click();
  await expect(id(page, 'collab-code')).toHaveText('1234');
  await look(page, 'collab-invite');
  clean();
});

test('ひろば: いりぐち・中・おはなし・おてがみ・札', async ({ page }) => {
  await asGoogle(page);
  // 自分のドールが もう出ている ひろば（おはなしは、ドールを出した子だけ）
  await page.addInitScript(() => {
    localStorage.setItem('dressup_plaza_rules', '1');
    const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="250"><rect width="100" height="250" rx="40" fill="#9b6bff"/></svg>')}`;
    if (!localStorage.getItem('dressup_fake_backend')) {
      localStorage.setItem('dressup_fake_backend', JSON.stringify({ user: { userCode: 'ABCD2345', tickets: 5, free: 5, lots: [], admin: false, albumMax: 20 }, jobs: [], items: [], seen: [], counter: 0, roomDolls: { FAKEROOM: picture } }));
    }
  });
  await openHome(page, {}, EN);
  await id(page, 'home-plaza').click();
  await expect(id(page, 'plaza-lobby-code')).toBeVisible({ timeout: 60_000 });
  await look(page, 'plaza-lobby');
  await page.goto(`${EN}&plaza=FAKEROOM&openExternalBrowser=1`);
  await expect(id(page, 'plaza-canvas')).toHaveAttribute('data-ready', '1', { timeout: 60_000 });
  await look(page, 'plaza');
  await id(page, 'plaza-chat-log-open').click();
  await look(page, 'plaza-log');
  await id(page, 'plaza-chat-log-close').click();
  await id(page, 'plaza-mail-open').click();
  await look(page, 'plaza-mail');
  await id(page, 'plaza-mail-close').click();
  // 札は、開いたときの画面に合わせて置く。大きさごとに開き直す
  for (const size of SIZES) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.waitForTimeout(400);
    await expect(async () => {
      // 自分のドールの札が開いたら、閉じて やり直す
      if (await id(page, 'plaza-card').count()) await id(page, 'plaza-card-layer').click({ position: { x: 5, y: 300 } });
      const spot = (await id(page, 'plaza-canvas').evaluate((el) => (el as HTMLCanvasElement & { plazaSpots: () => { x: number; y: number; mine: boolean }[] }).plazaSpots())).find((s) => !s.mine)!;
      await id(page, 'plaza-canvas').click({ position: { x: spot.x, y: spot.y }, timeout: 2000 });
      await expect(id(page, 'plaza-card-heart')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    await id(page, 'plaza-card-more').click();
    await look(page, 'plaza-card', [size]);
    await id(page, 'plaza-card-layer').click({ position: { x: 5, y: 300 } });
  }
  clean();
});
