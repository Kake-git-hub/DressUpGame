/**
 * E2Eテスト: ひろば（v0.89.0）。あいことばの ひろば（v0.92.0）で、ドールが歩き回るのを眺める・自分のドールを出す・けす。
 * v0.102.0: 共通の ひろば は無い。「ひろばに だす」は、じぶんの ひろば が基本（無ければ、出すときに作る）
 * v0.94.0: 出すのは、アルバムの写真のドール（まわりの白を切り抜く）。画面を押すとハート。「ドールを けす」は、上のメニュー。
 * 裏側は、端末の中だけで動く偽物（ともだちの ひろば FAKEROOM に、にせの子が 2 体。自分の ひろば は FAKEMINE）
 */
import { test, expect, type Page } from '@playwright/test';
import { FAKE, dismissReveal, fakeState, openHome, play, wear } from './helpers';

// Google でログインした利用者として始める（偽物の裏側の印）
const asGoogle = (page: Page) => page.addInitScript(() => localStorage.setItem('dressup_fake_account', JSON.stringify({ google: true })));
// 偽物の裏側が覚えている、じぶんの ひろば に出した自分のドールの絵
const myPicture = async (page: Page) => ((await fakeState(page)) as unknown as { roomDolls?: Record<string, string> } | null)?.roomDolls?.FAKEMINE;
const canvas = (page: Page) => page.getByTestId('plaza-canvas');
// ひろばが出て、ドールを読み終えるまで待つ
async function plazaReady(page: Page) {
  await expect(page.getByTestId('plaza-screen')).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute('data-ready', '1', { timeout: 30_000 });
}
// ホーム → ⛲ ひろば → いりぐち → あいことばを打って、ともだちの ひろば
async function openFriend(page: Page) {
  await page.getByTestId('home-plaza').click();
  await page.getByTestId('plaza-lobby-code').fill('fake-room', { timeout: 60_000 });
  await page.getByTestId('plaza-lobby-enter').click();
}
// ホーム → ⛲ ひろば → いりぐち → じぶんの ひろば（無ければ、作る）
async function openMine(page: Page) {
  await page.getByTestId('home-plaza').click();
  await page.getByTestId('plaza-lobby-mine').click({ timeout: 60_000 });
  await plazaReady(page);
}
// ホーム → あそぶ → 服を 1 つ着る → 📷 → そのまま（アルバムに入る）→ アルバムで その写真を開く → ⛲ ひろばに だす → 札
async function toSheet(page: Page) {
  await play(page);
  await page.locator('.palette-section button', { hasText: 'トップス' }).first().click();
  await wear(page, 'red');
  await expect(page.getByTestId('plaza-button')).toHaveCount(0); // 遊ぶ画面からは、出さない（v0.94.0）
  await page.getByTestId('screenshot-button').click();
  await page.getByTestId('pose-asis').click();
  await page.getByTestId('pose-asis-album').click({ timeout: 30_000 });
  await page.getByTestId('album-item').first().click();
  await page.getByTestId('album-plaza').click();
  await expect(page.getByTestId('plaza-sheet')).toBeVisible();
}

test('ログインなしで、ひろばを眺められる', async ({ page }) => {
  await openHome(page);
  await openFriend(page);
  await plazaReady(page);
  await expect(canvas(page)).toHaveAttribute('data-dolls', '2');
  await expect(canvas(page)).toHaveAttribute('data-mine', '0');
  await expect(page.getByTestId('plaza-leave')).toHaveCount(0);
  await expect(page.getByTestId('plaza-error')).toHaveCount(0);
  // ステージに、絵が描かれている（空の色ひといろ ではない）
  const colors = await canvas(page).evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });
  expect(colors).toBeGreaterThan(20);
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('plaza-screen')).toHaveCount(0);
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('ログインして、アルバムの写真を「ひろばに だす」→ じぶんの ひろばが できて、自分のドールが出る → 画面を押すとハート → 上の「ドールを けす」で消える', async ({ page }) => {
  await asGoogle(page);
  await openHome(page);
  await toSheet(page);
  await expect(page.getByTestId('plaza-login')).toHaveCount(0);
  // 出す先は、じぶんの ひろば が基本。まだ無いので、「あたらしく つくる」と出る
  const dest = page.getByTestId('plaza-dest');
  await expect(dest).toHaveCount(1);
  await expect(dest).toHaveAttribute('aria-pressed', 'true');
  await expect(dest).toContainText('じぶんの ひろば');
  await expect(dest).toContainText('あたらしく つくる');
  await page.getByTestId('plaza-post').click();
  await plazaReady(page);
  await expect(page.getByTestId('plaza-room-code')).toContainText('FAKE-MINE');
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '1');
  // 送った絵は、写真の白い紙を切り抜いて、余白を落として、高さ 384px まで・200KB まで
  const picture = (await myPicture(page))!;
  expect(picture).toMatch(/^data:image\/(webp|png);base64,/);
  const size = await page.evaluate(
    (src) =>
      new Promise<{ w: number; h: number; corner: number }>((resolve) => {
        const image = new Image();
        image.onload = () => {
          const c = document.createElement('canvas');
          c.width = image.naturalWidth;
          c.height = image.naturalHeight;
          const g = c.getContext('2d')!;
          g.drawImage(image, 0, 0);
          resolve({ w: image.naturalWidth, h: image.naturalHeight, corner: g.getImageData(0, 0, 1, 1).data[3] });
        };
        image.src = src;
      }),
    picture,
  );
  expect(size.h).toBeLessThanOrEqual(384);
  // 大きい絵（v0.95.0）: 写真のドールが、歩く絵より はっきり大きいときだけ付ける（テストの写真は 512px と小さいので、付かないこともある）。付くなら、高さ 1024px まで
  const big = ((await fakeState(page)) as unknown as { roomBigs?: Record<string, string> }).roomBigs?.FAKEMINE;
  if (big !== undefined) {
    const bigHeight = await page.evaluate((src) => new Promise<number>((resolve) => { const image = new Image(); image.onload = () => resolve(image.naturalHeight); image.src = src; }), big);
    expect(bigHeight).toBeGreaterThanOrEqual(size.h * 1.25);
    expect(bigHeight).toBeLessThanOrEqual(1024);
  }
  expect(size.h).toBeGreaterThan(100);
  expect(size.w).toBeLessThan(size.h); // 立っているドールは、縦長（余白が落ちている）
  expect(size.corner).toBe(0); // すみは透明（白い紙が入っていない）
  expect(picture.length * 0.75).toBeLessThanOrEqual(200_000);
  // 閉じて開き直しても、自分のドールがいる
  await page.getByTestId('plaza-close').click();
  await openMine(page);
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  // 画面を押すと、自分のドールからハートが出る
  await expect(canvas(page)).toHaveAttribute('data-hearts', '0');
  await canvas(page).click({ position: { x: 300, y: 250 } });
  await expect(canvas(page)).toHaveAttribute('data-hearts', '1');
  // ドールを けす（上のメニュー。🏠 と重ならない）
  const leave = page.getByTestId('plaza-leave');
  await expect(leave).toHaveText(/ドールを けす/);
  const leaveBox = (await leave.boundingBox())!;
  const homeBox = (await page.getByTestId('plaza-close').boundingBox())!;
  expect(leaveBox.y).toBeLessThan(120);
  expect(leaveBox.x + leaveBox.width).toBeLessThanOrEqual(homeBox.x);
  await leave.click();
  await expect(canvas(page)).toHaveAttribute('data-mine', '0');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '0');
  await expect(page.getByTestId('plaza-leave')).toHaveCount(0);
  expect(await myPicture(page)).toBeUndefined();
});

test('ログインなしで「ひろばに だす」→ ログインの案内が出て、投稿されない', async ({ page }) => {
  await openHome(page);
  await toSheet(page);
  // まだログインしていないと分かる前に押しても、サーバーが断って、案内に切り替わる
  const login = page.getByTestId('plaza-login');
  const post = page.getByTestId('plaza-post');
  await expect(login.or(post)).toBeVisible();
  if (await post.isVisible()) await post.click().catch(() => undefined);
  await expect(login).toBeVisible({ timeout: 30_000 });
  await expect(login).toHaveText('Google で ログイン');
  expect(await myPicture(page)).toBeUndefined();
  // 案内を押すと、ホームのアカウントの窓へ
  await login.click();
  await expect(page.getByTestId('account-section')).toBeVisible({ timeout: 60_000 });
});

test('札は ✕ で閉じられ、アルバムの写真にもどる', async ({ page }) => {
  await asGoogle(page);
  await openHome(page);
  await toSheet(page);
  await page.getByTestId('plaza-sheet-close').click();
  await expect(page.getByTestId('plaza-sheet')).toHaveCount(0);
  await expect(page.getByTestId('album-big')).toBeVisible();  // 出したあとは、アルバムは閉じていて、ひろばの 🏠 で、ホームへ戻る
  await page.getByTestId('album-plaza').click();
  await page.getByTestId('plaza-post').click();
  await plazaReady(page);
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('album-big')).toHaveCount(0);
  await expect(page.getByTestId('home-play')).toBeVisible();
});

// いまのドールの場所（画面の中の x・y）。ほかの子だけ
const otherSpots = (page: Page) =>
  canvas(page).evaluate((el) => (el as HTMLCanvasElement & { plazaSpots: () => { x: number; y: number; mine: boolean }[] }).plazaSpots().filter((d) => !d.mine));

test('ほかの子のドールを押すと札が出て、「おおきく みる」で その絵が大きく出る。押すと閉じる（ハートは出ない）', async ({ page }) => {
  await openHome(page);
  await openFriend(page);
  await plazaReady(page);
  // ドールは歩いているので、場所を聞いて すぐ押す（外れたら、もう一度）
  await expect(async () => {
    const [spot] = await otherSpots(page);
    await canvas(page).click({ position: { x: spot.x, y: spot.y }, timeout: 2000 });
    await expect(page.getByTestId('plaza-card-zoom')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  // v0.96.0: ドールを押すと札。「おおきく みる」で、大きい絵
  await page.getByTestId('plaza-card-zoom').click();
  await expect(page.getByTestId('plaza-zoom')).toBeVisible();
  await expect(page.getByTestId('plaza-hint')).toHaveCount(0);
  const picture = (await page.getByTestId('plaza-zoom').locator('img').boundingBox())!;
  expect(picture.height).toBeGreaterThan(500); // 画面いっぱいに近い大きさ
  await page.getByTestId('plaza-zoom').click({ position: { x: 30, y: 400 } });
  await expect(page.getByTestId('plaza-zoom')).toHaveCount(0);
  await expect(canvas(page)).toHaveAttribute('data-hearts', '0');
});

// v0.94.1: 指で押したとき（タッチ）。押した直後の「クリック」で、大きい絵が すぐ閉じていた
test('ほかの子のドールを押すと、大きい絵は、あとから くっきりした絵（べつに取った絵）に入れ替わる（v0.95.0）', async ({ page }) => {
  await openHome(page);
  await openFriend(page);
  await plazaReady(page);
  await expect(async () => {
    const [spot] = await otherSpots(page);
    await canvas(page).click({ position: { x: spot.x, y: spot.y }, timeout: 2000 });
    await expect(page.getByTestId('plaza-card-zoom')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  // v0.96.0: ドールを押すと札。「おおきく みる」で、大きい絵
  await page.getByTestId('plaza-card-zoom').click();
  await expect(page.getByTestId('plaza-zoom')).toBeVisible();
  const img = page.getByTestId('plaza-zoom').locator('img');
  await expect(img).toHaveAttribute('data-big', '1');
  expect(await img.evaluate((el) => (el as HTMLImageElement).naturalHeight)).toBeGreaterThan(384);
});

test.describe('指で押す', () => {
  test.use({ hasTouch: true });
  test('ほかの子のドールを指で押すと、大きい絵が出たままになる。もう一度 押すと閉じる', async ({ page }) => {
    await openHome(page);
    await openFriend(page);
    await plazaReady(page);
    const box = (await canvas(page).boundingBox())!;
    await expect(async () => {
      const [spot] = await otherSpots(page);
      await page.touchscreen.tap(box.x + spot.x, box.y + spot.y);
      await expect(page.getByTestId('plaza-card-zoom')).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    // 札は、指を離したあとの「クリック」では閉じない
    await page.waitForTimeout(500);
    await page.getByTestId('plaza-card-zoom').tap();
    await expect(page.getByTestId('plaza-zoom')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('plaza-zoom')).toBeVisible();
    await page.touchscreen.tap(box.x + 30, box.y + 400);
    await expect(page.getByTestId('plaza-zoom')).toHaveCount(0);
    await expect(canvas(page)).toHaveAttribute('data-hearts', '0');
  });
});

test('ドールを出していない人が ひろばを押すと、ひとこと出る（ハートは出ない）', async ({ page }) => {
  await openHome(page);
  await openFriend(page);
  await plazaReady(page);
  await canvas(page).click({ position: { x: 300, y: 150 } });
  await expect(page.getByTestId('plaza-hint')).toBeVisible();
  await expect(canvas(page)).toHaveAttribute('data-hearts', '0');
});

test('サーバーが古いとき: いりぐちは「いまは つかえないよ」と知らせて、🏠 で閉じられる', async ({ page }) => {
  await openHome(page, { oldServer: true });
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-lobby-old')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('plaza-lobby-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test.describe('縦画面', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('ひろばが画面いっぱいに出て、アルバムの「ひろばに だす」も押せる。上のメニューは、画面の中', async ({ page }) => {
    await asGoogle(page);
    await openHome(page);
    await toSheet(page);
    await page.getByTestId('plaza-post').click();
    await plazaReady(page);
    const box = await canvas(page).boundingBox();
    expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([390, 844]);
    await expect(canvas(page)).toHaveAttribute('data-mine', '1');
    const leave = (await page.getByTestId('plaza-leave').boundingBox())!;
    expect(leave.x).toBeGreaterThanOrEqual(0);
    expect(leave.x + leave.width).toBeLessThanOrEqual(390 - 48);
  });
});

test('つなぎ役を読み込めないときも、ひろばの「よみこみちゅう」を閉じて、ホームに戻れる', async ({ page }) => {
  // つなぎ役（boot）が届かない → 「よみこみちゅう」のまま（偽物の裏側は、起動のときに読むので、開く前に止める）
  await page.route(/\/assets\/boot-[^/]*\.js/, (route) => route.abort());
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-loading-close')).toBeVisible();
  await page.getByTestId('plaza-loading-close').click();
  await expect(page.getByTestId('plaza-loading-close')).toHaveCount(0);
  await expect(page.getByTestId('home-plaza')).toBeVisible();
});

test('ホームへ戻る 🏠 は、画面の上の あけておく高さ（時計・電池の分）より下に出て、押せる', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page);
  // ホーム画面から開いた iPhone と同じ印（上を 24px 以上あける）
  await page.evaluate(() => document.documentElement.classList.add('standalone'));
  await openFriend(page);
  await plazaReady(page);
  const box = (await page.getByTestId('plaza-close').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(24 + 8);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('plaza-screen')).toHaveCount(0);
});

// ── フレンドひろば（v0.92.0）──

test('じぶんの ひろばを つくる → あいことばのボタンが出る → 押すと、あいことばだけ（リンクなし）をコピー・共有', async ({ page }) => {
  await asGoogle(page);
  await page.addInitScript(() => {
    (window as unknown as { shared: unknown[] }).shared = [];
    Object.defineProperty(navigator, 'share', { value: async (data: unknown) => void (window as unknown as { shared: unknown[] }).shared.push(data), configurable: true });
  });
  await openHome(page);
  await openMine(page);
  await expect(page.getByTestId('plaza-room-code')).toContainText('FAKE-MINE');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '0');
  // あいことばと、作った子のボタンは、上の あけておく高さより下・画面の中
  const bar = (await page.getByTestId('plaza-room-code').boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(8);
  await expect(page.getByTestId('plaza-share')).toHaveCount(0); // 「おくる」は、あいことばのボタンに まとめた
  await page.getByTestId('plaza-room-code').click();
  // コピーが済んでから、共有メニューを開く（少し待つ）
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: { url?: string; text: string }[] }).shared)).toEqual([{ text: 'ひろば:FAKE-MINE' }]);
  await expect(page.getByTestId('plaza-note')).toContainText('コピー');
});

test('ログインなしでは、ひろばを作れない（ログインの案内 → アカウントの窓）', async ({ page }) => {
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await page.getByTestId('plaza-lobby-mine').click({ timeout: 60_000 });
  await page.getByTestId('plaza-lobby-login').click();
  await expect(page.getByTestId('plaza-lobby')).toHaveCount(0);
  await expect(page.getByTestId('account-dialog')).toBeVisible();
});

test('あいことばを打って、ともだちの ひろばに入る（背景つき）。次からは、いりぐちに並ぶ', async ({ page }) => {
  await openHome(page);
  await openFriend(page);
  await plazaReady(page);
  await expect(canvas(page)).toHaveAttribute('data-dolls', '2');
  await expect(canvas(page)).toHaveAttribute('data-stage', '1');
  await expect(page.getByTestId('plaza-bg')).toHaveCount(0);
  await page.getByTestId('plaza-close').click();
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-lobby-room')).toContainText('FAKE-ROOM');
});

test('あいことばのリンク（?plaza=）を開くと、その ひろば が開く。URL からは消える', async ({ page }) => {
  await openHome(page, {}, `${FAKE}&plaza=FAKEROOM&openExternalBrowser=1`);
  await plazaReady(page);
  await expect(page.getByTestId('plaza-room-code')).toContainText('FAKE-ROOM');
  expect(page.url()).not.toContain('plaza=');
  await page.getByTestId('plaza-close').click();
  await expect(page.getByTestId('home-screen')).toBeVisible();
});

test('無い あいことば は、知らせが出て、🏠 で戻れる', async ({ page }) => {
  await openHome(page);
  await page.getByTestId('home-plaza').click();
  await page.getByTestId('plaza-lobby-code').fill('NOSUCH22', { timeout: 60_000 });
  await page.getByTestId('plaza-lobby-enter').click();
  await expect(page.getByTestId('plaza-gone')).toBeVisible();
  await page.getByTestId('plaza-close').click();
  await page.getByTestId('home-plaza').click();
  await expect(page.getByTestId('plaza-lobby')).toBeVisible();
  await expect(page.getByTestId('plaza-lobby-room')).toHaveCount(0);
});

test('ひろばに だす: 出す先に、ともだちの ひろばを選ぶ → その ひろばに、自分のドールが出る。ハートを出すと、にせの子が お返しをする', async ({ page }) => {
  await asGoogle(page);
  await openHome(page);
  await openMine(page);
  await page.getByTestId('plaza-close').click();
  await openFriend(page);
  await plazaReady(page);
  await page.getByTestId('plaza-close').click();
  await toSheet(page);
  // じぶんの ひろば は 1 つだけ出る（もうあるので、「あたらしく つくる」は出ない）
  await expect(page.getByTestId('plaza-dest')).toHaveText([/^🏡 じぶんの ひろば$/, /FAKE-ROOM/]);
  await page.locator('[data-testid="plaza-dest"][data-room="FAKEROOM"]').click();
  await page.getByTestId('plaza-post').click();
  await plazaReady(page);
  await expect(page.getByTestId('plaza-room-code')).toContainText('FAKE-ROOM');
  await expect(canvas(page)).toHaveAttribute('data-mine', '1');
  await expect(canvas(page)).toHaveAttribute('data-dolls', '3');
  expect(await myPicture(page)).toBeUndefined(); // じぶんの ひろば には、出ていない
  await canvas(page).click({ position: { x: 300, y: 150 } });
  await expect(canvas(page)).toHaveAttribute('data-hearts', '2', { timeout: 15_000 });
});

test('じぶんの ひろばの「はいけい」: あたらしく つくる（チケット 1 枚）→ できたら敷かれる。「なし」で外れる。「とじる」で、いりぐちへ', async ({ page }) => {
  await asGoogle(page);
  await openHome(page, { tickets: 2 });
  await openMine(page);
  await expect(canvas(page)).toHaveAttribute('data-stage', '0');
  await page.getByTestId('plaza-bg').click();
  // 「あたらしく つくる」は、「つくる」と同じ様式（テーマ → え → かくにん。v0.93.0）
  await expect(page.getByTestId('plaza-bg-theme')).toHaveCount(0);
  await page.getByTestId('plaza-bg-make').click();
  await expect(page.getByTestId('app-studio')).toContainText('ひろばの はいけい');
  await expect(page.getByTestId('studio-step')).toHaveAttribute('data-step', 'theme');
  await page.getByTestId('studio-theme').fill('おしろ');
  await page.getByTestId('studio-next').click();
  await page.locator('[data-testid="studio-style"] button[data-value="pop"]').click();
  await expect(page.getByTestId('studio-summary')).toContainText('ひろばの はいけい');
  await expect(page.getByTestId('studio-summary')).toContainText('ポップ');
  await page.getByTestId('studio-make').click();
  await page.getByTestId('order-ok').click({ timeout: 20_000 });
  // ひろばに戻る（チケットの演出の間に できていれば、「つくっているよ」は すぐ消える。知らせは、単体テストで確かめる）
  await expect(page.getByTestId('app-studio')).toHaveCount(0);
  await expect(canvas(page)).toHaveAttribute('data-stage', '1', { timeout: 30_000 });
  await expect(canvas(page)).toHaveAttribute('data-horizon', '0.48');
  // できた絵は、ひろば専用（v0.93.0）: 「できたよ」に「つかってみる」は無い。ひろばの札には並ぶ。「なし」で外す
  await expect(page.getByTestId('reveal')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('reveal-try')).toHaveCount(0);
  await dismissReveal(page);
  await page.getByTestId('plaza-bg').click();
  await expect(page.getByTestId('plaza-bg-item')).toHaveCount(1);
  await page.getByTestId('plaza-bg-none').click();
  await expect(canvas(page)).toHaveAttribute('data-stage', '0');
  // 手持ちから選ぶ
  await page.getByTestId('plaza-bg').click();
  await page.getByTestId('plaza-bg-item').click();
  await expect(canvas(page)).toHaveAttribute('data-stage', '1');
  await expect(canvas(page)).toHaveAttribute('data-horizon', '0.48'); // ひろば用に作った絵は、選び直しても、地面の位置は ひろば用
  // とじる
  await page.getByTestId('plaza-room-close').click();
  await page.getByTestId('plaza-close-yes').click();
  await expect(page.getByTestId('plaza-lobby')).toBeVisible();
  await expect(page.getByTestId('plaza-lobby-mine')).toContainText('つくる');
});

test('古いサーバーでは、「ひろばに だす」の札に「いまは つかえないよ」と出る', async ({ page }) => {
  await asGoogle(page);
  await page.addInitScript(() => localStorage.setItem('dressup_plaza_rooms', JSON.stringify(['FAKEROOM'])));
  // 写真は、いまのサーバーで撮っておく（古いサーバーには、「そのまま」が無い）。そのあと、サーバーを古くして開き直す
  await openHome(page);
  await toSheet(page);
  await expect(page.getByTestId('plaza-dest')).toHaveCount(2);
  await page.evaluate(() => localStorage.setItem('dressup_fake_options', JSON.stringify({ delayMs: 300, planMs: 200, oldServer: true })));
  await page.reload();
  await page.getByTestId('home-album').click();
  await page.getByTestId('album-item').first().click({ timeout: 60_000 });
  await page.getByTestId('album-plaza').click();
  await expect(page.getByTestId('plaza-post-old')).toBeVisible();
  await expect(page.getByTestId('plaza-post')).toHaveCount(0);
  await expect(page.getByTestId('plaza-dest')).toHaveCount(0);
});
