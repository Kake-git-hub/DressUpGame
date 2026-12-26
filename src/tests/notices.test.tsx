/**
 * 新着の知らせ（画面の側）: useNotices（聞く・バッジを合わせる・重なりをまとめる）と、知らない ひろば を端末の一覧に足す mergeRooms
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeBackend } from '../cloud/fakeBackend';
import type { FakeBackend } from '../cloud/fakeBackend';
import type { CloudSession, SessionState } from '../cloud/session';
import type { WireNotices } from '../cloud/wire';
import { useNotices } from '../notify/useNotices';
import { ROOMS_MAX, mergeRooms, readRooms, rememberRoom } from '../plaza/rooms';

const NONE: WireNotices = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] };

// バッジの口がある端末のふり
function badgeDevice() {
  const nav = {
    userAgent: 'Mozilla/5.0 (Linux; Android 15)',
    setAppBadge: vi.fn(async () => {}),
    clearAppBadge: vi.fn(async () => {}),
  };
  vi.stubGlobal('navigator', nav);
  return nav;
}

// つなぎ役の代役: 状態（status・jobs・arrivals）と知らせだけ持つ
function stubSession(backend: FakeBackend, status: SessionState['status'] = 'ready') {
  let state = { status, user: null, problem: null, problemCode: null, jobs: [], arrivals: [], newItemIds: [], storeFailed: false, welcome: null } as SessionState;
  const listeners = new Set<() => void>();
  const session = {
    backend,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CloudSession;
  const set = (change: Partial<SessionState>) => {
    state = { ...state, ...change };
    act(() => listeners.forEach((listener) => listener()));
  };
  return { session, set };
}

const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let nav: ReturnType<typeof badgeDevice>;
beforeEach(() => {
  localStorage.clear();
  nav = badgeDevice();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useNotices', () => {
  it('つながっていれば聞いて、まだ見ていない があれば setAppBadge(1)', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    backend.setNotices({ ...NONE, mail: true });
    const { session } = stubSession(backend);
    const { result } = renderHook(() => useNotices(session, 0));
    await waitFor(() => expect(result.current?.mail).toBe(true));
    expect(nav.setAppBadge).toHaveBeenCalledWith(1);
    expect(nav.clearAppBadge).not.toHaveBeenCalled();
  });

  it('ひろばのコメントだけでも setAppBadge(1)', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    backend.setNotices({ ...NONE, chats: ['ABCD2345'] });
    const { session } = stubSession(backend);
    const { result } = renderHook(() => useNotices(session, 0));
    await waitFor(() => expect(result.current?.chats).toEqual(['ABCD2345']));
    expect(nav.setAppBadge).toHaveBeenCalledWith(1);
    expect(nav.clearAppBadge).not.toHaveBeenCalled();
  });

  it('全部 false なら clearAppBadge', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    const { session } = stubSession(backend);
    const { result } = renderHook(() => useNotices(session, 0));
    await waitFor(() => expect(result.current).toEqual(NONE));
    expect(nav.clearAppBadge).toHaveBeenCalled();
    expect(nav.setAppBadge).not.toHaveBeenCalled();
  });

  it('session が無い・つながっていない間は聞かない。つながったら聞く', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    const notices = vi.spyOn(backend, 'notices');
    const { result: none } = renderHook(() => useNotices(null, 0));
    const { session, set } = stubSession(backend, 'connecting');
    const { result } = renderHook(() => useNotices(session, 0));
    await tick();
    expect(notices).not.toHaveBeenCalled();
    expect(none.current).toBeNull();
    expect(result.current).toBeNull();
    set({ status: 'ready' });
    await waitFor(() => expect(result.current).toEqual(NONE));
    expect(notices).toHaveBeenCalledTimes(1);
  });

  it('nudge が変わると聞き直す（見た の操作のあと）', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    backend.setNotices({ ...NONE, hearts: true });
    const { session } = stubSession(backend);
    const notices = vi.spyOn(backend, 'notices');
    const { result, rerender } = renderHook(({ nudge }) => useNotices(session, nudge), { initialProps: { nudge: 0 } });
    await waitFor(() => expect(result.current?.hearts).toBe(true));
    expect(notices).toHaveBeenCalledTimes(1);
    backend.setNotices(NONE);
    rerender({ nudge: 1 });
    await waitFor(() => expect(result.current?.hearts).toBe(false));
    expect(notices).toHaveBeenCalledTimes(2);
    expect(nav.clearAppBadge).toHaveBeenCalled();
  });

  it('画面に戻ったとき（visible）と、仕事・ack が変わったときにも聞き直す', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    const { session, set } = stubSession(backend);
    const notices = vi.spyOn(backend, 'notices');
    renderHook(() => useNotices(session, 0));
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(1));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(2));
    // 仕事が変わらない知らせ（利用者のチケットなど）では、聞かない
    set({ welcome: 3 });
    await tick();
    expect(notices).toHaveBeenCalledTimes(2);
    set({ jobs: [{ id: 'j1', done: true }] as SessionState['jobs'], arrivals: [{ id: 'j1', done: true }] as SessionState['arrivals'] });
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(3));
    // ack（届いた演出を閉じた）で、仕事が消えた
    set({ jobs: [], arrivals: [] });
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(4));
  });

  it('重なった呼び出しは 1 つにまとめる（聞いている間の知らせは、終わってから 1 回だけ聞き直す）', async () => {
    const backend = createFakeBackend({ delayMs: 0 });
    const { session } = stubSession(backend);
    const pending: ((n: WireNotices) => void)[] = [];
    const notices = vi.spyOn(backend, 'notices').mockImplementation(() => new Promise<WireNotices>((resolve) => pending.push(resolve)));
    const { result, rerender } = renderHook(({ nudge }) => useNotices(session, nudge), { initialProps: { nudge: 0 } });
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(1));
    rerender({ nudge: 1 });
    rerender({ nudge: 2 });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tick();
    expect(notices).toHaveBeenCalledTimes(1); // 並べて聞かない
    await act(async () => pending[0]({ ...NONE, collab: true }));
    await waitFor(() => expect(notices).toHaveBeenCalledTimes(2)); // まとめて 1 回だけ聞き直す
    await act(async () => pending[1]({ ...NONE, arrivals: true }));
    await waitFor(() => expect(result.current?.arrivals).toBe(true));
    await tick();
    expect(notices).toHaveBeenCalledTimes(2);
  });

  it('知らない ひろば（rooms）は、mergeRooms で端末の一覧に入る', async () => {
    rememberRoom(localStorage, 'AAAA2222');
    const backend = createFakeBackend({ delayMs: 0 });
    backend.setNotices({ ...NONE, rooms: ['ABCD2345'] });
    const { session } = stubSession(backend);
    const { result } = renderHook(() => useNotices(session, 0));
    await waitFor(() => expect(result.current?.rooms).toEqual(['ABCD2345']));
    expect(mergeRooms(localStorage, result.current!.rooms)).toEqual(['AAAA2222', 'ABCD2345']);
    expect(readRooms(localStorage)).toEqual(['AAAA2222', 'ABCD2345']);
  });

  it('偽物の裏側は、はじめの知らせを options.notices から持つ（E2E の口）', async () => {
    const backend = createFakeBackend({ delayMs: 0, notices: { ...NONE, mail: true, rooms: ['ABCD2345'] } });
    expect(await backend.notices()).toEqual({ ...NONE, mail: true, rooms: ['ABCD2345'] });
  });
});

describe('mergeRooms', () => {
  it('端末の一覧に無い分を後ろに足す（ある分・形のちがう分は足さない）。返り値は足したあとの一覧', () => {
    rememberRoom(localStorage, 'BBBB2222');
    rememberRoom(localStorage, 'AAAA2222'); // 新しい順: AAAA, BBBB
    expect(mergeRooms(localStorage, ['BBBB2222', 'cccc-3333', 'xx', 'DDDD4444'])).toEqual(['AAAA2222', 'BBBB2222', 'CCCC3333', 'DDDD4444']);
    expect(readRooms(localStorage)).toEqual(['AAAA2222', 'BBBB2222', 'CCCC3333', 'DDDD4444']);
  });

  it(`最大 ${ROOMS_MAX} 個（あふれた分は足さない）。足す分が無ければ、書かない`, () => {
    const mine = Array.from({ length: ROOMS_MAX - 1 }, (_, i) => `ROOM${String(i).padStart(4, '0')}`);
    localStorage.setItem('dressup_plaza_rooms', JSON.stringify(mine));
    expect(mergeRooms(localStorage, ['NEWA1111', 'NEWB2222'])).toEqual([...mine, 'NEWA1111']);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    expect(mergeRooms(localStorage, ['NEWA1111'])).toEqual([...mine, 'NEWA1111']);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});
