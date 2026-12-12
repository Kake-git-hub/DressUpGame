/**
 * ひろばの画面（v0.89.0）: ひろばのドールを読んで、歩かせる。自分のドールが出ているときだけ「やめる」。裏側は偽物
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlazaDoll, PlazaView } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { PlazaScreen } from '../plaza/PlazaScreen';
import type { PlazaPicture } from '../plaza/PlazaScreen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

// jsdom は絵を読めないので、読み手を差し替える（'broken' を含む絵は、読めない）
const loadImage = async (src: string): Promise<PlazaPicture> => {
  if (src.includes('broken')) throw new Error('よめない');
  return { image: document.createElement('canvas'), width: 100, height: 250 };
};
const doll = (name: string, mine = false): PlazaDoll => ({ picture: `data:image/png;base64,${name}`, mine });

// 背景の絵の読み手（正方形の絵）
const loadBackdrop = async (src: string): Promise<PlazaPicture> => {
  if (src.includes('broken')) throw new Error('よめない');
  return { image: document.createElement('canvas'), width: 1024, height: 1024 };
};
type Extra = Partial<Omit<PlazaView, 'dolls'>> & { room?: string; picture?: string | null; onShare?: () => void; onBackground?: () => void; onCloseRoom?: () => void; onGone?: () => void; refresh?: number };
function setup(dolls: PlazaDoll[] | Error, extra: Extra = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
  const view = vi.spyOn(backend, 'plazaView').mockImplementation(async () => {
    if (dolls instanceof Error) throw dolls;
    return { status: extra.status ?? 'ok', owner: extra.owner ?? false, stage: extra.stage ?? null, dolls };
  });
  const stage = vi.spyOn(backend, 'plazaStage').mockImplementation(async () => (extra.picture === undefined ? 'data:image/webp;base64,STAGE' : extra.picture));
  const leave = vi.spyOn(backend, 'plazaLeave').mockResolvedValue(undefined);
  const onClose = vi.fn();
  const props = { backend, onClose, loadImage, loadBackdrop, room: extra.room, onShare: extra.onShare, onBackground: extra.onBackground, onCloseRoom: extra.onCloseRoom, onGone: extra.onGone };
  const utils = render(<PlazaScreen {...props} refresh={extra.refresh} />);
  const again = (refresh: number) => utils.rerender(<PlazaScreen {...props} refresh={refresh} />);
  const canvas = () => screen.getByTestId('plaza-canvas');
  return { backend, view, stage, leave, onClose, canvas, again, ...utils };
}

describe('ひろばの画面', () => {
  it('開くと plazaView を 1 回呼び、数と自分の印が出る', async () => {
    const { view, canvas } = setup([doll('me', true), doll('a'), doll('b')]);
    await waitFor(() => expect(canvas().dataset.dolls).toBe('3'));
    expect(canvas().dataset.mine).toBe('1');
    expect(view).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('plaza-screen')).toBeInTheDocument();
  });

  it('ひろばが空でも画面が出る', async () => {
    const { canvas } = setup([]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(canvas().dataset.dolls).toBe('0');
    expect(canvas().dataset.mine).toBe('0');
    expect(screen.queryByTestId('plaza-error')).toBeNull();
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
  });

  it('こわれた絵の 1 体は飛ばす', async () => {
    const { canvas } = setup([doll('a'), doll('broken'), doll('b')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(canvas().dataset.dolls).toBe('2');
    expect(screen.queryByTestId('plaza-error')).toBeNull();
  });

  it('自分の絵がこわれていたら、自分の印は出ない', async () => {
    const { canvas } = setup([doll('broken', true), doll('a')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect([canvas().dataset.dolls, canvas().dataset.mine]).toEqual(['1', '0']);
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
  });

  it('自分が出ていないときは「やめる」が無い', async () => {
    const { canvas } = setup([doll('a')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
  });

  it('「やめる」を押すと plazaLeave を呼び、自分が消える', async () => {
    const { leave, canvas } = setup([doll('me', true), doll('a')]);
    fireEvent.click(await screen.findByTestId('plaza-leave'));
    await waitFor(() => expect(canvas().dataset.mine).toBe('0'));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(canvas().dataset.dolls).toBe('1');
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
  });

  it('「やめる」が失敗したら、自分は残り、知らせが出る', async () => {
    const { leave, canvas } = setup([doll('me', true)]);
    leave.mockRejectedValue(new Error('offline'));
    fireEvent.click(await screen.findByTestId('plaza-leave'));
    expect(await screen.findByTestId('plaza-error')).toBeInTheDocument();
    expect(canvas().dataset.mine).toBe('1');
  });

  it('plazaView が失敗しても ✕ で閉じられる', async () => {
    const { onClose } = setup(new Error('offline'));
    expect(await screen.findByTestId('plaza-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('plaza-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('閉じると、描くのをやめる', async () => {
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const { canvas, unmount } = setup([doll('a')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    unmount();
    expect(cancel).toHaveBeenCalled();
  });
});

describe('ひろばの背景と、フレンドひろば', () => {
  it('背景が無ければ、絵を取りに行かない（地平線は、いつもの位置）', async () => {
    const { canvas, stage } = setup([doll('a')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(stage).not.toHaveBeenCalled();
    expect([canvas().dataset.stage, canvas().dataset.horizon]).toEqual(['0', '0.46']);
  });

  it('背景があれば、絵を取って敷く。地平線は、絵に合わせる', async () => {
    const { canvas, stage } = setup([doll('a')], { stage: { at: 7, horizon: 0.5 } });
    await waitFor(() => expect(canvas().dataset.stage).toBe('1'));
    expect(stage).toHaveBeenCalledWith(undefined, 7);
    expect(canvas().dataset.horizon).toBe('0.5');
  });

  it('背景の絵が読めなければ、空と地面のまま（知らせは出さない）', async () => {
    const { canvas } = setup([doll('a')], { stage: { at: 7, horizon: 0.5 }, picture: 'data:image/webp;base64,broken' });
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(canvas().dataset.stage).toBe('0');
    expect(screen.queryByTestId('plaza-error')).toBeNull();
  });

  it('フレンドひろば: あいことばが出る。room を付けて読む・やめる', async () => {
    const { view, leave, canvas } = setup([doll('me', true)], { room: 'ABCD2345' });
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(view).toHaveBeenCalledWith('ABCD2345');
    expect(screen.getByTestId('plaza-room-code').textContent).toContain('ABCD-2345');
    fireEvent.click(screen.getByTestId('plaza-leave'));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('ABCD2345'));
  });

  it('みんなのひろば には、あいことば・作った子のボタンは出ない', async () => {
    const { canvas } = setup([doll('a')], { onShare: vi.fn(), onBackground: vi.fn(), onCloseRoom: vi.fn() });
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    for (const id of ['plaza-room-code', 'plaza-share', 'plaza-bg', 'plaza-room-close']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it('作った子にだけ、「おくる」「はいけい」「とじる」が出る', async () => {
    const hooks = { onShare: vi.fn(), onBackground: vi.fn(), onCloseRoom: vi.fn() };
    const guest = setup([doll('a')], { room: 'ABCD2345', ...hooks });
    await waitFor(() => expect(guest.canvas().dataset.ready).toBe('1'));
    expect(screen.queryByTestId('plaza-share')).toBeNull();
    cleanup();
    setup([doll('a')], { room: 'ABCD2345', owner: true, ...hooks });
    fireEvent.click(await screen.findByTestId('plaza-share'));
    fireEvent.click(screen.getByTestId('plaza-bg'));
    fireEvent.click(screen.getByTestId('plaza-room-close'));
    expect([hooks.onShare, hooks.onBackground, hooks.onCloseRoom].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('無い ひろば は、知らせを出して onGone を呼ぶ。打ちすぎは、別の知らせ', async () => {
    const onGone = vi.fn();
    setup([], { room: 'ZZZZZZZZ', status: 'gone', onGone });
    expect((await screen.findByTestId('plaza-gone')).textContent).toContain('ないよ');
    expect(onGone).toHaveBeenCalledTimes(1);
    cleanup();
    setup([], { room: 'ZZZZZZZZ', status: 'limit', onGone });
    expect(await screen.findByTestId('plaza-limit')).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('refresh が変わると、読み直す（背景を変えたあと）', async () => {
    const { view, canvas, again } = setup([doll('a')], { room: 'ABCD2345' });
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    again(1);
    await waitFor(() => expect(view).toHaveBeenCalledTimes(2));
  });
});

describe('ホームの「ひろば」', () => {
  it('onPlaza が無ければ出ない。あれば、押すと呼ばれる', async () => {
    const { default: HomeScreen } = await import('../home/HomeScreen');
    const onPlaza = vi.fn();
    const { rerender } = render(<HomeScreen onPlay={() => undefined} />);
    expect(screen.queryByTestId('home-plaza')).toBeNull();
    rerender(<HomeScreen onPlay={() => undefined} onPlaza={onPlaza} />);
    expect(screen.getByTestId('home-plaza').textContent).toContain('ひろば');
    fireEvent.click(screen.getByTestId('home-plaza'));
    expect(onPlaza).toHaveBeenCalledTimes(1);
  });
});
