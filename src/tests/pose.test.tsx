/**
 * ポーズの画面（カメラのボタンから開く）のテスト。裏側は偽物
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { createSession } from '../cloud/session';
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
    onOpenStudio: vi.fn(),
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

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('ポーズの画面', () => {
  it('服を着ているか・送る絵の大きさ', () => {
    for (const types of [['トップス'], ['くつ', 'ドレス'], ['ワンピース'], ['dress'], ['top']]) expect(wearsClothes(types)).toBe(true);
    for (const types of [[], ['くつ', 'ぼうし'], ['ボトムス'], ['かお', 'ヘアスタイル']]) expect(wearsClothes(types)).toBe(false);
    expect([fitInside(2048, 2048, 1024), fitInside(2000, 1000, 1024), fitInside(600, 600, 1024)]).toEqual([{ w: 1024, h: 1024 }, { w: 1024, h: 512 }, { w: 600, h: 600 }]);
  });

  it('タイルは、そのまま ＋ 10 個（名前と絵文字）。説明の文は無い', () => {
    setup();
    expect(screen.getByTestId('pose-asis').textContent).toBe('📷そのまま');
    expect(screen.getAllByTestId('pose-tile').map((t) => `${t.getAttribute('data-pose')}:${t.textContent}`)).toEqual(['peace:✌️ピース', 'wave:👋てをふる', 'jump:🤸ジャンプ', 'twirl:💫くるっと', 'sit:🧎すわる', 'heart:🫶ハート', 'dance:💃おどる', 'walk:🚶あるく', 'random:🎲おまかせ', 'custom:✏️じゆうに']);
    expect(screen.getByTestId('pose-screen').querySelectorAll('p').length).toBe(0);
  });

  it('開いただけ・そのまま では、つなぎ役を頼まない。そのまま は、確認なしで保存して閉じる', () => {
    const { props } = setup({}, { session: null, askAdult: true });
    fireEvent.click(screen.getByTestId('pose-asis'));
    expect([props.onSaveAsIs.mock.calls.length, props.onClose.mock.calls.length, props.onNeedSession.mock.calls.length]).toEqual([1, 1, 0]);
    expect(screen.queryByTestId('adult-gate')).toBeNull();
  });

  it('タイルを選ぶと、つなぎ役を頼む。つながるまで、チケットの残りは出ず、ボタン「🎫 1 つくる」は押せない', () => {
    const { props } = setup({}, { session: null });
    fireEvent.click(tile('peace'));
    expect(props.onNeedSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pose-tickets')).toBeNull();
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    expect(screen.getByTestId('pose-make').textContent).toBe('🎫 1 つくる');
  });

  it('頼む（askAdult）: ボタン → 保護者の確認 → 通ると、絵つきで頼んで、閉じる。「やめる」なら頼まれず、次も確認が出る（覚えない）', async () => {
    const { props, backend } = setup({ tickets: 2 }, { askAdult: true });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('jump'));
    await ready();
    expect(screen.getByTestId('pose-tickets').textContent).toBe('🎫 のこり 2 枚');
    fireEvent.click(screen.getByTestId('pose-make'));
    fireEvent.click(screen.getByTestId('adult-cancel'));
    expect([screen.queryByTestId('adult-gate'), startJob.mock.calls.length]).toEqual([null, 0]);
    fireEvent.click(screen.getByTestId('pose-make'));
    expect(screen.getByTestId('adult-gate')).toBeTruthy();
    expect(startJob).not.toHaveBeenCalled();
    passGate();
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
    expect(startJob).toHaveBeenCalledWith({ dollId: 'girl', theme: '', styleId: '', target: { kind: 'pose', poseId: 'jump' }, picture: PNG });
  });

  it('askAdult が false なら、確認なしで頼む', async () => {
    const { props, backend } = setup({ tickets: 2 });
    const startJob = vi.spyOn(backend, 'startJob');
    fireEvent.click(tile('jump'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    expect(screen.queryByTestId('adult-gate')).toBeNull();
    await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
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
  });

  it('服を着ていない: タイル 10 個は押せない。そのまま は押せる', () => {
    const { props } = setup({}, { dressed: false });
    for (const t of screen.getAllByTestId('pose-tile')) expect(t).toBeDisabled();
    fireEvent.click(tile('peace'));
    expect(props.onNeedSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('pose-asis')).not.toBeDisabled();
  });

  it('古いサーバー: 選ぶと「まだ つかえません」。作れない。そのまま は使える', async () => {
    const { props } = setup({ tickets: 1, noPose: true });
    fireEvent.click(tile('wave'));
    await waitFor(() => expect(screen.getByTestId('pose-old').textContent).toBe('まだ つかえません'));
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pose-asis'));
    expect(props.onSaveAsIs).toHaveBeenCalledTimes(1);
  });

  it('チケット 0: 残りは「0 枚」で、作れない。残りを押すと「つくる」へ', async () => {
    const { props } = setup({ tickets: 0 });
    fireEvent.click(tile('wave'));
    await waitFor(() => expect(screen.getByTestId('pose-tickets').textContent).toBe('🎫 のこり 0 枚'));
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pose-tickets'));
    expect(props.onOpenStudio).toHaveBeenCalledTimes(1);
  });

  it('断られたら、画面は閉じず、サーバーの文を出す。絵が撮れなければ、頼まない', async () => {
    const { props, backend } = setup({ tickets: 2 });
    const startJob = vi.spyOn(backend, 'startJob').mockRejectedValue(new BackendError('refused', 'だめ'));
    fireEvent.click(tile('wave'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('pose-error').textContent).toBe('だめ'));
    expect(props.onClose).not.toHaveBeenCalled();
    startJob.mockClear();
    props.takePicture.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(screen.getByTestId('pose-error').textContent).toBe('しゃしんを とれませんでした'));
    expect(startJob).not.toHaveBeenCalled();
  });

  it('結果が分からない失敗は、聞き直す', async () => {
    const { backend, session } = setup({ tickets: 2 });
    vi.spyOn(backend, 'startJob').mockRejectedValue(new Error('切れた'));
    const refresh = vi.spyOn(session, 'refresh');
    fireEvent.click(tile('wave'));
    await ready();
    fireEvent.click(screen.getByTestId('pose-make'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it('つながらない: 理由を出す。作れない。そのまま は使える', async () => {
    const { props } = setup({ offline: true });
    fireEvent.click(tile('wave'));
    await waitFor(() => expect(screen.getByTestId('pose-problem')).toBeTruthy());
    expect(screen.getByTestId('pose-make')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pose-asis'));
    expect(props.onSaveAsIs).toHaveBeenCalledTimes(1);
  });

  it('ログインしていない: 「Google で ログイン」を押すと「つくる」へ', async () => {
    const { props } = setup({ anonymous: true });
    fireEvent.click(tile('wave'));
    await waitFor(() => expect(screen.getByTestId('pose-login').textContent).toBe('Google で ログイン'));
    fireEvent.click(screen.getByTestId('pose-login'));
    expect(props.onOpenStudio).toHaveBeenCalledTimes(1);
  });
});
