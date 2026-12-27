/**
 * 「なまえを きめてね」の札（v0.103.0）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeBackend } from '../cloud/fakeBackend';
import { NickAsk } from '../home/NickAsk';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function setup(props: { now?: string; onClose?: () => void } = {}) {
  const backend = createFakeBackend({ image: async () => new Blob(['x']), delayMs: 0, planMs: 0, askNick: true });
  await backend.account.prepare();
  await backend.account.loginWithPopup('link');
  const onDone = vi.fn();
  render(<NickAsk backend={backend} onDone={onDone} {...props} />);
  const type = (text: string) => fireEvent.change(screen.getByTestId('nick-input'), { target: { value: text } });
  return { backend, onDone, type };
}
const save = () => screen.getByTestId('nick-save') as HTMLButtonElement;

describe('なまえを きめる', () => {
  it('ログインしていて まだ決めていない人は、nick が空。決めると入る', async () => {
    const { backend, onDone, type } = await setup();
    expect((await backend.signIn()).nick).toBe('');
    type(' ゆい ');
    fireEvent.click(save());
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect((await backend.signIn()).nick).toBe('ゆい');
  });
  it('空・空白だけ・11 文字では、決められない。閉じるボタンは無い', async () => {
    const { type } = await setup();
    expect([save().disabled, screen.queryByTestId('nick-close')]).toEqual([true, null]);
    type('　 ');
    expect(save().disabled).toBe(true);
    type('あいうえおかきくけこさ');
    expect(save().disabled).toBe(true);
    type('🐰いうえおかきくけこ'); // 絵文字も 1 文字
    expect(save().disabled).toBe(false);
  });
  it('うまくいかなければ、わけを出して、もう一度 押せる', async () => {
    const { backend, onDone, type } = await setup();
    vi.spyOn(backend, 'setNick').mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce('refused');
    type('ゆい');
    fireEvent.click(save());
    expect((await screen.findByTestId('nick-error')).textContent).toContain('もういちど');
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId('nick-error').textContent).toBe('この なまえは つかえないよ'));
    expect([onDone.mock.calls.length, save().disabled]).toEqual([0, false]);
  });
  it('変えるときは、いまの なまえ が入っていて、やめられる', async () => {
    const onClose = vi.fn();
    await setup({ now: 'ゆい', onClose });
    expect((screen.getByTestId('nick-input') as HTMLInputElement).value).toBe('ゆい');
    fireEvent.click(screen.getByTestId('nick-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
