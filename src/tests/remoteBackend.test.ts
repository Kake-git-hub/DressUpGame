/**
 * 本物の裏側（サーバーの関数を呼ぶ部品）のテスト。通信は、偽の「運び役」に差し替える。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError } from '../cloud/backend';
import type { StudioJob, StudioUser } from '../cloud/backend';
import { noAccount } from '../cloud/account';
import { createRemoteBackend, REASK_MS } from '../cloud/remoteBackend';
import type { StudioTransport } from '../cloud/remoteBackend';
import type { WireFiles, WireItem, WireJob } from '../cloud/wire';

// 知らせの宛先の公開鍵（vapidKey）は、テストごとに差し替える
const vapid = vi.hoisted(() => ({ key: 'VAPID-PUBLIC' }));
vi.mock('../cloud/firebaseConfig', async (original) => ({
  ...(await original<typeof import('../cloud/firebaseConfig')>()),
  get vapidKey() {
    return vapid.key;
  },
}));

const PNG = btoa('png-bytes');
const WEBP = btoa('webp-bytes');
const top = { dollId: 'doll', theme: 'うみ', styleId: 'anime', target: { kind: 'category' as const, categoryId: 'トップス' } };

// 偽のサーバー: 呼び出しを覚え、決めた答えを返す
// api: サーバーの版（null なら、返事に入れない = 前の版のサーバー）
function fakeServer(api: number | null = 2) {
  const user: StudioUser = { userCode: 'ABCD2345', tickets: 3, free: 3, lots: [], admin: false, albumMax: 20 };
  const jobs = new Map<string, WireJob>();
  const calls: Record<string, unknown>[] = [];
  const state = { fail: null as BackendError | null };
  const adopt = { status: 'done' as 'done' | 'wait' | 'used' | 'unknown' | 'refused', tickets: 2, fail: null as BackendError | null };
  const item = (id: string): WireItem => ({
    id,
    dollId: 'doll',
    item: { id, name: 'ふく', category: 'トップス', image: { file: 'files/a.webp', canvasW: 1024, canvasH: 1024, box: { x: 1, y: 2, w: 3, h: 4 } }, thumb: 'files/t.png' },
    createdAt: 5,
    hue: 30,
    order: 7,
    updatedAt: 9,
    notes: ['そでが みじかい'],
  });
  const items: WireItem[] = [];
  const files: WireFiles = { 'files/a.webp': WEBP, 'files/t.png': PNG };
  const transport: StudioTransport = {
    auth: async () => {
      throw new Error('auth は、このテストでは使わない');
    },
    async call<T>(data: Record<string, unknown>): Promise<T> {
      calls.push(data);
      if (state.fail) throw state.fail;
      const job = jobs.get(String(data.jobId));
      const answer = (): unknown => {
        switch (data.op) {
          case 'signIn':
            return { user: { ...user }, ...(api !== null ? { api } : {}) };
          case 'startJob':
            user.tickets -= 1;
            jobs.set('j1', { id: 'j1', dollId: String(data.dollId), done: false, tickets: 1, createdAt: 1, candidates: [{ index: 0, name: 'うみのふく', categoryId: 'トップス', status: 'waiting', notes: [] }] });
            return { jobId: 'j1', cost: 1, user: { ...user } };
          case 'albumMore':
            // 本物と同じ決まり: have が合うときだけ、1 枚引いて 5 枚ふやす
            if (data.have === (user.albumMax - 20) / 5) {
              user.tickets -= 1;
              user.albumMax += 5;
            }
            return { user: { ...user } };
          case 'job':
            if (!job) throw new BackendError('refused', 'この仕事は見つかりません');
            return { job: structuredClone(job), user: { ...user } };
          case 'jobs':
            return { jobs: [...jobs.values()].map((j) => structuredClone(j)), user: { ...user } };
          case 'ack':
            jobs.delete(String(data.jobId));
            return { ok: true };
          case 'items':
            return { items };
          case 'itemFiles':
            return { item: items.find((i) => i.id === data.id) ?? item(String(data.id)), files };
          case 'updateItem':
            return { item: { ...item(String(data.id)), hue: Number(data.hue ?? 30) } };
          case 'orderItems':
            return { items: (data.ids as string[]).map((id, i) => ({ ...item(id), order: 100 - i })) };
          case 'offer':
            return { word: 'word-secret-1' };
          case 'adopt':
            if (adopt.fail) throw adopt.fail;
            if (adopt.status === 'done') user.tickets += adopt.tickets;
            return { status: adopt.status, tickets: adopt.tickets, items: 1, ...(adopt.status === 'done' ? { user: { ...user } } : {}) };
          case 'deleteItem':
            items.splice(0, items.length, ...items.filter((i) => i.id !== data.id));
            return { ok: true };
          default:
            throw new BackendError('refused', 'bad op');
        }
      };
      return answer() as T;
    },
  };
  // サーバーの側で、1 点できた（自分の服になった）ことにする
  const finish = (jobId: string) => {
    const job = jobs.get(jobId)!;
    job.candidates = job.candidates.map((c) => ({ ...c, status: 'kept', itemId: `my:${jobId}-${c.index}-1` }));
    job.done = true;
    items.push(item(`my:${jobId}-0-1`));
  };
  const count = (op: string) => calls.filter((c) => c.op === op).length;
  return { transport, user, jobs, items, calls, state, adopt, finish, count, item };
}

// jsdom の FileReader はタイマーで動くので、本物のタイマーに戻してから読む
const text = async (blob: Blob) =>
  new Promise<string>((resolve) => {
    vi.useRealTimers();
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('本物の裏側', () => {
  it('ログインの段取りは、渡されたものを使う（無ければ運び役の口で作る）', () => {
    const server = fakeServer();
    expect(createRemoteBackend(server.transport, { account: noAccount }).account).toBe(noAccount);
    expect(createRemoteBackend(server.transport).account).not.toBe(noAccount);
  });

  it('ログインの段取り（window を使う）は、裏側を作るときには用意しない。初めて account を見たときに作る（ブラウザでない所 = エミュレーターのテストでも、裏側を作れるように）', () => {
    const server = fakeServer();
    const saved = globalThis.window;
    // ブラウザでない所のまね: window が無い
    Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true });
    try {
      const backend = createRemoteBackend(server.transport);
      expect(typeof backend.signIn).toBe('function'); // 作るだけなら、落ちない
    } finally {
      Object.defineProperty(globalThis, 'window', { value: saved, configurable: true });
    }
    const backend = createRemoteBackend(server.transport);
    expect(backend.account).toBe(backend.account); // 2 回見ても、同じもの
  });
  it('利用者を確かめる。チケットの残りが変わったら、知らせる', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport);
    const seen: number[] = [];
    backend.onUser((u) => seen.push(u.tickets));
    expect(await backend.signIn()).toEqual({ userCode: 'ABCD2345', tickets: 3, free: 3, lots: [], admin: false, albumMax: 20 });
    await backend.startJob(top);
    expect(seen).toEqual([3, 2]);
  });

  it('アルバムの枚数をふやす（v0.69.0）: 版 19 から。いまの回数（have）を付けて呼び、上限が変わったら知らせる。古いサーバーは old-server（呼ばない）。albumMax の無い返事は 20 と読む', async () => {
    const server = fakeServer(19);
    const backend = createRemoteBackend(server.transport);
    const seen: number[] = [];
    backend.onUser((u) => seen.push(u.albumMax));
    expect(await backend.canAlbumMore()).toBe(true);
    expect(await backend.addAlbumRoom()).toMatchObject({ tickets: 2, albumMax: 25 });
    expect(await backend.addAlbumRoom()).toMatchObject({ tickets: 1, albumMax: 30 });
    expect([seen, server.calls.filter((c) => c.op === 'albumMore')]).toEqual([[20, 25, 30], [{ op: 'albumMore', have: 0 }, { op: 'albumMore', have: 1 }]]);

    const old = fakeServer(18);
    const before = createRemoteBackend(old.transport);
    expect(await before.canAlbumMore()).toBe(false);
    expect(((await before.addAlbumRoom().catch((e: unknown) => e)) as BackendError).code).toBe('old-server');
    expect(old.calls.some((c) => c.op === 'albumMore')).toBe(false);

    const bare: StudioTransport = { auth: old.transport.auth, call: async <T,>() => ({ user: { userCode: 'A', tickets: 1, admin: false }, api: 18 }) as T };
    expect((await createRemoteBackend(bare).signIn()).albumMax).toBe(20);
  });

  it('古いサーバー（api が 2 より小さい・無い）では、old-server で断る', async () => {
    for (const api of [1, null]) {
      const error = await createRemoteBackend(fakeServer(api).transport).signIn().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect((error as BackendError).code).toBe('old-server');
      expect((error as BackendError).message).toMatch(/サーバーが古い版です/);
    }
  });

  it('始めたあと、アプリは「進める」を呼ばない。進み具合は、終わるまで聞きに行き、終わったら聞くのをやめる', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport, { pollMs: 1000 });
    const { jobId, cost } = await backend.startJob(top);
    expect([jobId, cost]).toEqual(['j1', 1]);
    const seen: StudioJob[] = [];
    backend.watchJob(jobId, (job) => seen.push(job));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.at(-1)!.candidates[0].status).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2100);
    expect(server.count('job')).toBe(3);
    expect(seen).toHaveLength(1); // 変わっていなければ、知らせない
    server.finish('j1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.at(-1)).toMatchObject({ done: true, candidates: [{ status: 'kept', itemId: 'my:j1-0-1' }] });
    const asked = server.count('job');
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.count('job')).toBe(asked);
    // 呼んだのは、signIn の無い startJob と job だけ
    expect([...new Set(server.calls.map((c) => c.op))]).toEqual(['startJob', 'job']);
  });

  it('見ていない仕事の一覧と、見た印', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport);
    await backend.startJob(top);
    server.finish('j1');
    const jobs = await backend.openJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: 'j1', done: true, candidates: [{ status: 'kept', itemId: 'my:j1-0-1' }] });
    await backend.ackJob('j1');
    expect(server.calls.at(-1)).toEqual({ op: 'ack', jobId: 'j1' });
    expect(await backend.openJobs()).toEqual([]);
  });

  it('自分の服: 一覧（絵なし。色・順番つき）、1 点を絵ごと取る（持ち主の印つき）、消す', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport);
    server.items.push(server.item('my:a'));
    const list = await backend.listMyItems();
    expect(list).toEqual([server.item('my:a')]);
    const full = await backend.fetchMyItem('my:a');
    expect(full).toMatchObject({ id: 'my:a', owner: 'ABCD2345', hue: 30, order: 7, updatedAt: 9, notes: ['そでが みじかい'] });
    expect(full.files['files/a.webp'].type).toBe('image/webp');
    expect(full.files['files/t.png'].type).toBe('image/png');
    await backend.deleteMyItem('my:a');
    expect(await backend.listMyItems()).toEqual([]);
    expect(await text(full.files['files/a.webp'])).toBe('webp-bytes');
  });

  it('服のカテゴリを変える: 版 20 以上のサーバーにだけ送る', async () => {
    const old = createRemoteBackend(fakeServer(19).transport);
    expect(await old.canChangeCategory()).toBe(false);
    await expect(old.updateMyItem('my:a', { category: 'かお' })).rejects.toMatchObject({ code: 'old-server' });
    const server = fakeServer(20);
    const backend = createRemoteBackend(server.transport);
    expect(await backend.canChangeCategory()).toBe(true);
    await backend.updateMyItem('my:a', { category: 'かお' });
    expect(server.calls.at(-1)).toEqual({ op: 'updateItem', id: 'my:a', category: 'かお' });
  });

  it('服を、べつのドールへ移す: 版 23 以上のサーバーにだけ送る', async () => {
    const old = createRemoteBackend(fakeServer(22).transport);
    expect(await old.canMoveDoll()).toBe(false);
    await expect(old.updateMyItem('my:a', { dollId: 'べつ' })).rejects.toMatchObject({ code: 'old-server' });
    const server = fakeServer(23);
    const backend = createRemoteBackend(server.transport);
    expect(await backend.canMoveDoll()).toBe(true);
    await backend.updateMyItem('my:a', { dollId: 'べつ' });
    expect(server.calls.at(-1)).toEqual({ op: 'updateItem', id: 'my:a', dollId: 'べつ' });
  });

  it('色を複数（v0.83.0）: 版 27 以上のサーバーにだけ送る。古いサーバーには、1 色は送れて、複数は old-server（呼ばない）', async () => {
    const before = fakeServer(26);
    const old = createRemoteBackend(before.transport);
    expect([await old.canRainbowColor(), await old.canMultiColor()]).toEqual([true, false]);
    await expect(old.startJob({ ...top, color: 'pink,blue' })).rejects.toMatchObject({ code: 'old-server' });
    expect(before.calls.some((c) => c.op === 'startJob')).toBe(false);
    await old.startJob({ ...top, color: 'blue' });
    const server = fakeServer(27);
    const backend = createRemoteBackend(server.transport);
    expect(await backend.canMultiColor()).toBe(true);
    await backend.startJob({ ...top, color: 'pink,blue' });
    expect(server.calls.find((c) => c.op === 'startJob')).toMatchObject({ color: 'pink,blue' });
  });
  it('にじいろ（v0.78.0）: 版 25 以上のサーバーにだけ送る。古いサーバーには、ほかの色は送れて、にじいろ は old-server（呼ばない）', async () => {
    const before = fakeServer(24);
    const old = createRemoteBackend(before.transport);
    expect([await old.canMainColor(), await old.canRainbowColor()]).toEqual([true, false]);
    await expect(old.startJob({ ...top, color: 'rainbow' })).rejects.toMatchObject({ code: 'old-server' });
    expect(before.calls.some((c) => c.op === 'startJob')).toBe(false);
    await old.startJob({ ...top, color: 'blue' });
    const server = fakeServer(25);
    const backend = createRemoteBackend(server.transport);
    expect(await backend.canRainbowColor()).toBe(true);
    await backend.startJob({ ...top, color: 'rainbow' });
    expect(server.calls.find((c) => c.op === 'startJob')).toMatchObject({ color: 'rainbow' });
  });

  it('くばる: 版 24 以上のサーバーにだけ送る。断りは、status で返す', async () => {
    const old = createRemoteBackend(fakeServer(23).transport);
    expect(await old.canShare()).toBe(false);
    await expect(old.shareOpen('my:a')).rejects.toMatchObject({ code: 'old-server' });
    await expect(old.shareTake('c')).rejects.toMatchObject({ code: 'old-server' });
    const calls: unknown[] = [];
    const answers: Record<string, unknown> = {
      signIn: { api: 24, user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
      shareOpen: { status: 'ok', code: 'c1', left: 9 },
      shareView: { status: 'ok', item: { id: 'my:a', dollId: 'd', name: 'ふく', categoryId: 'トップス', hue: 5, thumb: 'AAAA', thumbType: 'image/webp' } },
      shareTake: { status: 'full' },
    };
    const backend = createRemoteBackend({
      ...fakeServer(24).transport,
      call: async <T,>(data: Record<string, unknown>) => {
        calls.push(data);
        return answers[String(data.op)] as T;
      },
    });
    expect(await backend.canShare()).toBe(true);
    expect(await backend.shareOpen('my:a')).toEqual({ status: 'ok', code: 'c1', left: 9 });
    const view = await backend.shareView('c1');
    expect(view).toMatchObject({ status: 'ok', item: { name: 'ふく', hue: 5 } });
    expect(view.item?.thumb).toBeInstanceOf(Blob);
    expect(await backend.shareTake('c1')).toEqual({ status: 'full' });
    expect(calls.slice(-3)).toEqual([{ op: 'shareOpen', itemId: 'my:a' }, { op: 'shareView', code: 'c1' }, { op: 'shareTake', code: 'c1' }]);
  });

  it('ひろば: 版 28 以上のサーバーにだけ送る。mine の無い行は mine: false', async () => {
    const old = createRemoteBackend(fakeServer(27).transport);
    expect(await old.canPlaza()).toBe(false);
    for (const call of [() => old.plazaPost({ dollId: 'd', picture: 'p' }), () => old.plazaLeave(), () => old.plazaView()]) await expect(call()).rejects.toMatchObject({ code: 'old-server' });
    const calls: unknown[] = [];
    const answers: Record<string, unknown> = {
      signIn: { api: 29, user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
      plazaPost: { status: 'limit' },
      plazaLeave: { ok: true },
      plazaView: { dolls: [{ picture: 'data:image/webp;base64,AAAA', mine: true }, { picture: 'data:image/png;base64,BBBB' }] },
    };
    const backend = createRemoteBackend({
      ...fakeServer(28).transport,
      call: async <T,>(data: Record<string, unknown>) => {
        calls.push(data);
        return answers[String(data.op)] as T;
      },
    });
    expect(await backend.canPlaza()).toBe(true);
    expect(await backend.plazaPost({ dollId: 'd', picture: 'data:image/webp;base64,AAAA' })).toBe('limit');
    await backend.plazaLeave();
    expect(await backend.plazaView()).toEqual({
      status: 'ok',
      owner: false,
      stage: null,
      dolls: [
        { picture: 'data:image/webp;base64,AAAA', mine: true },
        { picture: 'data:image/png;base64,BBBB', mine: false },
      ],
    });
    expect(calls.slice(-3)).toEqual([{ op: 'plazaPost', dollId: 'd', picture: 'data:image/webp;base64,AAAA' }, { op: 'plazaLeave' }, { op: 'plazaView' }]);
    // 版 28 のサーバーには、フレンドひろば の呼び出しを送らない
    expect(await backend.canRoom()).toBe(false);
    for (const call of [() => backend.roomOpen(), () => backend.roomMine(), () => backend.roomClose(), () => backend.roomBackground(null), () => backend.plazaView('ABCD2345'), () => backend.plazaPost({ dollId: 'd', picture: 'p', room: 'ABCD2345' }), () => backend.plazaLeave('ABCD2345')]) await expect(call()).rejects.toMatchObject({ code: 'old-server' });
    expect(await backend.plazaStage(undefined, 5)).toBeNull();
    await expect(backend.startJob({ dollId: 'd', theme: 'うみ', styleId: 'anime', target: { kind: 'background', plaza: true } })).rejects.toMatchObject({ code: 'old-server' });
    // 版 30 までのサーバーには、ハートを送らない（空の返事）
    expect(await backend.canHeart()).toBe(false);
    expect((await backend.plazaPulse({ heart: true })).hearts).toEqual([]);
    expect(calls.some((c) => (c as { op?: string }).op === 'plazaPulse')).toBe(false);
  });

  it('ハート: 版 31 以上のサーバーに送る。ドールの key を受け取る。形のちがうハートは、捨てる', async () => {
    const calls: Record<string, unknown>[] = [];
    const answers: Record<string, unknown> = {
      signIn: { api: 31, user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
      plazaView: { dolls: [{ picture: 'data:image/webp;base64,AAAA', mine: true, key: 'k-me' }, { picture: 'data:image/png;base64,BBBB', key: 'k-a' }] },
      plazaPulse: { now: 5000, hearts: [{ key: 'k-a', at: 4000 }, { key: 7, at: 1 }, null] },
    };
    const backend = createRemoteBackend({
      ...fakeServer(31).transport,
      call: async <T,>(data: Record<string, unknown>) => {
        calls.push(data);
        return answers[String(data.op)] as T;
      },
    });
    expect(await backend.canHeart()).toBe(true);
    expect((await backend.plazaView()).dolls).toEqual([
      { picture: 'data:image/webp;base64,AAAA', mine: true, key: 'k-me' },
      { picture: 'data:image/png;base64,BBBB', mine: false, key: 'k-a' },
    ]);
    expect(await backend.plazaPulse({ heart: true, since: 1000, room: 'ROOM2345' })).toEqual({ now: 5000, hearts: [{ key: 'k-a', at: 4000 }] });
    expect(await backend.plazaPulse({})).toEqual({ now: 5000, hearts: [{ key: 'k-a', at: 4000 }] });
    expect(calls.slice(-2)).toEqual([{ op: 'plazaPulse', room: 'ROOM2345', heart: true, since: 1000 }, { op: 'plazaPulse' }]);
    await backend.plazaPulse({ room: 'ROOM2345', bye: true });
    expect(calls.at(-1)).toEqual({ op: 'plazaPulse', room: 'ROOM2345', bye: true });
  });

  it('ひろばの言葉（v0.96.0）: 版 33 以上のサーバーに送る。古いサーバーには、heartTo・chatSince を付けない', async () => {
    const calls: Record<string, unknown>[] = [];
    const answers: Record<string, unknown> = {
      plazaView: { dolls: [{ picture: 'data:image/webp;base64,AAAA', mine: true, key: 'k-me', pid: 'p-me', hearts: 3 }], now: 123, talk: true, box: true, chatOff: true },
      plazaPulse: { now: 5000, hearts: [{ key: 'k-a', at: 4000, n: 2 }], chat: [{ id: 'c1', pid: 'p-a', text: 'やあ', at: 4500 }, { id: 5 }, { id: 'c2', pid: 'p-me', text: 'うん', at: 4600, mine: true }], mail: 2, chatAt: 4600 },
      chatSend: { status: 'word' },
      chatLog: { lines: [{ id: 'c1', pid: 'p-a', text: 'やあ', at: 4500 }] },
      mailSend: { status: 'nonsense' },
      mailList: { threads: [{ pid: 'p-a', last: { text: 'て', at: 9, mine: false }, unread: 1, here: true }, { pid: 3 }] },
      mailRead: { lines: [{ text: 'て', at: 9, mine: false }], here: true },
      plazaReport: { status: 'limit' },
    };
    const make = (api: number) =>
      createRemoteBackend({
        ...fakeServer(api).transport,
        call: async <T,>(data: Record<string, unknown>) => {
          calls.push(data);
          return (data.op === 'signIn' ? { api, user: { userCode: 'ABCD2345', tickets: 0, admin: false } } : (answers[String(data.op)] ?? { ok: true })) as T;
        },
      });
    const backend = make(33);
    expect(await backend.canChat()).toBe(true);
    expect(await backend.plazaView('ROOM2345')).toMatchObject({ dolls: [{ pid: 'p-me', hearts: 3 }], now: 123, talk: true, box: true, chatOff: true });
    expect(await backend.plazaPulse({ room: 'ROOM2345', heartTo: 'k-a', chatSince: 100 })).toEqual({ now: 5000, hearts: [{ key: 'k-a', at: 4000, n: 2 }], chat: [{ id: 'c1', pid: 'p-a', text: 'やあ', at: 4500, mine: false }, { id: 'c2', pid: 'p-me', text: 'うん', at: 4600, mine: true }], mail: 2, chatAt: 4600 });
    expect(calls.at(-1)).toEqual({ op: 'plazaPulse', room: 'ROOM2345', heartTo: 'k-a', chatSince: 100 });
    expect(await backend.chatSend('ROOM2345', 'x')).toBe('word');
    expect(calls.at(-1)).toEqual({ op: 'chatSend', room: 'ROOM2345', text: 'x' });
    expect(await backend.chatLog('ROOM2345')).toEqual([{ id: 'c1', pid: 'p-a', text: 'やあ', at: 4500, mine: false }]);
    expect(await backend.mailSend('ROOM2345', 'p-a', 'x')).toBe('refused');
    expect(calls.at(-1)).toEqual({ op: 'mailSend', room: 'ROOM2345', to: 'p-a', text: 'x' });
    expect(await backend.mailList('ROOM2345')).toEqual([{ pid: 'p-a', last: { text: 'て', at: 9, mine: false }, unread: 1, here: true }]);
    expect(await backend.mailRead('ROOM2345', 'p-a')).toEqual({ lines: [{ text: 'て', at: 9, mine: false }], here: true });
    expect(calls.at(-1)).toEqual({ op: 'mailRead', room: 'ROOM2345', with: 'p-a' });
    expect(await backend.plazaReport('ROOM2345', { chat: 'c1' })).toBe('limit');
    expect(calls.at(-1)).toEqual({ op: 'plazaReport', room: 'ROOM2345', chat: 'c1' });
    await backend.plazaMute('ROOM2345', 'p-a');
    await backend.chatRemove('ROOM2345', 'c1');
    await backend.roomChat(false);
    await backend.roomOut('p-a');
    expect(calls.slice(-4)).toEqual([{ op: 'plazaMute', room: 'ROOM2345', pid: 'p-a' }, { op: 'chatRemove', room: 'ROOM2345', id: 'c1' }, { op: 'roomChat', on: false }, { op: 'roomOut', pid: 'p-a' }]);
    // 版 32 のサーバー
    const old = make(32);
    expect(await old.canChat()).toBe(false);
    await old.plazaPulse({ room: 'ROOM2345', heartTo: 'k-a', chatSince: 100, since: 5 });
    expect(calls.at(-1)).toEqual({ op: 'plazaPulse', room: 'ROOM2345', since: 5 });
    await expect(old.chatSend('ROOM2345', 'x')).rejects.toMatchObject({ code: 'old-server' });
    await expect(old.mailList('ROOM2345')).rejects.toMatchObject({ code: 'old-server' });
  });

  it('大きい絵（v0.95.0）: 版 32 以上のサーバーから取る。plazaPost に big を付け、plazaView の big の印を受け取る', async () => {
    const calls: Record<string, unknown>[] = [];
    const answers: Record<string, unknown> = {
      plazaView: { dolls: [{ picture: 'data:image/webp;base64,AAAA', key: 'k-a', big: true }, { picture: 'data:image/png;base64,BBBB', key: 'k-b' }] },
      plazaPost: { status: 'ok' },
      plazaBig: { picture: 'data:image/webp;base64,BIGG' },
    };
    const make = (api: number) =>
      createRemoteBackend({
        ...fakeServer(api).transport,
        call: async <T,>(data: Record<string, unknown>) => {
          calls.push(data);
          return (data.op === 'signIn' ? { api, user: { userCode: 'ABCD2345', tickets: 0, admin: false } } : answers[String(data.op)]) as T;
        },
      });
    const backend = make(32);
    expect((await backend.plazaView()).dolls).toEqual([
      { picture: 'data:image/webp;base64,AAAA', mine: false, key: 'k-a', big: true },
      { picture: 'data:image/png;base64,BBBB', mine: false, key: 'k-b' },
    ]);
    expect(await backend.plazaPost({ dollId: 'd', picture: 'data:image/webp;base64,AAAA', big: 'data:image/webp;base64,BIGG' })).toBe('ok');
    expect(calls.at(-1)).toEqual({ op: 'plazaPost', dollId: 'd', picture: 'data:image/webp;base64,AAAA', big: 'data:image/webp;base64,BIGG' });
    expect(await backend.plazaBig('k-a', 'ROOM2345')).toBe('data:image/webp;base64,BIGG');
    expect(calls.at(-1)).toEqual({ op: 'plazaBig', key: 'k-a', room: 'ROOM2345' });
    answers.plazaBig = {};
    expect(await backend.plazaBig('k-b')).toBeNull();
    // 古いサーバーには、聞かない
    const old = make(31);
    calls.length = 0;
    expect(await old.plazaBig('k-a')).toBeNull();
    expect(calls.some((c) => c.op === 'plazaBig')).toBe(false);
  });

  it('フレンドひろば: 版 30 以上のサーバーに送る。room を付ける。背景の絵は、同じ at なら取り直さない', async () => {
    const calls: Record<string, unknown>[] = [];
    const answers: Record<string, unknown> = {
      signIn: { api: 31, user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
      roomOpen: { status: 'ok', code: 'ROOM2345' },
      roomMine: { code: 'ROOM2345', background: true },
      roomClose: { ok: true },
      roomBackground: { status: 'gone' },
      plazaPost: { status: 'gone' },
      plazaLeave: { ok: true },
      plazaView: { dolls: [{ picture: 'data:image/png;base64,BBBB' }], owner: true, stage: { at: 7, horizon: 0.5 } },
      plazaStage: { picture: 'data:image/webp;base64,CCCC' },
    };
    const backend = createRemoteBackend({
      ...fakeServer(29).transport,
      call: async <T,>(data: Record<string, unknown>) => {
        calls.push(data);
        return answers[String(data.op)] as T;
      },
    });
    expect(await backend.canRoom()).toBe(true);
    expect(await backend.roomOpen()).toEqual({ status: 'ok', code: 'ROOM2345' });
    expect(await backend.roomMine()).toEqual({ code: 'ROOM2345', background: true });
    await backend.roomClose();
    expect(await backend.roomBackground('my:bg')).toBe('gone');
    expect(await backend.plazaPost({ dollId: 'd', picture: 'p', room: 'ROOM2345' })).toBe('gone');
    await backend.plazaLeave('ROOM2345');
    expect(await backend.plazaView('ROOM2345')).toEqual({ status: 'ok', owner: true, stage: { at: 7, horizon: 0.5 }, dolls: [{ picture: 'data:image/png;base64,BBBB', mine: false }] });
    expect(calls.slice(-5)).toEqual([{ op: 'roomClose' }, { op: 'roomBackground', itemId: 'my:bg' }, { op: 'plazaPost', dollId: 'd', picture: 'p', room: 'ROOM2345' }, { op: 'plazaLeave', room: 'ROOM2345' }, { op: 'plazaView', room: 'ROOM2345' }]);
    answers.plazaView = { status: 'limit', dolls: [] };
    expect(await backend.plazaView('ZZZZZZZZ')).toEqual({ status: 'limit', owner: false, stage: null, dolls: [] });
    // 背景の絵
    expect(await backend.plazaStage('ROOM2345', 7)).toBe('data:image/webp;base64,CCCC');
    expect(await backend.plazaStage('ROOM2345', 7)).toBe('data:image/webp;base64,CCCC');
    expect(calls.filter((c) => c.op === 'plazaStage')).toEqual([{ op: 'plazaStage', room: 'ROOM2345' }]);
    await backend.plazaStage('ROOM2345', 8);
    await backend.plazaStage(undefined, 8);
    expect(calls.filter((c) => c.op === 'plazaStage')).toEqual([{ op: 'plazaStage', room: 'ROOM2345' }, { op: 'plazaStage', room: 'ROOM2345' }, { op: 'plazaStage' }]);
    answers.plazaStage = {};
    expect(await backend.plazaStage('OTHER234', 1)).toBeNull();
    // ひろば用の背景
    answers.startJob = { jobId: 'j1', cost: 1, user: { userCode: 'ABCD2345', tickets: 0, admin: false } };
    await backend.startJob({ dollId: 'd', theme: 'うみ', styleId: 'anime', target: { kind: 'background', plaza: true } });
    expect(calls.at(-1)).toMatchObject({ op: 'startJob', target: { kind: 'background', plaza: true } });
  });

  it('コラボ: 版 26 以上のサーバーにだけ送る。断りは、status で返す。写しの仕事の印（mirror）は、仕事に付けて返す', async () => {
    const old = createRemoteBackend(fakeServer(25).transport);
    expect(await old.canCollab()).toBe(false);
    expect([await createRemoteBackend(fakeServer(28).transport).canCollabCode(), await createRemoteBackend(fakeServer(29).transport).canCollabCode()]).toEqual([false, true]);
    for (const call of [() => old.collabOpen({ itemIds: ['my:a'] }), () => old.collabMine(), () => old.collabCancel('c'), () => old.collabView('c'), () => old.collabJoin('c', ['my:a'])]) await expect(call()).rejects.toMatchObject({ code: 'old-server' });
    const calls: unknown[] = [];
    const answers: Record<string, unknown> = {
      signIn: { api: 26, user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
      collabOpen: { status: 'ok', code: 'c1', short: '0420' },
      collabMine: { collab: { status: 'joined', jobId: 'j1' } },
      collabCancel: { ok: true },
      collabView: { status: 'ok', code: 'c1', photos: [{ thumb: 'AAAA', thumbType: 'image/webp' }], style: { pose: 'custom', poseText: 'てを つなぐ' } },
      collabJoin: { status: 'ok', jobId: 'm1' },
      jobs: { jobs: [{ id: 'm1', dollId: 'd', done: false, tickets: 0, createdAt: 1, mirror: true, candidates: [] }], user: { userCode: 'ABCD2345', tickets: 0, admin: false } },
    };
    const backend = createRemoteBackend({
      ...fakeServer(26).transport,
      call: async <T,>(data: Record<string, unknown>) => {
        calls.push(data);
        return answers[String(data.op)] as T;
      },
    });
    expect(await backend.canCollab()).toBe(true);
    expect(await backend.collabOpen({ itemIds: ['my:a'], pose: 'peace' })).toEqual({ status: 'ok', code: 'c1', short: '0420' });
    expect(await backend.collabMine()).toEqual({ status: 'joined', jobId: 'j1' });
    await backend.collabCancel('c1');
    const view = await backend.collabView('c1');
    expect([view.status, view.photos?.length, view.photos?.[0] instanceof Blob, view.code, view.style]).toEqual(['ok', 1, true, 'c1', { pose: 'custom', poseText: 'てを つなぐ' }]);
    expect(await backend.collabJoin('c1', ['my:b'])).toEqual({ status: 'ok', jobId: 'm1' });
    expect(calls.slice(-5)).toEqual([{ op: 'collabOpen', itemIds: ['my:a'], pose: 'peace' }, { op: 'collabMine' }, { op: 'collabCancel', code: 'c1' }, { op: 'collabView', code: 'c1', large: true }, { op: 'collabJoin', code: 'c1', itemIds: ['my:b'] }]);
    answers.collabJoin = { status: 'no-tickets' };
    expect(await backend.collabJoin('c1', ['my:b'])).toEqual({ status: 'no-tickets' });
    expect((await backend.openJobs()).map((job) => job.mirror)).toEqual([true]);
  });

  it('服の名前・色・並び順を変える', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport);
    expect((await backend.updateMyItem('my:a', { hue: 90 })).hue).toBe(90);
    expect(server.calls.at(-1)).toEqual({ op: 'updateItem', id: 'my:a', hue: 90 });
    await backend.updateMyItem('my:a', { name: 'ふく' });
    expect(server.calls.at(-1)).toEqual({ op: 'updateItem', id: 'my:a', name: 'ふく' });
    const ordered = await backend.orderMyItems(['my:b', 'my:a']);
    expect(server.calls.at(-1)).toEqual({ op: 'orderItems', ids: ['my:b', 'my:a'] });
    expect(ordered.map((i) => [i.id, i.order])).toEqual([['my:b', 100], ['my:a', 99]]);
  });

  it('聞きに行って失敗しても（つながらない）、見るのをやめない。仕事が無くなっていたら、やめる。見るのをやめたら、聞かない', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport, { pollMs: 1000 });
    const { jobId } = await backend.startJob(top);
    const seen: StudioJob[] = [];
    const stop = backend.watchJob(jobId, (job) => seen.push(job));
    await vi.advanceTimersByTimeAsync(0);
    server.state.fail = new BackendError('offline', 'つながりません');
    await vi.advanceTimersByTimeAsync(3000);
    server.state.fail = null;
    server.finish('j1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.at(-1)!.done).toBe(true);
    stop();

    // 見るのをやめたら、聞かない
    const other = fakeServer();
    const second = createRemoteBackend(other.transport, { pollMs: 1000 });
    await second.startJob(top);
    const unwatch = second.watchJob('j1', () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    unwatch();
    const asked = other.count('job');
    await vi.advanceTimersByTimeAsync(5000);
    expect(other.count('job')).toBe(asked);

    // 仕事が無くなっていたら、やめる
    const gone = fakeServer();
    const third = createRemoteBackend(gone.transport, { pollMs: 1000 });
    third.watchJob('nothing', () => undefined);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gone.count('job')).toBe(1);
  });

  it('サーバーの失敗は、そのまま伝える（チケットが足りない、など）', async () => {
    const server = fakeServer();
    const backend = createRemoteBackend(server.transport);
    server.state.fail = new BackendError('no-tickets', 'チケットが足りません（のこり 0 枚、必要 1 枚）');
    const error = await backend.startJob(top).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackendError);
    expect((error as BackendError).code).toBe('no-tickets');
    expect((error as BackendError).message).toMatch(/のこり 0 枚/);
  });

  describe('チケットを配る', () => {
    it('api が 5 なら、op: giveTickets を、書き方をそろえたコードで呼ぶ。返事の gift を返す', async () => {
      const server = fakeServer(5);
      const call = server.transport.call.bind(server.transport);
      const gifts: Record<string, unknown>[] = [];
      server.transport.call = (async (data: Record<string, unknown>) => {
        if (data.op !== 'giveTickets') return call(data);
        gifts.push(data);
        return { gift: { userCode: 'WXYZ2345', tickets: 8 }, user: { userCode: 'ABCD2345', tickets: 3, admin: true } } as never;
      }) as typeof server.transport.call;
      const backend = createRemoteBackend(server.transport);
      expect(await backend.giveTickets(' wxyz-2345 ', 5)).toEqual({ userCode: 'WXYZ2345', tickets: 8 });
      expect(gifts).toEqual([{ op: 'giveTickets', userCode: 'WXYZ2345', count: 5 }]);
    });
    it('api が 4 のサーバー（交換まで）では、呼ばずに old-server', async () => {
      const server = fakeServer(4);
      const error = await createRemoteBackend(server.transport).giveTickets('WXYZ2345', 1).catch((e: unknown) => e);
      expect((error as BackendError).code).toBe('old-server');
      expect(server.count('giveTickets')).toBe(0);
    });
  });

  describe('引き継ぎ（合い言葉）', () => {
    it('offerHandoff: api が 3 なら、op: offer を呼んで、合い言葉を返す。まだ signIn していなければ、先に signIn する', async () => {
      const server = fakeServer(3);
      const backend = createRemoteBackend(server.transport);
      expect(await backend.offerHandoff()).toBe('word-secret-1');
      expect(server.calls.map((c) => c.op)).toEqual(['signIn', 'offer']);
      expect(server.calls[1]).toEqual({ op: 'offer' });
      // 2 回めは、signIn を繰り返さない（api を覚えている）
      await backend.offerHandoff();
      expect(server.count('signIn')).toBe(1);
      expect(server.count('offer')).toBe(2);
    });
    it('offerHandoff: signIn のあとなら、覚えた api を使う（signIn を重ねない）', async () => {
      const server = fakeServer(3);
      const backend = createRemoteBackend(server.transport);
      await backend.signIn();
      await backend.offerHandoff();
      expect(server.count('signIn')).toBe(1);
    });
    it('offerHandoff: api が 2 のサーバーでは、offer を呼ばずに old-server', async () => {
      const server = fakeServer(2);
      const backend = createRemoteBackend(server.transport);
      const error = await backend.offerHandoff().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect((error as BackendError).code).toBe('old-server');
      expect((error as BackendError).message).toMatch(/サーバーが古い版です/);
      expect(server.count('offer')).toBe(0);
    });
    it('offerHandoff: 返事に合い言葉が無ければ、unknown で失敗する', async () => {
      const server = fakeServer(3);
      const call = server.transport.call.bind(server.transport);
      server.transport.call = (async (data: Record<string, unknown>) => (data.op === 'offer' ? ({} as never) : call(data))) as typeof server.transport.call;
      const error = await createRemoteBackend(server.transport).offerHandoff().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect((error as BackendError).code).toBe('unknown');
    });
    it('adopt: op: adopt と合い言葉を渡し、返事の状態と数を返す。返事の user は、いつもの took（知らせる）', async () => {
      const server = fakeServer(3);
      const backend = createRemoteBackend(server.transport);
      const seen: number[] = [];
      backend.onUser((u) => seen.push(u.tickets));
      expect(await backend.adopt('w1')).toEqual({ status: 'done', tickets: 2, items: 1 });
      expect(server.calls.at(-1)).toEqual({ op: 'adopt', word: 'w1' });
      expect(seen).toEqual([5]);
      expect(await backend.signIn()).toMatchObject({ tickets: 5 });
    });
    it('adopt: user の無い返事（wait・unknown など）でも、状態を返す。利用者は変えない', async () => {
      const server = fakeServer(3);
      const backend = createRemoteBackend(server.transport);
      await backend.signIn();
      const seen: number[] = [];
      backend.onUser((u) => seen.push(u.tickets));
      for (const status of ['wait', 'used', 'unknown', 'refused'] as const) {
        server.adopt.status = status;
        expect(await backend.adopt('w1')).toEqual({ status, tickets: 2, items: 1 });
      }
      expect(seen).toEqual([]);
    });
    it('adopt: サーバーの失敗は、そのまま伝える', async () => {
      const server = fakeServer(3);
      server.adopt.fail = new BackendError('offline', 'つながりません');
      const error = await createRemoteBackend(server.transport).adopt('w1').catch((e: unknown) => e);
      expect((error as BackendError).code).toBe('offline');
    });
  });

  describe('交換', () => {
    const wireItem = (id: string) => ({
      id,
      dollId: 'doll',
      name: 'ふく',
      categoryId: 'トップス',
      hue: 10,
      thumb: PNG,
      thumbType: 'image/png',
    });
    const wireTrade = (extra: Record<string, unknown> = {}) => ({
      id: 't1',
      status: 'joined',
      me: 'a',
      mine: wireItem('my:a'),
      theirs: wireItem('my:b'),
      myAccepted: false,
      theirAccepted: false,
      ...extra,
    });
    // api の版を決めたサーバー + 交換の op に答える運び役
    function tradeServer(api: number, refuse?: string) {
      const server = fakeServer(api);
      const call = server.transport.call.bind(server.transport);
      server.transport.call = (async (data: Record<string, unknown>) => {
        if ((typeof data.op === 'string' && data.op.startsWith('trade')) || data.op === 'trade') server.calls.push(data);
        if (refuse && data.op === 'tradeClaim') throw new BackendError('refused', refuse);
        switch (data.op) {
          case 'tradeOpen':
            return { tradeId: 't1', code: 'ABCD' };
          case 'tradeCode':
            return { code: 'ABCD' };
          case 'tradeClaim':
            return { tradeId: 't2' };
          case 'tradeJoin':
          case 'tradeCancel':
            return { ok: true };
          case 'trade':
            return { trade: wireTrade() };
          case 'tradeAccept':
            return { trade: wireTrade({ myAccepted: true }) };
          default:
            return call(data);
        }
      }) as typeof server.transport.call;
      return server;
    }
    const sent = (server: ReturnType<typeof tradeServer>) => server.calls.filter((c) => String(c.op).startsWith('trade'));

    it('op の名前と引数どおりに呼び、答えを返す', async () => {
      const server = tradeServer(4);
      const backend = createRemoteBackend(server.transport);
      expect(await backend.canTrade()).toBe(true);
      expect(await backend.tradeOpen('my:a')).toEqual({
        tradeId: 't1',
        code: 'ABCD',
      });
      expect(await backend.tradeCode('t1')).toBe('ABCD');
      expect(await backend.tradeClaim('ABCD')).toEqual({ tradeId: 't2' });
      await backend.tradeJoin('t2', 'my:c');
      await backend.tradeCancel('t2');
      expect((await backend.tradeAccept('t1')).myAccepted).toBe(true);
      await backend.trade('t1');
      expect(sent(server)).toEqual([
        { op: 'tradeOpen', itemId: 'my:a' },
        { op: 'tradeCode', tradeId: 't1' },
        { op: 'tradeClaim', code: 'ABCD' },
        { op: 'tradeJoin', tradeId: 't2', itemId: 'my:c' },
        { op: 'tradeCancel', tradeId: 't2' },
        { op: 'tradeAccept', tradeId: 't1' },
        { op: 'trade', tradeId: 't1' },
      ]);
    });

    it('trade: thumb の base64 を Blob に直す。相手の服が無い間は、theirs も無い', async () => {
      const server = tradeServer(4);
      const backend = createRemoteBackend(server.transport);
      const state = await backend.trade('t1');
      expect(state).toMatchObject({
        id: 't1',
        status: 'joined',
        me: 'a',
        myAccepted: false,
        theirAccepted: false,
      });
      expect(state.mine).toMatchObject({
        id: 'my:a',
        dollId: 'doll',
        name: 'ふく',
        categoryId: 'トップス',
        hue: 10,
      });
      expect(state.mine!.thumb.type).toBe('image/png');
      expect(await text(state.mine!.thumb)).toBe('png-bytes');
      expect(state.theirs!.id).toBe('my:b');
    });

    it('trade: mine / theirs が無ければ、キーも作らない', async () => {
      const server = tradeServer(4);
      const call = server.transport.call.bind(server.transport);
      server.transport.call = (async (data: Record<string, unknown>) =>
        data.op === 'trade'
          ? {
              trade: {
                id: 't1',
                status: 'open',
                me: 'a',
                myAccepted: false,
                theirAccepted: false,
              },
            }
          : call(data)) as typeof server.transport.call;
      const state = await createRemoteBackend(server.transport).trade('t1');
      expect('mine' in state).toBe(false);
      expect('theirs' in state).toBe(false);
    });

    it('古いサーバー（api が 4 より小さい）では、呼ばずに old-server。canTrade は false', async () => {
      const server = tradeServer(3);
      const backend = createRemoteBackend(server.transport);
      expect(await backend.canTrade()).toBe(false);
      for (const run of [
        () => backend.tradeOpen('x'),
        () => backend.tradeCode('t'),
        () => backend.tradeClaim('c'),
        () => backend.tradeJoin('t', 'x'),
        () => backend.trade('t'),
        () => backend.tradeAccept('t'),
        () => backend.tradeCancel('t'),
      ]) {
        const error = await run().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BackendError);
        expect((error as BackendError).code).toBe('old-server');
      }
      expect(sent(server)).toEqual([]);
    });

    it('断りの語（trade:理由 日本語）が tradeRefusal に出る。メッセージは、日本語の部分だけ', async () => {
      const server = tradeServer(4, 'trade:expired この合い言葉は、もう使えません');
      const error = await createRemoteBackend(server.transport)
        .tradeClaim('ABCD')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BackendError);
      expect((error as BackendError).code).toBe('refused');
      expect((error as BackendError).tradeRefusal).toBe('expired');
      expect((error as BackendError).message).toBe('この合い言葉は、もう使えません');
    });

    it('知らない断りの語は、tradeRefusal にせず、サーバーの文を出す', async () => {
      const server = tradeServer(4, 'trade:future-reason あたらしい理由');
      const error = await createRemoteBackend(server.transport)
        .tradeClaim('ABCD')
        .catch((e: unknown) => e);
      expect((error as BackendError).tradeRefusal).toBeUndefined();
      expect((error as BackendError).message).toBe('あたらしい理由');
    });

    it('trade: で始まらない断りは、そのまま（tradeRefusal なし）', async () => {
      const server = tradeServer(4, 'ほかの理由');
      const error = await createRemoteBackend(server.transport)
        .tradeClaim('ABCD')
        .catch((e: unknown) => e);
      expect((error as BackendError).message).toBe('ほかの理由');
      expect((error as BackendError).tradeRefusal).toBeUndefined();
    });
  });

  describe('支払い（買う）', () => {
    // api の版を決めたサーバー + 支払いの op に答える運び役
    function payServer(api: number, extra: Record<string, unknown> = {}, refuse?: string) {
      const server = fakeServer(api);
      const call = server.transport.call.bind(server.transport);
      const paid: Record<string, unknown>[] = [];
      server.transport.call = (async (data: Record<string, unknown>) => {
        if (['shop', 'checkout', 'purchase', 'shopAck', 'subscribe', 'subCancel'].includes(String(data.op))) {
          paid.push(data);
          if (refuse) throw new BackendError('refused', refuse);
        }
        switch (data.op) {
          case 'signIn':
            return { ...((await call(data)) as object), ...extra };
          case 'shop':
            return { open: true, packs: [{ id: '10-300', tickets: 10, price: 300 }], announce: [{ session: 's0', tickets: 10 }] };
          case 'checkout':
            return { session: 's1', url: 'https://pay.example/s1', expiresAt: 99 };
          case 'purchase':
            return { status: 'paid', added: 10, tickets: 10, user: { userCode: 'ABCD2345', tickets: 13, free: 3, lots: [{ count: 10, left: 10, expiresAt: 5 }], admin: false } };
          case 'shopAck':
            return { ok: true };
          case 'subscribe':
            return { session: 's2', url: 'https://pay.example/s2', expiresAt: 98 };
          case 'subCancel':
            return { sub: { tickets: 25, price: 500, state: 'ending', nextAt: 7 }, user: { userCode: 'ABCD2345', tickets: 1, free: 1, lots: [], admin: false } };
          default:
            return call(data);
        }
      }) as typeof server.transport.call;
      return { ...server, paid };
    }

    it('op の名前と引数どおりに呼び、答えを返す。買った分は onUser に出る', async () => {
      const server = payServer(6);
      const backend = createRemoteBackend(server.transport);
      expect(await backend.canPay()).toBe(true);
      expect((await backend.shop()).packs).toEqual([{ id: '10-300', tickets: 10, price: 300 }]);
      expect(await backend.checkout('10-300', 1, 2)).toEqual({ session: 's1', url: 'https://pay.example/s1', expiresAt: 99 });
      const seen: StudioUser[] = [];
      backend.onUser((u) => seen.push(u));
      expect(await backend.purchase('s1')).toEqual({ status: 'paid', added: 10, tickets: 10 });
      await backend.shopAck('s1');
      expect(server.paid).toEqual([{ op: 'shop' }, { op: 'checkout', pack: '10-300', adultAt: 1, agreedAt: 2 }, { op: 'purchase', session: 's1' }, { op: 'shopAck', session: 's1' }]);
      expect(seen.at(-1)).toMatchObject({ tickets: 13, free: 3, lots: [{ count: 10, left: 10, expiresAt: 5 }] });
    });

    it('サブスク: shop の plan・sub を渡す（無ければ、付けない）。subscribe・cancelSub の op', async () => {
      const server = payServer(35);
      const plain = await createRemoteBackend(server.transport).shop();
      expect(plain).not.toHaveProperty('plan');
      expect(plain).not.toHaveProperty('sub');
      const call = server.transport.call.bind(server.transport);
      const plan = { id: '25-500', tickets: 25, price: 500 };
      const sub = { tickets: 25, price: 500, state: 'active', nextAt: 6 };
      server.transport.call = (async (data: Record<string, unknown>) => ({ ...((await call(data)) as object), ...(data.op === 'shop' ? { plan, sub } : {}) })) as typeof server.transport.call;
      const backend = createRemoteBackend(server.transport);
      expect(await backend.shop()).toMatchObject({ plan, sub });
      expect(await backend.subscribe('25-500', 1, 2)).toEqual({ session: 's2', url: 'https://pay.example/s2', expiresAt: 98 });
      expect(await backend.cancelSub()).toEqual({ tickets: 25, price: 500, state: 'ending', nextAt: 7 });
      expect(server.paid.slice(-2)).toEqual([{ op: 'subscribe', plan: '25-500', adultAt: 1, agreedAt: 2 }, { op: 'subCancel' }]);
    });

    it('断りの語 subscribed（もう申し込んでいる）も、payRefusal に出る', async () => {
      const refused = (await createRemoteBackend(payServer(35, {}, 'pay:subscribed もう').transport).subscribe('p', 1, 2).catch((e: unknown) => e)) as BackendError;
      expect(refused.payRefusal).toBe('subscribed');
    });

    it('古いサーバー（api が 6 より小さい。5 = 配るまで）では、呼ばずに old-server。canPay は false', async () => {
      const server = payServer(5);
      const backend = createRemoteBackend(server.transport);
      expect(await backend.canPay()).toBe(false);
      for (const run of [() => backend.shop(), () => backend.checkout('p', 1, 2), () => backend.purchase('s'), () => backend.shopAck('s'), () => backend.subscribe('p', 1, 2), () => backend.cancelSub()]) {
        expect(((await run().catch((e: unknown) => e)) as BackendError).code).toBe('old-server');
      }
      expect(server.paid).toEqual([]);
    });

    it('断りの語（pay:理由 日本語）が payRefusal に出る。メッセージは、日本語の部分だけ。知らない語は payRefusal なし', async () => {
      const refused = (await createRemoteBackend(payServer(6, {}, 'pay:login Google でログインすると、買えます').transport).checkout('p', 1, 2).catch((e: unknown) => e)) as BackendError;
      expect(refused).toMatchObject({ code: 'refused', payRefusal: 'login', message: 'Google でログインすると、買えます' });
      const unknown = (await createRemoteBackend(payServer(6, {}, 'pay:newthing なにか').transport).checkout('p', 1, 2).catch((e: unknown) => e)) as BackendError;
      expect(unknown.code).toBe('refused');
      expect(unknown.payRefusal).toBeUndefined();
      expect(unknown.message).toBe('なにか');
    });

    it('signIn の返事の welcome は、onWelcome に 1 回出る（無ければ出ない）', async () => {
      const got: number[] = [];
      const withWelcome = createRemoteBackend(payServer(6, { welcome: 5 }).transport);
      withWelcome.onWelcome((n) => got.push(n));
      await withWelcome.signIn();
      expect(got).toEqual([5]);
      const without = createRemoteBackend(payServer(6).transport);
      without.onWelcome((n) => got.push(n));
      await without.signIn();
      expect(got).toEqual([5]);
    });
  });

  it('サーバーが古く見えるときは、間をおいて聞き直す（開いたまま、サーバーが載せ直されたとき）', async () => {
    vi.useFakeTimers();
    try {
      let api = 23;
      const base = fakeServer(23).transport;
      const asked = { count: 0 };
      const transport: StudioTransport = {
        auth: base.auth,
        call: async <T,>(data: Record<string, unknown>) => {
          if (data.op !== 'signIn') return base.call<T>(data);
          asked.count += 1;
          return { user: { userCode: 'ABCD2345', tickets: 0, admin: false }, api } as T;
        },
      };
      const backend = createRemoteBackend(transport);
      expect(await backend.canShare()).toBe(false);
      api = 24; // 載せ直された
      expect(await backend.canShare()).toBe(false); // すぐには、聞き直さない
      expect(asked.count).toBe(1);
      await vi.advanceTimersByTimeAsync(REASK_MS);
      expect(await backend.canShare()).toBe(true);
      expect(asked.count).toBe(2);
      await vi.advanceTimersByTimeAsync(REASK_MS);
      expect(await backend.canShare()).toBe(true); // 足りていれば、聞き直さない
      expect(asked.count).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('知らせ（notices・pushOn・pushOff・pushState）', () => {
  const EMPTY = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] };
  const registration = { scope: 'reg' } as unknown as ServiceWorkerRegistration;
  // api: サーバーの版。answers: op ごとの答え（投げたいときは Error）。token: pushToken の答え
  function setup(api: number, answers: Record<string, unknown> = {}, token: string | null = 'tok-1', withToken = true) {
    const calls: Record<string, unknown>[] = [];
    const pushToken = vi.fn<(r: ServiceWorkerRegistration, k: string) => Promise<string | null>>(async () => token);
    const transport: StudioTransport = {
      auth: async () => {
        throw new Error('auth は使わない');
      },
      async call<T>(data: Record<string, unknown>): Promise<T> {
        calls.push(data);
        if (data.op === 'signIn') return { user: { userCode: 'ABCD2345', tickets: 1, free: 1, lots: [], admin: false, albumMax: 20 }, api } as T;
        const answer = answers[String(data.op)];
        if (answer instanceof Error) throw answer;
        return answer as T;
      },
      ...(withToken ? { pushToken } : {}),
    };
    const ops = () => calls.filter((c) => c.op !== 'signIn').map((c) => c.op);
    return { backend: createRemoteBackend(transport, { account: noAccount }), calls, ops, pushToken };
  }
  beforeEach(() => {
    vapid.key = 'VAPID-PUBLIC';
  });

  it('api 33 のサーバー: notices は全部 false・rooms 空（op を呼ばない）', async () => {
    const s = setup(33);
    expect(await s.backend.notices()).toEqual(EMPTY);
    expect(s.ops()).toEqual([]);
  });
  it('api 33 のサーバー: pushOn は unsupported（宛先も取らず、op も呼ばない）。pushOff・pushState も op を呼ばない', async () => {
    const s = setup(33);
    expect(await s.backend.pushOn('dev', registration)).toBe('unsupported');
    expect(s.pushToken).not.toHaveBeenCalled();
    await s.backend.pushOff('dev');
    expect(await s.backend.pushState('dev')).toBe(false);
    expect(s.ops()).toEqual([]);
  });
  it('api 34: notices は op の答えをそのまま返す', async () => {
    const answer = { mail: true, hearts: false, collab: true, arrivals: false, rooms: ['abc', 'def'], chats: ['def'] };
    const s = setup(34, { notices: answer });
    expect(await s.backend.notices()).toEqual(answer);
    expect(s.ops()).toEqual(['notices']);
  });
  it('コメントを知らせない前の版のサーバー（chats なし）: chats は空', async () => {
    const s = setup(34, { notices: { mail: true, hearts: false, collab: false, arrivals: false, rooms: ['abc'] } });
    expect(await s.backend.notices()).toEqual({ ...EMPTY, mail: true, rooms: ['abc'] });
  });
  it('notices の答えが壊れていても整える: 真偽は true だけ、rooms・chats は文字列だけ', async () => {
    const s = setup(34, { notices: { mail: 1, hearts: 'true', collab: true, rooms: ['a', 3, null, 'b', {}], chats: [1, 'b'] } });
    expect(await s.backend.notices()).toEqual({ mail: false, hearts: false, collab: true, arrivals: false, rooms: ['a', 'b'], chats: ['b'] });
    const odd = setup(34, { notices: { rooms: 'abc', chats: 'abc' } });
    expect(await odd.backend.notices()).toEqual(EMPTY);
    const none = setup(34, { notices: null });
    expect(await none.backend.notices()).toEqual(EMPTY);
  });
  it('notices の呼び出しが失敗したら、全部 false（投げない）', async () => {
    const s = setup(34, { notices: new BackendError('offline', 'x') });
    expect(await s.backend.notices()).toEqual(EMPTY);
  });
  it('pushOn: 宛先が取れたら、op pushOn に deviceId と token を送って enabled', async () => {
    const s = setup(34, { pushOn: { ok: true } });
    expect(await s.backend.pushOn('dev-1', registration)).toBe('enabled');
    expect(s.pushToken).toHaveBeenCalledWith(registration, 'VAPID-PUBLIC');
    expect(s.calls.find((c) => c.op === 'pushOn')).toEqual({ op: 'pushOn', deviceId: 'dev-1', token: 'tok-1' });
  });
  it('pushOn: vapidKey が空なら unsupported（宛先を取らず、op も呼ばない）', async () => {
    vapid.key = '';
    const s = setup(34, { pushOn: { ok: true } });
    expect(await s.backend.pushOn('dev-1', registration)).toBe('unsupported');
    expect(s.pushToken).not.toHaveBeenCalled();
    expect(s.ops()).toEqual([]);
  });
  it('pushOn: 宛先が null（使えない端末）・運び役に口が無いときは unsupported で、op を呼ばない', async () => {
    const nul = setup(34, { pushOn: { ok: true } }, null);
    expect(await nul.backend.pushOn('dev-1', registration)).toBe('unsupported');
    expect(nul.ops()).toEqual([]);
    const none = setup(34, { pushOn: { ok: true } }, 'tok', false);
    expect(await none.backend.pushOn('dev-1', registration)).toBe('unsupported');
    expect(none.ops()).toEqual([]);
  });
  it('pushOn: サーバーの失敗は、そのまま投げる', async () => {
    const s = setup(34, { pushOn: new BackendError('unknown', 'だめ') });
    await expect(s.backend.pushOn('dev-1', registration)).rejects.toThrow('だめ');
  });
  it('pushOff は op pushOff、pushState は答えの on を返す', async () => {
    const s = setup(34, { pushOff: { ok: true }, pushState: { on: true } });
    await s.backend.pushOff('dev-1');
    expect(await s.backend.pushState('dev-1')).toBe(true);
    expect(s.calls.filter((c) => c.op !== 'signIn')).toEqual([{ op: 'pushOff', deviceId: 'dev-1' }, { op: 'pushState', deviceId: 'dev-1' }]);
    const off = setup(34, { pushState: { on: 'yes' } });
    expect(await off.backend.pushState('dev-1')).toBe(false);
  });
});
