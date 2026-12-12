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
import { GROUP_FILE } from '../cloud/wire';
import type { PostResult } from '../services/postPicture';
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
function setup(items: MyItem[], newIds: string[] = [], extra: { askAdult?: boolean; canShare?: boolean; fake?: Parameters<typeof createFakeBackend>[0]; onLogin?: () => void; postResult?: { x?: PostResult | Error; instagram?: PostResult | Error } } = {}) {
  let list = [...items];
  const library: Library = {
    all: async () => [...list],
    put: async (item) => void (list = [...list.filter((i) => i.id !== item.id), item]),
    remove: async (id) => void (list = list.filter((i) => i.id !== id)),
  };
  const backend = createFakeBackend({ image: async () => blob('x'), delayMs: 0, planMs: 0, ...extra.fake });
  // サーバーにあるのは、控えの服のうち、持ち主の無いもの（合わせると、いまの利用者の印が付く）。ほかの利用者の印の服は、サーバーに無い
  vi.spyOn(backend, 'listMyItems').mockImplementation(async () => list.filter((i) => !i.owner || i.owner === session.getState().user?.userCode).map((i) => ({ id: i.id, dollId: i.dollId, item: i.item, createdAt: i.createdAt, hue: i.hue, order: i.order, updatedAt: i.updatedAt, notes: i.notes })));
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  for (const id of newIds) session.markNew(id);
  const save = vi.fn<(blob: Blob, name: string) => Promise<void>>(async () => undefined);
  const download = vi.fn<(blob: Blob, name: string) => Promise<void>>(async () => undefined);
  const onLibraryChanged = vi.fn();
  // 投稿の偽物: どこへ・どの絵・どの URL で呼ばれたかを覚える
  const result = (to: 'x' | 'instagram') => async () => {
    const r = extra.postResult?.[to] ?? 'shared';
    if (r instanceof Error) throw r;
    return r;
  };
  const post = {
    x: vi.fn<(blob: Blob, name: string, url: string) => Promise<PostResult>>(result('x')),
    instagram: vi.fn<(blob: Blob, name: string, url: string) => Promise<PostResult>>(result('instagram')),
    stamp: vi.fn(async (picture: Blob, url: string) => new Blob([`stamped:${url}:`, picture], { type: 'image/png' })),
  };
  const { unmount } = render(<Album session={session} library={library} onClose={() => undefined} onLibraryChanged={onLibraryChanged} save={save} download={download} canShare={extra.canShare ?? false} askAdult={extra.askAdult} onLogin={extra.onLogin} post={post} appUrl="https://example.test/app/" />);
  return { session, backend, library, save, download, post, onLibraryChanged, unmount };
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
    // 字ではなく絵（v0.78.0）。絵の下の端に、名前の帯（v0.84.0）。呼び名は aria-label
    expect([screen.getByTestId('home-album').textContent, screen.getByTestId('home-album').getAttribute('aria-label'), screen.getByTestId('home-album').querySelectorAll('img.home-button-art').length]).toEqual(['アルバム', 'アルバム', 1]);
    expect(['home-play', 'home-create', 'home-closet'].map((id) => `${screen.getByTestId(id).getAttribute('aria-label')}:${screen.getByTestId(id).textContent}:${screen.getByTestId(id).querySelectorAll('img').length}`)).toEqual(['あそぶ:あそぶ:1', 'つくる:つくる:1', 'クローゼット:クローゼット:1']);
    expect(screen.getByTestId('home-album-dot')).toBeTruthy();
    expect(container.querySelector('.home-main-buttons')!.className).toContain('four');
    fireEvent.click(screen.getByTestId('home-album'));
    expect(onAlbum).toHaveBeenCalledTimes(1);
    rerender(<HomeScreen onPlay={() => undefined} />);
    expect(screen.queryByTestId('home-album')).toBeNull();
  });

  it('アカウントのボタン: ログインしていなければ「ログイン」、ログイン中は名前。onAccount が無ければ、出ない', () => {
    const onAccount = vi.fn();
    const { rerender } = render(<HomeScreen onPlay={() => undefined} onAccount={onAccount} />);
    expect(screen.getByTestId('home-account').textContent).toBe('ログイン');
    fireEvent.click(screen.getByTestId('home-account'));
    expect(onAccount).toHaveBeenCalledTimes(1);
    rerender(<HomeScreen onPlay={() => undefined} onAccount={onAccount} accountName="ためし はなこ" />);
    expect(screen.getByTestId('home-account').textContent).toBe('👤 ためし はなこ');
    rerender(<HomeScreen onPlay={() => undefined} />);
    expect(screen.queryByTestId('home-account')).toBeNull();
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

  it('題の横に、何枚あるか（上限 20 枚。服は数えない）。選んでいる間は、出さない', async () => {
    setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), myItem('my:photo-b', 'girl', POSE_CATEGORY, 2), myItem('my:top', 'girl', 'トップス', 3)]);
    await waitFor(() => expect(screen.getByTestId('album-total').textContent).toBe('2 / 20 まい'));
    expect(screen.getByTestId('album-total').getAttribute('data-full')).toBeNull();
    fireEvent.click(screen.getByTestId('album-group'));
    expect(screen.queryByTestId('album-total')).toBeNull();
  });
  it('20 枚あると、いっぱいの印', async () => {
    setup(Array.from({ length: 20 }, (_, i) => myItem(`my:${i}`, 'girl', POSE_CATEGORY, i)));
    await waitFor(() => expect(screen.getByTestId('album-total').getAttribute('data-full')).toBe('true'));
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
    expect(screen.getByTestId('album-confirm').textContent).toContain('けす？');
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

  it('失敗の文: 裏側の文（BackendError）だけそのまま。ほかは「うまく いかなかったよ」', async () => {
    const { download } = setup(three());
    download.mockRejectedValueOnce(new Error('NotAllowedError: boom'));
    await openFirst();
    fireEvent.click(screen.getByTestId('album-download'));
    await waitFor(() => expect(screen.getByTestId('album-error').textContent).toBe('うまく いかなかったよ'));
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

// ここから: v0.54.0 の集合写真
const groupItem = (id: string, order: number): MyItem => {
  const base = myItem(id, 'girl', POSE_CATEGORY, order);
  return { ...base, item: { ...base.item, image: { ...base.item.image, file: GROUP_FILE } }, files: { [GROUP_FILE]: blob(`image-${id}`), thumb: blob(`thumb-${id}`) } };
};
const five = () => [1, 2, 3, 4, 5].map((n) => myItem(`my:photo-p${n}`, 'girl', POSE_CATEGORY, n)); // 新しい順: p5 … p1
const tile = (id: string) => screen.getAllByTestId('album-item').find((t) => t.getAttribute('data-item') === id)!;
const marks = () => screen.getAllByTestId('album-item').map((t) => `${t.getAttribute('data-item')}:${t.querySelector('[data-testid="album-pick"]')?.textContent ?? '-'}`);
describe('アルバム: 集合写真', () => {
  it('入り口のボタンは、選べる写真（集合写真でないもの）が 2 枚あるときだけ出る', async () => {
    const { unmount } = setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), groupItem('my:g', 2)]);
    await screen.findAllByTestId('album-item');
    expect(screen.queryByTestId('album-group')).toBeNull();
    unmount();
    setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), myItem('my:photo-b', 'girl', POSE_CATEGORY, 2)]);
    expect((await screen.findByTestId('album-group')).textContent).toContain('しゅうごうしゃしん');
  });

  it('ほかの利用者だったころの写真（端末の控えにだけある。サーバーに無い）は、選べない。選べる写真が 2 枚なければ、入り口も出ない', async () => {
    const other = (id: string, order: number) => ({ ...myItem(id, 'girl', POSE_CATEGORY, order), owner: 'OLD23456' });
    const { unmount } = setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), other('my:photo-o1', 2)]);
    await screen.findAllByTestId('album-item');
    await waitFor(() => expect(screen.getByTestId('album-total')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId('album-group')).toBeNull();
    unmount();
    setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), myItem('my:photo-b', 'girl', POSE_CATEGORY, 2), other('my:photo-o1', 3)], [], { fake: { tickets: 3 } });
    fireEvent.click(await screen.findByTestId('album-group'));
    // つないで合わせたあとは、端末の控えからも消える（v0.88.4）
    await waitFor(() => expect(tile('my:photo-o1')).toBeUndefined());
    expect([tile('my:photo-a').hasAttribute('disabled'), tile('my:photo-b').hasAttribute('disabled')]).toEqual([false, false]);
  });

  it('選べるのは、「そのまま」の写真だけ（v0.88.4）。ポーズの写真は選べない。「そのまま」が 2 枚なければ、入り口も出ない', async () => {
    const { unmount } = setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), myItem('my:pose1', 'girl', POSE_CATEGORY, 2), myItem('my:pose2', 'girl', POSE_CATEGORY, 3)]);
    await screen.findAllByTestId('album-item');
    expect(screen.queryByTestId('album-group')).toBeNull();
    unmount();
    setup([myItem('my:photo-a', 'girl', POSE_CATEGORY, 1), myItem('my:photo-b', 'girl', POSE_CATEGORY, 2), myItem('my:pose1', 'girl', POSE_CATEGORY, 3)], [], { fake: { tickets: 3 } });
    fireEvent.click(await screen.findByTestId('album-group'));
    expect([tile('my:pose1').hasAttribute('disabled'), tile('my:photo-a').hasAttribute('disabled'), tile('my:photo-b').hasAttribute('disabled')]).toEqual([true, false, false]);
    fireEvent.click(tile('my:pose1'));
    expect(marks()).toEqual(['my:pose1:-', 'my:photo-b:-', 'my:photo-a:-']);
  });

  it('選ぶ: 押した順に 1・2・3 の印。もう一度押すと外れて、番号がつまる。4 枚まで。集合写真は選べない。大きい画面は開かない。2 枚から頼める。やめる で元にもどる', async () => {
    setup([...five(), groupItem('my:g', 9)], [], { fake: { tickets: 3 } });
    fireEvent.click(await screen.findByTestId('album-group'));
    expect(screen.getByTestId('album').getAttribute('data-picking')).toBe('true');
    expect([tile('my:g').hasAttribute('disabled'), screen.getByTestId('album-group-count').textContent]).toEqual([true, '👥 0 / 4']);
    await waitFor(() => expect(screen.getByTestId('album-group-tickets').textContent).toBe('🎫 のこり 3 まい'));
    fireEvent.click(tile('my:photo-p3'));
    expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(true); // 1 枚では頼めない
    fireEvent.click(tile('my:photo-p5'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(tile('my:photo-p1'));
    expect(marks()).toEqual(['my:g:-', 'my:photo-p5:2', 'my:photo-p4:-', 'my:photo-p3:1', 'my:photo-p2:-', 'my:photo-p1:3']);
    fireEvent.click(tile('my:photo-p3'));
    expect(marks()).toEqual(['my:g:-', 'my:photo-p5:1', 'my:photo-p4:-', 'my:photo-p3:-', 'my:photo-p2:-', 'my:photo-p1:2']);
    fireEvent.click(tile('my:photo-p3'));
    fireEvent.click(tile('my:photo-p4'));
    expect([screen.getByTestId('album-group-count').textContent, tile('my:photo-p2').hasAttribute('disabled'), tile('my:photo-p4').hasAttribute('disabled')]).toEqual(['👥 4 / 4', true, false]);
    expect(screen.queryByTestId('album-big')).toBeNull();
    fireEvent.click(screen.getByTestId('album-group-cancel'));
    expect([screen.queryByTestId('album-group-bar'), screen.getByTestId('album').getAttribute('data-picking'), screen.queryByTestId('album-pick')]).toEqual([null, null, null]);
    fireEvent.click(tile('my:photo-p3')); // 選ぶのをやめたら、いつもどおり大きく開く
    expect(screen.getByTestId('album-big')).toBeTruthy();
  });

  it('頼む: 選んだ順の ID で startJob（group）。写真屋さんの演出 → チケットを切る → OK で、選ぶのを終える', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 2 } });
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make')); // ポーズの札が開く（写真と同じ おまかせ・じゆうに。はじめは おまかせ。テーマは無い）
    expect(screen.getAllByTestId('album-group-pose').map((b) => `${b.dataset.pose}:${b.getAttribute('aria-pressed')}`)).toEqual(['random:true', 'custom:false']);
    expect(screen.queryAllByTestId('album-group-theme')).toEqual([]);
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    fireEvent.click(screen.getByTestId('album-group-make')); // 2 回押しても、注文は 1 回
    expect(screen.getByTestId('order-show').getAttribute('data-phase')).toBe('ordering');
    expect(screen.getByTestId('order-slip').textContent).toContain('しゅうごうしゃしん（2にん）');
    expect(screen.getByTestId('order-show').textContent).toContain('しゃしんやさん');
    await waitFor(() => expect(screen.getByTestId('order-show').getAttribute('data-phase')).toBe('ticket'), { timeout: 4000 });
    expect(start.mock.calls).toEqual([[{ dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds: ['my:photo-p2', 'my:photo-p4'], pose: 'random' } }]]);
    fireEvent.click(screen.getByTestId('order-ok'));
    expect([screen.queryByTestId('order-show'), screen.queryByTestId('album-group-bar')]).toEqual([null, null]);
  });

  it('断られたら、演出を閉じて、選んだまま（もう一度頼める）', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 2 } });
    vi.spyOn(backend, 'startJob').mockRejectedValue(new BackendError('refused', 'しゃしんを えらびなおしてください'));
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').getAttribute('data-phase')).toBe('refused'), { timeout: 4000 });
    expect(screen.getByTestId('order-show').textContent).toContain('しゃしんを えらびなおしてください');
    fireEvent.click(screen.getByTestId('order-back'));
    expect([screen.queryByTestId('order-show'), screen.getByTestId('album-group-count').textContent]).toEqual([null, '👥 2 / 4']);
  });

  it('じゆうに（v0.58.0）: 写真と同じく、文で頼む（ポーズも場所も 1 つの文）。文を書くまで頼めない。伝票に、その文', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 2 } });
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p1'));
    fireEvent.click(tile('my:photo-p3'));
    fireEvent.click(tile('my:photo-p2'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    const poseTile = (id: string) => screen.getAllByTestId('album-group-pose').find((b) => b.dataset.pose === id)!;
    fireEvent.click(poseTile('custom'));
    expect(screen.getByTestId('album-group-style-make').hasAttribute('disabled')).toBe(true); // じゆうに の文が、まだ無い
    fireEvent.change(screen.getByTestId('album-group-pose-text'), { target: { value: '  うみで てを つないで まるく  ' } });
    expect(screen.getByTestId('album-group-style-make').hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    expect(screen.queryByTestId('album-group-style')).toBeNull();
    expect(screen.getByTestId('order-slip').textContent).toContain('うみで てを つないで まるく');
    await waitFor(() => expect(screen.getByTestId('order-show').getAttribute('data-phase')).toBe('ticket'), { timeout: 4000 });
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'group', itemIds: ['my:photo-p1', 'my:photo-p3', 'my:photo-p2'], pose: 'custom', poseText: 'うみで てを つないで まるく' });
  });

  it('ポーズの札は「もどる」で閉じる。選んだものは残る', async () => {
    setup(five(), [], { fake: { tickets: 2 } });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p1'));
    fireEvent.click(tile('my:photo-p2'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    fireEvent.click(screen.getAllByTestId('album-group-pose').find((b) => b.dataset.pose === 'custom')!);
    fireEvent.click(screen.getByTestId('album-group-style-back'));
    expect(screen.queryByTestId('album-group-style')).toBeNull();
    fireEvent.click(screen.getByTestId('album-group-make'));
    expect(screen.getAllByTestId('album-group-pose').find((b) => b.dataset.pose === 'custom')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('ポーズを知らないサーバー（版 13）でも、おまかせ・じゆうに の札は出る。頼みには、選んだものを付けない（いままでの形）', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 2, noGroupStyle: true } });
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    expect(screen.getAllByTestId('album-group-pose').map((b) => b.dataset.pose)).toEqual(['random', 'custom']);
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    await waitFor(() => expect(screen.getByTestId('order-show').getAttribute('data-phase')).toBe('ticket'), { timeout: 4000 });
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'group', itemIds: ['my:photo-p2', 'my:photo-p4'] });
  });

  it('写真の画風（v0.64.0）: 集合写真の札に 8 つのタイル（はじめは そのまま）。えらぶと look を付けて頼む。そのまま なら付けない', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 3 } });
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    const looks = () => screen.getAllByTestId('album-group-look');
    await waitFor(() => expect(looks()).toHaveLength(8));
    expect(looks().map((b) => b.dataset.look)).toEqual(['same', 'watercolor', 'crayon', 'clay', 'papercut', 'retro', 'pixel', 'felt']);
    expect(looks().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.look)).toEqual(['same']);
    fireEvent.click(looks().find((b) => b.dataset.look === 'papercut')!);
    expect(looks().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.look)).toEqual(['papercut']);
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'group', itemIds: ['my:photo-p2', 'my:photo-p4'], pose: 'random', look: 'papercut' });
  });
  it('写真の画風: 画風を知らないサーバー（版 15）では、集合写真の札にタイルを出さない・look を送らない', async () => {
    const { backend } = setup(five(), [], { fake: { tickets: 3, noPhotoLook: true } });
    const start = vi.spyOn(backend, 'startJob').mockResolvedValue({ jobId: 'j1', cost: 1 });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-group-make'));
    expect(screen.queryByTestId('album-group-look')).toBeNull();
    fireEvent.click(screen.getByTestId('album-group-style-make'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].target).toEqual({ kind: 'group', itemIds: ['my:photo-p2', 'my:photo-p4'], pose: 'random' });
  });

  it('作っている途中の写真（v0.58.0）: 一覧の先頭（できたら入る所）に、進み具合の円。服・背景の作りかけは出さない。終わったら、円は消える', async () => {
    const { backend, session } = setup(five(), [], { fake: { tickets: 2 } });
    const job = (id: string, categoryId: string, status: 'waiting' | 'working'): StudioJob => ({ id, dollId: 'girl', done: false, tickets: 1, createdAt: Date.now(), candidates: [{ index: 0, name: 'x', categoryId, status, notes: [] }] });
    const open = vi.spyOn(backend, 'openJobs').mockResolvedValue([job('j1', POSE_CATEGORY, 'working'), job('j2', 'トップス', 'working'), job('j3', BACKGROUND_CATEGORY, 'waiting')]);
    await screen.findAllByTestId('album-item');
    await session.refresh();
    const ring = await screen.findByTestId('making-tile');
    expect(screen.getAllByTestId('making-tile')).toHaveLength(1);
    expect(ring.parentElement?.firstElementChild).toBe(ring); // 新しい順の、先頭
    expect(screen.getByTestId('making-ring').getAttribute('role')).toBe('progressbar');
    open.mockResolvedValue([]);
    await session.refresh();
    await waitFor(() => expect(screen.queryByTestId('making-tile')).toBeNull());
  });

  it('古いサーバー（noGroup）: 「まだ つかえないよ」。頼めない', async () => {
    setup(five(), [], { fake: { tickets: 2, noGroup: true } });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-old').textContent).toBe('まだ つかえないよ'));
    expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(true);
  });

  it('チケットが無いと、頼めない。残りの枚数を押しても、どこへも移らない', async () => {
    const onLogin = vi.fn();
    setup(five(), [], { fake: { tickets: 0 }, onLogin });
    fireEvent.click(await screen.findByTestId('album-group'));
    fireEvent.click(tile('my:photo-p2'));
    fireEvent.click(tile('my:photo-p4'));
    await waitFor(() => expect(screen.getByTestId('album-group-tickets').textContent).toBe('🎫 のこり 0 まい'));
    expect(screen.getByTestId('album-group-make').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('album-group-tickets').tagName).toBe('SPAN');
    fireEvent.click(screen.getByTestId('album-group-tickets'));
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('集合写真も、一覧に出て、大きく見られる（絵の名前は、集合写真の印）', async () => {
    setup([groupItem('my:g', 2), myItem('my:photo-a', 'girl', POSE_CATEGORY, 1)]);
    await screen.findAllByTestId('album-item');
    expect(tile('my:g').getAttribute('data-group')).toBe('true');
    fireEvent.click(tile('my:g'));
    expect(screen.getByTestId('album-big-image').getAttribute('data-item')).toBe('my:g');
  });
});

// ここから: v0.55.0 の投稿（X・Instagram）
describe('アルバム: とうこう', () => {
  const openCard = async () => {
    fireEvent.click((await screen.findAllByTestId('album-item'))[0]);
    fireEvent.click(screen.getByTestId('album-post'));
  };
  it('大きい画面の「とうこう」→ 札（絵・X・Instagram・とじる）。X: 見ている絵に、アプリの名前と URL を入れて、URL と一緒に渡す。渡せたら、札は閉じる', async () => {
    const { post } = setup(three());
    await openCard();
    expect(screen.getByTestId('album-post-card').querySelector('.album-confirm-thumb')).toBeTruthy();
    fireEvent.click(screen.getByTestId('album-post-x'));
    await waitFor(() => expect(post.x).toHaveBeenCalledTimes(1));
    const [sent, name, url] = post.x.mock.calls[0];
    // 帯を入れる所には、見ている絵（my:c）と URL。投稿には、帯を入れたあとの絵
    expect([post.stamp.mock.calls[0][0], post.stamp.mock.calls[0][1], url]).toEqual([three()[2].files.image, 'https://example.test/app/', 'https://example.test/app/']);
    expect(sent).toBe(await post.stamp.mock.results[0].value);
    expect(name).toMatch(/^dressup-pose-\d+\.png$/);
    await waitFor(() => expect(screen.queryByTestId('album-post-card')).toBeNull());
    expect(post.instagram).not.toHaveBeenCalled();
  });
  it('X: PC（絵をダウンロードして、投稿の画面を開いた）なら、札のまま「しゃしんを つけてね」', async () => {
    setup(three(), [], { postResult: { x: 'opened' } });
    await openCard();
    fireEvent.click(screen.getByTestId('album-post-x'));
    await waitFor(() => expect(screen.getByTestId('album-post-hint').textContent).toContain('しゃしんを つけてね'));
    fireEvent.click(screen.getByTestId('album-post-close'));
    expect(screen.queryByTestId('album-post-card')).toBeNull();
  });
  it('Instagram: 渡したあと、「コピーしました。キャプションに はりつけてね」と出す', async () => {
    const { post } = setup(three());
    await openCard();
    fireEvent.click(screen.getByTestId('album-post-instagram'));
    await waitFor(() => expect(screen.getByTestId('album-post-hint').textContent).toContain('キャプションに はりつけてね'));
    expect([post.instagram.mock.calls.length, post.instagram.mock.calls[0][2], post.x.mock.calls.length]).toEqual([1, 'https://example.test/app/', 0]);
  });
  it('共有の窓を閉じただけなら、札のまま、何も出さない。失敗したら「うまく いかなかったよ」', async () => {
    const { unmount } = setup(three(), [], { postResult: { x: 'cancelled', instagram: new Error('boom') } });
    await openCard();
    fireEvent.click(screen.getByTestId('album-post-x'));
    await waitFor(() => expect(screen.getByTestId('album-post-x').hasAttribute('disabled')).toBe(false));
    expect([screen.queryByTestId('album-post-hint'), screen.getByTestId('album-post-card') !== null]).toEqual([null, true]);
    fireEvent.click(screen.getByTestId('album-post-instagram'));
    await waitFor(() => expect(screen.getByTestId('album-post-error').textContent).toBe('うまく いかなかったよ'));
    unmount();
  });
  it('札を出したまま、次の絵へ動くと、札は閉じる（べつの絵を投稿しない）', async () => {
    widen();
    setup(three());
    await openCard();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(shown()).toBe('my:b'));
    expect(screen.queryByTestId('album-post-card')).toBeNull();
  });
});

describe('アルバム: 枚数をふやす（v0.69.0）', () => {
  const two = () => [myItem('my:a', 'girl', POSE_CATEGORY, 1), myItem('my:b', 'girl', POSE_CATEGORY, 2)];
  it('「＋5」→ 札（20 → 25 まい・のこりのチケット）→ ふやす で、チケットが 1 枚減って、上限が 25 に。やめる なら、何も変わらない', async () => {
    const { session } = setup(two(), [], { fake: { tickets: 3 } });
    fireEvent.click(await screen.findByTestId('album-more'));
    expect([screen.getByTestId('album-more-change').textContent, screen.getByTestId('album-more-tickets').textContent]).toEqual(['20 まい → 25 まい', '🎫 のこり 3 まい']);
    fireEvent.click(screen.getByTestId('album-more-no'));
    expect([screen.queryByTestId('album-more-card'), session.getState().user?.tickets, screen.getByTestId('album-total').textContent]).toEqual([null, 3, '2 / 20 まい']);
    fireEvent.click(screen.getByTestId('album-more'));
    fireEvent.click(screen.getByTestId('album-more-yes'));
    await waitFor(() => expect(screen.getByTestId('album-total').textContent).toBe('2 / 25 まい'));
    expect([screen.queryByTestId('album-more-card'), session.getState().user?.tickets]).toEqual([null, 2]);
    // もう 1 回ふやせる（25 → 30）
    fireEvent.click(screen.getByTestId('album-more'));
    expect(screen.getByTestId('album-more-change').textContent).toBe('25 まい → 30 まい');
  });
  it('ふやすと、いっぱいの印が消えて、裏側も 21 枚めを受ける', async () => {
    const { backend } = setup(Array.from({ length: 20 }, (_, i) => myItem(`my:${i}`, 'girl', POSE_CATEGORY, i)), [], { fake: { tickets: 1 } });
    await waitFor(() => expect(screen.getByTestId('album-total').getAttribute('data-full')).toBe('true'));
    fireEvent.click(await screen.findByTestId('album-more'));
    fireEvent.click(screen.getByTestId('album-more-yes'));
    await waitFor(() => expect(screen.getByTestId('album-total').textContent).toBe('20 / 25 まい'));
    expect(screen.getByTestId('album-total').getAttribute('data-full')).toBeNull();
    expect((await backend.signIn()).albumMax).toBe(25);
  });
  it('チケットが無いと、ふやす は押せない', async () => {
    setup(two(), [], { fake: { tickets: 0 } });
    fireEvent.click(await screen.findByTestId('album-more'));
    expect((screen.getByTestId('album-more-yes') as HTMLButtonElement).disabled).toBe(true);
  });
  it('askAdult なら、保護者の確認を通ってから、ふやす（やめたら、引かない）', async () => {
    const { session } = setup(two(), [], { askAdult: true, fake: { tickets: 2 } });
    fireEvent.click(await screen.findByTestId('album-more'));
    fireEvent.click(screen.getByTestId('album-more-yes'));
    expect([Boolean(screen.getByTestId('adult-gate')), screen.queryByTestId('album-more-card'), session.getState().user?.tickets]).toEqual([true, null, 2]);
  });
  it('断られたら、札のまま、裏側の文を出す（上限は変わらない）', async () => {
    const { backend } = setup(two(), [], { fake: { tickets: 2 } });
    fireEvent.click(await screen.findByTestId('album-more'));
    vi.spyOn(backend, 'addAlbumRoom').mockRejectedValue(new BackendError('refused', 'いまは ふやせません'));
    fireEvent.click(screen.getByTestId('album-more-yes'));
    await waitFor(() => expect(screen.getByTestId('album-more-error').textContent).toBe('いまは ふやせません'));
    expect(screen.getByTestId('album-total').textContent).toBe('2 / 20 まい');
  });
  it('ふやせないサーバー（古い版）では、「＋5」を出さない（上限は 20 のまま）', async () => {
    setup(two(), [], { fake: { noAlbumMore: true } });
    await waitFor(() => expect(screen.getByTestId('album-total').textContent).toBe('2 / 20 まい'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('album-more')).toBeNull();
  });
});

describe('アルバム: まとめて消す（v0.69.0）', () => {
  const group = (id: string, order: number): MyItem => ({ ...myItem(id, 'girl', POSE_CATEGORY, order), item: { ...myItem(id, 'girl', POSE_CATEGORY, order).item, image: { ...myItem(id, 'girl', POSE_CATEGORY, order).item.image, file: GROUP_FILE } }, files: { [GROUP_FILE]: blob('g'), thumb: blob('t') } });
  const ids = () => screen.queryAllByTestId('album-item').map((el) => el.getAttribute('data-item'));
  it('えらんで けす: 押した写真に ✓（もう一度で外れる）。集合写真も選べる。大きい画面は開かない。けす → たずねる → サーバーと端末から消えて、選ぶのを終える', async () => {
    const { backend, library, onLibraryChanged } = setup([...three(), group('my:g', 4)]);
    const gone = vi.spyOn(backend, 'deleteMyItem').mockResolvedValue(undefined);
    fireEvent.click(await screen.findByTestId('album-select'));
    expect([screen.queryByTestId('album-total'), screen.queryByTestId('album-group'), (screen.getByTestId('album-select-delete') as HTMLButtonElement).disabled]).toEqual([null, null, true]);
    const tile = (id: string) => screen.getAllByTestId('album-item').find((el) => el.getAttribute('data-item') === id)!;
    fireEvent.click(tile('my:g'));
    fireEvent.click(tile('my:a'));
    fireEvent.click(tile('my:b'));
    fireEvent.click(tile('my:b')); // 外す
    expect([screen.getAllByTestId('album-check').length, screen.getByTestId('album-select-count').textContent, screen.queryByTestId('album-big')]).toEqual([2, '🗑 2 まい', null]);
    fireEvent.click(screen.getByTestId('album-select-delete'));
    expect(screen.getByTestId('album-select-confirm').textContent).toContain('えらんだ 2 まいの しゃしんを けす？');
    expect(gone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('album-select-yes'));
    await waitFor(() => expect(ids()).toEqual(['my:c', 'my:b']));
    expect([gone.mock.calls.map((c) => c[0]).sort(), (await library.all()).map((i) => i.id).sort(), onLibraryChanged.mock.calls.length, screen.queryByTestId('album-select-bar')]).toEqual([['my:a', 'my:g'], ['my:b', 'my:c'], 1, null]);
    expect(screen.getByTestId('album-total').textContent).toBe('2 / 20 まい');
  });
  it('たずねられて やめる・帯の やめる: 何も消えない', async () => {
    const { backend } = setup(three());
    const gone = vi.spyOn(backend, 'deleteMyItem').mockResolvedValue(undefined);
    fireEvent.click(await screen.findByTestId('album-select'));
    fireEvent.click(screen.getAllByTestId('album-item')[0]);
    fireEvent.click(screen.getByTestId('album-select-delete'));
    fireEvent.click(screen.getByTestId('album-select-no'));
    expect([screen.queryByTestId('album-select-confirm'), screen.getAllByTestId('album-check').length]).toEqual([null, 1]);
    fireEvent.click(screen.getByTestId('album-select-cancel'));
    expect([screen.queryByTestId('album-select-bar'), screen.queryAllByTestId('album-check').length, ids().length, gone.mock.calls.length]).toEqual([null, 0, 3, 0]);
  });
  it('途中で消せなかったら、そこで止める: 消せた分は消え、残りは選んだまま、裏側の文を出す', async () => {
    const { backend } = setup(three());
    vi.spyOn(backend, 'deleteMyItem').mockImplementation(async (id) => {
      if (id === 'my:b') throw new BackendError('refused', 'いまは けせません');
    });
    fireEvent.click(await screen.findByTestId('album-select'));
    for (const el of screen.getAllByTestId('album-item')) fireEvent.click(el); // c・b・a の順
    fireEvent.click(screen.getByTestId('album-select-delete'));
    fireEvent.click(screen.getByTestId('album-select-yes'));
    await waitFor(() => expect(screen.getByTestId('album-select-error').textContent).toBe('いまは けせません'));
    expect([ids(), screen.getAllByTestId('album-check').length, screen.getByTestId('album-select-count').textContent, screen.queryByTestId('album-select-confirm')]).toEqual([['my:b', 'my:a'], 2, '🗑 2 まい', null]);
  });
  it('写真が 1 枚も無ければ、入り口を出さない', async () => {
    setup([]);
    await screen.findByTestId('album-empty');
    expect(screen.queryByTestId('album-select')).toBeNull();
  });
});

describe('アルバム: ズーム（v0.69.0）', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());
  const zoomOf = () => screen.getByTestId('album-big-image').getAttribute('data-zoom');
  const touch = (type: string, pointerId: number, clientX: number, clientY = 100) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
    Object.assign(event, { pointerId, pointerType: 'touch', isPrimary: pointerId === 1 });
    fireEvent(screen.getByTestId('album-big-image'), event);
  };
  const tap = (ms: number, x = 200) => {
    at(ms);
    touch('pointerdown', 1, x);
    touch('pointerup', 1, x);
  };
  const pane = () => screen.getByTestId('album-track').querySelector('.album-pane:not(.prev):not(.next)') as HTMLElement;
  it('2 回続けて押すと 2.5 倍（押した所が中心）。もう一度で等倍。間があくと、ならない', async () => {
    setup(three());
    widen(); // 幅 400・高さ 300（中心 200, 150）
    await openFirst();
    expect(zoomOf()).toBe('1.00');
    tap(1000);
    tap(1500); // 0.3 秒より、あいている
    expect(zoomOf()).toBe('1.00');
    tap(1600);
    expect(zoomOf()).toBe('2.50');
    // (200, 100) = 中心から (0, -50)。その点が動かない: y = -50 - (-50) * 2.5 = 75
    expect(pane().style.transform).toBe('translate(0px, 75px) scale(2.5)');
    tap(3000);
    tap(3100);
    expect([zoomOf(), pane().style.transform]).toEqual(['1.00', '']);
  });
  it('拡大中は、なぞると絵の中を動く（次の絵へは進まない）。等倍にもどすと、また進める', async () => {
    setup(three());
    widen();
    await openFirst();
    tap(1000);
    tap(1100);
    swipe(300, 100, 200); // 等倍なら、次へ進む動き
    await settle();
    expect([shown(), zoomOf()]).toEqual(['my:c', '2.50']);
    expect(pane().style.transform).toBe('translate(-200px, 75px) scale(2.5)');
    tap(5000);
    tap(5100);
    expect(zoomOf()).toBe('1.00');
    swipe(300, 100, 200);
    await waitFor(() => expect(shown()).toBe('my:b'), { timeout: 2000 });
  });
  it('2 本指でつまむ: 指の間が 2 倍に開くと 2 倍。4 倍より大きくは、ならない。次の絵へは進まない。ほぼ等倍まで閉じると、等倍', async () => {
    setup(three());
    widen();
    await openFirst();
    at(1000);
    touch('pointerdown', 1, 150, 150);
    touch('pointerdown', 2, 250, 150);
    touch('pointermove', 1, 100, 150);
    touch('pointermove', 2, 300, 150);
    expect([zoomOf(), pane().style.transform]).toEqual(['2.00', 'translate(0px, 0px) scale(2)']);
    touch('pointermove', 1, 0, 150);
    touch('pointermove', 2, 900, 150);
    expect(zoomOf()).toBe('4.00');
    touch('pointerup', 1, 0, 150);
    touch('pointerup', 2, 900, 150);
    expect([zoomOf(), shown()]).toEqual(['4.00', 'my:c']);
    at(5000);
    touch('pointerdown', 1, 0, 150);
    touch('pointerdown', 2, 400, 150);
    touch('pointermove', 2, 101, 150); // 4 倍 × 101/400 = 1.01
    touch('pointerup', 2, 101, 150);
    touch('pointerup', 1, 0, 150);
    expect(zoomOf()).toBe('1.00');
  });
  it('ホイールで拡大・縮小', async () => {
    setup(three());
    widen();
    await openFirst();
    fireEvent.wheel(screen.getByTestId('album-big-image'), { deltaY: -500, clientX: 200, clientY: 150 });
    expect(Number(zoomOf())).toBeCloseTo(Math.E, 1);
    fireEvent.wheel(screen.getByTestId('album-big-image'), { deltaY: 5000, clientX: 200, clientY: 150 });
    expect(zoomOf()).toBe('1.00');
  });
  it('次の絵へ（ボタン）・もどる で、等倍にもどる', async () => {
    setup(three());
    widen();
    await openFirst();
    tap(1000);
    tap(1100);
    expect(zoomOf()).toBe('2.50');
    fireEvent.click(screen.getByTestId('album-next'));
    await waitFor(() => expect(shown()).toBe('my:b'), { timeout: 2000 });
    expect(zoomOf()).toBe('1.00');
    tap(9000);
    tap(9100);
    expect(zoomOf()).toBe('2.50');
    fireEvent.click(screen.getByTestId('album-back'));
    await openFirst();
    expect(zoomOf()).toBe('1.00');
  });
});

describe('toPng', () => {
  it('PNG は、そのまま返す（キャンバスを使わない）', async () => {
    const png = new Blob(['p'], { type: 'image/png' });
    const real = await vi.importActual<typeof import('../services/savePicture')>('../services/savePicture');
    expect(await real.toPng(png)).toBe(png);
  });
});
