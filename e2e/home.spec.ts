/**
 * E2Eテスト: ホーム画面（だれにでも出る。「つくる」「クローゼット」も、だれにでも。?studio=0 で隠せる）
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { firebaseFiles, studioFiles, watch } from './helpers';

const APP = '/DressUpGame/?content=e2e-content/';
const gameReady = (page: import('@playwright/test').Page) => expect(page.locator('.palette-section button', { hasText: 'トップス' })).toBeVisible({ timeout: 60_000 });

test('だれでも、開くとホーム。あそぶでゲーム、🏠 でもどる', async ({ page }) => {
  await page.goto(APP);
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await expect(page.getByTestId('home-screen')).toHaveCount(0);
  await page.getByTestId('home-back-button').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
  // 次に開いても、ホームから
  await page.goto(APP);
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('はじめての端末にも、つくる・クローゼットがある。あそぶだけなら、Firebase の部品も、つなぎ役も読み込まない（利用者も作らない）', async ({ page }) => {
  const { scripts, outside } = await watch(page);
  await page.goto(APP);
  await expect(page.getByTestId('home-screen')).toBeVisible();
  await expect(page.getByTestId('home-play')).toBeVisible();
  await expect(page.getByTestId('home-share')).toBeVisible();
  await expect(page.getByTestId('home-create')).toBeVisible();
  await expect(page.getByTestId('home-closet')).toBeVisible();
  await expect(page.getByTestId('home-closet-dot')).toHaveCount(0);
  await expect(page.getByTestId('home-album')).toBeVisible();
  await expect(page.getByTestId('home-album-dot')).toHaveCount(0);
  await page.getByTestId('home-play').click();
  await gameReady(page);
  // ゲームの画面には、「つくる」の入口は無い
  await expect(page.getByTestId('studio-button')).toHaveCount(0);
  await page.getByTestId('home-back-button').click();
  await expect(page.getByTestId('home-create')).toBeVisible();
  await page.waitForTimeout(1500);
  // 「つくる」まわりのファイルを、1 つも読み込んでいない。外へも、何も出ていない
  const forbidden = studioFiles();
  expect(forbidden.length).toBeGreaterThanOrEqual(5); // つなぎ役・つくる・クローゼット・届いた演出・Firebase
  expect(scripts.filter((file) => forbidden.includes(file))).toEqual([]);
  expect(scripts.length).toBeGreaterThan(0);
  expect(outside).toEqual([]);
  // 開いたことも、つないだことも、覚えていない。読み込み直しても、同じ
  expect(await page.evaluate(() => [localStorage.getItem('dressup_studio'), localStorage.getItem('dressup_studio_used'), localStorage.getItem('dressup_cloud_used')])).toEqual([null, null, null]);
  scripts.length = 0;
  await page.reload();
  await expect(page.getByTestId('home-create')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(scripts.filter((file) => forbidden.includes(file))).toEqual([]);
  expect(outside).toEqual([]);
});

for (const entry of [
  { name: 'つくる', button: 'home-create', screen: 'app-studio' },
  { name: 'クローゼット', button: 'home-closet', screen: 'closet' },
  { name: 'アルバム', button: 'home-album', screen: 'album' },
]) {
  test(`はじめての端末で「${entry.name}」を開くと、そのとき、つなぎ役と Firebase を読み込む。次からは、起動のときに用意する`, async ({ page }) => {
    const { scripts } = await watch(page);
    await page.goto(APP);
    await expect(page.getByTestId(entry.button)).toBeVisible();
    await page.waitForTimeout(1000);
    const firebase = firebaseFiles();
    expect(firebase.length).toBeGreaterThan(0);
    expect(scripts.filter((file) => firebase.includes(file))).toEqual([]);
    // 開く: 画面が出て、Firebase の部品を読み込む（外へは出られないので、つながらない。それでも、落ちない）
    await page.getByTestId(entry.button).click();
    await expect(page.getByTestId(entry.screen)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => scripts.filter((file) => firebase.includes(file)).length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => localStorage.getItem('dressup_studio_used'))).toBe('1');
    // 次に開いたときは、何も押さなくても、つなぎ役を用意する
    scripts.length = 0;
    await page.goto(APP);
    await expect(page.getByTestId('home-create')).toBeVisible();
    const boot = fs.readdirSync(path.resolve('dist/assets')).filter((file) => file.endsWith('.js') && fs.readFileSync(path.resolve('dist/assets', file), 'utf8').includes('dressup_cloud_used'));
    await expect.poll(() => scripts.filter((file) => boot.includes(file)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  });
}

test('?studio=0 で、つくる・クローゼットを隠す。次に開いても、隠れたまま（つなぎ役も読み込まない）。?studio=1 で、もどる', async ({ page }) => {
  const { scripts, outside } = await watch(page);
  await page.goto(`${APP}&studio=0`);
  await expect(page.getByTestId('home-play')).toBeVisible();
  await expect(page.getByTestId('home-create')).toHaveCount(0);
  await expect(page.getByTestId('home-closet')).toHaveCount(0);
  await page.goto(APP);
  await expect(page.getByTestId('home-play')).toBeVisible();
  await expect(page.getByTestId('home-share')).toBeVisible();
  await expect(page.getByTestId('home-create')).toHaveCount(0);
  await expect(page.getByTestId('home-closet')).toHaveCount(0);
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await page.waitForTimeout(1000);
  expect(scripts.filter((file) => studioFiles().includes(file))).toEqual([]);
  expect(outside).toEqual([]);
  // もどす
  await page.goto(`${APP}&studio=1`);
  await expect(page.getByTestId('home-create')).toBeVisible();
  await expect(page.getByTestId('home-closet')).toBeVisible();
  await page.goto(APP);
  await expect(page.getByTestId('home-create')).toBeVisible();
});

test('確認用の裏側（?studio=fake）を覚える。つくるは、保護者の確認なしで開く。ゲームの画面に ✨ は無い', async ({ page }) => {
  await page.goto(`${APP}&studio=fake`);
  await expect(page.getByTestId('home-create')).toBeVisible();
  await expect(page.getByTestId('home-closet')).toBeVisible();
  // 覚えているので、次に開いたときも、確認用のまま
  await page.goto(APP);
  await expect(page.getByTestId('home-create')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('dressup_studio'))).toBe('fake');
  await page.getByTestId('home-play').click();
  await gameReady(page);
  await expect(page.getByTestId('studio-button')).toHaveCount(0);
  await expect(page.getByTestId('home-back-button')).toBeVisible();
  // 「つくる」は、保護者の確認なしで開く（販売を始めるまで）。閉じると、ホームにもどる
  await page.getByTestId('home-back-button').click();
  await page.getByTestId('home-create').click();
  await expect(page.getByTestId('adult-gate')).toHaveCount(0);
  await expect(page.getByTestId('app-studio')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('studio-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('?home=0 は、その読み込みだけ、すぐゲーム（覚えない）', async ({ page }) => {
  await page.goto(`${APP}&home=0`);
  await gameReady(page);
  await expect(page.getByTestId('home-screen')).toHaveCount(0);
  await page.goto(APP);
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

for (const size of [
  { name: 'スマホの縦', width: 375, height: 667 },
  { name: '小さいスマホの縦', width: 320, height: 480 },
  { name: 'スマホの横', width: 667, height: 375 },
  { name: '小さいスマホの横', width: 568, height: 320 },
  { name: 'もっと小さいスマホの横', width: 480, height: 320 },
  { name: 'タブレットの横', width: 1180, height: 820 },
  { name: 'タブレットの縦', width: 820, height: 1180 },
]) {
  test(`はじめての端末で、ホームの題とボタンが全部、画面に収まり、重ならない（${size.name}）`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(APP);
    const ids = ['home-play', 'home-create', 'home-closet', 'home-album', 'home-tickets', 'home-account', 'home-share', 'home-guide'];
    await expect(page.getByTestId('home-guide')).toBeVisible();
    const boxes = [(await page.locator('.home-title').boundingBox())!];
    for (const id of ids) boxes.push((await page.getByTestId(id).boundingBox())!);
    const names = ['題', ...ids];
    boxes.forEach((box, i) => {
      expect(box.x, names[i]).toBeGreaterThanOrEqual(0);
      expect(box.y, names[i]).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, names[i]).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height, names[i]).toBeLessThanOrEqual(size.height);
    });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${names[i]} と ${names[j]}`).toBe(true);
      }
    }
  });
}

test('ともだちにおしえる: QR コードを出し、URL をコピーする', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(APP);
  await page.getByTestId('home-share').click();
  await expect(page.getByTestId('home-share-qr').locator('svg')).toBeVisible();
  await expect(page.getByTestId('home-share-status')).toHaveText('URL をコピーしたよ！');
  const url = 'http://localhost:4173/DressUpGame/';
  await expect(page.getByTestId('home-share-url')).toHaveText(url);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await page.getByTestId('home-share-close').click();
  await expect(page.getByTestId('home-share-dialog')).toHaveCount(0);
});

test.describe('ホーム画面に追加の案内（まだアプリとして開いていない人には、だれにでも）', () => {
  // まだ何も覚えていない端末として開く
  test.use({ storageState: { cookies: [], origins: [] } });

  // 「あとで」を押した時刻を、1 日前にずらす（次の日に開いた、ことにする）
  const nextDay = (page: import('@playwright/test').Page) =>
    page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('dressup_install_hint')!);
      localStorage.setItem('dressup_install_hint', JSON.stringify({ ...state, at: state.at - 24 * 3_600_000 }));
    });

  test('はじめて開くと、ホームに案内の窓が出る。「あとで」で閉じると、あそんでもどっても、読み込み直しても出ない。次の日は、また出る。合わせて 3 回閉じたら、もう出ない', async ({ page }) => {
    await page.goto(APP);
    await expect(page.getByTestId('install-hint')).toBeVisible();
    // あとで → 閉じる。あそんでホームにもどっても、出ない
    await page.getByTestId('install-hint-later').click();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    await page.getByTestId('home-play').click();
    // はじめての端末なので、操作ガイドが出る。とばして、ホームへ
    await page.getByTestId('guide-skip').click();
    await gameReady(page);
    await page.getByTestId('home-back-button').click();
    await expect(page.getByTestId('home-screen')).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    // 読み込み直しても（自動の更新・ログインの戻りと同じ）、その日は出ない
    await page.reload();
    await expect(page.getByTestId('home-play')).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
    // 次の日に開くと、また出る。合わせて 3 回閉じたら、何日たっても、もう出ない
    for (let i = 0; i < 2; i++) {
      await nextDay(page);
      await page.goto(APP);
      await expect(page.getByTestId('install-hint')).toBeVisible();
      await page.getByTestId('install-hint-later').click();
    }
    await nextDay(page);
    await page.goto(APP);
    await expect(page.getByTestId('home-play')).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
  });

  test('もうホーム画面から開いている（アプリとして開いている）人には、出ない', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window.navigator, 'standalone', { value: true }));
    await page.goto(APP);
    await expect(page.getByTestId('home-play')).toBeVisible();
    await expect(page.getByTestId('install-hint')).toHaveCount(0);
  });

  test('LINE の中の画面では、「ブラウザで開く」をすすめる', async ({ browser }) => {
    const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari/604.1 Line/15.18.0', storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto(`http://localhost:4173${APP}`);
    await expect(page.getByTestId('install-hint')).toHaveAttribute('data-kind', 'inapp');
    await expect(page.getByTestId('install-hint')).toContainText('ブラウザで開く');
    await context.close();
  });

  for (const size of [
    { name: '小さいスマホの縦', width: 320, height: 480 },
    { name: 'スマホの横', width: 667, height: 375 },
    { name: '小さいスマホの横', width: 568, height: 320 },
    { name: 'タブレットの縦', width: 820, height: 1180 },
  ]) {
    test(`案内の窓は、画面に収まり、「あとで」が押せる（${size.name}）`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(APP);
      for (const id of ['install-hint', 'install-hint-later']) {
        const box = (await page.getByTestId(id).boundingBox())!;
        expect(box.x, id).toBeGreaterThanOrEqual(0);
        expect(box.y, id).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, id).toBeLessThanOrEqual(size.width);
        expect(box.y + box.height, id).toBeLessThanOrEqual(size.height);
      }
      await page.getByTestId('install-hint-later').click();
      await expect(page.getByTestId('install-hint')).toHaveCount(0);
      // 閉じたら、ホームのボタンは、そのまま押せる
      await page.getByTestId('home-play').click();
      await expect(page.getByTestId('home-screen')).toHaveCount(0);
    });
  }
});

// ── 遊べない間は、ホームのボタンを押せない（v0.94.0）──
const FAKE_APP = `${APP}&studio=fake`;
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
const CLOUD_BUTTONS = ['home-create', 'home-closet', 'home-album', 'home-plaza', 'home-tickets', 'home-account'];

test('素材を読めないとき: どのボタンも押せず、「インターネットに つないでね」。「もういちど」で読めたら、押せる', async ({ page }) => {
  let broken = true;
  await page.route(/e2e-content\/manifest\.json/, (route) => (broken ? route.abort() : route.continue()));
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-blocked')).toContainText('インターネットに つないでね', { timeout: 30_000 });
  for (const id of ['home-play', ...CLOUD_BUTTONS]) await expect(page.getByTestId(id)).toBeDisabled();
  await expect(page.getByTestId('home-share')).toBeEnabled(); // 「ともだちにおしえる」は、つながなくても使える
  broken = false;
  await page.getByTestId('home-retry').click();
  await expect(page.getByTestId('home-blocked')).toHaveCount(0, { timeout: 30_000 });
  for (const id of ['home-play', ...CLOUD_BUTTONS]) await expect(page.getByTestId(id)).toBeEnabled();
});

test('素材を読んでいる間は、クローゼットを開けない（読めてから開くので、ドールが「いまは つかえない ドール」にならない）', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/e2e-content\/manifest\.json/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-screen')).toHaveAttribute('data-blocked', 'loading');
  for (const id of ['home-play', ...CLOUD_BUTTONS]) await expect(page.getByTestId(id)).toBeDisabled();
  release();
  await expect(page.getByTestId('home-blocked')).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId('home-closet').click();
  await expect(page.getByTestId('closet')).toBeVisible({ timeout: 60_000 });
});

test('インターネットが切れたら、サーバーを使うボタンは押せない（あそぶ は、押せる）。つながったら、もどる', async ({ page, context }) => {
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-play')).toBeEnabled({ timeout: 30_000 });
  await context.setOffline(true);
  await expect(page.getByTestId('home-blocked')).toContainText('インターネットに つないでね');
  for (const id of CLOUD_BUTTONS) await expect(page.getByTestId(id)).toBeDisabled();
  await expect(page.getByTestId('home-play')).toBeEnabled();
  await context.setOffline(false);
  await expect(page.getByTestId('home-blocked')).toHaveCount(0);
  for (const id of CLOUD_BUTTONS) await expect(page.getByTestId(id)).toBeEnabled();
});

test('サーバーにつながらないとき: 知らせが出て、サーバーを使うボタンは押せない。あそぶ は、押せる', async ({ page }) => {
  // 前に「つくる」を開いた端末（起動のときに、つなぐ）で、にせの裏側が つながらない
  await page.addInitScript(() => {
    localStorage.setItem('dressup_cloud_used', '1');
    localStorage.setItem('dressup_fake_options', JSON.stringify({ offline: true }));
  });
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-blocked')).toContainText('サーバーに つながらないよ', { timeout: 30_000 });
  for (const id of CLOUD_BUTTONS) await expect(page.getByTestId(id)).toBeDisabled();
  await expect(page.getByTestId('home-retry')).toBeVisible();
  await page.getByTestId('home-play').click();
  await gameReady(page);
});

// ── 新着の知らせ（v0.97.0）──
test('おしらせ（fake）が あると、ひろばに ● が出る。アルバムには コラボの ●。アイコンに 1。別の端末の ひろば は、端末の一覧に入る', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dressup_cloud_used', '1');
    localStorage.setItem('dressup_fake_options', JSON.stringify({ notices: { mail: true, hearts: false, collab: true, arrivals: false, rooms: ['ABCD2345'] } }));
    // バッジの口を、テストの側で見張る（アプリには何も足さない）
    const badges: unknown[] = [];
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: (n?: number) => (badges.push(n), Promise.resolve()) });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: () => (badges.push('clear'), Promise.resolve()) });
    Object.defineProperty(window, 'e2eBadges', { value: badges });
  });
  await page.goto(FAKE_APP);
  const dot = page.getByTestId('home-plaza-dot');
  await expect(dot).toBeVisible({ timeout: 30_000 });
  await expect(dot).toHaveAttribute('aria-label', 'あたらしい おしらせが あるよ');
  await expect(page.getByTestId('home-album-dot')).toBeVisible();
  await expect(page.getByTestId('home-closet-dot')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { e2eBadges: unknown[] }).e2eBadges)).toContain(1);
  expect(await page.evaluate(() => localStorage.getItem('dressup_plaza_rooms'))).toBe('["ABCD2345"]');
});

test('ひろばの コメントの おしらせ（fake）: ホームの ● → いりぐちの ● → その ひろばを開くと、● もアイコンの 1 も消える', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dressup_cloud_used', '1');
    localStorage.setItem('dressup_fake_options', JSON.stringify({ notices: { mail: false, hearts: false, collab: false, arrivals: false, rooms: ['ABCD2345', 'FAKEROOM'], chats: ['FAKEROOM'] } }));
    const badges: unknown[] = [];
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: (n?: number) => (badges.push(n), Promise.resolve()) });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: () => (badges.push('clear'), Promise.resolve()) });
    Object.defineProperty(window, 'e2eBadges', { value: badges });
  });
  const badges = () => page.evaluate(() => (window as unknown as { e2eBadges: unknown[] }).e2eBadges);
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-plaza-dot')).toBeVisible({ timeout: 30_000 });
  expect((await badges()).at(-1)).toBe(1);
  await page.getByTestId('home-plaza').click();
  const rooms = page.getByTestId('plaza-lobby-room');
  await expect(rooms).toHaveCount(2);
  await expect(page.getByTestId('plaza-lobby-dot')).toHaveCount(1);
  const news = rooms.filter({ hasText: 'FAKE-ROOM' /* どちらも なまえが無いので、あいことばで見分ける */ });
  await expect(news.getByTestId('plaza-lobby-dot')).toBeVisible();
  await news.click();
  await expect(page.getByTestId('plaza-canvas')).toHaveAttribute('data-ready', '1');
  await expect.poll(async () => (await badges()).at(-1)).toBe('clear');
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('home-plaza')).toBeVisible();
  await expect(page.getByTestId('home-plaza-dot')).toHaveCount(0);
});

test('おしらせが 無ければ、ひろばに ● は出ない', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dressup_cloud_used', '1'));
  await page.goto(FAKE_APP);
  await expect(page.getByTestId('home-plaza')).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('home-plaza-dot')).toHaveCount(0);
});

// ── なまえ（v0.103.0）──
test.describe('なまえを きめる', () => {
  const start = (page: import('@playwright/test').Page, google: boolean) =>
    page.addInitScript((g) => {
      localStorage.setItem('dressup_cloud_used', '1');
      localStorage.setItem('dressup_fake_options', JSON.stringify({ askNick: true }));
      if (!localStorage.getItem('dressup_fake_account')) localStorage.setItem('dressup_fake_account', JSON.stringify({ google: g }));
    }, google);

  test('前からログインしている人は、次に開いたときに聞かれる。決めたら、次からは出ない。アカウントの窓で変えられる', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page, true);
    await page.goto(FAKE_APP);
    await expect(page.getByTestId('nick-ask')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('nick-close')).toHaveCount(0); // 決めるまで、閉じられない
    await expect(page.getByTestId('nick-save')).toBeDisabled();
    await page.getByTestId('nick-input').fill('あいうえおかきくけこさ');
    await expect(page.getByTestId('nick-save')).toBeDisabled();
    await page.getByTestId('nick-input').fill('ゆい');
    await shot(page, 'nick-ask');
    await page.getByTestId('nick-save').click();
    await expect(page.getByTestId('nick-ask')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('home-plaza')).toBeEnabled({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('nick-ask')).toHaveCount(0);
    await page.getByTestId('home-account').click();
    await expect(page.getByTestId('account-nick')).toHaveText('ゆい');
    await page.getByTestId('account-nick-change').click();
    await expect(page.getByTestId('nick-input')).toHaveValue('ゆい');
    await page.getByTestId('nick-input').fill('ゆいこ');
    await shot(page, 'nick-change');
    await page.getByTestId('nick-save').click();
    await expect(page.getByTestId('account-nick')).toHaveText('ゆいこ');
  });

  test('ログインしていない人には、聞かない', async ({ page }) => {
    await start(page, false);
    await page.goto(FAKE_APP);
    await expect(page.getByTestId('home-plaza')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    await expect(page.getByTestId('nick-ask')).toHaveCount(0);
  });
});

// ── おしらせは、オンが基本（v0.104.0）──
test('まだ聞いていない端末: ホームに札 → 受け取る → オン。自分でオフにしたら、開き直してもオフのまま', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem('dressup_cloud_used', '1');
    if (!localStorage.getItem('e2e_fresh')) {
      localStorage.setItem('e2e_fresh', '1');
      localStorage.removeItem('dressup_push_off');
    }
    // 端末の許可（にせもの。押すと許可される）
    class FakeNotification {
      static get permission() {
        return localStorage.getItem('e2e_permission') ?? 'default';
      }
      static async requestPermission() {
        localStorage.setItem('e2e_permission', 'granted');
        return 'granted';
      }
    }
    Object.defineProperty(window, 'Notification', { configurable: true, value: FakeNotification });
  });
  await page.goto(FAKE_APP);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect(page.getByTestId('push-ask')).toBeVisible({ timeout: 30_000 });
  await shot(page, 'push-ask');
  await page.getByTestId('push-ask-yes').click();
  await expect(page.getByTestId('push-ask')).toHaveCount(0);
  await page.reload();
  // 許可ずみ: 札は出ず、だまってオン
  await page.getByTestId('home-account').click({ timeout: 30_000 });
  await expect(page.getByTestId('account-push')).toBeChecked();
  await expect(page.getByTestId('push-ask')).toHaveCount(0);
  await page.getByTestId('account-push').click();
  await expect(page.getByTestId('account-push')).not.toBeChecked();
  await page.reload();
  await expect(page.getByTestId('home-account')).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.getByTestId('home-account').click();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('account-push')).not.toBeChecked();
});
