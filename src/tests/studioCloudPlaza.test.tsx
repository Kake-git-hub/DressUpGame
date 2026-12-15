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

  // ── v0.92.0: フレンドひろば と、みんなのひろば の背景 ──
  const rooms = [
    { code: 'ABCD2345', userCode: 'AAAA1111', createdAt: Date.UTC(2026, 11, 10), lastAt: Date.UTC(2026, 11, 12), background: true },
    { code: 'WXYZ6789', userCode: 'BBBB2222', createdAt: Date.UTC(2026, 11, 9), lastAt: Date.UTC(2026, 11, 9), background: false },
  ];
  const openRooms = async (onChanged = vi.fn()) => {
    const list = vi.spyOn(api, 'cloudRooms').mockResolvedValue({ rooms, more: false });
    render(<PlazaPanel users={users} onChanged={onChanged} />);
    expect(list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('plaza-admin-rooms-open'));
    await screen.findAllByTestId('plaza-admin-room');
    return { list, onChanged };
  };

  it('フレンドひろば の一覧に、あいことば・作った人（メール）・日時・背景の有無が出る', async () => {
    await openRooms();
    const rows = screen.getAllByTestId('plaza-admin-room');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('ABCD2345');
    expect(rows[0].textContent).toContain('AAAA1111');
    expect(rows[0].textContent).toContain('a@example.com');
    expect(rows[0].textContent).toContain('背景あり');
    expect(rows[1].textContent).not.toContain('背景あり');
  });

  it('「のぞく」で、その ひろば の背景とドールが出る', async () => {
    await openRooms();
    const look = vi.spyOn(api, 'cloudRoomLook').mockResolvedValue({ background: 'data:image/webp;base64,BGBG', dolls: [{ userCode: 'AAAA1111', createdAt: 5, picture: 'data:image/webp;base64,DOLL' }] });
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-look')[0]);
    expect((await screen.findByTestId('plaza-admin-room-bg')).getAttribute('src')).toBe('data:image/webp;base64,BGBG');
    expect(look).toHaveBeenCalledWith('ABCD2345');
    const dolls = screen.getAllByTestId('plaza-admin-room-doll');
    expect(dolls).toHaveLength(1);
    expect(dolls[0].querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,DOLL');
    expect(dolls[0].textContent).toContain('AAAA1111');
  });

  it('ひろば を「消す」は確かめてから呼び、一覧から消える（作った人は、出せなくなる）', async () => {
    const { onChanged } = await openRooms();
    const remove = vi.spyOn(api, 'cloudRoomRemove').mockResolvedValue({ ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-remove')[0]);
    expect(remove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-remove')[0]);
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-room')).toHaveLength(1));
    expect(remove).toHaveBeenCalledWith('ABCD2345');
    expect(confirm.mock.calls[1][0]).toContain('ABCD2345');
    expect(confirm.mock.calls[1][0]).toContain('出せなく');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('ひろば の一覧が読めなければ、理由を出す。無ければ、そう書く。続きは「もっと見る」', async () => {
    const list = vi.spyOn(api, 'cloudRooms').mockRejectedValueOnce(new Error('つながりません'));
    render(<PlazaPanel users={users} onChanged={() => undefined} />);
    fireEvent.click(screen.getByTestId('plaza-admin-rooms-open'));
    expect((await screen.findByTestId('plaza-admin-error')).textContent).toContain('つながりません');
    list.mockResolvedValueOnce({ rooms: [], more: false });
    fireEvent.click(screen.getByTestId('plaza-admin-rooms-open'));
    expect((await screen.findByTestId('plaza-admin-rooms-empty')).textContent).toContain('ありません');
    list.mockResolvedValueOnce({ rooms: [rooms[0]], more: true }).mockResolvedValueOnce({ rooms: [rooms[1]], more: false });
    fireEvent.click(screen.getByTestId('plaza-admin-rooms-open'));
    fireEvent.click(await screen.findByTestId('plaza-admin-rooms-more'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-room')).toHaveLength(2));
    expect(list).toHaveBeenLastCalledWith(rooms[0].createdAt);
    expect(screen.queryByTestId('plaza-admin-rooms-more')).toBeNull();
  });

  const backgrounds = [
    { id: 'bg/こうえん', name: 'こうえん', thumb: 't1.webp' },
    { id: 'bg/うみ', name: 'うみ', thumb: 't2.webp' },
  ];
  it('みんなのひろば の背景: いまの絵が出て、スタジオの背景から置ける（ひろば用の印つき）。外せる', async () => {
    const now = vi.spyOn(api, 'cloudPlazaStage').mockResolvedValue({});
    const set = vi.spyOn(api, 'cloudPlazaStageSet').mockResolvedValue({ ok: true });
    render(<PlazaPanel users={users} backgrounds={backgrounds} onChanged={() => undefined} />);
    expect(now).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('plaza-admin-stage-open'));
    expect((await screen.findByTestId('plaza-admin-stage-none')).textContent).toContain('ありません');
    expect(screen.queryByTestId('plaza-admin-stage-clear')).toBeNull();
    // 置く: 選んだ背景と、「ひろば用」の印を送り、いまの絵を読み直す
    now.mockResolvedValue({ stage: { at: 9, horizon: 0.5 }, picture: 'data:image/webp;base64,STAGE' });
    fireEvent.change(screen.getByTestId('plaza-admin-stage-pick'), { target: { value: 'bg/うみ' } });
    fireEvent.click(screen.getByTestId('plaza-admin-stage-wide'));
    fireEvent.click(screen.getByTestId('plaza-admin-stage-set'));
    expect((await screen.findByTestId('plaza-admin-stage-now')).getAttribute('src')).toBe('data:image/webp;base64,STAGE');
    expect(set).toHaveBeenCalledWith('bg/うみ', true);
    // 外す
    now.mockResolvedValue({});
    fireEvent.click(screen.getByTestId('plaza-admin-stage-clear'));
    await screen.findByTestId('plaza-admin-stage-none');
    expect(set).toHaveBeenLastCalledWith(null, false);
  });

  it('みんなのひろば の背景を置けなかったら、理由を出す', async () => {
    vi.spyOn(api, 'cloudPlazaStage').mockResolvedValue({});
    vi.spyOn(api, 'cloudPlazaStageSet').mockRejectedValue(new Error('大きすぎます'));
    render(<PlazaPanel users={users} backgrounds={backgrounds} onChanged={() => undefined} />);
    fireEvent.click(screen.getByTestId('plaza-admin-stage-open'));
    await screen.findByTestId('plaza-admin-stage-none');
    fireEvent.click(screen.getByTestId('plaza-admin-stage-set'));
    expect((await screen.findByTestId('plaza-admin-error')).textContent).toContain('大きすぎます');
  });
  // ── v0.96.0: つうほう と、のぞく の おはなし ──
  const reports = [
    { id: 'r1', at: Date.UTC(2026, 11, 14, 3, 0), room: 'ABCD2345', kind: 'chat' as const, byCode: 'AAAA1111', aboutCode: 'BBBB2222', lines: [{ fromCode: 'BBBB2222', text: 'いやな ことば', at: Date.UTC(2026, 11, 14, 2, 59) }] },
    { id: 'r2', at: Date.UTC(2026, 11, 13, 3, 0), room: 'WXYZ6789', kind: 'mail' as const, byCode: 'BBBB2222', aboutCode: 'AAAA1111', lines: [] },
  ];
  const openReports = async (onChanged = vi.fn()) => {
    const list = vi.spyOn(api, 'cloudReports').mockResolvedValue({ reports, more: false });
    render(<PlazaPanel users={users} onChanged={onChanged} />);
    expect(list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('plaza-admin-reports-open'));
    await screen.findAllByTestId('plaza-admin-report');
    return { list, onChanged };
  };

  it('つうほう の一覧に、知らせた人・相手（メール）・ひろば・種類・そのときの言葉が出る', async () => {
    await openReports();
    const rows = screen.getAllByTestId('plaza-admin-report');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('AAAA1111');
    expect(rows[0].textContent).toContain('BBBB2222');
    expect(rows[0].textContent).toContain('a@example.com');
    expect(rows[0].textContent).toContain('ABCD2345');
    expect(rows[0].textContent).toContain('チャット');
    expect(rows[0].textContent).toContain('いやな ことば');
    expect(rows[1].textContent).toContain('おてがみ');
  });

  it('つうほう を「済み」にすると、一覧から消える', async () => {
    await openReports();
    const done = vi.spyOn(api, 'cloudReportDone').mockResolvedValue({ ok: true });
    fireEvent.click(screen.getAllByTestId('plaza-admin-report-done')[0]);
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-report')).toHaveLength(1));
    expect(done).toHaveBeenCalledWith('r1');
  });

  it('つうほう の相手を「消す」は確かめてから呼ぶ（その人は、ひろばに出せなくなる）。つうほう は残る', async () => {
    const { onChanged } = await openReports();
    const remove = vi.spyOn(api, 'cloudPlazaRemove').mockResolvedValue({ ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getAllByTestId('plaza-admin-report-remove')[0]);
    expect(remove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getAllByTestId('plaza-admin-report-remove')[0]);
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(remove).toHaveBeenCalledWith('BBBB2222');
    expect(confirm.mock.calls[1][0]).toContain('BBBB2222');
    expect(screen.getAllByTestId('plaza-admin-report')).toHaveLength(2);
  });

  it('つうほう が読めなければ、理由を出す。無ければ、そう書く。続きは「もっと見る」', async () => {
    const list = vi.spyOn(api, 'cloudReports').mockRejectedValueOnce(new Error('つながりません'));
    render(<PlazaPanel users={users} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByTestId('plaza-admin-reports-open'));
    expect((await screen.findByTestId('plaza-admin-error')).textContent).toContain('つながりません');
    list.mockResolvedValueOnce({ reports: [], more: false });
    fireEvent.click(screen.getByTestId('plaza-admin-reports-open'));
    expect((await screen.findByTestId('plaza-admin-reports-empty')).textContent).toContain('ありません');
    list.mockResolvedValueOnce({ reports: [reports[0]], more: true }).mockResolvedValueOnce({ reports: [reports[1]], more: false });
    fireEvent.click(screen.getByTestId('plaza-admin-reports-open'));
    fireEvent.click(await screen.findByTestId('plaza-admin-reports-more'));
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-report')).toHaveLength(2));
    expect(list).toHaveBeenLastCalledWith(reports[0].at);
    expect(screen.queryByTestId('plaza-admin-reports-more')).toBeNull();
  });

  it('「のぞく」で、その ひろば の おはなし（だれが・なんと・いつ）が出る。無ければ、そう書く', async () => {
    await openRooms();
    const look = vi.spyOn(api, 'cloudRoomLook').mockResolvedValue({ dolls: [], chat: [{ userCode: 'AAAA1111', text: 'こんにちは', at: Date.UTC(2026, 11, 14, 3, 0) }] });
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-look')[0]);
    const lines = await screen.findAllByTestId('plaza-admin-room-chat-line');
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toContain('AAAA1111');
    expect(lines[0].textContent).toContain('こんにちは');
    look.mockResolvedValue({ dolls: [] }); // 古いサーバーは、chat を返さない
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-look')[1]);
    expect((await screen.findByTestId('plaza-admin-room-chat-none')).textContent).toContain('ありません');
  });
});
