/**
 * アルバム（v0.51.0）: 並び・ホームの印・ホームのボタン・一覧と大きい画面（ほぞん・けす）。裏側は偽物
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Album } from '../album/Album';
import { albumItems, homeDots } from '../album/albumView';
import { BACKGROUND_CATEGORY, BackendError, POSE_CATEGORY } from '../cloud/backend';
import type { MyItem, StudioJob } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import type { Library } from '../cloud/library';
import { createSession } from '../cloud/session';
import HomeScreen from '../home/HomeScreen';

// jsdom ではキャンバスが使えないので、toPng は渡された絵をそのまま返す
vi.mock('../services/savePicture', async (importOriginal) => ({ ...(await importOriginal<typeof import('../services/savePicture')>()), toPng: vi.fn(async (blob: Blob) => blob) }));

const blob = (text: string) => new Blob([text], { type: 'image/webp' });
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

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// 配列を持つだけの Library の偽物・偽物の裏側のつなぎ役（newIds を markNew）で <Album> を出す
function setup(items: MyItem[], newIds: string[] = []) {
  let list = [...items];
  const library: Library = {
    all: async () => [...list],
    put: async (item) => void (list = [...list.filter((i) => i.id !== item.id), item]),
    remove: async (id) => void (list = list.filter((i) => i.id !== id)),
  };
  const backend = createFakeBackend({ image: async () => blob('x'), delayMs: 0, planMs: 0 });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  for (const id of newIds) session.markNew(id);
  const save = vi.fn(async () => undefined);
  const onLibraryChanged = vi.fn();
  const { unmount } = render(<Album session={session} library={library} onClose={() => undefined} onLibraryChanged={onLibraryChanged} save={save} />);
  return { session, backend, library, save, onLibraryChanged, unmount };
}

describe('アルバムの並び・ホームの印', () => {
  it('アルバムに出すのは、__pose だけ。新しい順', () => {
    const items = [myItem('my:a', 'girl', POSE_CATEGORY, 1), myItem('my:b', 'girl', 'トップス', 2), myItem('my:c', 'boy', POSE_CATEGORY, 3), myItem('my:d', 'girl', BACKGROUND_CATEGORY, 4)];
    expect(albumItems(items).map((i) => i.id)).toEqual(['my:c', 'my:a']);
  });

  it('ホームの印: 新しいポーズの絵・作っている途中のポーズは、アルバムだけ。服と背景は、クローゼットだけ', () => {
    const job = (categoryId: string, done: boolean) => ({ id: 'j', dollId: 'girl', done, tickets: 1, createdAt: 1, candidates: [{ index: 0, name: 'x', categoryId, status: done ? 'kept' : 'working', notes: [] }] }) as StudioJob;
    const poses = new Set(['my:p']);
    const dots = (ids: string[], jobs: StudioJob[]) => {
      const d = homeDots(ids, jobs, poses);
      return [d.closet, d.album];
    };
    expect([dots([], []), dots(['my:p'], []), dots(['my:t'], []), dots([], [job(POSE_CATEGORY, false)]), dots([], [job('トップス', false)]), dots([], [job(POSE_CATEGORY, true)])]).toEqual([
      [false, false],
      [false, true],
      [true, false],
      [false, true],
      [true, false],
      [false, false],
    ]);
  });
});

describe('ホーム: アルバム', () => {
  it('「アルバム」のボタンと印。4 つのとき four が付く。onAlbum が無ければ、出ない', () => {
    const onAlbum = vi.fn();
    const { rerender, container } = render(<HomeScreen onPlay={() => undefined} onCreate={() => undefined} onCloset={() => undefined} onAlbum={onAlbum} albumDot />);
    expect(screen.getByTestId('home-album').textContent).toBe('アルバム');
    expect(screen.getByTestId('home-album-dot')).toBeTruthy();
    expect(container.querySelector('.home-main-buttons')!.className).toContain('four');
    fireEvent.click(screen.getByTestId('home-album'));
    expect(onAlbum).toHaveBeenCalledTimes(1);
    rerender(<HomeScreen onPlay={() => undefined} />);
    expect(screen.queryByTestId('home-album')).toBeNull();
  });
});

describe('アルバムの画面', () => {
  it('新しい順の一覧。新しい絵に NEW。開くと、ポーズの絵の印は消える（服の印は残る）。絵が無いときは、絵文字だけ', async () => {
    const { session, unmount } = setup([myItem('my:old', 'girl', POSE_CATEGORY, 1), myItem('my:new', 'girl', POSE_CATEGORY, 2), myItem('my:top', 'girl', 'トップス', 3)], ['my:new', 'my:top']);
    await waitFor(() => expect(screen.getAllByTestId('album-item').map((t) => t.getAttribute('data-new'))).toEqual(['true', null]));
    expect(session.getState().newItemIds).toEqual(['my:top']);
    unmount();
    setup([myItem('my:top', 'girl', 'トップス', 1)]);
    await waitFor(() => expect(screen.getByTestId('album-empty').textContent).toBe('📷'));
  });

  it('大きく見る → ほぞん（PNG で保存）→ けす（たずねてから。サーバー → 端末の控え の順。一覧にもどる）', async () => {
    const { backend, library, save, onLibraryChanged } = setup([myItem('my:a', 'girl', POSE_CATEGORY, 1)]);
    const del = vi.spyOn(backend, 'deleteMyItem').mockResolvedValue();
    fireEvent.click(await screen.findByTestId('album-item'));
    expect(screen.getByTestId('album-big-image')).toBeTruthy();
    fireEvent.click(screen.getByTestId('album-save'));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^dressup-pose-\d+\.png$/)));
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-no'));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(screen.getByTestId('album-empty')).toBeTruthy());
    expect([del.mock.calls, (await library.all()).length, onLibraryChanged.mock.calls.length > 0]).toEqual([[['my:a']], 0, true]);
  });

  it('消せなかったら、大きい画面のまま、サーバーの文を出す（端末の控えは残る）', async () => {
    const { backend, library, onLibraryChanged } = setup([myItem('my:a', 'girl', POSE_CATEGORY, 1)]);
    vi.spyOn(backend, 'deleteMyItem').mockRejectedValue(new BackendError('offline', 'つながりません'));
    fireEvent.click(await screen.findByTestId('album-item'));
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(screen.getByTestId('album-error').textContent).toBe('つながりません'));
    expect([screen.getByTestId('album-big-image') !== null, (await library.all()).length, onLibraryChanged.mock.calls.length]).toEqual([true, 1, 0]);
  });
});

describe('toPng', () => {
  it('PNG は、そのまま返す（キャンバスを使わない）', async () => {
    const png = new Blob(['p'], { type: 'image/png' });
    const real = await vi.importActual<typeof import('../services/savePicture')>('../services/savePicture');
    expect(await real.toPng(png)).toBe(png);
  });
});
