/**
 * PC スタジオの「ひろば」（v0.89.0）: 止めた利用者（ひろばに出せない）は、「もどす」で、また出せるようにする
 * v0.92.0: フレンドひろば の一覧・のぞく・消す
 * v0.96.0: つうほう の一覧（済み・相手を消す）、「のぞく」に その ひろば の チャット
 * v0.102.0: 共通の ひろば を無くしたので、その投稿の一覧と背景も無い。「この人を消す」は、「のぞく」のドールの下
 */
import { useState } from 'react';
import { api } from './api';
import type { CloudReport, CloudRoom, CloudRoomLook, CloudUser } from './api';

const when = (at: number) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const KIND: Record<CloudReport['kind'], string> = { chat: 'チャット', mail: 'おてがみ', doll: 'ドール', item: '持っている絵' };
const PIC = { doll: 'ドール（みんなに見える絵）', dollBig: 'おおきく みる の絵', background: 'ひろばの背景', item: '作った絵' };
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function PlazaPanel({ users, onChanged }: { users: CloudUser[]; onChanged: () => void | Promise<void> }) {
  // フレンドひろば
  const [rooms, setRooms] = useState<CloudRoom[] | null>(null);
  const [moreRooms, setMoreRooms] = useState(false);
  const [looking, setLooking] = useState<{ code: string; look: CloudRoomLook } | null>(null);
  // つうほう（v0.96.0）
  const [reports, setReports] = useState<CloudReport[] | null>(null);
  const [moreReports, setMoreReports] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mailOf = (code: string) => users.find((u) => u.userCode === code)?.account.email;
  const blocked = users.filter((u) => u.plazaBlocked);

  const unblock = async (code: string) => {
    setBusy(code);
    setError(null);
    try {
      await api.cloudPlazaUnblock(code);
      await onChanged();
    } catch (e) {
      setError(`もどせませんでした: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const work = async (label: string, failed: string, run: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(`${failed}: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };
  // のぞいている ひろば から、その人のドールを外す（消したあと）
  const dropDolls = (userCode: string) => setLooking((now) => now && { ...now, look: { ...now.look, dolls: now.look.dolls.filter((d) => d.userCode !== userCode) } });
  const removeUser = async (userCode: string) => {
    if (!window.confirm(`${userCode} を、ひろばから消します。この人は、「もどす」まで、ひろばに出せなくなります（どの ひろば のドールも、チャット・おてがみ も、作った ひろば も消えます）。よいですか？`)) return;
    await work(`doll:${userCode}`, '消せませんでした', async () => {
      await api.cloudPlazaRemove(userCode);
      dropDolls(userCode);
      await onChanged();
    });
  };
  const loadRooms = () =>
    work('rooms', '読めませんでした', async () => {
      const page = await api.cloudRooms();
      setRooms(page.rooms);
      setMoreRooms(page.more === true);
      setLooking(null);
    });
  const loadMoreRooms = () =>
    work('rooms', '読めませんでした', async () => {
      const last = rooms?.at(-1);
      if (!last) return;
      const page = await api.cloudRooms(last.createdAt);
      setRooms((list) => [...(list ?? []), ...page.rooms.filter((r) => !list?.some((x) => x.code === r.code))]);
      setMoreRooms(page.more === true);
    });
  const lookRoom = (code: string) => work(code, 'のぞけませんでした', async () => setLooking({ code, look: await api.cloudRoomLook(code) }));
  const removeRoom = async (room: CloudRoom) => {
    if (!window.confirm(`あいことば ${room.code} の ひろば を消します。作った人（${room.userCode}）は、「もどす」まで、ひろばに出せなく・作れなくなります。よいですか？`)) return;
    await work(room.code, '消せませんでした', async () => {
      await api.cloudRoomRemove(room.code);
      setRooms((list) => list?.filter((r) => r.code !== room.code) ?? null);
      setLooking((now) => (now?.code === room.code ? null : now));
      await onChanged();
    });
  };
  const loadReports = () =>
    work('reports', '読めませんでした', async () => {
      const page = await api.cloudReports();
      setReports(page.reports);
      setMoreReports(page.more === true);
    });
  const loadMoreReports = () =>
    work('reports', '読めませんでした', async () => {
      const last = reports?.at(-1);
      if (!last) return;
      const page = await api.cloudReports(last.at);
      setReports((list) => [...(list ?? []), ...page.reports.filter((r) => !list?.some((x) => x.id === r.id))]);
      setMoreReports(page.more === true);
    });
  const doneReport = (id: string) =>
    work(id, '済みに できませんでした', async () => {
      await api.cloudReportDone(id);
      setReports((list) => list?.filter((r) => r.id !== id) ?? null);
    });
  // つうほう の相手を、ひろばから消す（「この人を消す」と同じ。つうほう は、「済み」まで残す）
  const removeReported = async (report: CloudReport) => {
    if (!window.confirm(`${report.aboutCode} を、ひろばから消します。この人は、「もどす」まで、ひろばに出せなくなります（チャット・おてがみ も消えます）。よいですか？`)) return;
    await work(`remove:${report.id}`, '消せませんでした', async () => {
      await api.cloudPlazaRemove(report.aboutCode);
      dropDolls(report.aboutCode);
      await onChanged();
    });
  };

  return (
    <section data-testid="plaza-admin">
      <h2>ひろば</h2>
      <p className="hint">ひろばに出せなくした人は、ここに出ます。「もどす」と、また出せるようになります。</p>
      {error && (
        <p className="error" data-testid="plaza-admin-error">
          {error}
        </p>
      )}
      {blocked.length > 0 && (
        <ul className="plaza-admin-blocked-list">
          {blocked.map((u) => (
            <li key={u.userCode} data-testid="plaza-admin-blocked">
              <code>{u.userCode}</code> {u.account.email ?? ''} は、ひろばに出せません{' '}
              <button disabled={busy !== null} onClick={() => void unblock(u.userCode)} data-testid="plaza-admin-unblock">
                {busy === u.userCode ? 'もどしています…' : 'もどす'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3>フレンドひろば</h3>
      <p className="hint">利用者が作った、あいことば で入る ひろば です（30 日 だれも来なければ、消えます）。「消す」と、作った人は、ひろばに出せなく・作れなくなります。</p>
      <button disabled={busy !== null} onClick={() => void loadRooms()} data-testid="plaza-admin-rooms-open">
        {busy === 'rooms' ? '読んでいます…' : rooms ? '読み直す' : 'フレンドひろば を見る'}
      </button>
      {rooms && rooms.length === 0 && (
        <p className="hint" data-testid="plaza-admin-rooms-empty">
          フレンドひろば は、ありません。
        </p>
      )}
      {rooms && rooms.length > 0 && (
        <ul>
          {rooms.map((room) => (
            <li key={room.code} data-testid="plaza-admin-room">
              <code>{room.code}</code> 作った人 <code>{room.userCode}</code> {mailOf(room.userCode) ?? ''}・{when(room.createdAt)}（最後 {when(room.lastAt)}）{room.background ? '・背景あり' : ''}{' '}
              <button disabled={busy !== null} onClick={() => void lookRoom(room.code)} data-testid="plaza-admin-room-look">
                {busy === room.code ? '…' : 'のぞく'}
              </button>{' '}
              <button disabled={busy !== null} onClick={() => void removeRoom(room)} data-testid="plaza-admin-room-remove">
                消す
              </button>
              {looking?.code === room.code && (
                <div className="thumbs">
                  {looking.look.background && <img src={looking.look.background} alt="" style={{ height: 160, width: 'auto' }} data-testid="plaza-admin-room-bg" />}
                  {looking.look.dolls.length === 0 && <span className="hint">ドールは、いません。</span>}
                  {looking.look.dolls.map((doll) => (
                    <figure key={doll.userCode} data-testid="plaza-admin-room-doll">
                      <img src={doll.picture} alt="" style={{ height: 160, width: 'auto', objectFit: 'contain' }} />
                      <figcaption>
                        <code>{doll.userCode}</code>
                        <br />
                        {mailOf(doll.userCode) ?? ''}
                        <br />
                        {when(doll.createdAt)}
                        <br />
                        <button disabled={busy !== null} onClick={() => void removeUser(doll.userCode)} data-testid="plaza-admin-remove">
                          {busy === `doll:${doll.userCode}` ? '消しています…' : 'この人を消す'}
                        </button>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
              {looking?.code === room.code &&
                (looking.look.chat?.length ? (
                  <ul data-testid="plaza-admin-room-chat">
                    {looking.look.chat.map((line, i) => (
                      <li key={i} data-testid="plaza-admin-room-chat-line">
                        {when(line.at)} <code>{line.userCode}</code> {line.text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="hint" data-testid="plaza-admin-room-chat-none">
                    チャットは、ありません。
                  </p>
                ))}
            </li>
          ))}
        </ul>
      )}
      {rooms && moreRooms && (
        <button disabled={busy !== null} onClick={() => void loadMoreRooms()} data-testid="plaza-admin-rooms-more">
          もっと見る
        </button>
      )}
      <h3>つうほう</h3>
      <p className="hint">フレンドひろば の ドール・チャット・おてがみ で「つうほう」を押したものと、自分が作った絵で「へんな えを しらせる」を押したものです（絵の写しも、90 日で消えます）。読んだら「済み」（絵の写しも消えます）。困った相手は「消す」（その人は、ひろばに出せなくなります）。</p>
      <button disabled={busy !== null} onClick={() => void loadReports()} data-testid="plaza-admin-reports-open">
        {busy === 'reports' ? '読んでいます…' : reports ? '読み直す' : 'つうほう を見る'}
      </button>
      {reports && reports.length === 0 && (
        <p className="hint" data-testid="plaza-admin-reports-empty">
          つうほう は、ありません。
        </p>
      )}
      {reports && reports.length > 0 && (
        <ul>
          {reports.map((report) => (
            <li key={report.id} data-testid="plaza-admin-report">
              {when(report.at)}・{KIND[report.kind]}
              {report.room && (
                <>
                  ・ひろば <code>{report.room}</code>
                </>
              )}
              ・知らせた人 <code>{report.byCode}</code> {mailOf(report.byCode) ?? ''}
              {report.kind === 'item' ? (
                <>
                  ・{report.name}（{report.own ? 'この人が作った' : 'この人が作ったか、分からない。もらった・交換した物かもしれません'}）
                </>
              ) : (
                <>
                  ・相手 <code>{report.aboutCode}</code> {mailOf(report.aboutCode) ?? ''}
                  {report.nick && <>（なまえ: {report.nick}）</>}
                </>
              )}{' '}
              <button disabled={busy !== null} onClick={() => void doneReport(report.id)} data-testid="plaza-admin-report-done">
                {busy === report.id ? '…' : '済み'}
              </button>{' '}
              {report.kind !== 'item' && (
                <button disabled={busy !== null} onClick={() => void removeReported(report)} data-testid="plaza-admin-report-remove">
                  {busy === `remove:${report.id}` ? '消しています…' : '相手を消す'}
                </button>
              )}
              {report.moved && <p className="hint">知らせた人が見ている間に、相手がドールを出し直していました。下の絵は、出し直したあとの物です。</p>}
              {report.pics && (
                <div className="plaza-admin-report-pics">
                  {report.pics.map((name) => (
                    <figure key={name}>
                      <img src={api.cloudReportPicUrl(report.id, name)} alt={PIC[name]} data-testid="plaza-admin-report-pic" />
                      <figcaption>{PIC[name]}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              {report.theme && <p>つくるときの文: {report.theme.join(' ／ ')}</p>}
              {report.lines.length === 0 ? (
                report.kind !== 'item' && <p className="hint">言葉の写しは、ありません。</p>
              ) : (
                <ul>
                  {report.lines.map((line, i) => (
                    <li key={i}>
                      {when(line.at)} <code>{line.fromCode}</code> {line.text}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {reports && moreReports && (
        <button disabled={busy !== null} onClick={() => void loadMoreReports()} data-testid="plaza-admin-reports-more">
          もっと見る
        </button>
      )}
    </section>
  );
}
