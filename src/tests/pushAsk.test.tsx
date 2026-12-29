/**
 * 「おしらせを うけとろう」の札（v0.104.0）
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StudioBackend } from '../cloud/backend';
import { PushAsk } from '../home/PushAsk';
import * as push from '../notify/push';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
const show = () => {
  const onDone = vi.fn();
  render(<PushAsk backend={{} as StudioBackend} onDone={onDone} />);
  return onDone;
};

it('「うけとる」: 押したその場で enablePush。できたら閉じて、オンの印', async () => {
  const enable = vi.spyOn(push, 'enablePush').mockResolvedValue('enabled');
  const onDone = show();
  fireEvent.click(screen.getByTestId('push-ask-yes'));
  expect(enable).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect([push.pushOnHere(), push.pushOffHere()]).toEqual([true, false]);
});
it('端末で断られたら、直し方を出す', async () => {
  vi.spyOn(push, 'enablePush').mockResolvedValue('denied');
  const onDone = show();
  fireEvent.click(screen.getByTestId('push-ask-yes'));
  fireEvent.click(await screen.findByTestId('push-ask-close'));
  expect([onDone.mock.calls.length, push.pushOnHere()]).toEqual([1, false]);
});
it('「うけとらない」は覚えて、もう聞かない', () => {
  const onDone = show();
  fireEvent.click(screen.getByTestId('push-ask-no'));
  expect([onDone.mock.calls.length, push.pushOffHere()]).toEqual([1, true]);
});
