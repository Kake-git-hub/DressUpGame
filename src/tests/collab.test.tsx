/**
 * コラボ（v0.80.0）の画面: アルバムの入り口と選ぶ帯・さそう画面（A）、リンクを開いた窓（B）。裏側は偽物
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Album } from '../album/Album';
import { BackendError, POSE_CATEGORY } from '../cloud/backend';
import type { MyItem } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import type { Library } from '../cloud/library';
import { createSession } from '../cloud/session';
import { COLLAB_FILE, GROUP_FILE } from '../cloud/wire';
import { CollabInvite } from '../collab/CollabInvite';
import { CollabJoin } from '../collab/CollabJoin';
import { invitedCode, rememberInvited } from '../collab/collabLink';
import { COLLAB_JOIN_TEXT, COLLAB_ORDER_TEXT } from '../collab/collabText';

const blob = (text: string) => new Blob([text], { type: 'image/webp' });
const photo = (id: string, order = 1, file = 'image'): MyItem => ({
  id,
  dollId: 'girl',
  item: { id, name: `なまえ ${id}`, category: POSE_CATEGORY, image: { file, canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1024, h: 1024 } }, thumb: 'thumb' },
  files: { [file]: blob(`image-${id}`), thumb: blob(`thumb-${id}`) },
  createdAt: order,
  hue: 0,
  order,
  updatedAt: order,
  notes: [],
});
const three = () => [photo('my:p1', 1), photo('my:p2', 2), photo('my:p3', 3)];

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function world(items: MyItem[], fake: Parameters<typeof createFakeBackend>[0] = {}) {
  // 持ち主の無い写真は、いまの利用者の写真（サーバーと合わせたあとの控えと同じ）。持ち主のある写真は、そのまま
  const library: Library = { all: async () => items.map((i) => (i.owner ? i : { ...i, owner: session.getState().user?.userCode })), put: async () => undefined, remove: async () => undefined };
  const backend = createFakeBackend({ image: async () => blob('x'), delayMs: 0, planMs: 0, tickets: 2, ...fake });
  const session = createSession({ backend, library, onLibraryChanged: () => undefined });
  return { library, backend, session };
}
function album(items: MyItem[], fake: Parameters<typeof createFakeBackend>[0] = {}, onSeen?: () => void) {
  const w = world(items, fake);
  const view = render(<Album session={w.session} library={w.library} onClose={() => undefined} onLibraryChanged={() => undefined} canShare={false} onSeen={onSeen} />);
  return { ...w, ...view };
}
// アルバムの「コラボ」→ 札の「さそう」
const invite = async () => {
  fireEvent.click(await screen.findByTestId('album-collab'));
  fireEvent.click(await screen.findByTestId('album-collab-invite'));
};
const tile = (id: string) => screen.getAllByTestId('album-item').find((t) => t.getAttribute('data-item') === id)!;

describe('コラボ: アルバムの入り口と、えらぶ帯（さそう側）', () => {
  it('ボタンは、写真が無くても出る（札の「さそう」は、選べる写真が 1 枚あるときだけ押せる）。古いサーバーでは出ない。コラボの写真には 🤝 の印', async () => {
    const first = album([photo('my:g', 1, GROUP_FILE), photo('my:c', 2, COLLAB_FILE)]);
    await screen.findAllByTestId('album-item');
    fireEvent.click(await screen.findByTestId('album-collab'));
    expect([screen.getByTestId('album-collab-invite').hasAttribute('disabled'), screen.getByTestId('album-collab-enter').hasAttribute('disabled'), screen.getByTestId('album-collab-empty').textContent]).toEqual([true, false, 'さそうには、さきに しゃしんを とってね']);
    fireEvent.click(screen.getByTestId('album-collab-menu-close'));
    expect([screen.queryByTestId('album-collab-menu'), screen.getAllByTestId('album-collab-mark').length, tile('my:c').querySelector('[data-testid="album-collab-mark"]') !== null]).toEqual([null, 1, true]);
    first.unmount();
    const old = album(three(), { noCollab: true });
    await screen.findAllByTestId('album-item');
    await act(async () => undefined);
    expect(screen.queryByTestId('album-collab')).toBeNull();
    old.unmount();
    album([photo('my:p1')]);
    expect((await screen.findByTestId('album-collab')).textContent).toContain('コラボ');
  });

  it('選ぶ: 1〜2 枚。3 枚めは選べない。コラボ・集合写真は選べない。1 枚から「コードを つくる」。やめる で元にもどる', async () => {
    album([...three(), photo('my:c', 9, COLLAB_FILE)]);
    await invite();
    await screen.findByTestId('album-collab-bar');
    expect([screen.getByTestId('album-collab-count').textContent, tile('my:c').hasAttribute('disabled'), screen.getByTestId('album-collab-make').hasAttribute('disabled')]).toEqual(['🤝 0 / 2', true, true]);
    fireEvent.click(tile('my:p1'));
    await waitFor(() => expect(screen.getByTestId('album-collab-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(tile('my:p3'));
    expect([screen.getByTestId('album-collab-count').textContent, tile('my:p2').hasAttribute('disabled'), tile('my:p3').getAttribute('aria-pressed')]).toEqual(['🤝 2 / 2', true, 'true']);
    fireEvent.click(screen.getByTestId('album-collab-cancel'));
    expect([screen.queryByTestId('album-collab-bar'), screen.getByTestId('album').getAttribute('data-picking')]).toEqual([null, null]);
  });

  it('つくる: 札に「あいてが えらんだら 1 まい」。選んだ順の ID とポーズで collabOpen（チケットは減らない）→ さそう画面に コード', async () => {
    const { backend, session } = album(three());
    const open = vi.spyOn(backend, 'collabOpen').mockResolvedValue({ status: 'ok', code: 'CODE1234', short: '0420' });
    await invite();
    await screen.findByTestId('album-collab-bar');
    fireEvent.click(tile('my:p2'));
    fireEvent.click(tile('my:p1'));
    await waitFor(() => expect(screen.getByTestId('album-collab-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('album-collab-make'));
    expect(screen.getByTestId('album-collab-note').textContent).toBe('あいてが しゃしんを えらんだら、🎫 1 まい つかうよ');
    fireEvent.click(screen.getAllByTestId('album-collab-pose').find((b) => b.dataset.pose === 'custom')!);
    expect(screen.getByTestId('album-collab-style-make').hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByTestId('album-collab-pose-text'), { target: { value: 'うみで ジャンプ' } });
    fireEvent.click(screen.getByTestId('album-collab-style-make'));
    fireEvent.click(screen.getByTestId('album-collab-style-make'));
    await screen.findByTestId('collab-invite');
    expect(open.mock.calls).toEqual([[{ itemIds: ['my:p2', 'my:p1'], pose: 'custom', poseText: 'うみで ジャンプ' }]]);
    expect([screen.getByTestId('collab-code').textContent, screen.queryByTestId('collab-qr'), screen.queryByTestId('album-collab-bar'), session.getState().user?.tickets]).toEqual(['0420', null, null, 2]);
    expect(screen.getByTestId('collab-invite').querySelectorAll('.collab-photo').length).toBe(2);
  });

  it('あいてに みせるもの（v0.106.0・v0.107.0）: はじめは「ぜんぶ」（印を送らない）。「しゃしんだけ」= secret、「おだいだけ」= hidePhotos。古いサーバーでは、できる分だけ', async () => {
    const start = async () => {
      await invite();
      await screen.findByTestId('album-collab-bar');
      fireEvent.click(tile('my:p1'));
      await waitFor(() => expect(screen.getByTestId('album-collab-make').hasAttribute('disabled')).toBe(false));
      fireEvent.click(screen.getByTestId('album-collab-make'));
    };
    const shows = () => screen.queryAllByTestId('album-collab-show');
    const first = album(three());
    const open = vi.spyOn(first.backend, 'collabOpen').mockResolvedValue({ status: 'limit' });
    await start();
    expect(shows().map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['👀 ぜんぶ', 'true'], ['📝 おだいだけ', 'false'], ['📷 しゃしんだけ', 'false']]);
    for (const [index, count] of [[0, 1], [1, 2], [2, 3]]) {
      if (index > 0) fireEvent.click(screen.getByTestId('album-collab-make'));
      fireEvent.click(shows()[index]);
      expect(shows().map((b) => b.getAttribute('aria-pressed') === 'true')).toEqual([0, 1, 2].map((n) => n === index));
      fireEvent.click(screen.getByTestId('album-collab-style-make'));
      await waitFor(() => expect(open.mock.calls.length).toBe(count));
      await waitFor(() => expect(screen.queryByTestId('album-collab-style-make')).toBeNull());
      await waitFor(() => expect(screen.getByTestId('album-collab-make').hasAttribute('disabled')).toBe(false));
    }
    expect(open.mock.calls.map(([input]) => [input.secret, input.hidePhotos])).toEqual([[undefined, undefined], [undefined, true], [true, undefined]]);
    first.unmount();
    for (const [option, ids] of [[{ noCollabHide: true }, ['all', 'photo']], [{ noCollabSecret: true }, []]] as const) {
      localStorage.clear();
      const old = album(three(), option);
      await start();
      expect([shows().map((b) => b.dataset.show), !!screen.getByTestId('album-collab-note')]).toEqual([ids, true]);
      old.unmount();
    }
  });

  it('断られたら、帯に理由を出して、選んだまま', async () => {
    const { backend } = album(three());
    const open = vi.spyOn(backend, 'collabOpen');
    await invite();
    await screen.findByTestId('album-collab-bar');
    fireEvent.click(tile('my:p1'));
    await waitFor(() => expect(screen.getByTestId('album-collab-make').hasAttribute('disabled')).toBe(false));
    const answers: [() => void, string][] = [
      [() => open.mockResolvedValueOnce({ status: 'limit' }), COLLAB_ORDER_TEXT.limit],
      [() => open.mockResolvedValueOnce({ status: 'busy' }), 'いまは こんでいるよ。あとで ためしてね'],
      [() => open.mockResolvedValueOnce({ status: 'no-tickets' }), COLLAB_ORDER_TEXT['no-tickets']],
      [() => open.mockResolvedValueOnce({ status: 'pick' }), COLLAB_ORDER_TEXT.pick],
      [() => open.mockRejectedValueOnce(new BackendError('offline', 'x')), COLLAB_ORDER_TEXT.offline],
    ];
    for (const [arrange, text] of answers) {
      arrange();
      fireEvent.click(screen.getByTestId('album-collab-make'));
      fireEvent.click(screen.getByTestId('album-collab-style-make'));
      await waitFor(() => expect(screen.getByTestId('album-collab-problem').textContent).toBe(text));
      expect([screen.queryByTestId('collab-invite'), tile('my:p1').getAttribute('aria-pressed')]).toEqual([null, 'true']);
    }
  });

  it('まだ使われていない自分のリンクがあれば、押すと、そのさそう画面。とりけす で collabCancel して閉じ、次は選ぶ画面', async () => {
    const { backend } = album(three());
    const mine = vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'open', code: 'CODE1234', short: '0420', itemIds: ['my:p3'] });
    const cancel = vi.spyOn(backend, 'collabCancel').mockResolvedValue(undefined);
    // まっている間は、「さそう」は押せない（v0.96.6）。出しているコラボの行から、さそう画面へ
    fireEvent.click(await screen.findByTestId('album-collab'));
    const row = await screen.findByTestId('album-collab-mine');
    expect([screen.getByTestId('album-collab-invite').hasAttribute('disabled'), screen.getByTestId('album-collab-waiting').textContent]).toEqual([true, 'まっている あいだは、あたらしく さそえないよ']);
    fireEvent.click(screen.getByTestId('album-collab-invite'));
    expect([screen.queryByTestId('collab-invite'), screen.queryByTestId('album-collab-bar')]).toEqual([null, null]);
    fireEvent.click(row);
    await screen.findByTestId('collab-invite');
    expect([screen.queryByTestId('album-collab-bar'), screen.getByTestId('collab-invite').querySelectorAll('.collab-photo').length, screen.getByTestId('collab-code').textContent]).toEqual([null, 1, '0420']);
    mine.mockResolvedValue(null);
    fireEvent.click(screen.getByTestId('collab-revoke'));
    await waitFor(() => expect(screen.queryByTestId('collab-invite')).toBeNull());
    expect(cancel.mock.calls).toEqual([['CODE1234']]);
    await invite();
    await screen.findByTestId('album-collab-bar');
  });

  it('札に「いま だしている コラボ」: 出していれば 写真とコード（押すと、さそう画面）。無ければ「ないよ」。あいてが選んだあとは「つくっているよ」', async () => {
    const { backend } = album(three());
    const mine = vi.spyOn(backend, 'collabMine').mockResolvedValue(null);
    fireEvent.click(await screen.findByTestId('album-collab'));
    expect((await screen.findByTestId('album-collab-mine-none')).textContent).toBe('いま だしている コラボは ないよ');
    expect(screen.queryByTestId('album-collab-mine')).toBeNull();
    fireEvent.click(screen.getByTestId('album-collab-menu-close'));

    mine.mockResolvedValue({ status: 'open', code: 'CODE1234', short: '0420', itemIds: ['my:p3', 'my:p1'] });
    fireEvent.click(screen.getByTestId('album-collab'));
    const row = await screen.findByTestId('album-collab-mine');
    expect([row.querySelectorAll('.collab-photo').length, screen.getByTestId('album-collab-mine-code').textContent, screen.queryByTestId('album-collab-mine-none')]).toEqual([2, '0420', null]);
    fireEvent.click(row);
    await screen.findByTestId('collab-invite');
    expect([screen.queryByTestId('album-collab-menu'), screen.getByTestId('collab-code').textContent]).toEqual([null, '0420']);
    fireEvent.click(screen.getByTestId('collab-invite-close'));

    mine.mockResolvedValue({ status: 'joined', jobId: 'j1' });
    fireEvent.click(screen.getByTestId('album-collab'));
    expect((await screen.findByTestId('album-collab-mine-joined')).textContent).toBe('あいてが えらんだよ！ つくっているよ');
    expect(screen.queryByTestId('album-collab-mine')).toBeNull();
  });

  it('作れなかったコラボ（v0.96.9）: 札に「つくれなかったよ」の行。押すと、同じ写真（まだある分）と お題で、ポーズの札が開く → そのまま collabOpen', async () => {
    const { backend } = album(three());
    vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'failed', code: 'OLD', itemIds: ['my:p3', 'my:gone', 'my:p1'], style: { pose: 'custom', poseText: 'うみで ジャンプ', look: 'crayon', secret: true } });
    const open = vi.spyOn(backend, 'collabOpen').mockResolvedValue({ status: 'ok', code: 'NEW', short: '0421' });
    vi.spyOn(backend, 'canPhotoLook').mockResolvedValue(true);
    fireEvent.click(await screen.findByTestId('album-collab'));
    const row = await screen.findByTestId('album-collab-retry');
    expect([row.querySelectorAll('.collab-photo').length, screen.getByTestId('album-collab-invite').hasAttribute('disabled'), !!screen.getByTestId('album-collab-mine-failed')]).toEqual([2, false, true]);
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('album-collab-style-make').hasAttribute('disabled')).toBe(false));
    expect([tile('my:p3').getAttribute('aria-pressed'), tile('my:p1').getAttribute('aria-pressed'), tile('my:p2').getAttribute('aria-pressed'), (screen.getByTestId('album-collab-pose-text') as HTMLTextAreaElement).value]).toEqual(['true', 'true', 'false', 'うみで ジャンプ']);
    fireEvent.click(screen.getByTestId('album-collab-style-make'));
    await screen.findByTestId('collab-invite');
    expect(open.mock.calls).toEqual([[{ itemIds: ['my:p3', 'my:p1'], pose: 'custom', poseText: 'うみで ジャンプ', look: 'crayon', secret: true }]]);
  });
  it('作れなかったコラボがあるときの「さそう」も、同じ写真と お題で始まる（札に無いポーズは おまかせ）', async () => {
    const { backend } = album(three());
    vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'failed', code: 'OLD', itemIds: ['my:p2'], style: { pose: 'friends', look: 'crayon' } });
    vi.spyOn(backend, 'canPhotoLook').mockResolvedValue(true);
    await invite();
    await waitFor(() => expect(tile('my:p2').getAttribute('aria-pressed')).toBe('true'));
    // 札に無いポーズ（前の版の friends）は、おまかせ。画風は、そのまま引きつぐ
    await waitFor(() => expect(screen.getAllByTestId('album-collab-pose').find((b) => b.dataset.pose === 'random')?.getAttribute('aria-pressed')).toBe('true'));
    await waitFor(() => expect(screen.getAllByTestId('album-collab-look').find((b) => b.dataset.look === 'crayon')?.getAttribute('aria-pressed')).toBe('true'));
  });
  it('コードを いれる: 札 → 4 けた（全角も）→ すすむ → あいての写真（大きく）と お題 → つくる（長い印で collabJoin）', async () => {
    const { backend } = album(three());
    const view = vi.spyOn(backend, 'collabView');
    const joined = vi.spyOn(backend, 'collabJoin').mockResolvedValue({ status: 'ok', jobId: 'm1' });
    fireEvent.click(await screen.findByTestId('album-collab'));
    fireEvent.click(await screen.findByTestId('album-collab-enter'));
    const input = (await screen.findByTestId('collab-code-input')) as HTMLInputElement;
    expect([screen.queryByTestId('album-collab-menu'), screen.getByTestId('collab-code-go').hasAttribute('disabled')]).toEqual([null, true]);
    fireEvent.change(input, { target: { value: '９８7' } });
    expect([input.value, screen.getByTestId('collab-code-go').hasAttribute('disabled')]).toEqual(['987', true]);
    // ちがうコード: 入れる段のまま「コードが ちがうよ」。入れ直せる
    fireEvent.change(input, { target: { value: '9876' } });
    fireEvent.click(screen.getByTestId('collab-code-go'));
    expect((await screen.findByTestId('collab-code-wrong')).textContent).toBe('コードが ちがうよ');
    fireEvent.change(screen.getByTestId('collab-code-input'), { target: { value: '１１１１' } });
    expect(screen.queryByTestId('collab-code-wrong')).toBeNull();
    fireEvent.click(screen.getByTestId('collab-code-go'));
    const photos = await screen.findByTestId('collab-join-photos');
    expect([view.mock.calls.map((c) => c[0]), photos.classList.contains('big'), photos.getAttribute('data-count'), screen.getByTestId('collab-join-style').textContent, screen.queryByTestId('collab-join-guest')]).toEqual([['9876', '1111'], true, '1', 'おだい: みんなで ピースえの ふんいき: クレヨン', null]);
    fireEvent.click(screen.getAllByTestId('collab-join-pick')[0]);
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await screen.findByTestId('collab-join-done');
    expect(joined.mock.calls).toEqual([['FAKECOLLAB', ['my:p3']]]);
    fireEvent.click(screen.getByTestId('collab-join-close-ok'));
    expect(screen.queryByTestId('collab-join')).toBeNull();
  });
});

describe('コラボ: さそいの つづき（v0.107.0）', () => {
  it('覚えている さそいがあれば、札は「さそいの つづき」で、コードを入れずに開く。openInvited なら、アルバムを開いたら すぐ出る', async () => {
    rememberInvited('FAKECOLLAB');
    const first = album(three());
    fireEvent.click(await screen.findByTestId('album-collab'));
    expect(screen.getByTestId('album-collab-enter').textContent).toContain('さそいの つづき');
    fireEvent.click(screen.getByTestId('album-collab-enter'));
    await screen.findByTestId('collab-join-photos');
    expect(screen.queryByTestId('collab-code-input')).toBeNull();
    fireEvent.click(screen.getByTestId('collab-join-decline'));
    fireEvent.click(screen.getByTestId('album-collab'));
    expect(screen.getByTestId('album-collab-enter').textContent).toContain('コードを いれる');
    first.unmount();
    localStorage.clear();
    rememberInvited('FAKECOLLAB');
    const w = world(three());
    render(<Album session={w.session} library={w.library} onClose={() => undefined} onLibraryChanged={() => undefined} canShare={false} openInvited />);
    await screen.findByTestId('collab-join-photos');
  });
});

describe('コラボ: 見た の知らせ（v0.97.0）', () => {
  it('札で collabMine が joined を返したら onSeen（open・無し では呼ばない）', async () => {
    const onSeen = vi.fn();
    const { backend } = album(three(), {}, onSeen);
    const mine = vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'open', code: 'CODE1234', short: '0420', itemIds: ['my:p3'] });
    fireEvent.click(await screen.findByTestId('album-collab'));
    await screen.findByTestId('album-collab-mine');
    fireEvent.click(screen.getByTestId('album-collab-menu-close'));
    expect(onSeen).not.toHaveBeenCalled();
    mine.mockResolvedValue({ status: 'joined', jobId: 'j1' });
    fireEvent.click(screen.getByTestId('album-collab'));
    await screen.findByTestId('album-collab-mine-joined');
    expect(onSeen).toHaveBeenCalledTimes(1);
  });
  it('さそう画面で、あいてが選んだ（joined）と分かったら onSeen', async () => {
    vi.useFakeTimers();
    const { backend, session } = world([photo('my:p1')]);
    await session.connect();
    const mine = vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'open', code: 'CODE1234', itemIds: ['my:p1'] });
    const onSeen = vi.fn();
    render(<CollabInvite session={session} code="CODE1234" short="0420" photos={[photo('my:p1')]} onClose={() => undefined} onSeen={onSeen} />);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(onSeen).not.toHaveBeenCalled();
    mine.mockResolvedValue({ status: 'joined', jobId: 'j9' });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(onSeen).toHaveBeenCalledTimes(1);
  });
});

describe('コラボ: さそう画面', () => {
  it('あいてが選ぶと（3 秒ごとに聞く）、「つくっているよ」に変わり、仕事を見はじめる。OK で閉じる', async () => {
    vi.useFakeTimers();
    const { backend, session } = world([photo('my:p1')]);
    await session.connect();
    const mine = vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'open', code: 'CODE1234', itemIds: ['my:p1'] });
    const track = vi.spyOn(session, 'track');
    const onClose = vi.fn();
    render(<CollabInvite session={session} code="CODE1234" short="0420" photos={[photo('my:p1')]} onClose={onClose} />);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect([mine.mock.calls.length, screen.queryByTestId('collab-joined'), screen.getByTestId('collab-code') !== null]).toEqual([1, null, true]);
    mine.mockResolvedValue({ status: 'joined', jobId: 'j9' });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect([screen.getByTestId('collab-joined').textContent?.includes('あいてが えらんだよ！ つくっているよ'), screen.queryByTestId('collab-code'), track.mock.calls]).toEqual([true, null, [['j9']]]);
    await act(() => vi.advanceTimersByTimeAsync(9000));
    expect(mine.mock.calls.length).toBe(2); // 変わったら、もう聞かない
    fireEvent.click(screen.getByTestId('collab-invite-ok'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('リンクが無くなっていたら（ほかの端末で取り消した・期限切れ）、「もう つかえないよ」。聞けなかったときは、そのまま待つ', async () => {
    vi.useFakeTimers();
    const { backend, session } = world([photo('my:p1')]);
    const mine = vi.spyOn(backend, 'collabMine').mockRejectedValue(new BackendError('offline', 'x'));
    render(<CollabInvite session={session} code="CODE1234" photos={[]} onClose={() => undefined} />);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.queryByTestId('collab-invite-gone')).toBeNull();
    mine.mockResolvedValue(null);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByTestId('collab-invite-gone').textContent).toBe('この コードは もう つかえないよ');
  });

  it('おくる: 共有メニューに「コラボ:コード」だけ（リンク・文は付けない）。共有が無い端末は、それをコピー。「コードを コピー」も同じ', async () => {
    const { session } = world([]);
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    render(<CollabInvite session={session} code="CODE1234" short="0420" photos={[]} onClose={() => undefined} />);
    const text = 'コラボ:0420';
    fireEvent.click(screen.getByTestId('collab-send'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]).toEqual([{ title: 'きせかえアプリ', text }]);
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const write = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    fireEvent.click(screen.getByTestId('collab-send'));
    await waitFor(() => expect(screen.getByTestId('collab-note').textContent).toContain('コピーしたよ'));
    fireEvent.click(screen.getByTestId('collab-copy'));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls.map((c) => c[0])).toEqual([text, text]);
  });

  it('作れなかったら（v0.96.9）、さそう画面は「つくれなかったよ」', async () => {
    vi.useFakeTimers();
    const { session, backend } = world(three());
    vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'failed', code: 'CODE1234', itemIds: ['my:p1'], style: { pose: 'friends' } });
    render(<CollabInvite session={session} code="CODE1234" short="0420" photos={[photo('my:p1')]} onClose={() => undefined} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId('collab-invite-failed').textContent).toBe('コラボしゃしんを つくれなかったよ');
  });
  it('コードが変わったら（つまずいて、付け直された）、新しいコードを出す', async () => {
    vi.useFakeTimers();
    const { backend, session } = world([photo('my:p1')]);
    vi.spyOn(backend, 'collabMine').mockResolvedValue({ status: 'open', code: 'CODE1234', short: '0777', itemIds: ['my:p1'] });
    render(<CollabInvite session={session} code="CODE1234" short="0420" photos={[]} onClose={() => undefined} />);
    expect(screen.getByTestId('collab-code').textContent).toBe('0420');
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByTestId('collab-code').textContent).toBe('0777');
  });

  it('コードが無い（古いサーバー）: 「まだ つかえないよ」と、とりけす だけ', () => {
    const { session } = world([]);
    render(<CollabInvite session={session} code="CODE1234" photos={[]} onClose={() => undefined} />);
    expect([screen.getByTestId('collab-code-none').textContent, screen.queryByTestId('collab-send'), screen.getByTestId('collab-revoke') !== null]).toEqual(['コードは まだ つかえないよ（サーバーが ふるい はんだよ）', null, true]);
  });
});

describe('コラボ: リンクを開いた窓（さそわれた側）', () => {
  function join(items: MyItem[], code = 'FAKECOLLAB', fake: Parameters<typeof createFakeBackend>[0] = {}, props: { onLogin?: () => void; onPlay?: () => void } = {}) {
    const w = world(items, { tickets: 0, ...fake });
    const onClose = vi.fn();
    render(<CollabJoin code={code} session={w.session} library={w.library} onClose={onClose} {...props} />);
    return { ...w, onClose };
  }
  const picks = () => screen.getAllByTestId('collab-join-pick');

  it('さそった人の写真と、自分の写真（集合写真・コラボでないもの）が出る。1〜2 枚選んで「つくる」→ collabJoin → 「つくっているよ」。チケットは使わない', async () => {
    const { backend, session } = join([...three(), photo('my:g', 7, GROUP_FILE), photo('my:c', 8, COLLAB_FILE)]);
    const joined = vi.spyOn(backend, 'collabJoin').mockResolvedValue({ status: 'ok', jobId: 'm1' });
    const track = vi.spyOn(session, 'track');
    await screen.findByTestId('collab-join-photos');
    expect([screen.getByTestId('collab-join-photos').querySelectorAll('.collab-photo').length, picks().map((p) => p.getAttribute('data-item')), screen.getByTestId('collab-join-make').textContent]).toEqual([1, ['my:p3', 'my:p2', 'my:p1'], 'つくる（チケットは つかわないよ）']);
    expect(screen.getByTestId('collab-join-make').hasAttribute('disabled')).toBe(true);
    fireEvent.click(picks()[2]);
    fireEvent.click(picks()[0]);
    expect([picks().map((p) => p.getAttribute('aria-pressed')), picks()[1].hasAttribute('disabled')]).toEqual([['true', 'false', 'true'], true]);
    fireEvent.click(screen.getByTestId('collab-join-make'));
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await screen.findByTestId('collab-join-done');
    expect([joined.mock.calls, track.mock.calls, screen.getByTestId('collab-join-done').textContent?.includes('つくっているよ！ できたら アルバムに とどくよ')]).toEqual([[['FAKECOLLAB', ['my:p1', 'my:p3']]], [['m1']], true]);
  });

  it('ほかの利用者だったころの写真（端末の控えにだけある）は、出さない', async () => {
    join([...three(), { ...photo('my:o1', 9), owner: 'OLD23456' }]);
    await screen.findByTestId('collab-join-photos');
    expect(picks().map((p) => p.getAttribute('data-item'))).toEqual(['my:p3', 'my:p2', 'my:p1']);
  });

  it('コードを入れる段: サーバーが コードの前の版なら、「まだ つかえないよ」（「コードが ちがうよ」とは言わない）', async () => {
    const w = world(three(), { noCollabCode: true });
    render(<CollabJoin code={null} session={w.session} library={w.library} onClose={() => undefined} />);
    fireEvent.change(await screen.findByTestId('collab-code-input'), { target: { value: '1111' } });
    fireEvent.click(screen.getByTestId('collab-code-go'));
    await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe('コラボは まだ つかえないよ（サーバーが ふるい はんだよ）'));
    expect(screen.queryByTestId('collab-code-wrong')).toBeNull();
  });

  it('お題: じゆうに は、その文。ふんいきが「そのまま」なら、出さない。お題の無い返事（古いサーバー）は、何も出さない', async () => {
    const { backend } = join(three());
    vi.spyOn(backend, 'collabView').mockResolvedValue({ status: 'ok', code: 'LONG', photos: [blob('a'), blob('b')], style: { pose: 'custom', poseText: 'てを つなぐ' } });
    await waitFor(() => expect(screen.getByTestId('collab-join-style').textContent).toBe('おだい: てを つなぐ'));
    expect(screen.getByTestId('collab-join-photos').getAttribute('data-count')).toBe('2');
    cleanup();
    localStorage.clear();
    const old = join(three());
    vi.spyOn(old.backend, 'collabView').mockResolvedValue({ status: 'ok', photos: [blob('a')] });
    await screen.findByTestId('collab-join-photos');
    expect(screen.queryByTestId('collab-join-style')).toBeNull();
  });

  it('お題が ひみつ なら「おだい: ひみつ」だけ。ふんいきも出さない（v0.106.0）', async () => {
    join(three(), 'FAKESECRET');
    expect((await screen.findByTestId('collab-join-secret')).textContent).toBe('おだい: ひみつ（できてからの おたのしみ）');
    expect(screen.queryByTestId('collab-join-style')).toBeNull();
  });

  it('写真が ひみつ なら「あいての しゃしんは ひみつ」と お題。写真は出さない（v0.107.0）', async () => {
    join(three(), 'FAKEHIDDEN');
    expect((await screen.findByTestId('collab-join-hidden')).textContent).toContain('あいての しゃしんは ひみつ');
    expect([screen.queryByTestId('collab-join-photos'), screen.getByTestId('collab-join-style').textContent, picks().length]).toEqual([null, 'おだい: みんなで ピースえの ふんいき: クレヨン', 3]);
  });

  it('コードを おぼえる（v0.107.0）: 見られたら覚える。「あとで」では残り、「さんかしない」・参加できた・もう使えない で忘れる。べつの さそいは消さない', async () => {
    const first = join(three());
    fireEvent.click(await screen.findByTestId('collab-join-no'));
    expect([invitedCode(), first.onClose.mock.calls.length]).toEqual(['FAKECOLLAB', 1]);
    fireEvent.click(screen.getByTestId('collab-join-decline'));
    expect([invitedCode(), first.onClose.mock.calls.length]).toEqual([null, 2]);
    cleanup();
    const second = join(three());
    const joined = vi.spyOn(second.backend, 'collabJoin').mockResolvedValueOnce({ status: 'no-tickets' }).mockResolvedValueOnce({ status: 'ok', jobId: 'm1' });
    fireEvent.click((await screen.findAllByTestId('collab-join-pick'))[0]);
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await screen.findByTestId('collab-join-message');
    expect(invitedCode()).toBe('FAKECOLLAB'); // あいてのチケットが足りないだけなら、残る
    await waitFor(() => expect(screen.getByTestId('collab-join-make').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await screen.findByTestId('collab-join-done');
    expect([joined.mock.calls.length, invitedCode()]).toEqual([2, null]);
    cleanup();
    localStorage.clear();
    rememberInvited('FAKEUSED');
    join(three(), 'FAKEGONE');
    await screen.findByTestId('collab-join-ok');
    expect(invitedCode()).toBe('FAKEUSED');
    cleanup();
    join(three(), 'FAKEUSED');
    await screen.findByTestId('collab-join-ok');
    expect(invitedCode()).toBeNull();
  });

  it('「あそびに いって つくる」（v0.107.0）: 自分の写真が あっても 無くても出る。押すと onPlay で、コードは残る', async () => {
    for (const items of [three(), []]) {
      const onPlay = vi.fn();
      join(items, 'FAKECOLLAB', {}, { onPlay });
      fireEvent.click(await screen.findByTestId('collab-join-play'));
      expect([onPlay.mock.calls.length, invitedCode()]).toEqual([1, 'FAKECOLLAB']);
      cleanup();
      localStorage.clear();
    }
  });

  it('断り: 読めない・自分の・使われた・もうできない は、文と「とじる」だけ', async () => {
    for (const [code, text] of [['なに', COLLAB_JOIN_TEXT.unknown], ['FAKEMINE', COLLAB_JOIN_TEXT.self], ['FAKEUSED', COLLAB_JOIN_TEXT.used], ['FAKEGONE', COLLAB_JOIN_TEXT.gone]] as const) {
      const { onClose } = join(three(), code);
      await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe(text));
      expect([screen.queryByTestId('collab-join-make'), screen.queryByTestId('collab-join-pick')]).toEqual([null, null]);
      fireEvent.click(screen.getByTestId('collab-join-ok'));
      expect(onClose).toHaveBeenCalledTimes(1);
      cleanup();
      localStorage.clear();
    }
    expect([COLLAB_JOIN_TEXT.unknown, COLLAB_JOIN_TEXT.self, COLLAB_JOIN_TEXT.used, COLLAB_JOIN_TEXT.gone]).toEqual(['コードが ちがうよ', 'じぶんの コードだよ。ともだちに おくってね', 'この コラボは もう つかわれたよ', 'この コラボは もう できないよ']);
  });

  it('押したあとの断り（あいてのチケット・アルバムがいっぱい・選び直し・1 日の上限）は、文を出して、もう一度押せる。使われた・できない は、とじるだけになる', async () => {
    const { backend } = join(three());
    const joined = vi.spyOn(backend, 'collabJoin');
    await screen.findByTestId('collab-join-photos');
    fireEvent.click(picks()[0]);
    const cases = [['no-tickets', 'あいての チケットが たりないよ。あいてに つたえてね'], ['full-mine', 'アルバムが いっぱいだよ'], ['full-theirs', 'あいての アルバムが いっぱいだよ'], ['pick', 'しゃしんを えらびなおしてね'], ['limit', 'きょうは もう できないよ。あした また ためしてね']] as const;
    for (const [status, text] of cases) {
      joined.mockResolvedValueOnce({ status });
      fireEvent.click(screen.getByTestId('collab-join-make'));
      await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe(text));
      await waitFor(() => expect(screen.getByTestId('collab-join-make').hasAttribute('disabled')).toBe(false));
    }
    joined.mockRejectedValueOnce(new BackendError('offline', 'x'));
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe(COLLAB_JOIN_TEXT.offline));
    joined.mockResolvedValueOnce({ status: 'used' });
    fireEvent.click(screen.getByTestId('collab-join-make'));
    await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe(COLLAB_JOIN_TEXT.used));
    expect(screen.queryByTestId('collab-join-make')).toBeNull();
  });

  it('自分の写真が無いときは、「さきに しゃしんを とってね」と、とじる（つくる は出さない）', async () => {
    join([photo('my:g', 1, GROUP_FILE)]);
    expect((await screen.findByTestId('collab-join-empty')).textContent).toBe('しゃしんが まだ ないよ。さきに しゃしんを とってね');
    expect([screen.queryByTestId('collab-join-make'), screen.getByTestId('collab-join-photos') !== null]).toEqual([null, true]);
  });

  it('古いサーバー・つながらないとき: 文と「もういちど」。ログインしていない人には「ログイン」', async () => {
    join(three(), 'FAKECOLLAB', { noCollab: true });
    await waitFor(() => expect(screen.getByTestId('collab-join-message').textContent).toBe('コラボは まだ つかえないよ（サーバーが ふるい はんだよ）'));
    expect(screen.getByTestId('collab-join-retry')).toBeTruthy();
    cleanup();
    localStorage.clear();
    const onLogin = vi.fn();
    join(three(), 'FAKECOLLAB', {}, { onLogin });
    fireEvent.click(await screen.findByTestId('collab-join-login'));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});
