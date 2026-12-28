/**
 * ひろばの いりぐち と、フレンドひろば（v0.92.0）: 作る・あいことばで入る・送る・背景・とじる。裏側は偽物
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeBackend } from '../cloud/fakeBackend';
import { BACKGROUND_CATEGORY } from '../cloud/wire';
import PlazaRoot from '../plaza';
import type { PlazaRootProps } from '../plaza';
import type { PlazaPicture } from '../plaza/PlazaScreen';
import { readHosts, readRooms, rememberHosts, rememberRoom, roomTitles } from '../plaza/rooms';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const loadImage = async (): Promise<PlazaPicture> => ({ image: document.createElement('canvas'), width: 100, height: 250 });
const loadBackdrop = async (): Promise<PlazaPicture> => ({ image: document.createElement('canvas'), width: 512, height: 512 });
// にせの Google ログイン（口を用意してから）
const login = async (backend: ReturnType<typeof createFakeBackend>) => {
  await backend.account.prepare();
  await backend.account.loginWithPopup('link');
};

// にせの「つくる」の画面: 押すと、ひろば用の背景を頼んで、仕事の番号を返す。✕ は、頼まずに閉じる
let current: ReturnType<typeof createFakeBackend>;
const maker: NonNullable<PlazaRootProps['maker']> = (done) => (
  <div data-testid="fake-maker">
    <button type="button" data-testid="fake-maker-order" onClick={() => void current.startJob({ dollId: 'doll', theme: 'おしろ', styleId: 'pop', target: { kind: 'background', plaza: true } }).then(({ jobId }) => done(jobId))} />
    <button type="button" data-testid="fake-maker-close" onClick={() => done(null)} />
  </div>
);

async function setup(extra: Partial<PlazaRootProps> = {}, loggedIn = true, fake: Partial<Parameters<typeof createFakeBackend>[0]> = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 20, planMs: 0, tickets: 3, ...fake });
  if (loggedIn) await login(backend);
  const onClose = vi.fn();
  const onLogin = vi.fn();
  const onJob = vi.fn();
  const props: PlazaRootProps = { backend, start: { kind: 'lobby' }, onClose, onLogin, onJob, backgrounds: [], maker, loadImage, loadBackdrop, ...extra };
  current = props.backend as typeof backend;
  const utils = render(<PlazaRoot {...props} />);
  const canvas = () => screen.getByTestId('plaza-canvas');
  const ready = () => waitFor(() => expect(canvas().dataset.ready).toBe('1'));
  return { backend, onClose, onLogin, onJob, canvas, ready, ...utils };
}
// いりぐち → じぶんの ひろばを つくる → 中へ
async function intoMine(extra: Partial<PlazaRootProps> = {}, fake: Partial<Parameters<typeof createFakeBackend>[0]> = {}) {
  const made = await setup(extra, true, fake);
  fireEvent.click(await screen.findByTestId('plaza-lobby-mine'));
  await made.ready();
  return made;
}

describe('ひろばの いりぐち', () => {
  it('v0.103.0: 一度開いた ひろば は、作った子の なまえ で出る。まだ知らない ひろば は「ともだちの ひろば」（あいことばは出さない。v0.103.1）', async () => {
    rememberRoom(localStorage, 'FAKEROOM');
    const { ready } = await setup();
    const row = await screen.findByTestId('plaza-lobby-room');
    expect(row.textContent).toBe('👭 ともだちの ひろば');
    fireEvent.click(row);
    await ready();
    await waitFor(() => expect(readHosts(localStorage)).toEqual({ FAKEROOM: 'みお' }));
    cleanup();
    await setup();
    expect((await screen.findByTestId('plaza-lobby-room')).textContent).toBe('👭 みおの ひろば');
  });
  it('v0.102.0: 共通の ひろば（みんなの ひろば）は無い。じぶんの ひろば と、あいことば だけ', async () => {
    await setup();
    expect(await screen.findByTestId('plaza-lobby-mine')).toBeInTheDocument();
    expect(screen.getByTestId('plaza-lobby-code')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-lobby-public')).toBeNull();
    expect(screen.getByTestId('plaza-lobby').textContent).not.toContain('みんなの');
  });

  it('ひろばの 🏠 で閉じる', async () => {
    const { onClose } = await intoMine();
    fireEvent.click(screen.getByTestId('plaza-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('つながるまでは「よみこみちゅう…」。確かめられなくても、作る・入る は出す', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
    let fail: () => void = () => undefined;
    vi.spyOn(backend, 'canRoom').mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error('offline')))));
    await setup({ backend });
    expect(screen.getByTestId('plaza-lobby-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-lobby-mine')).toBeNull();
    fail();
    expect(await screen.findByTestId('plaza-lobby-mine')).toBeInTheDocument();
    expect(screen.getByTestId('plaza-lobby-code')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-lobby-loading')).toBeNull();
  });

  it('いりぐちの 🏠 で閉じる', async () => {
    const { onClose } = await setup();
    fireEvent.click(screen.getByTestId('plaza-lobby-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ログインしていないと、作れない（ログインの案内が出る）', async () => {
    const { onLogin } = await setup({}, false);
    const mine = await screen.findByTestId('plaza-lobby-mine');
    expect(mine.textContent).toContain('つくる');
    fireEvent.click(mine);
    fireEvent.click(await screen.findByTestId('plaza-lobby-login'));
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('plaza-screen')).toBeNull();
  });

  it('作ると、じぶんの ひろばに入る（あいことばが出て、端末が覚える）', async () => {
    await intoMine();
    expect(screen.getByTestId('plaza-room-code').textContent).toBe('🔑 あいことば');
    expect(readRooms(localStorage)).toEqual(['FAKEMINE']);
    expect(screen.getByTestId('plaza-bg')).toBeInTheDocument();
  });

  it('あいことばを打って入る。形がちがえば、知らせる', async () => {
    const { ready, canvas } = await setup();
    fireEvent.change(await screen.findByTestId('plaza-lobby-code'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByTestId('plaza-lobby-enter'));
    expect((await screen.findByTestId('plaza-lobby-error')).textContent).toContain('8');
    fireEvent.change(screen.getByTestId('plaza-lobby-code'), { target: { value: 'fake-room' } });
    fireEvent.click(screen.getByTestId('plaza-lobby-enter'));
    await ready();
    expect(canvas().dataset.dolls).toBe('2');
    expect(readRooms(localStorage)).toEqual(['FAKEROOM']);
    expect(screen.queryByTestId('plaza-bg')).toBeNull(); // 作った子では、ない
  });

  it('覚えている ひろば が並ぶ。無くなった ひろば は、忘れる', async () => {
    rememberRoom(localStorage, 'GONE2222');
    rememberRoom(localStorage, 'FAKEROOM');
    await setup();
    const rooms = await screen.findAllByTestId('plaza-lobby-room');
    expect(rooms.map((r) => r.textContent)).toEqual(['👭 ともだちの ひろばFAKE-ROOM', '👭 ともだちの ひろばGONE-2222'] /* 同じ名前のときだけ、あいことばで見分ける */);
    fireEvent.click(rooms[1]);
    expect(await screen.findByTestId('plaza-gone')).toBeInTheDocument();
    expect(readRooms(localStorage)).toEqual(['FAKEROOM']);
  });

  it('知らせで届いた なまえ を覚えると、開く前から「○○の ひろば」。同じ なまえ が 2 つなら、あいことばも添える（v0.103.1）', () => {
    rememberRoom(localStorage, 'ABCD2345');
    rememberHosts(localStorage, { ABCD2345: 'ゆい', FAKEROOM: 'みお' });
    expect(roomTitles(['ABCD2345', 'FAKEROOM', 'WXYZ6789'], readHosts(localStorage))).toEqual([
      { code: 'ABCD2345', title: 'ゆいの ひろば' },
      { code: 'FAKEROOM', title: 'みおの ひろば' },
      { code: 'WXYZ6789', title: 'ともだちの ひろば' },
    ]);
    expect(roomTitles(['ABCD2345', 'FAKEROOM'], { ABCD2345: 'ゆい', FAKEROOM: 'ゆい' }).map((r) => r.mark)).toEqual(['ABCD-2345', 'FAKE-ROOM']);
  });

  it('まだ見ていないコメントのある ひろば に ● が付く。端末が覚えていない ひろば も並ぶ', async () => {
    rememberRoom(localStorage, 'ABCD2345');
    rememberRoom(localStorage, 'FAKEROOM');
    await setup({ newRooms: ['FAKEROOM', 'WXYZ6789'] });
    const rooms = await screen.findAllByTestId('plaza-lobby-room');
    expect(rooms.map((r) => [r.textContent, r.querySelector('[data-testid="plaza-lobby-dot"]') !== null])).toEqual([
      ['👭 ともだちの ひろばFAKE-ROOM', true],
      ['👭 ともだちの ひろばABCD-2345', false],
      ['👭 ともだちの ひろばWXYZ-6789', true],
    ]);
    expect(within(rooms[0]).getByTestId('plaza-lobby-dot')).toHaveAttribute('aria-label', 'あたらしい おしらせが あるよ');
    expect(screen.getAllByTestId('plaza-lobby-dot')).toHaveLength(2);
  });

  it('じぶんの ひろば のコメントは、「じぶんの ひろば」のボタンに ●。一覧には出さない', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
    await login(backend);
    await backend.roomOpen();
    await setup({ backend, newRooms: ['FAKEMINE'] });
    await waitFor(() => expect(within(screen.getByTestId('plaza-lobby-mine')).getByTestId('plaza-lobby-dot')).toBeInTheDocument());
    expect(screen.queryByTestId('plaza-lobby-room')).toBeNull();
  });

  it('リンクから開いたときは、いりぐちを飛ばして、その ひろばへ', async () => {
    const { ready } = await setup({ start: { kind: 'room', code: 'FAKEROOM' } });
    await ready();
    expect(screen.queryByTestId('plaza-lobby')).toBeNull();
    expect(screen.getByTestId('plaza-room-code').textContent).toBe('🔑 あいことば');
  });

  it('古いサーバーで、リンクから開いたら、「いまは つかえないよ」と知らせて、覚えない', async () => {
    await setup({ start: { kind: 'room', code: 'FAKEROOM' } }, true, { oldServer: true });
    expect((await screen.findByTestId('plaza-error')).textContent).toContain('いまは つかえないよ');
    expect(readRooms(localStorage)).toEqual([]);
  });

  it('古いサーバーでは、「いまは つかえないよ」だけ', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0, oldServer: true });
    render(<PlazaRoot backend={backend} start={{ kind: 'lobby' }} onClose={() => undefined} onLogin={() => undefined} backgrounds={[]} />);
    expect((await screen.findByTestId('plaza-lobby-old')).textContent).toContain('いまは つかえないよ');
    expect(screen.queryByTestId('plaza-lobby-mine')).toBeNull();
    expect(screen.queryByTestId('plaza-lobby-code')).toBeNull();
  });
});

describe('じぶんの ひろば', () => {
  it('あいことばを押す: あいことばだけ（リンクなし）をコピーして、共有メニューにも渡す。「おくる」のボタンは無い', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    await intoMine();
    expect(screen.queryByTestId('plaza-share')).toBeNull();
    fireEvent.click(screen.getByTestId('plaza-room-code'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0]).toEqual({ text: 'ひろば:FAKE-MINE' });
    expect(write.mock.calls).toEqual([['ひろば:FAKE-MINE']]);
    expect((await screen.findByTestId('plaza-note')).textContent).toBe('あいことば: FAKE-MINE（コピーしたよ）');
    // 共有メニューの無い端末: コピーだけ
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    fireEvent.click(screen.getByTestId('plaza-room-code'));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1][0]).toBe('ひろば:FAKE-MINE');
  });

  it('「とじる」は、確かめてから。とじると、いりぐちへ戻り、端末も忘れる', async () => {
    const { backend } = await intoMine();
    fireEvent.click(screen.getByTestId('plaza-room-close'));
    fireEvent.click(await screen.findByTestId('plaza-close-no'));
    expect(screen.queryByTestId('plaza-close-sheet')).toBeNull();
    expect((await backend.roomMine()).code).toBe('FAKEMINE');
    fireEvent.click(screen.getByTestId('plaza-room-close'));
    fireEvent.click(await screen.findByTestId('plaza-close-yes'));
    expect(await screen.findByTestId('plaza-lobby')).toBeInTheDocument();
    expect((await backend.roomMine()).code).toBeNull();
    expect(readRooms(localStorage)).toEqual([]);
  });

  it('「はいけい」: 手持ちの「はいけい」を選ぶと、背景が敷かれる。「なし」で外れる', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0, tickets: 3 });
    await login(backend);
    await backend.startJob({ dollId: 'doll', theme: 'うみ', styleId: 'anime', target: { kind: 'background' } });
    await new Promise((r) => setTimeout(r, 30));
    const [item] = await backend.listMyItems();
    const { canvas, ready } = await setup({ backend, backgrounds: [{ id: item.id, name: 'うみ', thumbnailUrl: 'data:image/png;base64,AAAA' }] }, false);
    fireEvent.click(await screen.findByTestId('plaza-lobby-mine'));
    await ready();
    fireEvent.click(screen.getByTestId('plaza-bg'));
    fireEvent.click((await screen.findAllByTestId('plaza-bg-item'))[0]);
    await waitFor(() => expect(canvas().dataset.stage).toBe('1'));
    expect(screen.queryByTestId('plaza-bg-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('plaza-bg'));
    fireEvent.click(await screen.findByTestId('plaza-bg-none'));
    await waitFor(() => expect(canvas().dataset.stage).toBe('0'));
  });

  it('「あたらしく つくる」: 「つくる」と同じ画面が開く（テーマの欄は、札には無い）。頼むと、ひろばに戻って、できたら背景が敷かれる', async () => {
    const { backend, onJob, canvas } = await intoMine();
    fireEvent.click(screen.getByTestId('plaza-bg'));
    const make = await screen.findByTestId('plaza-bg-make');
    expect(screen.queryByTestId('plaza-bg-theme')).toBeNull();
    const views = vi.spyOn(backend, 'plazaView');
    fireEvent.click(make);
    expect(await screen.findByTestId('fake-maker')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-bg-sheet')).toBeNull();
    fireEvent.click(screen.getByTestId('fake-maker-order'));
    await waitFor(() => expect(onJob).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('fake-maker')).toBeNull();
    expect((await screen.findByTestId('plaza-note')).textContent).toContain('つくって');
    await waitFor(() => expect(canvas().dataset.stage).toBe('1'), { timeout: 3000 });
    expect(canvas().dataset.horizon).toBe('0.48');
    expect((await backend.signIn()).tickets).toBe(2);
    // 待つ間、ひろば（ドールの絵 全部）を読み直さない。できたときに、1 回だけ
    expect(views.mock.calls.length).toBeLessThanOrEqual(1);
    await waitFor(() => expect(screen.queryByTestId('plaza-note')).toBeNull());
  });

  it('「コピーしたよ」の知らせは、少しすると ひとりでに消える。押しても消える（v0.94.1）', async () => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    await intoMine();
    fireEvent.click(screen.getByTestId('plaza-room-code'));
    await screen.findByTestId('plaza-note');
    await waitFor(() => expect(screen.queryByTestId('plaza-note')).toBeNull(), { timeout: 9500 }); // あいことばを読めるように、長め（v0.103.1）
    // 押しても消える
    fireEvent.click(screen.getByTestId('plaza-room-code'));
    fireEvent.click(await screen.findByTestId('plaza-note'));
    expect(screen.queryByTestId('plaza-note')).toBeNull();
  }, 15_000);

  it('背景が できなかったら、「つくっているよ」を消す（チケットは戻る）', async () => {
    const { backend, onJob } = await intoMine({}, { failCategories: [BACKGROUND_CATEGORY] });
    fireEvent.click(screen.getByTestId('plaza-bg'));
    fireEvent.click(await screen.findByTestId('plaza-bg-make'));
    fireEvent.click(await screen.findByTestId('fake-maker-order'));
    await waitFor(() => expect(onJob).toHaveBeenCalledTimes(1));
    await screen.findByTestId('plaza-note');
    await waitFor(() => expect(screen.queryByTestId('plaza-note')).toBeNull(), { timeout: 1500 });
    expect((await backend.signIn()).tickets).toBe(3);
  });

  it('「つくる」の画面を、頼まずに閉じたら、ひろばに戻るだけ', async () => {
    const { onJob } = await intoMine();
    fireEvent.click(screen.getByTestId('plaza-bg'));
    fireEvent.click(await screen.findByTestId('plaza-bg-make'));
    fireEvent.click(await screen.findByTestId('fake-maker-close'));
    expect(screen.queryByTestId('fake-maker')).toBeNull();
    expect(screen.queryByTestId('plaza-note')).toBeNull();
    expect(onJob).not.toHaveBeenCalled();
  });

  it('「つくる」の画面を出せないとき（maker が無い）は、「あたらしく つくる」を出さない', async () => {
    await intoMine({ maker: undefined });
    fireEvent.click(screen.getByTestId('plaza-bg'));
    await screen.findByTestId('plaza-bg-none');
    expect(screen.queryByTestId('plaza-bg-make')).toBeNull();
  });
});
