/**
 * スタジオの「ひろば」: フレンドひろば の一覧・のぞく・消す（その利用者を、出せなくする）・もどす・つうほう
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlazaPanel } from '../studio/PlazaPanel';
import { api } from '../studio/api';
import type { CloudUser } from '../studio/api';

const users = [
  { userCode: 'AAAA1111', account: { kind: 'google', email: 'a@example.com' }, createdAt: 1, lastAt: 2, made: 2 },
  { userCode: 'CCCC3333', account: { kind: 'google', email: 'c@example.com' }, createdAt: 1, lastAt: 1, made: 1, plazaBlocked: true },
] as CloudUser[];

afterEach(() => vi.restoreAllMocks());

describe('PlazaPanel（PC スタジオの「ひろば」）', () => {
  it('v0.102.0: 共通の ひろば（投稿の一覧・背景）は、もう出ない', () => {
    render(<PlazaPanel users={users} onChanged={() => undefined} />);
    for (const id of ['plaza-admin-open', 'plaza-admin-stage-open']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.getByTestId('plaza-admin').textContent).not.toContain('みんなのひろば');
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

  // ── v0.92.0: フレンドひろば ──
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
    expect(dolls[0].textContent).toContain('a@example.com');
  });

  it('のぞいた ひろば のドールの「この人を消す」は、確かめてから呼び、そのドールが消える。やめたら・消せなかったら、残る', async () => {
    const { onChanged } = await openRooms();
    const doll = (userCode: string) => ({ userCode, createdAt: 5, picture: 'data:image/webp;base64,DOLL' });
    vi.spyOn(api, 'cloudRoomLook').mockResolvedValue({ dolls: [doll('AAAA1111'), doll('BBBB2222')] });
    fireEvent.click(screen.getAllByTestId('plaza-admin-room-look')[0]);
    const press = async () => fireEvent.click((await screen.findAllByTestId('plaza-admin-remove'))[0]);
    const remove = vi.spyOn(api, 'cloudPlazaRemove').mockRejectedValueOnce(new Error('つながりません')).mockResolvedValue({ ok: true });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await press();
    expect(remove).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await press();
    expect((await screen.findByTestId('plaza-admin-error')).textContent).toContain('つながりません');
    expect(screen.getAllByTestId('plaza-admin-room-doll')).toHaveLength(2);
    await press();
    await waitFor(() => expect(screen.getAllByTestId('plaza-admin-room-doll')).toHaveLength(1));
    expect(remove).toHaveBeenLastCalledWith('AAAA1111');
    expect(confirm.mock.calls[1][0]).toContain('AAAA1111');
    expect(confirm.mock.calls[1][0]).toContain('出せなく');
    expect(onChanged).toHaveBeenCalledTimes(1);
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

  it('ドールの つうほう は、絵の写しと なまえ。自分が作った絵は、絵と書いた文が出て、「相手を消す」は無い（v0.111.0）', async () => {
    const base = { at: 1, byCode: 'AAAA1111', lines: [] };
    vi.spyOn(api, 'cloudReports').mockResolvedValue({
      reports: [
        { ...base, id: 'd1', room: 'ABCD2345', kind: 'doll', aboutCode: 'BBBB2222', nick: 'はなこ', moved: true, pics: ['doll', 'background'] },
        { ...base, id: 'i1', room: '', kind: 'item', aboutCode: 'AAAA1111', name: 'あおい ドレス', own: true, theme: ['うみ'], pics: ['item'] },
      ],
      more: false,
    });
    render(<PlazaPanel users={users} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByTestId('plaza-admin-reports-open'));
    const [doll, item] = await screen.findAllByTestId('plaza-admin-report');
    expect(doll.textContent).toContain('はなこ');
    expect([...doll.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([expect.stringContaining('/cloud/reports/pic?id=d1&name=doll'), expect.stringContaining('name=background')]);
    expect(item.textContent).toContain('あおい ドレス');
    expect(item.textContent).toContain('うみ');
    expect(item.textContent).toContain('この人が作った）');
    expect(doll.textContent).toContain('出し直していました');
    expect(item.textContent).not.toContain('ひろば');
    expect(screen.getAllByTestId('plaza-admin-report-remove')).toHaveLength(1);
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
