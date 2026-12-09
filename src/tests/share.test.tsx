/**
 * くばる・もらう の画面のテスト（にせの裏側を差し込む）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from '../cloud/backend';
import type { MyItem, ShareView, StudioBackend, TradeItem } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { ShareGive } from '../share/ShareGive';
import { ShareTake } from '../share/ShareTake';

const mine: MyItem = {
  id: 'my:a',
  dollId: 'd',
  item: { id: 'my:a', name: 'うみのシャツ', category: 'top', image: { file: 'image', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 10, h: 10 } }, thumb: 'thumb' },
  files: { thumb: new Blob(['x'], { type: 'image/png' }) },
  createdAt: 1,
  hue: 0,
  order: 1,
  updatedAt: 1,
  notes: [],
};
const gift: TradeItem = { id: 'my:z', dollId: 'd', name: 'ほしのスカート', categoryId: 'top', hue: 0, thumb: new Blob(['x']) };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('くばる', () => {
  const give = (backend: Partial<StudioBackend>) => render(<ShareGive item={mine} backend={backend as StudioBackend} onClose={() => undefined} />);

  it('リンクを作って、QR と、のこりの人数を出す。「おくる」は、端末の共有メニューに、リンクを渡す', async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, share });
    const shareOpen = vi.fn(async () => ({ status: 'ok' as const, code: 'abc123', left: 7 }));
    give({ shareOpen });
    expect((await screen.findByTestId('share-left')).textContent).toContain('7');
    expect(screen.getByTestId('share-qr').querySelector('svg')).not.toBeNull();
    expect(shareOpen).toHaveBeenCalledWith('my:a');
    fireEvent.click(screen.getByTestId('share-send'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const sent = (share.mock.calls[0] as unknown as [{ url: string; text: string }])[0];
    expect(sent.url).toMatch(/\?gift=abc123&openExternalBrowser=1$/);
    expect(sent.text).toContain('うみのシャツ');
  });
  it('共有メニューが無い端末では、リンクをコピーする', async () => {
    const writeText = vi.fn(async (text: string) => void text);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    give({ shareOpen: async () => ({ status: 'ok', code: 'abc123', left: 10 }) });
    fireEvent.click(await screen.findByTestId('share-send'));
    expect((await screen.findByTestId('share-note')).textContent).toContain('コピーしたよ');
    expect(writeText.mock.calls[0][0]).toMatch(/\?gift=abc123&openExternalBrowser=1$/);
  });
  it('くばれない・上限・古いサーバーは、その文を出す（QR は出さない）', async () => {
    const first = give({ shareOpen: async () => ({ status: 'limit' }) });
    expect((await screen.findByTestId('share-message')).textContent).toContain('きょうは もう くばれない');
    expect(screen.queryByTestId('share-qr')).toBeNull();
    first.unmount();
    give({ shareOpen: async () => Promise.reject(new BackendError('old-server', 'x')) });
    expect((await screen.findByTestId('share-message')).textContent).toContain('サーバーが ふるい');
  });
});

describe('もらう', () => {
  function take(backend: Partial<StudioBackend>) {
    const full = { canShare: async () => true, ...backend } as StudioBackend;
    const session = { backend: full, connect: vi.fn(async () => undefined), refresh: vi.fn(async () => undefined), markNew: vi.fn() } as unknown as CloudSession;
    const handlers = { onClose: vi.fn(), onLibraryChanged: vi.fn(async () => undefined), onOpenCloset: vi.fn() };
    render(<ShareTake code="abc123" session={session} categoriesByDoll={{}} {...handlers} />);
    return { session, handlers };
  }
  const ok: ShareView = { status: 'ok', item: gift };

  it('「〇〇を もらう？」→ もらうと、NEW の印を付けて、一覧を取り直す。「クローゼットで みる」', async () => {
    const shareTake = vi.fn(async () => ({ status: 'ok' as const, itemId: 'my:gift-1' }));
    const { session, handlers } = take({ shareView: async () => ok, shareTake });
    expect((await screen.findByTestId('share-take-ask')).textContent).toBe('ほしのスカートを もらう？');
    expect(session.connect).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('share-take-yes'));
    await screen.findByTestId('share-take-done');
    expect(shareTake).toHaveBeenCalledWith('abc123');
    expect(session.markNew).toHaveBeenCalledWith('my:gift-1');
    expect(session.refresh).toHaveBeenCalledTimes(1);
    expect(handlers.onLibraryChanged).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('share-take-closet'));
    expect(handlers.onOpenCloset).toHaveBeenCalledTimes(1);
  });
  it('もらえないリンクは、その文だけ（「もらう」は出さない）', async () => {
    for (const [status, text] of [['self', 'じぶんの リンク'], ['taken', 'もう もらった'], ['full', 'くばりおわった'], ['gone', 'もう もらえない'], ['unknown', 'よめない リンク']] as const) {
      take({ shareView: async () => ({ status }) });
      expect((await screen.findByTestId('share-take-message')).textContent).toContain(text);
      expect(screen.queryByTestId('share-take-yes')).toBeNull();
      cleanup();
    }
  });
  it('押したあとで、いっぱいになっていた・上限だった: 服は増やさず、その文を出す', async () => {
    const { session } = take({ shareView: async () => ok, shareTake: async () => ({ status: 'full' }) });
    fireEvent.click(await screen.findByTestId('share-take-yes'));
    expect((await screen.findByTestId('share-take-message')).textContent).toContain('くばりおわった');
    expect(session.markNew).not.toHaveBeenCalled();
    cleanup();
    take({ shareView: async () => ok, shareTake: async () => ({ status: 'limit' }) });
    fireEvent.click(await screen.findByTestId('share-take-yes'));
    expect((await screen.findByTestId('share-take-message')).textContent).toContain('きょうは もう もらえない');
    expect(screen.getByTestId('share-take-yes')).toBeTruthy(); // あした、もう一度
  });
  it('つながらない・古いサーバー: その文と、もういちど', async () => {
    let fail = true;
    take({ shareView: async () => (fail ? Promise.reject(new BackendError('offline', 'x')) : ok) });
    expect((await screen.findByTestId('share-take-message')).textContent).toContain('つながっていない');
    fail = false;
    fireEvent.click(screen.getByTestId('share-take-retry'));
    await screen.findByTestId('share-take-ask');
    cleanup();
    take({ canShare: async () => false });
    expect((await screen.findByTestId('share-take-message')).textContent).toContain('サーバーが ふるい');
  });
  it('ログインしていない人には、ログインのボタン（onLogin があるときだけ）', async () => {
    take({ shareView: async () => ok });
    await screen.findByTestId('share-take-ask');
    expect(screen.queryByTestId('share-take-guest')).toBeNull();
    cleanup();
    const onLogin = vi.fn();
    const full = { canShare: async () => true, shareView: async () => ok } as unknown as StudioBackend;
    const session = { backend: full, connect: vi.fn(async () => undefined) } as unknown as CloudSession;
    render(<ShareTake code="abc123" session={session} categoriesByDoll={{}} onClose={vi.fn()} onLibraryChanged={vi.fn()} onLogin={onLogin} />);
    fireEvent.click(await screen.findByTestId('share-take-login'));
    expect(onLogin).toHaveBeenCalled();
  });
});
