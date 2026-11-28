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
function setup(items: MyItem[], newIds: string[] = [], extra: { canShare?: boolean } = {}) {
  let list = [...items];
  const library: Library = {
    all: async () => [...list],
    put: async (item) => void (list = [...list.filter((i) => i.id !== item.id), item]),
    remove: async (id) => void (list = list.filter((i) => i.id !== id)),
  };
  const backend = createFakeBackend({ image: async () => blob('x'), delayMs: 0, planMs: 0 });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  for (const id of newIds) session.markNew(id);
  const save = vi.fn<(blob: Blob, name: string) => Promise<void>>(async () => undefined);
  const download = vi.fn<(blob: Blob, name: string) => Promise<void>>(async () => undefined);
  const onLibraryChanged = vi.fn();
  const { unmount } = render(<Album session={session} library={library} onClose={() => undefined} onLibraryChanged={onLibraryChanged} save={save} download={download} canShare={extra.canShare ?? false} />);
  return { session, backend, library, save, download, onLibraryChanged, unmount };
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

  it('大きく見る → ダウンロード（PNG）→ けす（たずねてから。サーバー → 端末の控え の順。一覧にもどる）', async () => {
    const { backend, library, download, onLibraryChanged } = setup([myItem('my:a', 'girl', POSE_CATEGORY, 1)]);
    const del = vi.spyOn(backend, 'deleteMyItem').mockResolvedValue();
    fireEvent.click(await screen.findByTestId('album-item'));
    expect(screen.getByTestId('album-big-image')).toBeTruthy();
    fireEvent.click(screen.getByTestId('album-download'));
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^dressup-pose-\d+\.png$/)));
    fireEvent.click(screen.getByTestId('album-delete'));
    // クローゼットと同じ確かめ: 絵・たずねる文・けす／やめる
    expect(screen.getByTestId('album-confirm').textContent).toContain('けしますか？');
    expect(screen.getByTestId('album-confirm').querySelector('img, canvas, .album-confirm-thumb')).toBeTruthy();
    fireEvent.click(screen.getByTestId('album-delete-no'));
    expect([del.mock.calls.length, screen.queryByTestId('album-confirm')]).toEqual([0, null]);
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

// ここから: v0.52.0 のスライド・ダウンロード・きょうゆう
const three = () => [myItem('my:a', 'girl', POSE_CATEGORY, 1), myItem('my:b', 'girl', POSE_CATEGORY, 2), myItem('my:c', 'girl', POSE_CATEGORY, 3)]; // 新しい順: c, b, a
const shown = () => screen.getByTestId('album-big-image').getAttribute('data-item');
const openFirst = async () => fireEvent.click((await screen.findAllByTestId('album-item'))[0]);
// jsdom は大きさを持たないので、絵の窓の幅を 400 にする
const widen = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) });
// 時刻は Date だけ止めて、動かす（すばやくはじいたか、を決めるのに使う）
const at = (ms: number) => vi.setSystemTime(ms);
const pointer = (type: string, clientX: number, target?: Element) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, button: 0 });
  Object.assign(event, { pointerId: 1, pointerType: 'touch', isPrimary: true });
  fireEvent(target ?? screen.getByTestId('album-big-image'), event);
};
// from → to へ、ms ミリ秒かけてなぞる（target = 始めた所。無ければ絵）
const swipe = (from: number, to: number, ms = 600, target?: Element) => {
  at(1000);
  pointer('pointerdown', from, target);
  at(1000 + ms / 2);
  pointer('pointermove', (from + to) / 2, target);
  at(1000 + ms);
  pointer('pointermove', to, target);
  pointer('pointerup', to, target);
};
const settle = () => new Promise((r) => setTimeout(r, 400));

describe('アルバム: ダウンロードと、きょうゆう', () => {
  it('「ダウンロード」: 共有の窓を通さず、PNG をそのまま端末へ。名前は dressup-pose-時刻.png', async () => {
    const { download, save } = setup(three(), [], { canShare: true });
    await openFirst();
    expect(screen.getByTestId('album-download').textContent).toBe('ダウンロード');
    fireEvent.click(screen.getByTestId('album-download'));
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^dressup-pose-\d+\.png$/)));
    expect(save).not.toHaveBeenCalled();
  });

  it('「きょうゆう」（album-save）: 共有の窓が使える端末だけ出る。押すと、共有の道で保存', async () => {
    const { save, download } = setup(three(), [], { canShare: true });
    await openFirst();
    expect(screen.getByTestId('album-save').textContent).toBe('きょうゆう');
    fireEvent.click(screen.getByTestId('album-save'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(download).not.toHaveBeenCalled();
  });

  it('共有の窓が使えない端末（PC など）では、「きょうゆう」は出ない', async () => {
    setup(three(), [], { canShare: false });
    await openFirst();
    expect(screen.queryByTestId('album-save')).toBeNull();
    expect(screen.getByTestId('album-download')).toBeTruthy();
  });

  it('失敗の文: 裏側の文（BackendError）だけそのまま。ほかは「うまくいきませんでした」', async () => {
    const { download } = setup(three());
    download.mockRejectedValueOnce(new Error('NotAllowedError: boom'));
    await openFirst();
    fireEvent.click(screen.getByTestId('album-download'));
    await waitFor(() => expect(screen.getByTestId('album-error').textContent).toBe('うまくいきませんでした'));
  });
});

describe('アルバム: 次々に見る', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('「2 / 3」のように何枚めかが出る。順番は一覧と同じ（新しい順）。ボタンで進む・もどる。はしでは、ボタンが出ない', async () => {
    setup(three());
    await openFirst();
    expect([shown(), screen.getByTestId('album-count').textContent]).toEqual(['my:c', '1 / 3']);
    expect([screen.queryByTestId('album-prev'), screen.queryByTestId('album-next') !== null]).toEqual([null, true]);
    fireEvent.click(screen.getByTestId('album-next'));
    await waitFor(() => expect(shown()).toBe('my:b'));
    expect(screen.getByTestId('album-count').textContent).toBe('2 / 3');
    expect([screen.queryByTestId('album-prev') !== null, screen.queryByTestId('album-next') !== null]).toEqual([true, true]);
    fireEvent.click(screen.getByTestId('album-next'));
    await waitFor(() => expect(shown()).toBe('my:a'));
    expect([screen.queryByTestId('album-next'), screen.getByTestId('album-count').textContent]).toEqual([null, '3 / 3']);
    fireEvent.click(screen.getByTestId('album-prev'));
    await waitFor(() => expect(shown()).toBe('my:b'));
  });

  it('← → のキーでも進む・もどる。はしでは、それ以上進まない', async () => {
    setup(three());
    await openFirst();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(shown()).toBe('my:c');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(shown()).toBe('my:b'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(shown()).toBe('my:a'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shown()).toBe('my:a');
  });

  it('スライド: 幅の 2 割より多く、ゆっくりなぞると進む。左へ = 次の絵、右へ = 前の絵。2 割に足りなければ、もどる。はしでは、それ以上進まない', async () => {
    setup(three());
    widen(); // 幅 400（2 割 = 80px）
    await openFirst();
    swipe(300, 240, 1000); // 60px（1 割 5 分）・ゆっくり: もどる
    await settle();
    expect(shown()).toBe('my:c');
    swipe(300, 220, 1000); // 80px ちょうどは、まだ（より多く、が決まり）
    await settle();
    expect(shown()).toBe('my:c');
    swipe(300, 200, 1000); // 100px（2 割 5 分）・ゆっくり: 進む
    await waitFor(() => expect(shown()).toBe('my:b'), { timeout: 2000 });
    expect(screen.getByTestId('album-count').textContent).toBe('2 / 3');
    swipe(100, 300, 1000); // 右へ
    await waitFor(() => expect(shown()).toBe('my:c'), { timeout: 2000 });
    swipe(100, 380, 200); // 先頭より前は無い
    await settle();
    expect(shown()).toBe('my:c');
  });

  it('すばやくはじく（0.3 秒より短く、30px より多く）と、2 割に足りなくても進む。ゆっくり 1 割は、もどる。短すぎる・遅すぎるはじきは、もどる', async () => {
    setup(three());
    widen();
    await openFirst();
    swipe(300, 240, 700); // 60px だが、ゆっくり
    await settle();
    expect(shown()).toBe('my:c');
    swipe(300, 285, 100); // 15px: すばやいが、短い
    await settle();
    expect(shown()).toBe('my:c');
    swipe(300, 262, 350); // 38px: 長いが、0.3 秒より遅い
    await settle();
    expect(shown()).toBe('my:c');
    swipe(300, 260, 100); // 40px・0.1 秒: はじいた
    await waitFor(() => expect(shown()).toBe('my:b'), { timeout: 2000 });
    swipe(260, 300, 100); // 右へはじく: 前の絵
    await waitFor(() => expect(shown()).toBe('my:c'), { timeout: 2000 });
  });

  it('「‹」「›」の上から始めても、8px より多く動けばスライド（ボタンは押したことにならない）。8px より少なければ、ボタンを押したことになる', async () => {
    setup(three());
    widen();
    await openFirst();
    const arrow = screen.getByTestId('album-next');
    swipe(380, 200, 400, arrow); // ボタンの上から、左へ 180px
    fireEvent.click(arrow); // なぞったあとすぐに来るクリックは、無かったことにする
    await waitFor(() => expect(shown()).toBe('my:b'), { timeout: 2000 });
    await settle();
    expect(shown()).toBe('my:b');
    // 3px: ただの押す
    swipe(380, 377, 100, screen.getByTestId('album-next'));
    await settle();
    expect(shown()).toBe('my:b'); // なぞりではない
    fireEvent.click(screen.getByTestId('album-next'));
    await waitFor(() => expect(shown()).toBe('my:a'), { timeout: 2000 });
  });

  it('スライドの途中は、絵が指に付いて動く（絵の列が横に動く）。はなして決まる前に、次の絵は変わらない', async () => {
    setup(three());
    widen();
    await openFirst();
    pointer('pointerdown', 300);
    pointer('pointermove', 200);
    expect(screen.getByTestId('album-track').style.transform).toContain('-100px');
    expect(shown()).toBe('my:c');
    pointer('pointerup', 200);
  });

  it('すべっている途中に「もどる」を押すと、一覧にもどったまま（あとから、次の絵が開き直さない）', async () => {
    setup(three());
    await openFirst();
    fireEvent.click(screen.getByTestId('album-next'));
    fireEvent.click(screen.getByTestId('album-back'));
    await settle();
    expect(screen.queryByTestId('album-big')).toBeNull();
  });

  it('消すと、次の絵（無ければ前）へ。1 枚も無くなったら、一覧（絵が無い）へ', async () => {
    const { backend } = setup(three());
    vi.spyOn(backend, 'deleteMyItem').mockResolvedValue();
    await openFirst();
    fireEvent.click(screen.getByTestId('album-next')); // b
    await waitFor(() => expect(shown()).toBe('my:b'));
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(shown()).toBe('my:a')); // 次（a）
    expect(screen.getByTestId('album-count').textContent).toBe('2 / 2');
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(shown()).toBe('my:c')); // 無いので前（c）
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(screen.getByTestId('album-empty')).toBeTruthy());
    expect(screen.queryByTestId('album-big')).toBeNull();
  });

  it('「けす」をたずねている間に動くと、たずねるのはやめる（べつの絵を消さない）', async () => {
    setup(three());
    await openFirst();
    fireEvent.click(screen.getByTestId('album-delete'));
    expect(screen.getByTestId('album-delete-yes')).toBeTruthy();
    fireEvent.click(screen.getByTestId('album-next'));
    await waitFor(() => expect(shown()).toBe('my:b'));
    expect(screen.queryByTestId('album-delete-yes')).toBeNull();
  });

  it('けす の最中は、「もどる」も、ボタン・キー・スライドも止まる', async () => {
    const { backend } = setup(three());
    let finish: () => void = () => undefined;
    vi.spyOn(backend, 'deleteMyItem').mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    widen();
    await openFirst();
    fireEvent.click(screen.getByTestId('album-delete'));
    fireEvent.click(screen.getByTestId('album-delete-yes'));
    await waitFor(() => expect(screen.getByTestId('album-delete-no')).toBeDisabled());
    fireEvent.click(screen.getByTestId('album-next'));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    swipe(380, 50, 100);
    await settle();
    expect(shown()).toBe('my:c');
    finish();
    await waitFor(() => expect(shown()).toBe('my:b'));
  });

  it('ダウンロード・消す の最中は、「もどる」が押せない', async () => {
    const { download } = setup(three());
    let finish: () => void = () => undefined;
    download.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await openFirst();
    fireEvent.click(screen.getByTestId('album-download'));
    await waitFor(() => expect(screen.getByTestId('album-back')).toBeDisabled());
    expect(screen.getByTestId('album-next')).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.getByTestId('album-back')).not.toBeDisabled());
  });
});

describe('toPng', () => {
  it('PNG は、そのまま返す（キャンバスを使わない）', async () => {
    const png = new Blob(['p'], { type: 'image/png' });
    const real = await vi.importActual<typeof import('../services/savePicture')>('../services/savePicture');
    expect(await real.toPng(png)).toBe(png);
  });
});
