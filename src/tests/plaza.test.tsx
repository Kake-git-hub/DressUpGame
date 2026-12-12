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
const doll = (name: string, mine = false): PlazaDoll => ({ picture: `data:image/png;base64,${name}`, mine, key: `key-${name}` });

// 背景の絵の読み手（正方形の絵）
const loadBackdrop = async (src: string): Promise<PlazaPicture> => {
  if (src.includes('broken')) throw new Error('よめない');
  return { image: document.createElement('canvas'), width: 1024, height: 1024 };
};
type Extra = Partial<Omit<PlazaView, 'dolls'>> & { room?: string; picture?: string | null; onShare?: () => void; onBackground?: () => void; onCloseRoom?: () => void; onGone?: () => void; refresh?: number; heart?: boolean };
function setup(dolls: PlazaDoll[] | Error, extra: Extra = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
  const view = vi.spyOn(backend, 'plazaView').mockImplementation(async () => {
    if (dolls instanceof Error) throw dolls;
    return { status: extra.status ?? 'ok', owner: extra.owner ?? false, stage: extra.stage ?? null, dolls };
  });
  const stage = vi.spyOn(backend, 'plazaStage').mockImplementation(async () => (extra.picture === undefined ? 'data:image/webp;base64,STAGE' : extra.picture));
  const leave = vi.spyOn(backend, 'plazaLeave').mockResolvedValue(undefined);
  if (extra.heart === false) vi.spyOn(backend, 'canHeart').mockResolvedValue(false);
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

  it('自分が出ていないときは「ドールを けす」が無い（上のメニューも出ない）', async () => {
    const { canvas } = setup([doll('a')]);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
    expect(screen.queryByTestId('plaza-bar')).toBeNull();
  });

  it('「ドールを けす」は、上のメニューにある。押すと plazaLeave を呼び、自分が消える', async () => {
    const { leave, canvas } = setup([doll('me', true), doll('a')]);
    const button = await screen.findByTestId('plaza-leave');
    expect(button.textContent).toContain('ドールを けす');
    expect(screen.getByTestId('plaza-bar')).toContainElement(button);
    fireEvent.click(button);
    await waitFor(() => expect(canvas().dataset.mine).toBe('0'));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(canvas().dataset.dolls).toBe('1');
    expect(screen.queryByTestId('plaza-leave')).toBeNull();
  });

  it('「ドールを けす」が失敗したら、自分は残り、知らせが出る', async () => {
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

describe('ひろばのハート（v0.93.0）', () => {
  it('画面を押すと、自分のドールからハートが出て、サーバーへ知らせる。続けて押しても、知らせるのは 1 回', async () => {
    const { backend, canvas } = setup([doll('me', true), doll('a')]);
    const pulse = vi.spyOn(backend, 'plazaPulse').mockResolvedValue({ now: 1000, hearts: [] });
    await waitFor(() => expect(canvas().dataset.mine).toBe('1'));
    await vi.waitFor(async () => {
      fireEvent.pointerDown(canvas());
      expect(Number(canvas().dataset.hearts)).toBeGreaterThan(0);
    });
    const before = Number(canvas().dataset.hearts);
    fireEvent.pointerDown(canvas());
    expect(Number(canvas().dataset.hearts)).toBe(before + 1);
    expect(pulse).toHaveBeenCalledTimes(1);
    expect(pulse).toHaveBeenCalledWith({ heart: true });
  });

  it('ほかの子のハートは、返事から そのドールに出す（自分の分・知らないドールの分は、出さない。同じハートは 1 回だけ）', async () => {
    const { backend, canvas } = setup([doll('me', true), doll('a')], { room: 'ABCD2345' });
    const pulse = vi.spyOn(backend, 'plazaPulse').mockResolvedValue({ now: 9000, hearts: [{ key: 'key-me', at: 8000 }, { key: 'key-a', at: 8001 }, { key: 'key-nobody', at: 8002 }] });
    await waitFor(() => expect(canvas().dataset.mine).toBe('1'));
    await vi.waitFor(() => {
      fireEvent.pointerDown(canvas());
      expect(pulse).toHaveBeenCalled();
    });
    const taps = pulse.mock.calls.length;
    expect(pulse).toHaveBeenLastCalledWith({ room: 'ABCD2345', heart: true });
    // 自分の 1 回（押した分）＋ a の 1 回
    await waitFor(() => expect(Number(canvas().dataset.hearts)).toBe(taps + 1));
  });

  it('ドールを出していないときに押すと、ハートは出さず、ひとこと出す', async () => {
    const { backend, canvas } = setup([doll('a')]);
    const pulse = vi.spyOn(backend, 'plazaPulse').mockResolvedValue({ now: 1000, hearts: [] });
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    await vi.waitFor(() => {
      fireEvent.pointerDown(canvas());
      expect(screen.getByTestId('plaza-hint')).toBeInTheDocument();
    });
    expect(canvas().dataset.hearts).toBe('0');
    expect(pulse).not.toHaveBeenCalled();
  });

  it('古いサーバーでは、押しても何も起きない', async () => {
    const { canvas } = setup([doll('me', true)], { heart: false });
    await waitFor(() => expect(canvas().dataset.mine).toBe('1'));
    fireEvent.pointerDown(canvas());
    expect(canvas().dataset.hearts).toBe('0');
    expect(screen.queryByTestId('plaza-hint')).toBeNull();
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
    for (const id of ['plaza-room-code', 'plaza-bg', 'plaza-room-close']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it('あいことばは、だれでも押せる（コピー・共有）。作った子にだけ、「はいけい」「とじる」が出る', async () => {
    const hooks = { onShare: vi.fn(), onBackground: vi.fn(), onCloseRoom: vi.fn() };
    const guest = setup([doll('a')], { room: 'ABCD2345', ...hooks });
    await waitFor(() => expect(guest.canvas().dataset.ready).toBe('1'));
    expect(screen.queryByTestId('plaza-bg')).toBeNull();
    fireEvent.click(screen.getByTestId('plaza-room-code'));
    expect(hooks.onShare).toHaveBeenCalledTimes(1);
    hooks.onShare.mockClear();
    cleanup();
    setup([doll('a')], { room: 'ABCD2345', owner: true, ...hooks });
    fireEvent.click(await screen.findByTestId('plaza-room-code'));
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
