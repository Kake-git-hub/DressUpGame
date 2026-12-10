/**
 * スタジオの「利用者の服」: 1 点を、ほかの利用者へ移す
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Manifest } from '../content/manifest';
import { CloudPanel } from '../studio/CloudPanel';
import { api } from '../studio/api';
import type { CloudItem, CloudUser, Status } from '../studio/api';

const users = [
  { userCode: 'AAAA1111', account: { kind: 'google', email: 'a@example.com' }, createdAt: 1, lastAt: 2, made: 2 },
  { userCode: 'BBBB2222', account: { kind: 'anonymous' }, createdAt: 1, lastAt: 1, made: 1 },
] as CloudUser[];
const items = [
  { id: 'my:1', dollId: 'd', name: 'シャツ', kind: 'clothes', category: 'c', createdAt: 1, notes: [] },
  { id: 'my:2', dollId: 'd', name: 'ピース', kind: 'photo', category: '__pose', createdAt: 2, notes: [] },
] as CloudItem[];
const manifest = { version: 1, dolls: [], backgrounds: [] } as Manifest;

const open = async () => {
  vi.spyOn(api, 'cloudUsers').mockResolvedValue({ users, truncated: false });
  vi.spyOn(api, 'cloudItems').mockResolvedValue({ items });
  render(<CloudPanel status={{ cloud: true } as Status} manifest={manifest} onChanged={() => undefined} onOpen={() => undefined} />);
  fireEvent.click((await screen.findAllByTestId('cloud-user'))[0]);
  await screen.findAllByTestId('cloud-item');
};

afterEach(() => vi.restoreAllMocks());

describe('CloudPanel の「ほかの利用者へ移す」', () => {
  it('利用者コードを書いて、確かめてから移す。移した服は、一覧から消える（写真も移せる）', async () => {
    await open();
    const move = vi.spyOn(api, 'cloudMove').mockResolvedValue({ id: 'my:2', name: 'ピース', toCode: 'BBBB2222' });
    vi.spyOn(window, 'prompt').mockReturnValue(' bbbb-2222 ');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('cloud-move')[1]);
    await waitFor(() => expect(screen.getAllByTestId('cloud-item')).toHaveLength(1));
    expect(move).toHaveBeenCalledWith('AAAA1111', 'my:2', 'BBBB2222');
    expect(confirm.mock.calls[0][0]).toContain('写真「ピース」を、AAAA1111 から BBBB2222（ログインなし）');
    expect(screen.getByTestId('cloud-moved').textContent).toContain('BBBB2222 へ移しました');
  });
  it('やめたら、何もしない。断られたら、理由をその服に出す', async () => {
    await open();
    const move = vi.spyOn(api, 'cloudMove').mockRejectedValue(new Error('この服は、いま交換に出ています'));
    vi.spyOn(window, 'prompt').mockReturnValue('BBBB2222');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByTestId('cloud-move')[0]);
    expect(move).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('cloud-move')[0]);
    expect((await screen.findByTestId('cloud-move-error')).textContent).toContain('交換に出ています');
    expect(screen.getAllByTestId('cloud-item')).toHaveLength(2);
  });
});

describe('CloudPanel の「🎫 配る」（v0.78.0）', () => {
  it('一覧の行のボタン → 枚数を聞く → 確かめる → 配る。残りが、一覧に出る。行は、えらばれない', async () => {
    vi.spyOn(api, 'cloudUsers').mockResolvedValue({ users: users.map((u, i) => ({ ...u, tickets: i + 1 })), truncated: false });
    const items = vi.spyOn(api, 'cloudItems').mockResolvedValue({ items: [] });
    render(<CloudPanel status={{ cloud: true } as Status} manifest={manifest} onChanged={() => undefined} onOpen={() => undefined} />);
    await screen.findAllByTestId('cloud-user');
    expect(screen.getAllByTestId('cloud-tickets').map((x) => x.textContent)).toEqual(['1', '2']);
    const give = vi.spyOn(api, 'cloudTickets').mockResolvedValue({ userCode: 'BBBB2222', tickets: 9 });
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(' 7 ');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('cloud-give')[1]);
    await waitFor(() => expect(screen.getByTestId('cloud-gave').textContent).toContain('BBBB2222 に 7 枚配りました（のこり 9 枚）'));
    expect(give).toHaveBeenCalledWith('BBBB2222', 7);
    expect(prompt.mock.calls[0][0]).toContain('BBBB2222（ログインなし）');
    expect(confirm.mock.calls[0][0]).toContain('チケットを 7 枚配ります');
    expect(screen.getAllByTestId('cloud-tickets').map((x) => x.textContent)).toEqual(['1', '9']);
    expect(items).not.toHaveBeenCalled();
  });
  it('やめた・枚数がおかしいときは、配らない。断られたら、理由を出す', async () => {
    vi.spyOn(api, 'cloudUsers').mockResolvedValue({ users, truncated: false });
    render(<CloudPanel status={{ cloud: true } as Status} manifest={manifest} onChanged={() => undefined} onOpen={() => undefined} />);
    await screen.findAllByTestId('cloud-user');
    expect(screen.getAllByTestId('cloud-tickets')[0].textContent).toBe('—'); // 古いサーバーは、残りを返さない
    const give = vi.spyOn(api, 'cloudTickets').mockRejectedValue(new Error('呼び出しの形が正しくありません'));
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByTestId('cloud-give')[0]);
    for (const bad of ['0', '101', '1.5', 'abc', '']) {
      prompt.mockReturnValue(bad);
      fireEvent.click(screen.getAllByTestId('cloud-give')[0]);
      expect(screen.getByTestId('cloud-give-error').textContent).toContain('1〜100');
    }
    prompt.mockReturnValue('3');
    fireEvent.click(screen.getAllByTestId('cloud-give')[0]);
    expect(give).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('cloud-give')[0]);
    expect((await screen.findByTestId('cloud-give-error')).textContent).toContain('AAAA1111 に配れませんでした: 呼び出しの形が正しくありません');
  });
});
