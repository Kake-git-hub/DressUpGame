// @vitest-environment jsdom
// といあわせ・ようぼう の窓と、PC スタジオの一覧（v0.112.0）
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountInfo } from '../cloud/account';
import type { StudioBackend } from '../cloud/backend';
import { InquiryAsk } from '../home/InquiryAsk';
import { InquiryPanel } from '../studio/InquiryPanel';
import { api } from '../studio/api';
import { APP_VERSION } from '../version';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const GOOGLE: AccountInfo = { kind: 'user', providers: ['google'], email: 'me@example.test', name: 'はなこ' };
const APPLE: AccountInfo = { kind: 'user', providers: ['apple'], email: '', name: '' };
const open = (info: AccountInfo, sendInquiry: StudioBackend['sendInquiry'] = async () => 'ok') => {
  const send = vi.fn(sendInquiry);
  const onClose = vi.fn();
  render(<InquiryAsk backend={{ sendInquiry: send, account: { prepare: async () => info } as StudioBackend['account'] }} onClose={onClose} />);
  return { send, onClose };
};
const write = (text: string) => fireEvent.change(screen.getByTestId('inquiry-text'), { target: { value: text } });
const press = () => fireEvent.click(screen.getByTestId('inquiry-send'));

describe('InquiryAsk', () => {
  it('Google の人: アドレスの欄は無い。文・版・端末の種類を送って、お礼を出す', async () => {
    const { send, onClose } = open(GOOGLE);
    await waitFor(() => expect(screen.getByTestId('inquiry-note').textContent).toContain('ログインしている'));
    expect(screen.queryByTestId('inquiry-mail')).toBeNull();
    expect((screen.getByTestId('inquiry-send') as HTMLButtonElement).disabled).toBe(true);
    write(' こまった ');
    press();
    await screen.findByTestId('inquiry-sent');
    expect(send).toHaveBeenCalledWith({ text: 'こまった', version: APP_VERSION, device: navigator.userAgent });
    fireEvent.click(screen.getByTestId('inquiry-done'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('Apple だけの人・ログインしていない人: 欄が出る。書かなくても送れる', async () => {
    for (const info of [APPLE, { kind: 'guest' } as const]) {
      const { send } = open(info);
      fireEvent.change(await screen.findByTestId('inquiry-mail'), { target: { value: ' a@example.test ' } });
      write('ほしい');
      press();
      await screen.findByTestId('inquiry-sent');
      expect(send.mock.calls[0][0]).toMatchObject({ mail: 'a@example.test' });
      cleanup();
      const again = open(info);
      await screen.findByTestId('inquiry-mail');
      write('ほしい');
      press();
      await screen.findByTestId('inquiry-sent');
      expect(again.send.mock.calls[0][0]).not.toHaveProperty('mail');
      cleanup();
    }
  });
  it('送れなかったら、書いた文は残る。つながらないときは、メールの道も出す', async () => {
    let answer: () => Promise<'limit' | 'mail'> = async () => 'limit';
    open({ kind: 'guest' }, () => answer());
    write('たいせつな文');
    press();
    expect((await screen.findByTestId('inquiry-error')).textContent).toContain('ログインすると');
    expect(screen.queryByTestId('inquiry-contact')).toBeNull();
    answer = async () => 'mail';
    press();
    await waitFor(() => expect(screen.getByTestId('inquiry-error').textContent).toContain('メールアドレス'));
    answer = () => Promise.reject(new Error('down'));
    press();
    expect((await screen.findByTestId('inquiry-contact')).getAttribute('href')).toContain('legal/privacy.html#contact');
    expect((screen.getByTestId('inquiry-text') as HTMLTextAreaElement).value).toBe('たいせつな文');
  });
  it('500 文字をこえると、送れない', () => {
    open(GOOGLE);
    write('👗'.repeat(500));
    expect((screen.getByTestId('inquiry-send') as HTMLButtonElement).disabled).toBe(false);
    write('👗'.repeat(501));
    expect((screen.getByTestId('inquiry-send') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('InquiryPanel（PC スタジオ）', () => {
  it('文・アドレス・版・機種が並び、済みで消える。続きは、もっと見る', async () => {
    const one = { id: 'q1', at: 2000, byCode: 'AAAA', text: 'こまった\n<b>', version: '0.112.0', device: 'iPhone', account: { kind: 'google', email: 'me@example.test' } };
    const two = { id: 'q2', at: 1000, byCode: '?', text: 'ほしい', mail: 'a@example.test', account: { kind: 'anonymous' } };
    const list = vi.spyOn(api, 'cloudInquiries').mockImplementation(async (before) => (before === undefined ? { inquiries: [one], more: true } : { inquiries: [two], more: false }));
    const done = vi.spyOn(api, 'cloudInquiryDone').mockResolvedValue({ ok: true });
    render(<InquiryPanel />);
    fireEvent.click(screen.getByTestId('inquiry-admin-open'));
    const first = await screen.findByTestId('inquiry-admin-item');
    for (const text of ['AAAA', 'Google でログイン', 'こまった', '<b>', 'v0.112.0', 'iPhone']) expect(first.textContent).toContain(text);
    expect(first.querySelector('a')!.getAttribute('href')).toBe('mailto:me@example.test');
    fireEvent.click(screen.getByTestId('inquiry-admin-more'));
    await waitFor(() => expect(screen.getAllByTestId('inquiry-admin-item')).toHaveLength(2));
    expect(list).toHaveBeenLastCalledWith(2000);
    expect(screen.getAllByTestId('inquiry-admin-item')[1].textContent).toContain('本人が書いたアドレス');
    fireEvent.click(screen.getAllByTestId('inquiry-admin-done')[0]);
    await waitFor(() => expect(screen.getAllByTestId('inquiry-admin-item')).toHaveLength(1));
    expect(done).toHaveBeenCalledWith('q1');
  });
});
