/**
 * ひろばの画面（v0.89.0）: ひろばのドールを読んで、歩かせる。自分のドールが出ているときだけ「やめる」。裏側は偽物
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlazaDoll } from '../cloud/backend';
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

function setup(dolls: PlazaDoll[] | Error) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
  const view = vi.spyOn(backend, 'plazaView').mockImplementation(async () => {
    if (dolls instanceof Error) throw dolls;
    return dolls;
  });
  const leave = vi.spyOn(backend, 'plazaLeave').mockResolvedValue(undefined);
  const onClose = vi.fn();
  const utils = render(<PlazaScreen backend={backend} onClose={onClose} loadImage={loadImage} />);
  const canvas = () => screen.getByTestId('plaza-canvas');
  return { backend, view, leave, onClose, canvas, ...utils };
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
