/**
 * ポーズの画面（カメラのボタンから開く）のテスト。裏側は偽物
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError, POSE_CATEGORY } from '../cloud/backend';
import type { MyItem, StudioJob } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { mergeMyItems } from '../cloud/library';
import { createSession } from '../cloud/session';
import { ALBUM_FULL, ALBUM_MAX } from '../cloud/wire';
import { ASIS_WAIT_MS } from '../pose/PoseScreen';
import { closetDolls, closetGroups } from '../closet/closetView';
import type { LoadedContent } from '../content/loadContent';
import type { ManifestCategory } from '../content/manifest';
import { Reveal } from '../reveal/Reveal';
import { revealView } from '../reveal/revealView';
import type { DollData } from '../types';
import { fitInside } from '../pose/picture';
import { wearsClothes } from '../pose/poses';
import PoseScreen from '../pose';
import type { PoseScreenProps } from '../pose';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='; // 1×1
const library = { all: async () => [], put: async () => undefined, remove: async () => undefined };

function setup(fakeOptions: Parameters<typeof createFakeBackend>[0] = {}, props: Partial<PoseScreenProps> = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0, ...fakeOptions });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  const fns = {
    onNeedSession: vi.fn(),
    takePicture: vi.fn(async () => PNG as string | null),
    onSaveAsIs: vi.fn(),
    onOpenAlbum: vi.fn(),
    onLogin: vi.fn(),
    onClose: vi.fn(),
  };
  const all = { session, dollId: 'girl', dressed: true, askAdult: false, ...fns, ...props } as PoseScreenProps;
  render(<PoseScreen {...all} />);
  return { props: fns, backend, session };
}
const tile = (id: string) => document.querySelector(`[data-testid="pose-tile"][data-pose="${id}"]`) as HTMLElement;
// 保護者の確認の問い（漢数字の掛け算）を解いて開く
const KANJI = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
function passGate() {
  const text = screen.getByTestId('adult-question').textContent ?? '';
  const [a, b] = text.replace('かける', ' ').replace('は？', '').trim().split(/\s+/);
  const num = (s: string) => (s.startsWith('十') ? 10 + (s.length > 1 ? KANJI.indexOf(s[1]) : 0) : KANJI.indexOf(s));
  fireEvent.change(screen.getByTestId('adult-answer'), { target: { value: String(num(a) * num(b)) } });
  fireEvent.click(screen.getByTestId('adult-18'));
  fireEvent.click(screen.getByTestId('adult-open'));
}
const ready = () => waitFor(() => expect(screen.getByTestId('pose-make')).not.toBeDisabled());
// 注文の演出が、チケットを切る所まで進むのを待つ（演出は、少なくとも 1.5 秒は出す）
const ticketShown = () => waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ticket'), { timeout: 4000 });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('ポーズの画面', () => {
  it('服を着ているか・送る絵の大きさ', () => {
    for (const types of [['トップス'], ['くつ', 'ドレス'], ['ワンピース'], ['dress'], ['top']]) expect(wearsClothes(types)).toBe(true);
    for (const types of [[], ['くつ', 'ぼうし'], ['ボトムス'], ['かお', 'ヘアスタイル']]) expect(wearsClothes(types)).toBe(false);
    expect([fitInside(2048, 2048, 1024), fitInside(2000, 1000, 1024), fitInside(600, 600, 1024)]).toEqual([{ w: 1024, h: 1024 }, { w: 1024, h: 512 }, { w: 600, h: 600 }]);
  });

  it('2 つの かたまり（v0.86.0）: 上に「そのまま とる（むりょう）」の大きいボタン、下に「ポーズを つくる（🎫 1 まい）」の見出しと タイル 2 つ。説明の文は、見出しだけ', () => {
    setup();
    expect(screen.getByTestId('pose-asis').textContent).toBe('📷そのまま とるむりょう');
    expect(screen.getAllByTestId('pose-tile').map((t) => `${t.getAttribute('data-pose')}:${t.textContent}`)).toEqual(['random:🎲おまかせ', 'custom:✏️じゆうに']);
    expect(screen.getByTestId('pose-make-title').textContent).toBe('✨ ポーズを つくる 🎫 1 まい');
    expect(screen.getByTestId('pose-screen').querySelectorAll('p').length).toBe(1);
    // そのまま は、ポーズの タイルの かたまりの外（上）
    expect(screen.getByTestId('pose-asis').closest('.pose-group-make')).toBeNull();
    expect(screen.getAllByTestId('pose-tile').every((t) => t.closest('.pose-group-make'))).toBe(true);
  });

  it('「つくる」と同じ作りの画面: 題は「📷 しゃしん」、タイルは studio-tiles / studio-tile、チケットは右上', async () => {
    setup({ tickets: 2 });
    const screenEl = screen.getByTestId('pose-screen');
    expect(screenEl.classList.contains('studio-screen')).toBe(true);
    expect(screenEl.querySelector('.studio-header h2')!.textContent).toBe('📷 しゃしん');
    expect(screenEl.querySelectorAll('.studio-tiles .studio-tile').length).toBe(2);
    // 「つくる」の段と同じ入れ物（studio-wizard）の中に、タイルと、下の段（studio-nav）のボタン
    const wizard = screenEl.querySelector('.studio-panel > section.studio-wizard')!;
    expect(wizard.querySelector('.studio-tiles')).toBeTruthy();
    expect(wizard.querySelector('.studio-nav [data-testid="pose-make"].pose-make')).toBeTruthy();
    fireEvent.click(tile('random'));
    await waitFor(() => expect(screen.getByTestId('pose-tickets')).toBeTruthy());
    expect(screenEl.querySelector('.studio-header')!.contains(screen.getByTestId('pose-tickets'))).toBe(true);
  });

  it('開いただけでは、つなぎ役を頼まない。そのまま を押すと頼む（確認なし）。つなぎ役が 10 秒たっても来なければ、端末に保存して閉じる', () => {
    vi.useFakeTimers();
    try {
      const { props } = setup({}, { session: null, askAdult: true });
      expect(props.onNeedSession).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('pose-asis'));
      fireEvent.click(screen.getByTestId('pose-asis')); // 2 回押しても、1 回
      expect([props.onNeedSession.mock.calls.length, props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length]).toEqual([1, 0, 0]);
      expect(screen.getByTestId('pose-asis-cover').dataset.state).toBe('saving');
      expect(screen.queryByTestId('adult-gate')).toBeNull();
      act(() => void vi.advanceTimersByTime(ASIS_WAIT_MS - 1));
      expect(props.onSaveAsIs).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(1));
      expect([props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length]).toEqual([1, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('そのまま: AI もチケットも使わずに、アルバムに入る（NEW の印）。「アルバムに いれたよ！」→「アルバムで みる」／「OK」', async () => {
    const { props, backend, session } = setup({ tickets: 2 });
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(screen.getByTestId('pose-asis-done').textContent).toContain('アルバムに いれたよ！'));
    const items = await backend.listMyItems();
    expect(items.map((i) => [i.item.name, i.item.category])).toEqual([['そのまま', '__pose']]);
    expect([session.getState().user?.tickets, session.getState().newItemIds, (await backend.openJobs()).length]).toEqual([2, [items[0].id], 0]);
    expect([props.takePicture.mock.calls.length, props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length]).toEqual([1, 0, 0]);
    fireEvent.click(screen.getByTestId('pose-asis-album'));
    expect(props.onOpenAlbum).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('pose-asis-ok'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('そのまま: 古いサーバー（noAsIs）では、いままでどおり、端末に保存して閉じる', async () => {
    const { props, backend } = setup({ tickets: 2, noAsIs: true });
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(props.onSaveAsIs).toHaveBeenCalledTimes(1));
    expect([props.onClose.mock.calls.length, (await backend.listMyItems()).length]).toEqual([1, 0]);
  });

  it('アルバムがいっぱい（20 枚）: そのまま は、その文を出して、画面は開いたまま（端末にも保存しない）。ポーズも、頼むと断られる（チケットは使わない）', async () => {
    const { props, backend, session } = setup({ tickets: 2 });
    await session.connect();
    for (let i = 0; i < ALBUM_MAX; i++) await backend.savePhoto({ dollId: 'girl', picture: PNG });
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(screen.getByTestId('pose-error').textContent).toBe(ALBUM_FULL));
    expect([screen.queryByTestId('pose-asis-cover'), props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length, (await backend.listMyItems()).length]).toEqual([null, 0, 0, ALBUM_MAX]);
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('refused'), { timeout: 4000 });
    expect(screen.getByTestId('order-show').textContent).toContain(ALBUM_FULL);
    expect(session.getState().user?.tickets).toBe(2);
  });

  it('そのまま: 絵を撮れなかったら、「しゃしんを とれなかったよ」（画面は開いたまま）', async () => {
    const { props } = setup({ tickets: 1 }, { takePicture: vi.fn(async () => null) });
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(screen.getByTestId('pose-error').textContent).toBe('しゃしんを とれなかったよ'));
    expect([props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length]).toEqual([0, 0]);
  });

  it('タイルを選ぶと、つなぎ役を頼む。つながるまで、チケットの残りは出ず、ボタン「✨ つくる（チケット 1 まい）」は押せない', () => {
    const { props } = setup({}, { session: null });
    fireEvent.click(tile('random'));
    expect(props.onNeedSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pose-tickets')).toBeNull();
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    expect(screen.getByTestId('pose-make').textContent).toBe('✨ つくる（チケット 1 まい）');
  });

  it('頼む（askAdult）: ボタン → 保護者の確認 → 通ると、注文の演出（写真屋さん）→ チケットを切る → OK で閉じる。「やめる」なら頼まれず、次も確認が出る（覚えない）', async () => {
    const { props, backend } = setup({ tickets: 2 }, { askAdult: true });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('random'));
    await ready();
    expect(screen.getByTestId('pose-tickets').textContent).toBe('🎫 のこり 2 まい');
    fireEvent.click(screen.getByTestId('pose-make'));
    fireEvent.click(screen.getByTestId('adult-cancel'));
    expect([screen.queryByTestId('adult-gate'), startJob.mock.calls.length, screen.queryByTestId('order-show')]).toEqual([null, 0, null]);
    fireEvent.click(screen.getByTestId('pose-make'));
    expect(screen.getByTestId('adult-gate')).toBeTruthy();
    expect([startJob.mock.calls.length, screen.queryByTestId('order-show')]).toEqual([0, null]); // 確認が先。演出は、そのあと
    passGate();
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('ordering'));
    await ticketShown();
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startJob).toHaveBeenCalledWith({ dollId: 'girl', theme: '', styleId: '', target: { kind: 'pose', poseId: 'random' }, picture: PNG });
    expect(props.onClose).not.toHaveBeenCalled(); // OK を押すまでは、ポーズの画面は閉じない
    fireEvent.click(screen.getByTestId('order-ok'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('askAdult が false なら、確認なしで演出に進む。写真屋さんの語で、伝票はポーズの呼び名 1 行、できたら「アルバム」に届く', async () => {
    const { props, backend } = setup({ tickets: 2 });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    expect(screen.queryByTestId('adult-gate')).toBeNull();
    const show = screen.getByTestId('order-show');
    expect(show.querySelector('.order-shop-name')!.textContent).toBe('📷 しゃしんやさん');
    expect(Array.from(show.querySelectorAll('.order-slip-line')).map((l) => l.textContent)).toEqual(['おまかせ']);
    expect(show.querySelector('.order-slip-head')!.textContent).toBe('ごちゅうもん');
    expect(screen.getByTestId('pose-screen').querySelector('.studio-panel')!.hasAttribute('inert')).toBe(true); // うしろは触れない
    expect(props.onClose).not.toHaveBeenCalled();
    await ticketShown();
    expect(screen.getByTestId('order-ticket-count').textContent).toBe('チケット 1 まい つかったよ（のこり 1 まい）');
    expect(show.textContent).toContain('できたら アルバムに とどくよ');
    expect(show.textContent).not.toContain('クローゼット');
    expect(startJob).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('order-ok'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('pose-screen')).toBeTruthy(); // 閉じるのは、持ち主（App）
  });

  it('2 回続けて押しても、注文は 1 回だけ', async () => {
    const { backend } = setup({ tickets: 3 });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    fireEvent.click(screen.getByTestId('pose-make'));
    await ticketShown();
    expect(startJob).toHaveBeenCalledTimes(1);
  });

  it('じゆうに: 欄は 60 文字まで。空・空白だけでは押せない。前後の空白を取って送る', async () => {
    const { backend } = setup({ tickets: 1 }, { askAdult: true });
    const startJob = vi.spyOn(backend, 'startJob');
    expect(screen.queryByTestId('pose-text')).toBeNull();
    fireEvent.click(tile('custom'));
    const input = screen.getByTestId('pose-text') as HTMLInputElement;
    expect(input.maxLength).toBe(60);
    await waitFor(() => expect(screen.getByTestId('pose-tickets')).toBeTruthy());
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.change(input, { target: { value: ' ねこの まね ' } });
    fireEvent.click(screen.getByTestId('pose-make'));
    passGate();
    await waitFor(() => expect(startJob).toHaveBeenCalledWith(expect.objectContaining({ target: { kind: 'pose', poseId: 'custom' }, poseText: 'ねこの まね' })));
    // 伝票には、書いた文
    expect(Array.from(screen.getByTestId('order-show').querySelectorAll('.order-slip-line')).map((l) => l.textContent)).toEqual(['ねこの まね']);
  });

  it('服を着ていない: タイル 10 個は押せない。そのまま は押せる', () => {
    const { props } = setup({}, { dressed: false });
    for (const t of screen.getAllByTestId('pose-tile')) expect(t).toBeDisabled();
    fireEvent.click(tile('random'));
    expect(props.onNeedSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('pose-asis')).not.toBeDisabled();
  });

  it('古いサーバー（ポーズも そのまま も知らない）: 選ぶと「まだ つかえないよ」。作れない。そのまま は、端末に保存する', async () => {
    const { props } = setup({ tickets: 1, noPose: true, noAsIs: true });
    fireEvent.click(tile('random'));
    await waitFor(() => expect(screen.getByTestId('pose-old').textContent).toBe('まだ つかえないよ'));
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(props.onSaveAsIs).toHaveBeenCalledTimes(1));
  });

  it('チケット 0: 残りは「0 枚」で、作れない。残りを押しても、どこへも移らない', async () => {
    const { props } = setup({ tickets: 0 });
    fireEvent.click(tile('random'));
    await waitFor(() => expect(screen.getByTestId('pose-tickets').textContent).toBe('🎫 のこり 0 まい'));
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    expect(screen.getByTestId('pose-tickets').tagName).toBe('SPAN');
    fireEvent.click(screen.getByTestId('pose-tickets'));
    expect(props.onLogin).not.toHaveBeenCalled();
  });

  it('断られたら: 演出は「うけられませんでした」（チケットは使っていない）と、サーバーの文。もどるで、ポーズの画面にもどり、画面は閉じない', async () => {
    const { props, backend } = setup({ tickets: 2 });
    vi.spyOn(backend, 'startJob').mockRejectedValue(new BackendError('refused', 'だめ'));
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('refused'), { timeout: 4000 });
    expect(screen.getByTestId('order-show').textContent).toContain('チケットは つかっていないよ');
    expect(screen.getByTestId('order-reason').textContent).toBe('だめ');
    expect(screen.queryByTestId('pose-error')).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('order-back'));
    expect(screen.queryByTestId('order-show')).toBeNull();
    expect(screen.getByTestId('pose-screen')).toBeTruthy();
    expect(screen.getByTestId('pose-make')).not.toBeDisabled(); // もう一度、頼める
  });

  it('絵が撮れなければ、頼まず、演出も出ない。「しゃしんを とれなかったよ」だけ（pose-error）', async () => {
    const { props, backend } = setup({ tickets: 2 });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('random'));
    await ready();
    props.takePicture.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('pose-error').textContent).toBe('しゃしんを とれなかったよ'));
    expect([startJob.mock.calls.length, screen.queryByTestId('order-show')]).toEqual([0, null]);
    expect(screen.getByTestId('pose-make')).not.toBeDisabled();
  });

  it('古いサーバーが断った: 演出で断りを出し、もどると「まだ つかえないよ」', async () => {
    const { backend } = setup({ tickets: 2 });
    vi.spyOn(backend, 'startJob').mockRejectedValue(new BackendError('old-server', 'まだ つかえないよ。'));
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('refused'), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('order-back'));
    expect(screen.getByTestId('pose-old')).toBeTruthy();
    expect(screen.getByTestId('pose-make')).toBeDisabled();
  });

  it('結果が分からない失敗: 演出は「わかりません」（アルバムを たしかめてね）。聞き直す', async () => {
    const { backend, session, props } = setup({ tickets: 2 });
    vi.spyOn(backend, 'startJob').mockRejectedValue(new Error('切れた'));
    const refresh = vi.spyOn(session, 'refresh');
    fireEvent.click(tile('random'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').dataset.phase).toBe('unsure'), { timeout: 4000 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('order-show').textContent).toContain('チケットの のこりと アルバムを たしかめてね。');
    expect(screen.getByTestId('order-reason').textContent).toBe('切れた');
    fireEvent.click(screen.getByTestId('order-back'));
    expect(screen.getByTestId('pose-screen')).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('つながらない: 理由を出す。作れない。そのまま は、つなぎ直してみて、だめなら端末に保存する', async () => {
    const { props } = setup({ offline: true });
    fireEvent.click(tile('random'));
    await waitFor(() => expect(screen.getByTestId('pose-problem')).toBeTruthy());
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pose-asis'));
    await waitFor(() => expect(props.onSaveAsIs).toHaveBeenCalledTimes(1));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('ログインしていない: 「Google で ログイン」を押すと、ホームのアカウントの窓へ', async () => {
    const { props } = setup({ anonymous: true });
    fireEvent.click(tile('random'));
    await waitFor(() => expect(screen.getByTestId('pose-login').textContent).toBe('Google で ログイン'));
    fireEvent.click(screen.getByTestId('pose-login'));
    expect(props.onLogin).toHaveBeenCalledTimes(1);
  });
});

// ここから: 届いた演出の分かれ道と、ポーズの絵をほかの一覧に出さない（背景の組と同じ作り）
const doll = (id: string, name: string): DollData => ({ id, name, bodyImageUrl: `${id}.webp`, canvasW: 1024, canvasH: 1024, box: { x: 300, y: 50, w: 400, h: 900 } }) as DollData;
const category = (id: string, menuOrder: number): ManifestCategory => ({ id, label: id, layer: menuOrder, menuOrder, overlap: false, movable: false });
const dolls = [doll('girl', 'おんなのこ'), doll('boy', 'おとこのこ')];
const categoriesByDoll = { girl: [category('ドレス', 2), category('トップス', 1)], boy: [category('ズボン', 1), category('くつ', 2)] };
const blob = (text: string) => new Blob([text], { type: 'image/png' });
const myItem = (id: string, dollId: string, categoryId: string, order = 1): MyItem => ({
  id,
  dollId,
  item: { id, name: `なまえ ${id}`, category: categoryId, image: { file: 'image', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1024, h: 1024 } }, thumb: 'thumb' },
  files: { image: blob(`image-${id}`), thumb: blob(`thumb-${id}`) },
  createdAt: order,
  hue: 0,
  order,
  updatedAt: order,
  notes: [],
});
const job = (status: 'kept' | 'failed'): StudioJob => ({ id: 'j1', dollId: 'girl', done: true, tickets: status === 'kept' ? 1 : 0, createdAt: 1, candidates: [{ index: 0, name: 'ピース', categoryId: POSE_CATEGORY, status, notes: [], ...(status === 'kept' ? { itemId: 'my:p' } : {}) }] }) as StudioJob;
const poseView = () => revealView(job('kept'), [myItem('my:p', 'girl', POSE_CATEGORY)], dolls, categoriesByDoll);

describe('届いた演出: ポーズの分かれ道', () => {
  it('届いたのがポーズの絵なら pose: true（背景ではない）。できなかったときの名前は「しゃしん」', () => {
    const view = poseView();
    expect([view.kind, view.pose, view.background, view.items.length]).toEqual(['arrived', true, false, 1]);
    const failed = revealView(job('failed'), [], dolls, categoriesByDoll);
    expect([failed.kind, failed.failed[0].label]).toEqual(['failed-only', 'しゃしん']);
  });
  it('絵だけを見せる。文は「あたらしい しゃしんが とどいたよ！」、ボタンは「アルバムで みる」と「とじる」だけ', () => {
    const onOpenAlbum = vi.fn();
    render(<Reveal view={poseView()} canTryOn onTryOn={() => undefined} onOpenCloset={() => undefined} onOpenAlbum={onOpenAlbum} onClose={() => undefined} />);
    expect(screen.getByRole('heading').textContent).toContain('あたらしい しゃしんが とどいたよ！');
    expect(screen.getByTestId('reveal-album').textContent).toBe('アルバムで みる');
    expect([screen.queryByTestId('reveal-try'), screen.queryByTestId('reveal-closet')]).toEqual([null, null]);
    expect(screen.getByTestId('reveal-stage').querySelector('img[src="girl.webp"]')).toBeNull();
    fireEvent.click(screen.getByTestId('reveal-album'));
    expect(onOpenAlbum).toHaveBeenCalledTimes(1);
  });
  it('服の届いた演出は変わらない（reveal-try・reveal-closet が出て、reveal-album は無い）', () => {
    const view = revealView({ ...job('kept'), candidates: [{ index: 0, name: 'ふく', categoryId: 'トップス', status: 'kept', notes: [], itemId: 'my:t' }] } as StudioJob, [myItem('my:t', 'girl', 'トップス')], dolls, categoriesByDoll);
    render(<Reveal view={view} canTryOn onTryOn={() => undefined} onOpenCloset={() => undefined} onOpenAlbum={() => undefined} onClose={() => undefined} />);
    expect(screen.getByRole('heading').textContent).toContain('あたらしい ふくが とどいたよ！');
    expect([!!screen.queryByTestId('reveal-try'), !!screen.queryByTestId('reveal-closet'), screen.queryByTestId('reveal-album')]).toEqual([true, true, null]);
  });
});

describe('ポーズの絵は、ほかの一覧に出ない', () => {
  const content: LoadedContent = { dolls, clothing: [], backgrounds: [], categories: categoriesByDoll };
  it('ゲームのメニュー・背景の一覧に入らない', async () => {
    const merged = await mergeMyItems(content, [myItem('my:p', 'girl', POSE_CATEGORY), myItem('my:t', 'girl', 'トップス')], async ({ thumb }) => thumb);
    expect(merged.clothing.filter((c) => c.id.startsWith('my:')).map((c) => c.id)).toEqual(['my:t']);
    expect(merged.backgrounds.some((b) => b.id === 'my:p')).toBe(false);
  });
  it('クローゼット・こうかんの「えらぶ」の組に出ない（「そのほか」にも出ない）。ポーズの絵しか無いドールは、並ばない', () => {
    const items = [myItem('my:p', 'girl', POSE_CATEGORY), myItem('my:t', 'girl', 'トップス'), myItem('my:q', 'boy', POSE_CATEGORY)];
    expect(closetGroups(items, 'girl', categoriesByDoll.girl).map((g) => g.label)).toEqual(['トップス']);
    expect(closetDolls(items, dolls, 'girl').map((d) => d.id)).toEqual(['girl']);
  });
});

describe('届いた演出: 届けてくれる人', () => {
  const renderRoot = async (item: MyItem, categoryId: string) => {
    const RevealRoot = (await import('../reveal')).default;
    const lib = { ...library, all: async () => [item] };
    const j = { ...job('kept'), candidates: [{ index: 0, name: 'ふく', categoryId, status: 'kept', notes: [], itemId: item.id }] } as StudioJob;
    render(<RevealRoot job={j} library={lib} dolls={dolls} categoriesByDoll={categoriesByDoll} canTryOn={() => true} onTryOn={() => undefined} onOpenCloset={() => undefined} onOpenAlbum={() => undefined} onClose={() => undefined} />);
    return waitFor(() => expect(screen.getByTestId('reveal')).toBeTruthy());
  };
  it('ポーズの絵: 写真屋さん（photo/deliver）が、額のとなりに出る', async () => {
    await renderRoot(myItem('my:p', 'girl', POSE_CATEGORY), POSE_CATEGORY);
    expect(document.querySelector('img.reveal-clerk')!.getAttribute('src')).toContain('photo/deliver');
  });
  it('服: 洋服屋さん（shop/deliver）のまま', async () => {
    await renderRoot(myItem('my:t', 'girl', 'トップス'), 'トップス');
    expect(document.querySelector('img.reveal-clerk')!.getAttribute('src')).toContain('shop/deliver');
  });

  it('写真の画風（v0.64.0）: ポーズを選ぶと、8 つのタイル（はじめは そのまま）。えらぶと look を付けて頼む。そのまま なら付けない', async () => {
    const { backend } = setup({ tickets: 3 });
    expect(screen.queryByTestId('pose-looks')).toBeNull(); // ポーズを選ぶまでは出さない
    fireEvent.click(tile('random'));
    await screen.findByTestId('pose-looks');
    const looks = () => screen.getAllByTestId('pose-look');
    expect(looks().map((b) => `${b.dataset.look}:${b.textContent}`)).toEqual(['same:✨そのまま', 'watercolor:🎨えのぐ', 'crayon:🖍️クレヨン', 'clay:🧸ねんど', 'papercut:🦢おりがみ', 'retro:📖マンガ', 'pixel:👾ドットえ', 'felt:🧵フェルト']);
    expect(looks().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.look)).toEqual(['same']);
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'pose', poseId: 'random' });
  });
  it('写真の画風: フェルト をえらんで頼むと、target.look が付く', async () => {
    const { backend } = setup({ tickets: 3 });
    fireEvent.click(tile('random'));
    await screen.findByTestId('pose-looks');
    fireEvent.click(screen.getAllByTestId('pose-look').find((b) => b.dataset.look === 'felt')!);
    expect(screen.getAllByTestId('pose-look').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.look)).toEqual(['felt']);
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'pose', poseId: 'random', look: 'felt' });
  });
  it('写真の画風: 画風を知らないサーバー（版 15）では、タイルを出さない・look を送らない', async () => {
    const { backend } = setup({ tickets: 3, noPhotoLook: true });
    fireEvent.click(tile('random'));
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    await ready();
    expect(screen.queryByTestId('pose-looks')).toBeNull();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'pose', poseId: 'random' });
  });
  it('写真の画風: にせのサーバーは look を覚える（知らない id・そのまま は覚えない。文字でなければ断る。古い版は old-server）', async () => {
    const png = PNG as string;
    const order = (backend: ReturnType<typeof createFakeBackend>, look: unknown) => backend.startJob({ dollId: 'girl', theme: '', styleId: '', target: { kind: 'pose', poseId: 'peace', look } as never, picture: png });
    const backend = createFakeBackend({ tickets: 9, delayMs: 0, planMs: 0 });
    await backend.signIn();
    expect(await backend.canPhotoLook()).toBe(true);
    for (const look of ['clay', 'same', 'toString']) await order(backend, look);
    await expect(order(backend, 5)).rejects.toMatchObject({ code: 'refused' });
    const old = createFakeBackend({ tickets: 9, noPhotoLook: true });
    await old.signIn();
    expect(await old.canPhotoLook()).toBe(false);
    await expect(order(old, 'clay')).rejects.toMatchObject({ code: 'old-server' });
    await expect(order(old, undefined)).resolves.toMatchObject({ cost: 1 });
  });
});
