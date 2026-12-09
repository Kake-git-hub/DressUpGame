/**
 * PWA自動更新のユニットテスト
 * アプリを開いたとき・画面に戻ったときに更新を確認する
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CHECK_MS, setupAutoUpdate, SWAP_MS } from '../pwaUpdate';
import type { RegisterSW } from '../pwaUpdate';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

// registerSW の代役。登録完了を任意のタイミングで起こせる
function fakeRegister() {
  const update = vi.fn(async () => {});
  let registered: ((reg: { update: () => Promise<void> } | undefined) => void) | undefined;
  const register: RegisterSW = (options) => {
    registered = (reg) => options.onRegisteredSW?.('sw.js', reg as ServiceWorkerRegistration | undefined);
    return async () => {};
  };
  return { register, update, complete: () => registered?.({ update }), completeWithout: () => registered?.(undefined) };
}

describe('setupAutoUpdate', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    setVisibility('visible');
  });

  it('登録が済んだらすぐ更新を確認する（アプリを開いたとき）', () => {
    const f = fakeRegister();
    dispose = setupAutoUpdate(f.register);
    expect(f.update).not.toHaveBeenCalled();
    f.complete();
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  it('画面に戻ってきたら更新を確認する', () => {
    const f = fakeRegister();
    dispose = setupAutoUpdate(f.register);
    f.complete();
    setVisibility('hidden');
    expect(f.update).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(f.update).toHaveBeenCalledTimes(2);
  });

  it('登録前に画面へ戻っても何も起きない', () => {
    const f = fakeRegister();
    dispose = setupAutoUpdate(f.register);
    setVisibility('visible');
    expect(f.update).not.toHaveBeenCalled();
  });

  it('Service Worker が使えない環境（登録なし）でも落ちない', () => {
    const f = fakeRegister();
    dispose = setupAutoUpdate(f.register);
    f.completeWithout();
    expect(() => setVisibility('visible')).not.toThrow();
  });

  it('更新確認が失敗（オフライン）しても例外を外に出さない', async () => {
    const f = fakeRegister();
    f.update.mockRejectedValue(new Error('offline'));
    dispose = setupAutoUpdate(f.register);
    f.complete();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.update).toHaveBeenCalledTimes(1);
  });

  it('immediate: true で登録する（読み込み完了を待たずに登録）', () => {
    const register = vi.fn<RegisterSW>(() => async () => {});
    dispose = setupAutoUpdate(register);
    expect(register.mock.calls[0][0].immediate).toBe(true);
  });

  describe('開いたときの幕', () => {
    const controller = (on: boolean) => Object.defineProperty(navigator, 'serviceWorker', { value: on ? { controller: {} } : undefined, configurable: true });
    function curtainOf() {
      const calls: string[] = [];
      return { calls, curtain: { show: (updating: boolean) => void calls.push(updating ? 'updating' : 'show'), hide: () => void calls.push('hide') } };
    }
    function register(reg: object | undefined) {
      const fn: RegisterSW = (options) => (options.onRegisteredSW?.('sw.js', reg as ServiceWorkerRegistration | undefined), undefined);
      return fn;
    }
    afterEach(() => {
      controller(false);
      vi.useRealTimers();
    });

    it('はじめての端末（前の版が無い）では、出さない', () => {
      controller(false);
      const c = curtainOf();
      dispose = setupAutoUpdate(register({ update: async () => {} }), c.curtain);
      expect(c.calls).toEqual([]);
    });
    it('新しい版が無ければ、確認が済んだら上げる', async () => {
      controller(true);
      const c = curtainOf();
      dispose = setupAutoUpdate(register({ update: async () => {}, installing: null, waiting: null }), c.curtain);
      await Promise.resolve();
      await Promise.resolve();
      expect(c.calls).toEqual(['show', 'hide']);
    });
    it('新しい版が見つかったら「あたらしく しているよ」のまま待つ。入れ替わらなければ、あきらめて上げる', async () => {
      vi.useFakeTimers();
      controller(true);
      const c = curtainOf();
      dispose = setupAutoUpdate(register({ update: async () => {}, installing: {}, waiting: null }), c.curtain);
      await vi.advanceTimersByTimeAsync(CHECK_MS + 100);
      expect(c.calls).toEqual(['show', 'updating']);
      await vi.advanceTimersByTimeAsync(SWAP_MS);
      expect(c.calls).toEqual(['show', 'updating', 'hide']);
    });
    it('確認が返ってこなくても、CHECK_MS で上げる。確認に失敗しても、上げる', async () => {
      vi.useFakeTimers();
      controller(true);
      const c = curtainOf();
      dispose = setupAutoUpdate(register({ update: () => new Promise(() => {}) }), c.curtain);
      await vi.advanceTimersByTimeAsync(CHECK_MS);
      expect(c.calls).toEqual(['show', 'hide']);
      dispose();
      const d = curtainOf();
      dispose = setupAutoUpdate(register({ update: async () => Promise.reject(new Error('x')) }), d.curtain);
      await vi.advanceTimersByTimeAsync(0);
      expect(d.calls).toEqual(['show', 'hide']);
    });
  });
});
