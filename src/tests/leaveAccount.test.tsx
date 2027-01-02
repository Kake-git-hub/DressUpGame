/**
 * アカウントを消す（v0.110.0）のアプリ側: 画面（LeaveAccount）と、端末の後片付け（leaveAccount・leftElsewhere）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaveAccount } from '../appStudio/LeaveAccount';
import { leaveAccount, leftElsewhere, NOTICE_KEY } from '../cloud/account';
import type { AccountInfo, LoginResult } from '../cloud/account';
import { BackendError } from '../cloud/backend';
import type { MyItem, StudioBackend } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import type { WireLeave, WireLeaveLook } from '../cloud/wire';
import { VIEWER_KEY } from '../content/viewer';

const LOOK: WireLeaveLook = { items: 24, photos: 8, tickets: 12, bought: 9, room: 'ABCD2345', sub: true };
let items: { id: string; owner?: string }[];
let library: Library;
let reload: ReturnType<typeof vi.fn<() => void>>;

function makeBackend(over: { look?: () => Promise<WireLeaveLook>; leave?: () => Promise<WireLeave>; info?: AccountInfo; signIn?: () => Promise<unknown>; redirect?: LoginResult; logout?: () => Promise<void> } = {}) {
  const account = {
    prepare: vi.fn(async () => over.info ?? ({ kind: 'user', providers: ['google'], email: 'a@example.com', name: 'x' } as AccountInfo)),
    startRedirect: vi.fn<(...args: unknown[]) => Promise<LoginResult>>(async () => over.redirect ?? ({ outcome: 'leave-cancelled' } as LoginResult)),
    logout: vi.fn(over.logout ?? (async () => undefined)),
  };
  const backend = {
    account,
    signIn: vi.fn(over.signIn ?? (async () => ({ userCode: 'AAAA' }))),
    leaveLook: vi.fn(over.look ?? (async () => LOOK)),
    leave: vi.fn(over.leave ?? (async (): Promise<WireLeave> => ({ status: 'done' }))),
  };
  return { account, backend };
}
const open = (over: Parameters<typeof makeBackend>[0] = {}) => {
  const made = makeBackend(over);
  const onClose = vi.fn();
  render(<LeaveAccount session={{ backend: made.backend } as unknown as CloudSession} library={library} onClose={onClose} reload={reload} />);
  return { ...made, onClose };
};
const KANJI = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const solve = () => {
  const m = /^十(.) かける (.) は/.exec(screen.getByTestId('leave-question').textContent ?? '');
  return String((10 + KANJI.indexOf(m![1])) * KANJI.indexOf(m![2]));
};
const yes = () => screen.getByTestId('leave-yes') as HTMLButtonElement;
const press = async (answer = '') => {
  await screen.findByTestId('leave-question');
  fireEvent.change(screen.getByTestId('leave-answer'), { target: { value: answer || solve() } });
  fireEvent.click(yes());
};
const message = () => screen.getByTestId('leave-message').textContent;
const deps = (backend: unknown) => ({ backend: backend as StudioBackend, library, session: sessionStorage, local: localStorage, reload, note: () => undefined });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  items = [{ id: 'a1', owner: 'AAAA' }, { id: 'b1', owner: 'BBBB' }, { id: 'c1' }];
  library = { all: async () => [...items] as unknown as MyItem[], put: async () => undefined, remove: async (id) => void (items = items.filter((i) => i.id !== id)) };
  reload = vi.fn<() => void>();
  for (const key of ['dressup_my_sets', 'dressup_plaza_rooms', 'dressup_push_on', 'dressup_equipped_items', 'dressup_push_off', 'dressup_studio_style']) localStorage.setItem(key, 'x');
  localStorage.setItem(VIEWER_KEY, 'AAAA');
});
afterEach(cleanup);

describe('「アカウントを消す」の画面', () => {
  it('本当の数と、残る物を見せる。答えるまで押せない', async () => {
    open();
    expect((await screen.findByTestId('leave-gone')).textContent).toContain('作った服 24 点・写真 8 枚');
    expect(screen.getByTestId('leave-gone').textContent).toContain('チケット 12 枚（うち、買った分 9 枚。返金はありません）');
    expect(screen.getByTestId('leave-gone').textContent).toContain('ABCD2345');
    expect(screen.getByTestId('leave-sub').textContent).toContain('いますぐ止まり');
    expect(screen.getByTestId('leave-title').textContent).toBe('アカウントを消す');
    expect(yes().disabled).toBe(true);
  });
  it('ゲスト: 言い方が変わる。ログインの情報・サブスクの行は出ない', async () => {
    open({ info: { kind: 'guest' }, look: async () => ({ items: 1, photos: 0, tickets: 2, bought: 0 }) });
    expect((await screen.findByTestId('leave-gone')).textContent).not.toMatch(/ログインの情報|返金|あいことば/);
    expect(screen.getByTestId('leave-title').textContent).toBe('この端末で作ったものを消す');
    expect(screen.queryByTestId('leave-sub')).toBeNull();
  });
  it('数を聞けなければ、先へ進めない', async () => {
    open({ look: async () => Promise.reject(new BackendError('offline', 'x')) });
    await waitFor(() => expect(message()).toContain('いまの数を聞けませんでした'));
    expect(screen.queryByTestId('leave-yes')).toBeNull();
  });
  it('答えをまちがえたら、消さない', async () => {
    const { backend } = open();
    await press('1');
    expect(message()).toContain('答えが違います');
    expect(backend.leave).not.toHaveBeenCalled();
  });
  it('消す → ログアウト → 端末の控えと覚えを片付ける → 読み込み直す。着せ替えと、端末の好みは残る', async () => {
    const { backend, account } = open();
    await press();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(backend.leave.mock.invocationCallOrder[0]).toBeLessThan(account.logout.mock.invocationCallOrder[0]);
    expect(items.map((i) => i.id)).toEqual(['b1', 'c1']);
    for (const key of ['dressup_my_sets', 'dressup_plaza_rooms', 'dressup_push_on', VIEWER_KEY]) expect(localStorage.getItem(key), key).toBeNull();
    for (const key of ['dressup_equipped_items', 'dressup_push_off', 'dressup_studio_style']) expect(localStorage.getItem(key), key).toBe('x');
    expect(sessionStorage.getItem(NOTICE_KEY)).toBe('アカウントを消しました');
  });
  it('断られた（サブスク・支払い）: わけを出す。端末は触らない。支払いのときは、数を聞き直す', async () => {
    const { backend, account } = open({ leave: async () => ({ status: 'sub' }) });
    await press();
    await waitFor(() => expect(message()).toContain('サブスクを止められなかった'));
    backend.leave.mockResolvedValueOnce({ status: 'paid' });
    fireEvent.click(yes());
    fireEvent.change(screen.getByTestId('leave-answer'), { target: { value: solve() } });
    fireEvent.click(yes());
    await waitFor(() => expect(backend.leaveLook).toHaveBeenCalledTimes(2));
    expect(message()).toContain('お支払いが、ちょうど届きました');
    expect(account.logout).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(items).toHaveLength(3);
  });
  it('通信が切れた: 分からないと伝える（もう一度押せば、続き）', async () => {
    open({ leave: async () => Promise.reject(new BackendError('unknown', 'x', { uncertain: true })) });
    await press();
    await waitFor(() => expect(message()).toContain('続きから消します'));
    expect(yes().disabled).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
  it('Apple をつないでいる人: 先に Apple の画面へ。やめて戻ったら、何も消さない', async () => {
    const { backend, account } = open({ info: { kind: 'user', providers: ['google', 'apple'], email: '', name: '' } });
    await press();
    await waitFor(() => expect(message()).toContain('何も消していません'));
    expect(account.startRedirect).toHaveBeenCalledWith('leave', { provider: 'apple' });
    expect(backend.leave).not.toHaveBeenCalled();
  });
  it('管理者: 消すボタンを出さない', async () => {
    open({ look: async () => ({ ...LOOK, admin: true }) });
    await screen.findByTestId('leave-gone');
    expect(screen.queryByTestId('leave-yes')).toBeNull();
  });
});

describe('後片付け', () => {
  it('もう消えている（gone）: 片付けて「消しました」', async () => {
    const { backend } = makeBackend({ signIn: async () => Promise.reject(new BackendError('gone', 'x')) });
    expect(await leaveAccount(deps(backend))).toBeNull();
    expect(items.map((i) => i.id)).toEqual(['b1', 'c1']);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('のこりがある（working）・Apple の許可を外せなかった: 文で伝える', async () => {
    const { backend } = makeBackend({ leave: async () => ({ status: 'working' }) });
    await leaveAccount(deps(backend), { appleKept: true });
    expect(sessionStorage.getItem(NOTICE_KEY)).toMatch(/1 時間ほど.*Apple でサインイン/);
  });
  it('ログアウトできなければ、読み込み直さない（同じ所を回り続けない）', async () => {
    const { backend } = makeBackend({ logout: async () => Promise.reject(new Error('x')) });
    await expect(leftElsewhere(deps(backend))).rejects.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });
  it('ほかの端末で消された: 控えを片付けて、知らせて、読み込み直す。この端末で消している間は、重ねない', async () => {
    const { backend, account } = makeBackend({ leave: () => new Promise(() => undefined) });
    await leftElsewhere(deps(backend));
    expect(sessionStorage.getItem(NOTICE_KEY)).toContain('はじめから');
    expect(items.map((i) => i.id)).toEqual(['b1', 'c1']);
    expect(account.logout).toHaveBeenCalledTimes(1);
    void leaveAccount(deps(backend));
    await leftElsewhere(deps(backend));
    expect(account.logout).toHaveBeenCalledTimes(1);
  });
});
