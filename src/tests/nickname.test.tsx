/**
 * このアプリでの なまえ（v0.89.0）: アカウントの窓の欄（Nickname）。裏側は偽物（fakeBackend）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Nickname } from '../appStudio/Nickname';
import { createFakeBackend, FAKE_FRIEND } from '../cloud/fakeBackend';
import type { FakeOptions } from '../cloud/fakeBackend';
import { createSession } from '../cloud/session';
import type { Library } from '../cloud/library';
import { cleanNickname, NICKNAME_MAX } from '../cloud/wire';

const emptyLibrary = { all: async () => [], put: async () => undefined, remove: async () => undefined } as unknown as Library;
const make = (options: FakeOptions = {}) => {
  const backend = createFakeBackend({ delayMs: 10, image: async () => new Blob(['x'], { type: 'image/png' }), ...options });
  const session = createSession({ backend, library: emptyLibrary, onLibraryChanged: () => undefined, storage: localStorage });
  return { backend, session };
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('cleanNickname', () => {
  it('空白をまとめ、見えない文字を取り、長すぎれば切る。空・文字でない値は null', () => {
    expect(cleanNickname('  は な​こ  ')).toBe('は なこ');
    expect(cleanNickname('a\nb')).toBe('a b');
    expect(cleanNickname('あ'.repeat(30))).toBe('あ'.repeat(NICKNAME_MAX));
    expect([cleanNickname('   '), cleanNickname(''), cleanNickname(3), cleanNickname(null)]).toEqual([null, null, null, null]);
  });
});

describe('Nickname', () => {
  it('まだ決めていなければ「きめてください」。入れて「きめる」で、利用者に入る', async () => {
    const { session } = make();
    render(<Nickname session={session} autoFocus />);
    await waitFor(() => expect(screen.getByTestId('account-nickname-ask')).toBeTruthy());
    const input = screen.getByTestId('account-nickname-input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect((screen.getByTestId('account-nickname-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: '  はなこ ' } });
    fireEvent.click(screen.getByTestId('account-nickname-save'));
    await waitFor(() => expect(screen.getByTestId('account-nickname-message').textContent).toBe('なまえを きめました'));
    expect(session.getState().user?.nickname).toBe('はなこ');
    expect(screen.queryByTestId('account-nickname-ask')).toBeNull();
    expect(input.value).toBe('はなこ');
  });

  it('決めた なまえは、次に開いたときも出る。空にして「きめる」で消える', async () => {
    const first = make();
    await first.backend.setNickname('ゆうと');
    const { session } = make();
    render(<Nickname session={session} />);
    await waitFor(() => expect((screen.getByTestId('account-nickname-input') as HTMLInputElement).value).toBe('ゆうと'));
    expect(screen.getByTestId('account-nickname-save').textContent).toBe('かえる');
    fireEvent.change(screen.getByTestId('account-nickname-input'), { target: { value: 'ゆうき' } });
    fireEvent.click(screen.getByTestId('account-nickname-save'));
    await waitFor(() => expect(screen.getByTestId('account-nickname-message').textContent).toBe('なまえを かえました'));
    expect(session.getState().user?.nickname).toBe('ゆうき');
    fireEvent.change(screen.getByTestId('account-nickname-input'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('account-nickname-save'));
    await waitFor(() => expect(screen.getByTestId('account-nickname-message').textContent).toBe('なまえを けしました'));
    expect(session.getState().user?.nickname).toBeUndefined();
  });

  it('onlyUnset（ログインの知らせの中）: もう決めていれば出さない。まだなら出し、決めたあとも「きめました」まで出たまま', async () => {
    const first = make();
    await first.backend.setNickname('ゆうと');
    const shown = render(<Nickname session={make().session} onlyUnset />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByTestId('account-nickname')).toBeNull();
    shown.unmount();
    localStorage.clear();
    const { session } = make();
    render(<Nickname session={session} onlyUnset />);
    await waitFor(() => expect(screen.getByTestId('account-nickname-ask')).toBeTruthy());
    fireEvent.change(screen.getByTestId('account-nickname-input'), { target: { value: 'はなこ' } });
    fireEvent.click(screen.getByTestId('account-nickname-save'));
    await waitFor(() => expect(screen.getByTestId('account-nickname-message').textContent).toBe('なまえを きめました'));
  });

  it('サーバーが古い版なら、欄を出さない', async () => {
    const { session } = make({ noNickname: true });
    render(<Nickname session={session} />);
    await waitFor(() => expect(session.getState().status).toBe('ready'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId('account-nickname')).toBeNull();
  });
});

describe('偽物の裏側の「だれから」', () => {
  it('くばる・コラボのリンクには、にせの あいての なまえ。古いサーバーなら、来ない', async () => {
    const { backend } = make();
    await backend.signIn();
    expect((await backend.shareView('FAKEGIFT')).from).toBe(FAKE_FRIEND);
    expect((await backend.collabView('FAKECOLLAB')).from).toBe(FAKE_FRIEND);
    const taken = await backend.shareTake('FAKEGIFT');
    expect(taken.status).toBe('ok');
    const info = (await backend.listMyItems()).find((item) => taken.status === 'ok' && item.id === taken.itemId);
    expect(info?.from).toBe(FAKE_FRIEND);
    localStorage.clear();
    const old = make({ noNickname: true }).backend;
    await old.signIn();
    expect((await old.shareView('FAKEGIFT')).from).toBeUndefined();
  });
});
