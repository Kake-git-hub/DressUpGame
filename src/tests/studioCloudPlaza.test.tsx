/**
 * スタジオの「ひろば」: 投稿の一覧・消す（その利用者を、出せなくする）・もどす
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlazaPanel } from '../studio/PlazaPanel';
import { api } from '../studio/api';
import type { CloudPlazaPost, CloudUser } from '../studio/api';

const posts: CloudPlazaPost[] = [
  { userCode: 'AAAA1111', dollId: 'アニメ', createdAt: Date.UTC(2026, 11, 12, 3, 0), picture: 'data:image/webp;base64,AAAA' },
  { userCode: 'BBBB2222', dollId: 'アニメ', createdAt: Date.UTC(2026, 11, 11, 3, 0), picture: 'data:image/png;base64,BBBB' },
];
const users = [
  { userCode: 'AAAA1111', account: { kind: 'google', email: 'a@example.com' }, createdAt: 1, lastAt: 2, made: 2 },
  { userCode: 'CCCC3333', account: { kind: 'google', email: 'c@example.com' }, createdAt: 1, lastAt: 1, made: 1, plazaBlocked: true },
] as CloudUser[];

const open = async (onChanged = vi.fn()) => {
  const list = vi.spyOn(api, 'cloudPlaza').mockResolvedValue({ posts });
  render(<PlazaPanel users={users} onChanged={onChanged} />);
  expect(list).not.toHaveBeenCalled(); // 開くまでは、絵を取りに行かない
  fireEvent.click(screen.getByTestId('plaza-admin-open'));
  await screen.findAllByTestId('plaza-admin-post');
  return { list, onChanged };
};

afterEach(() => vi.restoreAllMocks());

describe('PlazaPanel（PC スタジオの「ひろば」）', () => {
  it('一覧に、絵・利用者コード（メール）・日時が出る', async () => {
    await open();
    const rows = screen.getAllByTestId('plaza-admin-post');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,AAAA');
    expect(rows[0].textContent).toContain('AAAA1111');
    expect(rows[0].textContent).toContain('a@example.com');
    expect(rows[0].textContent).toContain('2026');
    expect(rows[1].textContent).toContain('BBBB2222');
  });

  it('「消す」は確かめてから呼び、一覧から消える。やめたら、何もしない', async () => {
    const { onChanged } = await open();
    const remove = vi.spyOn(api, 'cloudPlazaRemove').mockResolvedValue({ ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByTestId('plaza-admin-remove')[0]);
    expect(remove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('plaza-admin-remove')[0]);
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-post')).toHaveLength(1));
    expect(remove).toHaveBeenCalledWith('AAAA1111');
    expect(confirm.mock.calls[1][0]).toContain('AAAA1111');
    expect(confirm.mock.calls[1][0]).toContain('出せなく');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('消せなかったら、理由を出して、一覧に残す', async () => {
    await open();
    vi.spyOn(api, 'cloudPlazaRemove').mockRejectedValue(new Error('つながりません'));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('plaza-admin-remove')[0]);
    expect((await screen.findByTestId('plaza-admin-error')).textContent).toContain('つながりません');
    expect(screen.getAllByTestId('plaza-admin-post')).toHaveLength(2);
  });

  it('止められている利用者が出て、「もどす」で呼ぶ', async () => {
    const onChanged = vi.fn();
    render(<PlazaPanel users={users} onChanged={onChanged} />);
    const blocked = screen.getAllByTestId('plaza-admin-blocked');
    expect(blocked).toHaveLength(1);
    expect(blocked[0].textContent).toContain('CCCC3333');
    const unblock = vi.spyOn(api, 'cloudPlazaUnblock').mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByTestId('plaza-admin-unblock'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(unblock).toHaveBeenCalledWith('CCCC3333');
  });

  it('投稿が無ければ、そう書く', async () => {
    vi.spyOn(api, 'cloudPlaza').mockResolvedValue({ posts: [] });
    render(<PlazaPanel users={[]} onChanged={() => undefined} />);
    fireEvent.click(screen.getByTestId('plaza-admin-open'));
    expect((await screen.findByTestId('plaza-admin-empty')).textContent).toContain('ありません');
  });

  it('まだ古い投稿があるときだけ「もっと見る」が出て、続きを足す', async () => {
    const { list } = await open();
    expect(screen.queryByTestId('plaza-admin-more')).toBeNull(); // more が無ければ、出ない
    const older: CloudPlazaPost = { userCode: 'DDDD4444', dollId: 'アニメ', createdAt: 5, picture: 'data:image/png;base64,DDDD' };
    list.mockResolvedValueOnce({ posts, more: true }).mockResolvedValueOnce({ posts: [older], more: false });
    fireEvent.click(screen.getByTestId('plaza-admin-open')); // 読み直す
    fireEvent.click(await screen.findByTestId('plaza-admin-more'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-post')).toHaveLength(3));
    expect(list).toHaveBeenLastCalledWith(posts[1].createdAt); // いちばん古い投稿の時刻から
    expect(screen.getAllByTestId('plaza-admin-post')[2].textContent).toContain('DDDD4444');
    expect(screen.queryByTestId('plaza-admin-more')).toBeNull();
  });
});
