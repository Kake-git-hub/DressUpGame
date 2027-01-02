/**
 * クローゼットの、服 1 点の画面のテスト（サーバーを先に変え、通ったら端末の控えを変える）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClosetItem } from '../closet/ClosetItem';
import { BackendError } from '../cloud/backend';
import type { MyItem, MyItemInfo, StudioBackend } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { DollData } from '../types';

const item = (id: string, order: number): MyItem => ({
  id,
  dollId: 'd',
  item: { id, name: `ふく ${id}`, category: 'top', image: { file: 'image', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 10, h: 10 } }, thumb: 'thumb' },
  files: {},
  createdAt: order,
  hue: 0,
  order,
  updatedAt: order,
  notes: [],
});
const infoOf = (source: MyItem, change: Partial<MyItemInfo> = {}): MyItemInfo => {
  const { files: _files, owner: _owner, ...info } = source;
  void _files;
  void _owner;
  return { ...info, ...change };
};

let puts: MyItem[];
let removed: string[];
let library: Library;
beforeEach(() => {
  puts = [];
  removed = [];
  library = { all: async () => [], put: async (i) => void puts.push(i), remove: async (id) => void removed.push(id) };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(backend: Partial<StudioBackend>, options: { online?: boolean } = {}) {
  const a = item('a', 2);
  const handlers = { onChanged: vi.fn(async () => undefined), onGone: vi.fn(), onClose: vi.fn() };
  render(<ClosetItem item={a} doll={null} online={options.online ?? true} backend={{ canReportPicture: async () => false, ...backend } as StudioBackend} library={library} {...handlers} />);
  fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
  return { a, handlers };
}

describe('クローゼットの、服 1 点の画面', () => {
  it('「そのほか」（v0.85.0）: はじめは畳んである（いろ・けす は出ない。なまえ は出る）。押すと出て、もう一度押すと畳む', () => {
    const a = item('a', 2);
    render(<ClosetItem item={a} doll={null} online backend={{ canReportPicture: async () => false } as unknown as StudioBackend} library={library} onChanged={async () => undefined} onGone={() => undefined} onClose={() => undefined} />);
    const more = screen.getByTestId('closet-more');
    expect([more.getAttribute('aria-expanded'), screen.queryByTestId('closet-hue'), screen.queryByTestId('closet-delete'), Boolean(screen.queryByTestId('closet-name'))]).toEqual(['false', null, null, true]);
    fireEvent.click(more);
    expect([more.getAttribute('aria-expanded'), Boolean(screen.queryByTestId('closet-hue')), Boolean(screen.queryByTestId('closet-delete'))]).toEqual(['true', true, true]);
    fireEvent.click(more);
    expect([more.getAttribute('aria-expanded'), screen.queryByTestId('closet-delete')]).toEqual(['false', null]);
  });
  it('検品で気づいたこと（notes）は、出さない（作者の報告、Issue 7。子どもも見る画面なので）', () => {
    const a = { ...item('a', 2), notes: ['そでの形が、少しくずれています'] };
    render(<ClosetItem item={a} doll={null} online backend={{ canReportPicture: async () => false } as unknown as StudioBackend} library={library} onChanged={async () => undefined} onGone={() => undefined} onClose={() => undefined} />);
    fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
    expect(screen.queryByText(/そでの形/)).toBeNull();
    expect(screen.queryByTestId('closet-item-notes')).toBeNull();
  });

  describe('ドール（べつのドールへ移す）', () => {
    const dollOf = (id: string, name: string): DollData => ({ id, name, bodyImageUrl: `${id}.webp`, canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1, h: 1 } }) as DollData;
    const here = dollOf('d', 'おんなのこ');
    const targets = [dollOf('boy', 'おとこのこ')];
    const show = (backend: Partial<StudioBackend>, options: { ready?: boolean | null; moveTo?: DollData[]; online?: boolean } = {}) => {
      const a = item('a', 2);
      const handlers = { onChanged: vi.fn(async () => undefined), onGone: vi.fn(), onClose: vi.fn(), onMoved: vi.fn() };
      render(<ClosetItem item={a} doll={here} online={options.online ?? true} backend={{ canReportPicture: async () => false, ...backend } as StudioBackend} library={library} moveTo={options.moveTo ?? targets} moveReady={options.ready === undefined ? true : options.ready} {...handlers} />);
      fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
      return handlers;
    };
    it('選ぶと、サーバーを変えてから、絵ごと取り直して、控えに書き、移した先を知らせる', async () => {
      const moved: MyItem = { ...item('a', 9), dollId: 'boy' };
      const updateMyItem = vi.fn(async () => infoOf(moved));
      const fetchMyItem = vi.fn(async () => moved);
      const handlers = show({ updateMyItem, fetchMyItem });
      const select = screen.getByTestId('closet-doll-move') as HTMLSelectElement;
      expect(select.value).toBe('d');
      expect([...select.options].map((o) => o.label)).toEqual(['おんなのこ', 'おとこのこ']);
      fireEvent.change(select, { target: { value: 'boy' } });
      await waitFor(() => expect(handlers.onMoved).toHaveBeenCalledWith('boy'));
      expect(updateMyItem).toHaveBeenCalledWith('a', { dollId: 'boy' });
      expect(fetchMyItem).toHaveBeenCalledWith('a');
      expect(puts).toEqual([moved]);
      expect(handlers.onChanged).toHaveBeenCalled();
    });
    it('サーバーが古い・まだ確かめていない・移せる先が無い・つながっていない、なら欄を出さない', () => {
      for (const options of [{ ready: false }, { ready: null }, { moveTo: [] }, { online: false }]) {
        show({}, options);
        expect(screen.queryByTestId('closet-doll-move')).toBeNull();
        cleanup();
      }
    });
    it('断られたら、控えは変えずに、理由を出す（移した、とは知らせない）', async () => {
      const handlers = show({ updateMyItem: async () => Promise.reject(new BackendError('unknown', 'だめでした')) });
      fireEvent.change(screen.getByTestId('closet-doll-move'), { target: { value: 'boy' } });
      await waitFor(() => expect(screen.getByTestId('closet-error').textContent).toContain('だめでした'));
      expect(puts).toEqual([]);
      expect(handlers.onMoved).not.toHaveBeenCalled();
    });
  });

  describe('しゅるい（カテゴリ）', () => {
    const categories = [
      { id: 'top', label: 'トップス', layer: 4, menuOrder: 1, overlap: false, movable: false },
      { id: 'face', label: 'かお', layer: 10, menuOrder: 2, overlap: false, movable: false },
    ];
    const show = (backend: Partial<StudioBackend>, ready: boolean | null = true) => {
      const a = item('a', 2);
      const handlers = { onChanged: vi.fn(async () => undefined), onGone: vi.fn(), onClose: vi.fn() };
      render(<ClosetItem item={a} doll={null} online backend={{ canReportPicture: async () => false, ...backend } as StudioBackend} library={library} categories={categories} categoryReady={ready} {...handlers} />);
      fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
      return handlers;
    };
    it('選ぶと、サーバーを変えてから、絵ごと取り直して、控えに書く。入れ替えの付け外しは、画面に出ない', async () => {
      const moved: MyItem = { ...item('a', 9), item: { ...item('a', 9).item, category: 'face', hide: { file: 'hide', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 5, h: 5 } } }, files: { hide: new Blob(['h']) } };
      const updateMyItem = vi.fn(async () => infoOf(moved));
      const fetchMyItem = vi.fn(async () => moved);
      const handlers = show({ updateMyItem, fetchMyItem });
      expect((screen.getByTestId('closet-category') as HTMLSelectElement).value).toBe('top');
      expect(screen.queryByText(/いれかえ|入れ替え/)).toBeNull();
      fireEvent.change(screen.getByTestId('closet-category'), { target: { value: 'face' } });
      await waitFor(() => expect(handlers.onChanged).toHaveBeenCalled());
      expect(updateMyItem).toHaveBeenCalledWith('a', { category: 'face' });
      expect(fetchMyItem).toHaveBeenCalledWith('a');
      expect(puts).toEqual([moved]);
    });
    it('サーバーが古い・まだ確かめていない・背景なら、欄を出さない', () => {
      show({}, false);
      expect(screen.queryByTestId('closet-category')).toBeNull();
      cleanup();
      show({}, null);
      expect(screen.queryByTestId('closet-category')).toBeNull();
      cleanup();
      const bg = { ...item('a', 2), item: { ...item('a', 2).item, category: '__background' } };
      render(<ClosetItem item={bg} doll={null} online backend={{ canReportPicture: async () => false } as unknown as StudioBackend} library={library} categories={categories} categoryReady onChanged={async () => undefined} onGone={() => undefined} onClose={() => undefined} />);
      fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
      expect(screen.queryByTestId('closet-category')).toBeNull();
    });
    it('断られたら、控えは変えずに、理由を出す', async () => {
      show({ updateMyItem: async () => Promise.reject(new BackendError('unknown', 'だめでした')) });
      fireEvent.change(screen.getByTestId('closet-category'), { target: { value: 'face' } });
      await waitFor(() => expect(screen.getByTestId('closet-error').textContent).toContain('だめでした'));
      expect(puts).toEqual([]);
    });
  });

  it('名前: サーバーが通したら、端末の控えも変える（サーバーが整えた名前で）', async () => {
    const updateMyItem = vi.fn(async (_id: string, change: { name?: string }) => infoOf(item('a', 2), { item: { ...item('a', 2).item, name: `${change.name}!` }, updatedAt: 9 }));
    const { handlers } = open({ updateMyItem });
    fireEvent.change(screen.getByTestId('closet-name'), { target: { value: '  あたらしい  ' } });
    fireEvent.blur(screen.getByTestId('closet-name'));
    await waitFor(() => expect(handlers.onChanged).toHaveBeenCalledTimes(1));
    expect(updateMyItem).toHaveBeenCalledWith('a', { name: 'あたらしい' });
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ id: 'a', updatedAt: 9, item: { name: 'あたらしい!' } });
    expect((screen.getByTestId('closet-name') as HTMLInputElement).value).toBe('あたらしい!');
  });

  it('名前が空・同じなら、サーバーを呼ばずに、もとの名前に戻す', async () => {
    const updateMyItem = vi.fn();
    open({ updateMyItem });
    fireEvent.change(screen.getByTestId('closet-name'), { target: { value: '   ' } });
    fireEvent.blur(screen.getByTestId('closet-name'));
    expect((screen.getByTestId('closet-name') as HTMLInputElement).value).toBe('ふく a');
    expect(updateMyItem).not.toHaveBeenCalled();
  });

  it('サーバーが通さなかったら（つながらない、など）、端末の控えは変えずに、理由を出す', async () => {
    const { handlers } = open({ updateMyItem: async () => Promise.reject(new BackendError('offline', 'インターネットに つながっていないよ')) });
    fireEvent.change(screen.getByTestId('closet-name'), { target: { value: 'べつのなまえ' } });
    fireEvent.blur(screen.getByTestId('closet-name'));
    await waitFor(() => expect(screen.getByTestId('closet-error').textContent).toBe('インターネットに つながっていないよ'));
    expect(puts).toEqual([]);
    expect(handlers.onChanged).not.toHaveBeenCalled();
    expect(handlers.onGone).not.toHaveBeenCalled();
  });

  it('服が、もう無かった（ほかの端末で消された）ら、知らせて、閉じる（控えは変えない）', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    const { handlers } = open({ updateMyItem: async () => Promise.reject(new BackendError('refused', 'この服は見つかりません')) });
    fireEvent.change(screen.getByTestId('closet-name'), { target: { value: 'べつのなまえ' } });
    fireEvent.blur(screen.getByTestId('closet-name'));
    await waitFor(() => expect(handlers.onGone).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('もう ないよ'));
    expect(puts).toEqual([]);
  });

  it('くばる・こうかん: 渡されたときだけ、上のまんなかに出る。「ならび」のボタンは無い（一覧でドラッグ）', () => {
    const a = item('a', 2);
    const onShare = vi.fn();
    const onTrade = vi.fn();
    const base = { item: a, doll: null, online: true, backend: { canReportPicture: async () => false } as unknown as StudioBackend, library, onChanged: async () => undefined, onGone: () => undefined, onClose: () => undefined };
    const first = render(<ClosetItem {...base} />);
    fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
    expect(screen.queryByTestId('closet-share')).toBeNull();
    expect(screen.queryByTestId('closet-trade')).toBeNull();
    expect(screen.queryByTestId('closet-move-back')).toBeNull();
    first.unmount();
    render(<ClosetItem {...base} onShare={onShare} onTrade={onTrade} />);
    fireEvent.click(screen.getAllByTestId('closet-more').at(-1)!); // 「そのほか」を開いておく（v0.85.0）
    fireEvent.click(screen.getByTestId('closet-share'));
    fireEvent.click(screen.getByTestId('closet-trade'));
    expect([onShare.mock.calls.length, onTrade.mock.calls.length]).toEqual([1, 1]);
    expect(screen.getByTestId('closet-share').closest('.closet-sheet-top')).not.toBeNull();
  });

  it('けす: やめる、では何もしない。けす、でサーバーと控えから消して、閉じる', async () => {
    const deleteMyItem = vi.fn(async () => undefined);
    const { handlers } = open({ deleteMyItem });
    fireEvent.click(screen.getByTestId('closet-delete'));
    fireEvent.click(screen.getByTestId('closet-delete-no'));
    expect(deleteMyItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('closet-delete'));
    fireEvent.click(screen.getByTestId('closet-delete-yes'));
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalledTimes(1));
    expect(deleteMyItem).toHaveBeenCalledWith('a');
    expect(removed).toEqual(['a']);
  });

  it('つながっていないときは、直す・消すを押せない', () => {
    open({}, { online: false });
    expect(screen.getByTestId('closet-offline-note').textContent).toContain('いまは なおせないよ');
    for (const id of ['closet-name', 'closet-delete']) expect((screen.getByTestId(id) as HTMLButtonElement).disabled, id).toBe(true);
    // 色をためすのは、その場で見るだけなので、つながっていなくても動かせる（v0.83.0）
    expect((screen.getByTestId('closet-hue') as HTMLInputElement).disabled).toBe(false);
  });

  it('色をためす（v0.83.0）: 動かすと、その場の絵の色だけ変わる。保存しない（サーバーも、端末の控えも、変えない）。閉じても、保存しない', async () => {
    vi.useFakeTimers();
    try {
      const updateMyItem = vi.fn(async (_id: string, change: { hue?: number }) => infoOf(item('a', 2), { hue: change.hue ?? 0, updatedAt: 9 }));
      const { handlers } = open({ updateMyItem });
      const slider = screen.getByTestId('closet-hue') as HTMLInputElement;
      const reset = screen.getByTestId('closet-hue-reset') as HTMLButtonElement;
      expect(reset.disabled).toBe(true);
      fireEvent.change(slider, { target: { value: '50' } });
      expect(slider.value).toBe('50');
      expect(reset.disabled).toBe(false);
      await vi.advanceTimersByTimeAsync(2000);
      fireEvent.click(reset);
      expect(slider.value).toBe('0');
      fireEvent.change(slider, { target: { value: '-40' } });
      cleanup(); // 「できた」を押して、画面が閉じた
      await vi.advanceTimersByTimeAsync(2000);
      expect(updateMyItem).not.toHaveBeenCalled();
      expect(puts).toEqual([]);
      expect(handlers.onChanged).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
