/**
 * ひろばの言葉の画面（v0.96.0）: ドールの札・ドールへのハート・チャット・おてがみ。裏側は偽物（FAKEROOM の にせの 1 体めが返事をする）
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlazaDoll } from '../cloud/backend';
import { createFakeBackend } from '../cloud/fakeBackend';
import { PlazaScreen } from '../plaza/PlazaScreen';
import type { PlazaPicture } from '../plaza/PlazaScreen';

// jsdom の canvas は描けないので、何もしない描き手を渡す（ドールの場所を計算させるため）
const fakeContext = new Proxy(
  {},
  {
    get: (_target, name) => {
      if (name === 'measureText') return () => ({ width: 40 });
      if (name === 'createLinearGradient') return () => ({ addColorStop: () => undefined });
      return () => undefined;
    },
    set: () => true,
  },
);
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => fakeContext) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const loadImage = async (): Promise<PlazaPicture> => ({ image: document.createElement('canvas'), width: 100, height: 250 });
type Spot = { x: number; y: number; mine: boolean };
const canvas = () => screen.getByTestId('plaza-canvas') as HTMLCanvasElement & { plazaSpots: () => Spot[] };

// room = 'FAKEROOM'（ともだちの ひろば。にせの子 2 体）・'FAKEMINE'（自分の ひろば）。post = 自分のドールを出しておく
async function open(room: string, { post = true, old = false }: { post?: boolean; old?: boolean } = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
  await backend.account.prepare();
  await backend.account.loginWithPopup('link');
  if (room === 'FAKEMINE') await backend.roomOpen();
  if (post) expect(await backend.plazaPost({ dollId: 'd', picture: 'data:image/png;base64,MINE', room })).toBe('ok');
  if (old) vi.spyOn(backend, 'canChat').mockResolvedValue(false);
  const onSeen = vi.fn();
  const props = { backend, room, onClose: () => undefined, loadImage, loadBackdrop: loadImage, onSeen };
  const utils = render(<PlazaScreen {...props} />);
  await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
  return { backend, onSeen, again: (refresh: number) => utils.rerender(<PlazaScreen {...props} refresh={refresh} />) };
}
// ドールを押して、札を出す（ドールが重なって ちがう子の札が出たら、閉じて やり直す）。want = 札に あるはずの部品
async function press(mine: boolean, want: string) {
  await vi.waitFor(
    () => {
      if (screen.queryByTestId('plaza-card')) fireEvent.pointerDown(screen.getByTestId('plaza-card-layer'));
      const spot = canvas().plazaSpots().find((s) => s.mine === mine);
      expect(spot).toBeDefined();
      fireEvent.pointerDown(canvas(), { clientX: spot!.x, clientY: spot!.y });
      expect(screen.getByTestId(want)).toBeInTheDocument();
    },
    { timeout: 4000, interval: 60 },
  );
}
const type = (testId: string, text: string) => fireEvent.change(screen.getByTestId(testId), { target: { value: text } });
const lineTexts = () => screen.queryAllByTestId('plaza-chat-line').map((el) => el.textContent?.replace('⋯', ''));

// v0.103.0: ほかの子のドール・背景が変わったら、開いたままの ひろば も読み直す
describe('ひろばを開いたまま、ドール・背景が変わる', () => {
  it('news が返ったら、1 回だけ読み直して、新しいドールが出る（なまえ も）', async () => {
    const { backend } = await open('FAKEROOM');
    const before = canvas().plazaSpots().length;
    const real = backend.plazaView.bind(backend);
    const view = vi.spyOn(backend, 'plazaView').mockImplementation(async (room) => {
      const got = await real(room);
      return { ...got, dolls: [...got.dolls, { ...got.dolls[1], key: 'new-1', pid: 'new-1', name: 'ゆい' }] };
    });
    const pulse = backend.plazaPulse.bind(backend);
    let told = false;
    vi.spyOn(backend, 'plazaPulse').mockImplementation(async (input) => {
      const got = await pulse(input);
      if (told) return got;
      told = true;
      return { ...got, news: true };
    });
    await waitFor(() => expect(canvas().plazaSpots()).toHaveLength(before + 1), { timeout: 8000 });
    expect(view).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('plaza-canvas')).toBeInTheDocument();
  }, 12_000);
  it('ひろばの なまえ が、上に出る', async () => {
    await open('FAKEROOM');
    expect(screen.getByTestId('plaza-host').textContent).toContain('みお');
  });
  it('ドールの札に、なまえ が出る', async () => {
    await open('FAKEROOM');
    await press(false, 'plaza-card-name');
    expect(['みお', 'そら']).toContain(screen.getByTestId('plaza-card-name').textContent);
  });
});

// v0.101.0: 通知を押して戻ると、アプリは先に知らせを聞く（まだ見ていない、が返る）。ひろばを開いたままなら、読んだあとに もう一度 聞き直さないと、アイコンの 1 が残る
describe('ひろばを開いたまま、アプリを離れて戻る', () => {
  const NONE = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] };
  const show = (state: 'hidden' | 'visible') => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
    fireEvent(document, new Event('visibilitychange'));
  };
  it('戻ったら、すぐに言葉を聞いて（見たことになる）、そのあとで知らせを聞き直してもらう', async () => {
    const { backend, onSeen } = await open('FAKEROOM');
    await screen.findByTestId('plaza-chat-input');
    expect(onSeen).toHaveBeenCalledTimes(1);
    show('hidden');
    backend.setNotices({ ...NONE, chats: ['FAKEROOM'] });
    const left: string[][] = [];
    onSeen.mockImplementation(() => void backend.notices().then((n) => left.push(n.chats)));
    show('visible');
    await waitFor(() => expect(left).toEqual([[]]), { timeout: 600 });
  });
  it('聞いている途中で離れて、その返事が離れている間に届いても、戻ったら聞き直してもらう', async () => {
    const { backend, onSeen } = await open('FAKEROOM');
    const real = backend.plazaPulse.bind(backend);
    let answer: () => void = () => undefined;
    const pulse = vi.spyOn(backend, 'plazaPulse').mockImplementationOnce(async (input) => {
      const early = await real(input);
      await new Promise<void>((resolve) => (answer = resolve));
      return early;
    });
    await waitFor(() => expect(pulse).toHaveBeenCalledTimes(1), { timeout: 5000 });
    show('hidden');
    await act(async () => answer());
    onSeen.mockClear();
    show('visible');
    await waitFor(() => expect(onSeen).toHaveBeenCalledTimes(1), { timeout: 600 });
  });
  it('アプリを離れたとき・ひろばを閉じたとき、もう見ていないと知らせる（すぐあとの返事が、通知で届くように）', async () => {
    const { backend } = await open('FAKEROOM');
    await screen.findByTestId('plaza-chat-input');
    const pulse = vi.spyOn(backend, 'plazaPulse');
    const byes = () => pulse.mock.calls.filter(([input]) => input.bye).map(([input]) => input);
    show('hidden');
    expect(byes()).toEqual([{ room: 'FAKEROOM', bye: true }]);
    show('visible');
    expect(byes()).toHaveLength(1);
    cleanup();
    expect(byes()).toHaveLength(2);
  });
  it('言葉を読めない子（ドールを出していない）は、知らせない', async () => {
    const { backend } = await open('FAKEROOM', { post: false });
    const pulse = vi.spyOn(backend, 'plazaPulse');
    show('hidden');
    cleanup();
    expect(pulse.mock.calls.some(([input]) => input.bye)).toBe(false);
  });
  it('離れていなければ、聞くたびには聞き直さない', async () => {
    const { backend, onSeen } = await open('FAKEROOM');
    const pulse = vi.spyOn(backend, 'plazaPulse');
    await waitFor(() => expect(pulse.mock.calls.length).toBeGreaterThan(1), { timeout: 5000 });
    expect(onSeen).toHaveBeenCalledTimes(1);
  });
});

describe('ドールの札と、ドールへのハート', () => {
  it('ほかの子のドールを押すと札が出る。ハートを押すと、そのドールからハートが出て、もらった数が増える', async () => {
    await open('FAKEROOM');
    await press(false, 'plaza-card-heart');
    expect(screen.getByTestId('plaza-card-hearts').textContent).toBe('♥ 0');
    const before = Number(canvas().dataset.hearts);
    fireEvent.click(screen.getByTestId('plaza-card-heart'));
    await waitFor(() => expect(Number(canvas().dataset.hearts)).toBeGreaterThan(before));
    expect(screen.getByTestId('plaza-card-hearts').textContent).toBe('♥ 1');
    // 外を押すと閉じる
    fireEvent.pointerDown(screen.getByTestId('plaza-card-layer'));
    expect(screen.queryByTestId('plaza-card')).toBeNull();
  });
  it('「おおきく みる」で、大きい絵', async () => {
    await open('FAKEROOM');
    await press(false, 'plaza-card-zoom');
    fireEvent.click(screen.getByTestId('plaza-card-zoom'));
    expect(screen.getByTestId('plaza-zoom')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-card')).toBeNull();
  });
  it('自分のドールの札には、もらった数だけ', async () => {
    await open('FAKEROOM');
    await press(true, 'plaza-card-hearts');
    await waitFor(() => expect(screen.queryByTestId('plaza-card-heart')).toBeNull());
    expect(screen.queryByTestId('plaza-card-mail')).toBeNull();
    expect(screen.queryByTestId('plaza-card-more')).toBeNull();
  });
  it('ドールを出していない子が ハートを押すと、ひとこと出す', async () => {
    await open('FAKEROOM', { post: false });
    await press(false, 'plaza-card-heart');
    fireEvent.click(screen.getByTestId('plaza-card-heart'));
    expect(screen.getByTestId('plaza-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-card-mail')).toBeNull();
  });
  it('古いサーバーでは、ドールを押すと すぐ大きい絵（札・チャットの欄は出ない）', async () => {
    await open('FAKEROOM', { old: true });
    await press(false, 'plaza-zoom');
    expect(screen.queryByTestId('plaza-card')).toBeNull();
    expect(screen.queryByTestId('plaza-chat-bar')).toBeNull();
  });
  it('読み直すと、札は閉じる', async () => {
    const { again } = await open('FAKEROOM');
    await press(false, 'plaza-card-heart');
    again(1);
    await waitFor(() => expect(screen.queryByTestId('plaza-card')).toBeNull());
  });
});

describe('チャット', () => {
  it('はじめて送る前に、きまりの札が 1 回だけ出る。送ると、吹き出しと一覧に出て、にせの子の返事も届く', async () => {
    await open('FAKEROOM');
    type('plaza-chat-input', 'こんにちは');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    expect(screen.getByTestId('plaza-rules')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('plaza-rules-ok'));
    await waitFor(() => expect((screen.getByTestId('plaza-chat-input') as HTMLInputElement).value).toBe(''));
    await waitFor(() => expect(Number(canvas().dataset.lines)).toBe(2));
    expect(Number(canvas().dataset.bubbles)).toBe(2);
    fireEvent.click(screen.getByTestId('plaza-chat-log-open'));
    expect(lineTexts()).toEqual(['こんにちは', 'みおこんにちは！']);
    expect(screen.getAllByTestId('plaza-chat-line').map((el) => el.dataset.mine)).toEqual(['1', '0']);
    // 2 回めは、札なし
    type('plaza-chat-input', 'またね');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    expect(screen.queryByTestId('plaza-rules')).toBeNull();
    await waitFor(() => expect(lineTexts()).toContain('またね'));
  });
  it('きまりの札で「やめる」と、送らない', async () => {
    const { backend } = await open('FAKEROOM');
    const send = vi.spyOn(backend, 'chatSend');
    type('plaza-chat-input', 'こんにちは');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    fireEvent.click(screen.getByTestId('plaza-rules-no'));
    expect(send).not.toHaveBeenCalled();
    expect((screen.getByTestId('plaza-chat-input') as HTMLInputElement).value).toBe('こんにちは');
  });
  it('送れなかったら、わけを出して、欄に残す', async () => {
    localStorage.setItem('dressup_plaza_rules', '1');
    const { backend } = await open('FAKEROOM');
    vi.spyOn(backend, 'chatSend').mockResolvedValue('fast');
    type('plaza-chat-input', 'やあ');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    await waitFor(() => expect(screen.getByTestId('plaza-chat-error').textContent).toBe('すこし まってから おくってね'));
    expect((screen.getByTestId('plaza-chat-input') as HTMLInputElement).value).toBe('やあ');
  });
  it('ドールを出していない子には、欄のかわりに ひとこと', async () => {
    await open('FAKEROOM', { post: false });
    expect(screen.getByTestId('plaza-chat-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('plaza-chat-bar')).toBeNull();
    expect(screen.queryByTestId('plaza-mail-open')).toBeNull();
  });
  it('一覧の ⋯ から「うけとらない」: その子の言葉が消える。「つうほう」: 知らせが出る', async () => {
    localStorage.setItem('dressup_plaza_rules', '1');
    const { backend } = await open('FAKEROOM');
    const report = vi.spyOn(backend, 'plazaReport');
    type('plaza-chat-input', 'やあ');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    await waitFor(() => expect(Number(canvas().dataset.lines)).toBe(2));
    fireEvent.click(screen.getByTestId('plaza-chat-log-open'));
    // 自分の言葉には ⋯ が無い
    expect(screen.getAllByTestId('plaza-chat-more')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('plaza-chat-more'));
    fireEvent.click(screen.getByTestId('plaza-chat-report'));
    await waitFor(() => expect(screen.getByTestId('plaza-talk-note').textContent).toContain('つうほう したよ'));
    expect(report).toHaveBeenCalledWith('FAKEROOM', { chat: expect.any(String) });
    fireEvent.click(screen.getByTestId('plaza-chat-more'));
    fireEvent.click(screen.getByTestId('plaza-chat-mute'));
    expect(lineTexts()).toEqual(['やあ']);
  });
});

describe('おてがみ', () => {
  it('札から書いて送ると、やりとりに出て、にせの子の返事も届く。一覧に、その相手が出る', async () => {
    localStorage.setItem('dressup_plaza_rules', '1');
    await open('FAKEROOM');
    await press(false, 'plaza-card-mail');
    fireEvent.click(screen.getByTestId('plaza-card-mail'));
    expect(screen.getByTestId('plaza-mail-thread')).toBeInTheDocument();
    type('plaza-mail-input', 'あそぼう');
    fireEvent.click(screen.getByTestId('plaza-mail-send'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-mail-line').map((el) => el.textContent)).toEqual(['あそぼう', 'おてがみ ありがとう！']));
    fireEvent.click(screen.getByTestId('plaza-mail-back'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-mail-row')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('plaza-mail-close'));
    expect(screen.queryByTestId('plaza-mail-list')).toBeNull();
  });
  it('読んでいない おてがみ の数が、上の ✉ に出る。開いて読むと消える', async () => {
    const { backend } = await open('FAKEROOM');
    // ほかの画面から送った体で、返事（読んでいない 1 通）を作る
    expect(await backend.mailSend('FAKEROOM', 'fake-0', 'やあ')).toBe('ok');
    await waitFor(() => expect(screen.getByTestId('plaza-mail-count').textContent).toBe('1'), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('plaza-mail-open'));
    await waitFor(() => expect(screen.getByTestId('plaza-mail-row').dataset.unread).toBe('1'));
    fireEvent.click(screen.getByTestId('plaza-mail-row'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-mail-line')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('plaza-mail-count')).toBeNull());
  });
});

describe('見た の知らせ（v0.97.0。ひろばを開いたまま アプリを離れても、バッジが残らないように）', () => {
  it('ひろばを はじめて読めたら 1 回（ハートを見た）。読み直しでは呼ばない', async () => {
    const { onSeen, again } = await open('FAKEROOM');
    await waitFor(() => expect(onSeen).toHaveBeenCalledTimes(1));
    again(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSeen).toHaveBeenCalledTimes(1);
  });
  it('読めなかったら呼ばない', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
    vi.spyOn(backend, 'plazaView').mockRejectedValue(new Error('x'));
    const onSeen = vi.fn();
    render(<PlazaScreen backend={backend} room="FAKEROOM" onClose={() => undefined} loadImage={loadImage} loadBackdrop={loadImage} onSeen={onSeen} />);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    expect(onSeen).not.toHaveBeenCalled();
  });
  it('おてがみ を読んだら（mailRead が答えたら）、また呼ぶ', async () => {
    const { backend, onSeen } = await open('FAKEROOM');
    await waitFor(() => expect(onSeen).toHaveBeenCalledTimes(1));
    expect(await backend.mailSend('FAKEROOM', 'fake-0', 'やあ')).toBe('ok');
    await waitFor(() => expect(screen.getByTestId('plaza-mail-count').textContent).toBe('1'), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('plaza-mail-open'));
    await waitFor(() => expect(screen.getByTestId('plaza-mail-row').dataset.unread).toBe('1'));
    expect(onSeen).toHaveBeenCalledTimes(1); // 一覧（mailList）だけでは、見たことにならない
    fireEvent.click(screen.getByTestId('plaza-mail-row'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-mail-line')).toHaveLength(2));
    await waitFor(() => expect(onSeen).toHaveBeenCalledTimes(2));
  });
});

describe('作った子', () => {
  const other: PlazaDoll = { picture: 'data:image/png;base64,OTHER', mine: false, key: 'k-other', pid: 'p-other' };
  it('おはなし を切ると、欄が ひとことに変わる。入れると戻る', async () => {
    const { backend } = await open('FAKEMINE');
    const toggle = vi.spyOn(backend, 'roomChat');
    expect(screen.getByTestId('plaza-chat-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('plaza-chat-toggle'));
    await waitFor(() => expect(screen.getByTestId('plaza-chat-off')).toBeInTheDocument());
    expect(toggle).toHaveBeenLastCalledWith(false);
    expect(screen.queryByTestId('plaza-chat-bar')).toBeNull();
    fireEvent.click(screen.getByTestId('plaza-chat-toggle'));
    await waitFor(() => expect(screen.getByTestId('plaza-chat-bar')).toBeInTheDocument());
  });
  it('作った子でなければ、入り切りのボタンは出ない', async () => {
    await open('FAKEROOM');
    expect(screen.queryByTestId('plaza-chat-toggle')).toBeNull();
  });
  it('札の ⋯ から「ひろばから だす」: 確かめてから、そのドールが消える', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
    vi.spyOn(backend, 'plazaView').mockResolvedValue({ status: 'ok', owner: true, stage: null, dolls: [other], now: 1, talk: false });
    const out = vi.spyOn(backend, 'roomOut').mockResolvedValue(undefined);
    render(<PlazaScreen backend={backend} room="FAKEMINE" onClose={() => undefined} loadImage={loadImage} loadBackdrop={loadImage} />);
    await waitFor(() => expect(canvas().dataset.dolls).toBe('1'));
    await press(false, 'plaza-card-more');
    fireEvent.click(screen.getByTestId('plaza-card-more'));
    fireEvent.click(screen.getByTestId('plaza-card-out'));
    expect(out).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('plaza-out-yes'));
    await waitFor(() => expect(canvas().dataset.dolls).toBe('0'));
    expect(out).toHaveBeenCalledWith('p-other');
  });
});

describe('レビューの直し', () => {
  it('聞くときの chatSince は、サーバーが返した chatAt（重ねる分を、端末では引かない）', async () => {
    const { backend } = await open('FAKEROOM');
    const real = backend.plazaPulse.bind(backend);
    const asked: (number | undefined)[] = [];
    vi.spyOn(backend, 'plazaPulse').mockImplementation(async (input) => {
      asked.push(input.chatSince);
      return { ...(await real(input)), chat: [], chatAt: 5_000_000_000_000 };
    });
    await waitFor(() => expect(asked.length).toBeGreaterThanOrEqual(2), { timeout: 8000 });
    await waitFor(() => expect(asked.at(-1)).toBe(5_000_000_000_000), { timeout: 8000 });
  }, 20_000);
  it('一覧を開き直すと、サーバーの一覧に そろえる（作った子が消した言葉は、ほかの子の画面からも消える）', async () => {
    const { backend } = await open('FAKEROOM');
    type('plaza-chat-input', 'こんにちは');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    fireEvent.click(screen.getByTestId('plaza-rules-ok'));
    await waitFor(() => expect(Number(canvas().dataset.lines)).toBe(2));
    vi.spyOn(backend, 'chatLog').mockResolvedValue([]);
    fireEvent.click(screen.getByTestId('plaza-chat-log-open'));
    await waitFor(() => expect(Number(canvas().dataset.lines)).toBe(0));
    expect(lineTexts()).toEqual([]);
  });
  it('ドールは無いが、前の おてがみ がある子には、✉ が出る（読めるが、書く欄は出ない）', async () => {
    const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0 });
    await backend.account.prepare();
    await backend.account.loginWithPopup('link');
    const view = backend.plazaView.bind(backend);
    vi.spyOn(backend, 'plazaView').mockImplementation(async (room) => ({ ...(await view(room)), box: true }));
    vi.spyOn(backend, 'mailList').mockResolvedValue([{ pid: 'fake-0', last: { text: 'やあ', at: 1, mine: false }, unread: 1, here: true }]);
    vi.spyOn(backend, 'mailRead').mockResolvedValue({ lines: [{ text: 'やあ', at: 1, mine: false }], here: true });
    render(<PlazaScreen backend={backend} room="FAKEROOM" onClose={() => undefined} loadImage={loadImage} loadBackdrop={loadImage} />);
    await waitFor(() => expect(canvas().dataset.ready).toBe('1'));
    fireEvent.click(await screen.findByTestId('plaza-mail-open'));
    fireEvent.click(await screen.findByTestId('plaza-mail-row'));
    await screen.findByTestId('plaza-mail-line');
    expect(screen.queryByTestId('plaza-mail-input')).toBeNull();
  });
});

describe('吹き出し（v0.96.1）', () => {
  it('吹き出しは時間がたっても残る。押すと、その吹き出しだけ閉じる（札は出ない）。その子が また言うと、また出る', async () => {
    const now = vi.spyOn(Date, 'now');
    await open('FAKEROOM');
    type('plaza-chat-input', 'こんにちは');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    fireEvent.click(screen.getByTestId('plaza-rules-ok'));
    await waitFor(() => expect(Number(canvas().dataset.bubbles)).toBe(2));
    // 1 分たっても、消えない
    const later = Date.now() + 60_000;
    now.mockReturnValue(later);
    await new Promise((done) => setTimeout(done, 200));
    expect(Number(canvas().dataset.bubbles)).toBe(2);
    now.mockRestore();
    // 自分の吹き出しを押すと、閉じる
    const bubbles = () => (canvas() as unknown as { plazaBubbles: () => { pid: string; x: number; y: number; mine: boolean }[] }).plazaBubbles();
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    const mine = bubbles().find((b) => b.mine)!;
    fireEvent.pointerDown(canvas(), { clientX: mine.x, clientY: mine.y });
    expect(Number(canvas().dataset.bubbles)).toBe(1);
    expect(screen.queryByTestId('plaza-card')).toBeNull();
    // また言うと、また出る
    type('plaza-chat-input', 'またね');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    await waitFor(() => expect(Number(canvas().dataset.bubbles)).toBe(2));
  });
});

describe('吹き出しを、開き直しても出す（v0.96.5）', () => {
  it('ひろばを閉じて また開くと、さいごの言葉の吹き出しが出る。× で閉じた吹き出しも、入り直すと また出る（v0.99.5）。入ったまま読み直したときは、出ない', async () => {
    const { backend } = await open('FAKEROOM');
    type('plaza-chat-input', 'こんにちは');
    fireEvent.click(screen.getByTestId('plaza-chat-send'));
    fireEvent.click(screen.getByTestId('plaza-rules-ok'));
    await waitFor(() => expect(Number(canvas().dataset.lines)).toBe(2));
    // 閉じて、開き直す
    cleanup();
    const props = { backend, room: 'FAKEROOM', onClose: () => undefined, loadImage, loadBackdrop: loadImage };
    const { rerender } = render(<PlazaScreen {...props} />);
    await waitFor(() => expect(Number(canvas().dataset.bubbles)).toBe(2));
    // 自分の吹き出しを閉じる
    const bubbles = () => (canvas() as unknown as { plazaBubbles: () => { pid: string; x: number; y: number; mine: boolean }[] }).plazaBubbles();
    await waitFor(() => expect(bubbles()).toHaveLength(2));
    const mine = bubbles().find((b) => b.mine)!;
    fireEvent.pointerDown(canvas(), { clientX: mine.x, clientY: mine.y });
    expect(Number(canvas().dataset.bubbles)).toBe(1);
    // 入ったまま読み直しても、閉じたまま
    const log = vi.spyOn(backend, 'chatLog');
    rerender(<PlazaScreen {...props} refresh={1} />);
    await waitFor(() => expect(log).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 300));
    expect(Number(canvas().dataset.bubbles)).toBe(1);
    // 入り直すと、また出る
    cleanup();
    render(<PlazaScreen {...props} />);
    await waitFor(() => expect(Number(canvas().dataset.bubbles)).toBe(2));
  });
});
