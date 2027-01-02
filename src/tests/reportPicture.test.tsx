// 「へんな えを しらせる」（v0.111.0）
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReportPicture } from '../components/ReportPicture';

const setup = (over: { can?: boolean; answer?: () => Promise<'ok' | 'limit' | 'refused'> } = {}) => {
  const backend = { canReportPicture: vi.fn(async () => over.can ?? true), reportItem: vi.fn(over.answer ?? (async () => 'ok' as const)) };
  render(<ReportPicture backend={backend} itemId="my:1" />);
  return backend;
};
const said = () => screen.findByTestId('report-picture-said').then((el) => el.textContent);

describe('へんな えを しらせる', () => {
  it('1 回たずねてから送る。送れたら お礼だけ（もう一度は押せない）', async () => {
    const backend = setup();
    fireEvent.click(await screen.findByTestId('report-picture-open'));
    expect(backend.reportItem).not.toHaveBeenCalled();
    expect(screen.getByTestId('report-picture-ask').textContent).toContain('かいた ことば');
    fireEvent.click(screen.getByTestId('report-picture-yes'));
    expect(await said()).toContain('しらせたよ');
    expect(backend.reportItem).toHaveBeenCalledExactlyOnceWith('my:1');
    expect(screen.queryByTestId('report-picture-open')).toBeNull();
  });
  it('やめる: 送らない', async () => {
    const backend = setup();
    fireEvent.click(await screen.findByTestId('report-picture-open'));
    fireEvent.click(screen.getByTestId('report-picture-no'));
    expect(screen.getByTestId('report-picture-open')).toBeTruthy();
    expect(backend.reportItem).not.toHaveBeenCalled();
  });
  it('つながらないときは、わけを出して、もう一度 押せる', async () => {
    setup({ answer: async () => Promise.reject(new Error('offline')) });
    fireEvent.click(await screen.findByTestId('report-picture-open'));
    fireEvent.click(screen.getByTestId('report-picture-yes'));
    expect(await said()).toContain('つながらない');
    expect(screen.getByTestId('report-picture-open')).toBeTruthy();
  });
  it('1 日の上限・古いサーバー', async () => {
    setup({ answer: async () => 'limit' });
    fireEvent.click(await screen.findByTestId('report-picture-open'));
    fireEvent.click(screen.getByTestId('report-picture-yes'));
    expect(await said()).toContain('また あした');
  });
  it('古いサーバーでは、何も出さない', async () => {
    const backend = setup({ can: false });
    await waitFor(() => expect(backend.canReportPicture).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('report-picture')).toBeNull();
  });
});
