/**
 * 「つくる」の画面のテスト（裏側は偽物）。ドールの切り替えと、押せない理由
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStudio } from '../appStudio/AppStudio';
import { BackendError, THEME_MAX } from '../cloud/backend';
import { DICE_THEMES, RICH_THEMES, rollDice, rollTheme } from '../appStudio/dice';
import { createFakeBackend } from '../cloud/fakeBackend';
import { createSession } from '../cloud/session';
import type { ManifestCategory } from '../content/manifest';
import type { DollData } from '../types';

const doll = (id: string, name: string): DollData => ({ id, name, bodyImageUrl: `${id}.webp`, canvasW: 1024, canvasH: 1024, box: { x: 300, y: 50, w: 400, h: 900 } }) as DollData;
const category = (id: string, menuOrder: number): ManifestCategory => ({ id, label: id, layer: menuOrder, menuOrder, overlap: false, movable: false });
const dolls = [doll('girl', 'おんなのこ'), doll('boy', 'おとこのこ')];
const categoriesByDoll = { girl: [category('ドレス', 2), category('トップス', 1), category('かお', 3)], boy: [category('ズボン', 1), category('くつ', 2)] };
const library = { all: async () => [], put: async () => undefined, remove: async () => undefined };

function open(options: Parameters<typeof createFakeBackend>[0] = {}, props: Partial<Parameters<typeof AppStudio>[0]> = {}) {
  const session = createSession({ backend: createFakeBackend({ image: async () => new Blob(['x']), planMs: 0, ...options }), library, onLibraryChanged: () => undefined });
  render(<AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} initialDollId="girl" onClose={() => undefined} {...props} />);
  return session;
}
const tiles = (testId: string) => Array.from(screen.getByTestId(testId).querySelectorAll(':scope > button')).map((b) => b.getAttribute('aria-label'));
const pressed = (testId: string) => Array.from(screen.getByTestId(testId).querySelectorAll('button[aria-pressed="true"]')).map((b) => b.getAttribute('aria-label'));
const stepOf = () => screen.getByTestId('studio-step').dataset.step;
const tap = (testId: string, label: string) => fireEvent.click(within(screen.getByTestId(testId)).getByRole('button', { name: label }));
// 「つぎへ」は、かくにん の前の どの段にもある（v0.91.0。絵を押しても進む）。かくにん の段では、何もしない
const next = () => {
  const button = screen.queryByTestId('studio-next');
  if (button) fireEvent.click(button);
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('つくる', () => {
  it('ひろばの背景を作る（v0.93.0）: 段は テーマ → え → かくにん の 3 つ（どのこに・なにを は無い）。選んだ絵柄で、ひろば用の背景を頼み、OK で 仕事の番号を返す', async () => {
    const onOrdered = vi.fn();
    const session = open({ tickets: 3 }, { plaza: true, onOrdered });
    const start = vi.spyOn(session.backend, 'startJob');
    // じぶんの ひろば を持っている（Google でログインして、作ってある）
    await session.backend.account.prepare();
    await session.backend.account.loginWithPopup('link');
    expect((await session.backend.roomOpen()).status).toBe('ok');
    await waitFor(() => expect(screen.getByTestId('studio-tickets').textContent).toContain('のこり 3 まい'));
    expect(screen.getByTestId('app-studio').querySelector('h2')?.textContent).toContain('ひろばの はいけい');
    expect(Array.from(screen.getByTestId('studio-step').querySelectorAll('.studio-steps button')).map((b) => b.getAttribute('aria-label'))).toEqual(['どんな テーマ？', 'どんな えに する？', 'これで つくる？']);
    expect(stepOf()).toBe('theme');
    expect(screen.queryByTestId('studio-back')).toBeNull();
    fireEvent.change(screen.getByTestId('studio-theme'), { target: { value: 'おしろ' } });
    next();
    tap('studio-style', 'ポップ');
    expect(stepOf()).toBe('check');
    const summary = screen.getByTestId('studio-summary');
    expect(summary.textContent).toContain('ひろばの はいけい');
    expect(summary.textContent).toContain('「おしろ」');
    expect(summary.textContent).toContain('ポップ');
    expect(screen.getByTestId('studio-make').textContent).toContain('チケット 1 まい');
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0]).toMatchObject({ dollId: 'girl', theme: 'おしろ', styleId: 'pop', target: { kind: 'background', plaza: true } });
    const { jobId } = await start.mock.results[0].value;
    fireEvent.click(await screen.findByTestId('order-ok', undefined, { timeout: 4000 }));
    expect(onOrdered).toHaveBeenCalledWith(jobId);
  });

  it('段は 5 つ（v0.91.0）: どのこに → なにを → テーマ → え → かくにん。最初は、ドールを選ぶ段（最後に遊んだドールに印）。どの段にも「つぎへ」があり、絵柄の段も 毎回 通る', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets').textContent).toContain('のこり 5 まい'));
    expect(Array.from(screen.getByTestId('studio-step').querySelectorAll('.studio-steps button')).map((b) => b.getAttribute('aria-label'))).toEqual(['どのこに つくる？', 'なにを つくる？', 'どんな テーマ？', 'どんな えに する？', 'これで つくる？']);
    expect(stepOf()).toBe('doll');
    expect(pressed('studio-doll')).toEqual(['おんなのこ']);
    expect(screen.queryByTestId('studio-back')).toBeNull();
    next();
    expect(stepOf()).toBe('what');
    expect(screen.queryByTestId('studio-doll-chip')).toBeNull(); // 「なにを」の上の札（v0.86.0）は、やめた
    // 「はいけい」は、サーバーが作れると分かってから出る（v0.49.0。セットのあと）
    await waitFor(() => expect(tiles('studio-target')).toEqual(['トップス', 'ドレス', 'かお', 'セット', 'はいけい']));
    expect(pressed('studio-target')).toEqual(['トップス']);
    expect(screen.queryByTestId('studio-photo-button')).toBeNull();
    next(); // 印の付いた ままで、つぎへ
    expect(stepOf()).toBe('theme');
    fireEvent.click(screen.getAllByTestId('studio-theme-idea')[0]);
    next();
    expect(stepOf()).toBe('style'); // 絵柄の段は、毎回 出る
    expect(pressed('studio-style')).toEqual(['アニメ']);
    next();
    expect(stepOf()).toBe('check');
    // もどる は、1 つ前の段へ
    fireEvent.click(screen.getByTestId('studio-back'));
    expect(stepOf()).toBe('style');
    // 絵柄の絵を押しても、つぎへ進む
    tap('studio-style', 'ポップ');
    expect(stepOf()).toBe('check');
    expect(screen.getByTestId('studio-summary').textContent).toContain('ポップ');
  });

  it('カテゴリの絵は、そのカテゴリの先頭の服のサムネイル（公開の服を先に。ほかのドールの服は使わない）。無ければ名前の 1 文字め', async () => {
    const clothing = [
      { id: 'my:1', name: '自分', type: 'トップス', imageUrl: 'my.png', thumbnailUrl: 'my-thumb.png', dollId: 'girl' },
      { id: 't1', name: 'シャツ', type: 'トップス', imageUrl: 't1.png', thumbnailUrl: 't1-thumb.png', dollId: 'girl' },
      { id: 't2', name: 'シャツ2', type: 'トップス', imageUrl: 't2.png', thumbnailUrl: 't2-thumb.png', dollId: 'girl' },
      { id: 'd1', name: 'ドレス', type: 'ドレス', imageUrl: 'd1.png', thumbnailUrl: 'd1-thumb.png', dollId: 'boy' },
      { id: 'k1', name: 'かお', type: 'かお', imageUrl: 'k1.png', dollId: 'girl' },
    ] as Parameters<typeof AppStudio>[0]['clothing'];
    open({}, { clothing });
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next();
    const src = (label: string) => within(screen.getByTestId('studio-target')).getByRole('button', { name: label }).querySelector('img')?.getAttribute('src') ?? null;
    expect(src('トップス')).toBe('t1-thumb.png');
    expect(src('ドレス')).toBeNull();
    expect(within(screen.getByTestId('studio-target')).getByRole('button', { name: 'ドレス' }).textContent).toContain('ド');
    expect(src('かお')).toBe('k1.png');
  });

  it('カテゴリの絵をタップすると選ばれて、テーマの段へ進む。もどると、選んだものに印', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next();
    tap('studio-target', 'ドレス');
    expect(stepOf()).toBe('theme');
    fireEvent.click(screen.getByTestId('studio-back'));
    expect(pressed('studio-target')).toEqual(['ドレス']);
  });

  it('ドールの絵をタップすると、そのドールのカテゴリに替わり、先頭が選ばれる。セットに入れるものも、そのドールのもの', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    expect(stepOf()).toBe('doll');
    tap('studio-doll', 'おとこのこ');
    expect(stepOf()).toBe('what');
    await waitFor(() => expect(tiles('studio-target')).toEqual(['ズボン', 'くつ', 'セット', 'はいけい']));
    expect(pressed('studio-target')).toEqual(['ズボン']);
    tap('studio-target', 'セット');
    expect(stepOf()).toBe('what'); // セットは、入れるものを選んでから進む
    expect(pressed('studio-set-categories')).toEqual(['ズボン', 'くつ']);
  });

  it('絵柄の段（v0.64.0）: クレヨン・フェルト・きりえ・ねんど・ドットえ が増えた。古いサーバー（版 15）には、前からの 6 つだけ', async () => {
    const toStyle = async () => {
      await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
      expect(stepOf()).toBe('what');
      tap('studio-target', 'トップス');
      fireEvent.click(screen.getAllByTestId('studio-theme-idea')[0]);
      next();
      expect(stepOf()).toBe('style');
    };
    open({}, { dolls: [dolls[0]] });
    await toStyle();
    await waitFor(() => expect(tiles('studio-style')).toEqual(['アニメ', 'マンガ', 'リアル', 'ゆめかわパステル', 'えのぐ', 'ポップ', 'クレヨン', 'フェルト', 'ねんど', 'ドットえ', 'おりがみ']));
    tap('studio-style', 'おりがみ');
    expect(screen.getByTestId('studio-summary').textContent).toContain('おりがみ');
    cleanup();
    // v0.73.0: おりがみ は、版 22 から。21 のサーバーには出さない（知らない絵柄は、アニメで描かれてしまう）
    localStorage.clear();
    open({ noOrigami: true }, { dolls: [dolls[0]] });
    await toStyle();
    await new Promise((r) => setTimeout(r, 50));
    expect(tiles('studio-style')).toEqual(['アニメ', 'マンガ', 'リアル', 'ゆめかわパステル', 'えのぐ', 'ポップ', 'クレヨン', 'フェルト', 'ねんど', 'ドットえ']);
    cleanup();
    localStorage.clear();
    open({ noPhotoLook: true }, { dolls: [dolls[0]] });
    await toStyle();
    await new Promise((r) => setTimeout(r, 50));
    expect(tiles('studio-style')).toEqual(['アニメ', 'マンガ', 'リアル', 'ゆめかわパステル', 'えのぐ', 'ポップ']);
  });

  it('🎲 ぜんぶ おまかせ（v0.81.0）: ドールを選んだあとの段にある。押すと、なにを作るか・テーマ・色・絵柄がくじで決まり、さいごの段へ。もういちど で引き直せて、そのまま頼める', async () => {
    const startJob = vi.fn(async () => ({ jobId: 'j1', cost: 1 }));
    const session = open();
    session.backend.startJob = startJob as unknown as typeof session.backend.startJob;
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next(); // どのこに → なにを
    await waitFor(() => expect(tiles('studio-target')).toContain('はいけい'));
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    fireEvent.click(screen.getByTestId('studio-dice'));
    expect(stepOf()).toBe('check');
    expect(screen.getByTestId('studio-summary').textContent).toContain('トップス');
    expect(screen.getByTestId('studio-summary').textContent).toContain(`「${DICE_THEMES[0]}」`);
    random.mockReturnValue(0.999);
    fireEvent.click(screen.getByTestId('studio-dice-again'));
    expect(stepOf()).toBe('check');
    expect(screen.getByTestId('studio-summary').textContent).toContain('はいけい');
    expect(screen.getByTestId('studio-summary').textContent).toContain(`「${DICE_THEMES[DICE_THEMES.length - 1]}」`);
    random.mockRestore();
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(startJob).toHaveBeenCalledTimes(1));
    expect(startJob.mock.calls[0]).toMatchObject([{ dollId: 'girl', theme: DICE_THEMES[DICE_THEMES.length - 1], target: { kind: 'background' } }]);
  });

  it('🎲 のくじ: セットは選ばない。色は、おまかせ（null）もある。作れるものが無ければ null', () => {
    const choices = { targets: ['a', 'b'], styles: ['s1', 's2'], colors: ['red'] };
    expect(rollDice(choices, () => 0)).toEqual({ target: 'a', theme: DICE_THEMES[0], styleId: 's1', colorId: null });
    expect(rollDice(choices, () => 0.999)).toEqual({ target: 'b', theme: DICE_THEMES[DICE_THEMES.length - 1], styleId: 's2', colorId: 'red' });
    expect(rollDice({ ...choices, targets: [] })).toBeNull();
    expect(new Set(DICE_THEMES).size).toBe(DICE_THEMES.length);
  });

  it('テーマの欄の横の 🎲（v0.98.0）: 押すと、テーマが欄に入る（段は そのまま）。もういちど押すと、かならず別のテーマになる', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next(); // どのこに → なにを
    fireEvent.click(screen.getByTestId('studio-target').querySelector('button')!);
    expect(stepOf()).toBe('theme');
    const value = () => (screen.getByTestId('studio-theme') as HTMLTextAreaElement).value;
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    fireEvent.click(screen.getByTestId('studio-theme-dice'));
    expect(value()).toBe(RICH_THEMES[0]);
    fireEvent.click(screen.getByTestId('studio-theme-dice'));
    expect(value()).toBe(RICH_THEMES[1]);
    random.mockRestore();
    expect(stepOf()).toBe('theme');
    next();
    expect(stepOf()).toBe('style');
  });

  it('テーマの 🎲 のくじ: どれも、かぶらず、入れられる長さ。はしの数でも、かならず出る', () => {
    expect(RICH_THEMES).toHaveLength(200);
    expect(new Set(RICH_THEMES).size).toBe(RICH_THEMES.length);
    expect(RICH_THEMES.filter((t) => t !== t.trim() || t.length === 0 || t.length > THEME_MAX)).toEqual([]);
    expect(rollTheme('', () => 0.999)).toBe(RICH_THEMES[RICH_THEMES.length - 1]);
    expect(rollTheme(RICH_THEMES[RICH_THEMES.length - 1], () => 0.999)).toBe(RICH_THEMES[RICH_THEMES.length - 2]);
  });

  it('選んであったドールが、いまは無ければ、先頭のドール', async () => {
    open({}, { initialDollId: 'gone' });
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    expect(pressed('studio-doll')).toEqual(['おんなのこ']);
  });

  it('ドールが 1 体なら、ドールを選ぶ段は無い（段は 4 つ）', async () => {
    open({}, { dolls: [dolls[0]] });
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    expect(stepOf()).toBe('what');
    expect(screen.queryByTestId('studio-back')).toBeNull();
    expect(screen.getByTestId('studio-step').querySelectorAll('.studio-steps li').length).toBe(4);
  });

  it('セットに入れるものが 2 個より少ない・テーマが空の間は、つぎへを押せず、理由が出る。テーマの例をタップすると入る', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next();
    tap('studio-target', 'セット');
    tap('studio-set-categories', 'トップス');
    tap('studio-set-categories', 'ドレス');
    expect((screen.getByTestId('studio-next') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('studio-hint').textContent).toBe('セットに いれる ものを 2〜6 こ えらんでね（いま 0 こ）');
    tap('studio-set-categories', 'かお');
    tap('studio-set-categories', 'ドレス');
    next();
    expect(stepOf()).toBe('theme');
    expect((screen.getByTestId('studio-next') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('studio-hint').textContent).toBe('テーマを いれてね');
    fireEvent.click(screen.getAllByTestId('studio-theme-idea')[0]);
    expect((screen.getByTestId('studio-theme') as HTMLTextAreaElement).value).toBe('うみ');
    next();
    expect(stepOf()).toBe('style');
    expect(pressed('studio-style')).toEqual(['アニメ']);
    tap('studio-style', 'ポップ');
    expect(stepOf()).toBe('check');
    expect(localStorage.getItem('dressup_studio_style')).toBe('pop'); // 次に開いたときも、この絵柄に印
    // かくにん の行を押すと、その段へ もどる
    fireEvent.click(screen.getByTestId('studio-summary-style'));
    expect(stepOf()).toBe('style');
    expect(pressed('studio-style')).toEqual(['ポップ']);
    next();
    expect(screen.getByTestId('studio-summary').textContent).toContain('セット（ドレス・かお）');
    expect(screen.getByTestId('studio-summary').textContent).toContain('「うみ」');
    expect(screen.getByTestId('studio-summary').textContent).toContain('ポップ');
    expect(screen.getByTestId('studio-make').textContent).toContain('つくる（チケット 2 まい）');
  });

  it('チケットが足りないと、さいごの段で作るを押せず、理由が出る', async () => {
    open({ tickets: 1 });
    await waitFor(() => expect(screen.getByTestId('studio-tickets').textContent).toContain('のこり 1 まい'));
    next();
    tap('studio-target', 'セット');
    next();
    fireEvent.change(screen.getByTestId('studio-theme'), { target: { value: 'うみ' } });
    next();
    next();
    expect((screen.getByTestId('studio-make') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('studio-hint').textContent).toBe('チケットが たりないよ（のこり 1 まい、いるのは 2 まい）');
  });

  it('管理者でも、チケットを配る欄・ぶんせきは、ここには出ない（ホームの「チケット」の画面にある）', async () => {
    open({ admin: true });
    await waitFor(() => expect(screen.getByTestId('studio-tickets').textContent).toContain('管理者'));
    expect(screen.queryByTestId('gift-section')).toBeNull();
    expect(screen.queryByTestId('stats-open')).toBeNull();
  });

  it('説明の文は置かない（v0.48.0）: 注文の説明・テーマの書き方・セットの選び方の文は無い。「クローゼットを見る」「チケットを買う」のボタンも無い', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    const all = () => screen.getByTestId('app-studio').textContent ?? '';
    expect(all()).not.toContain('絵をえらんで注文すると');
    expect(screen.queryByTestId('studio-open-closet')).toBeNull();
    expect(screen.queryByTestId('studio-buy')).toBeNull();
    expect(all()).not.toContain('クローゼットを見る');
    next();
    tap('studio-target', 'セット');
    // セットに入れるものの絵は出る。選び方の文は無い
    expect(pressed('studio-set-categories')).toEqual(['トップス', 'ドレス']);
    expect(all()).not.toContain('タップで えらんでね');
    expect(screen.getByTestId('studio-set-categories').querySelector(':scope > span')).toBeNull();
    next();
    expect(stepOf()).toBe('theme');
    expect(all()).not.toContain('すきな ことばを 書いてね');
    expect(screen.getAllByTestId('studio-theme-idea').length).toBeGreaterThan(0);
  });

  it('利用者コードは、ここには出さない（ホームの「チケット」の画面にある）', async () => {
    const session = open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    expect(screen.queryByTestId('studio-user-code')).toBeNull();
    expect(screen.getByTestId('app-studio').textContent).not.toContain(session.getState().user!.userCode);
  });

  it('作っている服の欄に、説明の文（閉じても続きます）は無い。進み具合は出る', async () => {
    open({ delayMs: 60_000 });
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next();
    tap('studio-target', 'トップス');
    fireEvent.change(screen.getByTestId('studio-theme'), { target: { value: 'うみ' } });
    next();
    next();
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(screen.getByTestId('studio-making')).toBeTruthy(), { timeout: 4000 });
    expect(screen.getByTestId('studio-making').textContent).not.toContain('この画面を閉じても');
    expect(screen.getByTestId('studio-job-notice').textContent).not.toBe('');
  });

  it('確認用の裏側（demo）の注は、残す', async () => {
    open({}, { demo: true });
    await waitFor(() => expect(screen.getByTestId('studio-demo').textContent).toContain('確認用の画面です'));
  });

  it('画面は、遊ぶ画面の上の半透明の幕ではなく、ひとつの画面（studio-screen）', async () => {
    open();
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    expect(screen.getByTestId('app-studio').className).toBe('studio-screen');
  });

  it('古いサーバーのときは、知らせを出して、作る欄を出さない', async () => {
    open({ oldServer: true });
    await waitFor(() => expect(screen.getByTestId('studio-problem').textContent).toContain('サーバーが古い版です'));
    expect(screen.queryByTestId('studio-make')).toBeNull();
  });

  it('つながっていないときは、そう知らせる（確かめ方も添える）', async () => {
    open({ offline: true });
    await waitFor(() => expect(screen.getByTestId('studio-problem').textContent).toContain('インターネットに つながっていないよ'));
    expect(screen.getByTestId('studio-problem').textContent).toContain('ひらきなおしてね');
  });

  // テーマの段まで進む（なにを の段で、トップスを押す）
  async function toTheme() {
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    next(); // どのこに → なにを
    tap('studio-target', 'トップス');
    fireEvent.change(screen.getByTestId('studio-theme'), { target: { value: 'うみ' } });
  }
  it('チケットを切ったあとの OK で、onOrdered（クローゼットへ。v0.78.0）。onClose は呼ばない', async () => {
    const seen: string[] = [];
    open({}, { onClose: () => seen.push('close'), onOrdered: () => seen.push('ordered') });
    await toTheme();
    next();
    next();
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('order-ok'));
    expect(seen).toEqual(['ordered']);
  });
  it('チケットを切ったあとの OK: onOrdered が無ければ、この画面を閉じる（v0.67.0。同じ注文を続けて作らないように）', async () => {
    let closed = 0;
    open({}, { onClose: () => closed++ });
    await toTheme();
    next();
    next();
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });
    expect(closed).toBe(0);
    fireEvent.click(screen.getByTestId('order-ok'));
    expect(closed).toBe(1);
  });
  it('メインカラー（v0.67.0）: テーマの例の下に色のボタン。選ぶと、さいごの段に出て、color を付けて頼む。おまかせなら付けない', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), planMs: 0 });
    const calls: unknown[] = [];
    const real = backend.startJob.bind(backend);
    backend.startJob = async (input) => {
      calls.push(input);
      return real(input);
    };
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    render(<AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} initialDollId="girl" onClose={() => undefined} />);
    await toTheme();
    await waitFor(() => expect(screen.getByTestId('studio-colors')).toBeTruthy());
    expect(screen.getAllByTestId('studio-color').map((b) => b.dataset.value)).toEqual(['', 'pink', 'red', 'orange', 'yellow', 'green', 'lightblue', 'blue', 'purple', 'brown', 'white', 'black', 'rainbow']);
    // ことばは出さない（v0.78.0）: 色の丸だけ（おまかせ は 🎲）。呼び名は aria-label
    expect(screen.getByTestId('studio-colors').textContent).toBe('🎲');
    expect(pressed('studio-colors')).toEqual(['おまかせ']);
    tap('studio-colors', 'あお');
    expect(pressed('studio-colors')).toEqual(['あお']);
    next();
    next();
    expect(screen.getByTestId('studio-summary-color').textContent).toBe('メインカラー: あお');
    fireEvent.click(screen.getByTestId('studio-make'));
    expect(screen.getByTestId('order-slip').textContent).toContain('「うみ」 ・ あお'); // 伝票（注文を伝えている間）
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });
    expect(calls).toEqual([{ dollId: 'girl', theme: 'うみ', styleId: 'anime', target: { kind: 'category', categoryId: 'トップス' }, color: 'blue' }]);
  });
  it('にじいろ（v0.78.0）: 選ぶと、color: rainbow を付けて頼む。古いサーバー（版 24）には、にじいろ だけ出さない', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), planMs: 0 });
    const startJob = vi.spyOn(backend, 'startJob');
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    render(<AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} initialDollId="girl" onClose={() => undefined} />);
    await toTheme();
    await waitFor(() => expect(screen.getAllByTestId('studio-color').at(-1)!.dataset.value).toBe('rainbow'));
    tap('studio-colors', 'にじいろ');
    next();
    next();
    expect(screen.getByTestId('studio-summary-color').textContent).toBe('メインカラー: にじいろ');
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });
    expect(startJob.mock.calls[0][0]).toMatchObject({ color: 'rainbow' });
    cleanup();
    open({ noRainbow: true });
    await toTheme();
    await waitFor(() => expect(screen.getByTestId('studio-colors')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getAllByTestId('studio-color').map((b) => b.dataset.value)).toEqual(['', 'pink', 'red', 'orange', 'yellow', 'green', 'lightblue', 'blue', 'purple', 'brown', 'white', 'black']);
  });
  it('色を複数（v0.83.0）: 3 つまで選べて、もう一度押すと外れる。4 つめは、古いものが外れる。にじいろ は 1 つだけ。color は、カンマでつないで頼む', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), planMs: 0 });
    const startJob = vi.spyOn(backend, 'startJob');
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    render(<AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} initialDollId="girl" onClose={() => undefined} />);
    await toTheme();
    await waitFor(() => expect(screen.getAllByTestId('studio-color').at(-1)!.dataset.value).toBe('rainbow'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    tap('studio-colors', 'あお');
    tap('studio-colors', 'ピンク');
    expect(pressed('studio-colors')).toEqual(['ピンク', 'あお']);
    tap('studio-colors', 'あお');
    expect(pressed('studio-colors')).toEqual(['ピンク']);
    tap('studio-colors', 'あか');
    tap('studio-colors', 'しろ');
    tap('studio-colors', 'くろ'); // 4 つめ: いちばん古い ピンク が外れる
    expect(pressed('studio-colors')).toEqual(['あか', 'しろ', 'くろ']);
    tap('studio-colors', 'にじいろ'); // にじいろ は、1 つだけ
    expect(pressed('studio-colors')).toEqual(['にじいろ']);
    tap('studio-colors', 'あか'); // ほかの色を選ぶと、にじいろ は外れる
    tap('studio-colors', 'きいろ');
    expect(pressed('studio-colors')).toEqual(['あか', 'きいろ']);
    tap('studio-colors', 'おまかせ');
    expect(pressed('studio-colors')).toEqual(['おまかせ']);
    tap('studio-colors', 'みどり');
    tap('studio-colors', 'しろ');
    next();
    next();
    expect(screen.getByTestId('studio-summary-color').textContent).toBe('メインカラー: みどり・しろ');
    expect(screen.getByTestId('studio-summary-color').querySelectorAll('.studio-color-dot').length).toBe(2);
    fireEvent.click(screen.getByTestId('studio-make'));
    expect(screen.getByTestId('order-slip').textContent).toContain('「うみ」 ・ みどり・しろ');
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });
    expect(startJob.mock.calls[0][0]).toMatchObject({ color: 'green,white' });
  });
  it('色を複数: 古いサーバー（版 26）では、1 つだけ（べつの色を押すと、入れ替わる）', async () => {
    open({ noMultiColor: true });
    await toTheme();
    await waitFor(() => expect(screen.getAllByTestId('studio-color').at(-1)!.dataset.value).toBe('rainbow'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    tap('studio-colors', 'あお');
    tap('studio-colors', 'ピンク');
    expect(pressed('studio-colors')).toEqual(['ピンク']);
  });
  it('メインカラー: 古いサーバー（版 17）には、色のボタンを出さない', async () => {
    open({ noMainColor: true });
    await toTheme();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId('studio-colors')).toBeNull();
  });

  // 「作る」の返事が失敗したとき
  async function orderWith(error: unknown) {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), planMs: 0 });
    backend.startJob = async () => Promise.reject(error);
    const session = createSession({ backend, library, onLibraryChanged: () => undefined });
    let refreshed = 0;
    const realRefresh = session.refresh.bind(session);
    session.refresh = async () => {
      refreshed++;
      return realRefresh();
    };
    render(<AppStudio session={session} dolls={dolls} categoriesByDoll={categoriesByDoll} initialDollId="girl" onClose={() => undefined} />);
    await waitFor(() => expect(screen.getByTestId('studio-tickets')).toBeTruthy());
    fireEvent.click(screen.getByTestId('studio-next')); // どのこに → なにを
    tap('studio-target', 'トップス'); // なにを
    fireEvent.change(screen.getByTestId('studio-theme'), { target: { value: 'うみ' } });
    fireEvent.click(screen.getByTestId('studio-next')); // テーマ → え
    fireEvent.click(screen.getByTestId('studio-next')); // え → かくにん
    fireEvent.click(screen.getByTestId('studio-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).not.toBe('ordering'), { timeout: 4000 });
    return { phase: screen.getByTestId('order-show').dataset.phase, text: screen.getByTestId('order-show').textContent ?? '', refreshed: () => refreshed };
  }
  it('サーバーが理由つきで断ったら、「チケットは つかっていません」と伝える', async () => {
    const result = await orderWith(new BackendError('no-tickets', 'チケットが足りません（のこり 0 枚、必要 1 枚）'));
    expect(result.phase).toBe('refused');
    expect(result.text).toContain('チケットは つかっていないよ');
    expect(result.refreshed()).toBe(0);
  });
  it('返事が届かなかった（サーバーでは、もう注文できているかもしれない）ときは、そう伝えて、仕事とチケットを聞き直す', async () => {
    const result = await orderWith(new BackendError('unknown', 'サーバーから返事がありません', { uncertain: true }));
    expect(result.phase).toBe('unsure');
    expect(result.text).not.toContain('チケットは つかっていません');
    expect(result.text).toContain('たしかめてね');
    expect(result.refreshed()).toBe(1);
  });
  it('思いがけない失敗（BackendError でない）も、結果が分からないものとして扱う', async () => {
    expect((await orderWith(new Error('boom'))).phase).toBe('unsure');
  });
});
