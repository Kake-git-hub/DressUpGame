/**
 * PC スタジオの「ひろば」（v0.89.0）: 利用者が ひろばに出したドールの一覧。困った投稿は「消す」（その利用者は、ひろばに出せなくなる）。
 * 止めた利用者は、「もどす」で、また出せるようにする
 * v0.92.0: みんなのひろば の背景を、スタジオの背景から置く。フレンドひろば の一覧・のぞく・消す
 * v0.96.0: つうほう の一覧（済み・相手を消す）、「のぞく」に その ひろば の チャット
 */
import { useState } from 'react';
import { api } from './api';
import type { CloudPlazaPost, CloudPlazaStage, CloudReport, CloudRoom, CloudRoomLook, CloudUser } from './api';

const when = (at: number) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface StageChoice {
  id: string;
  name: string;
}

export function PlazaPanel({ users, backgrounds = [], onChanged }: { users: CloudUser[]; backgrounds?: StageChoice[]; onChanged: () => void | Promise<void> }) {
  // みんなのひろば の背景
  const [stage, setStage] = useState<CloudPlazaStage | null>(null);
  const [pick, setPick] = useState('');
  const [wide, setWide] = useState(false); // ひろば用に作った絵（地平線が まん中）
  // フレンドひろば
  const [rooms, setRooms] = useState<CloudRoom[] | null>(null);
  const [moreRooms, setMoreRooms] = useState(false);
  const [looking, setLooking] = useState<{ code: string; look: CloudRoomLook } | null>(null);
  // つうほう（v0.96.0）
  const [reports, setReports] = useState<CloudReport[] | null>(null);
  const [moreReports, setMoreReports] = useState(false);
  const [posts, setPosts] = useState<CloudPlazaPost[] | null>(null);
  const [more, setMore] = useState(false); // まだ古い投稿がある
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mailOf = (code: string) => users.find((u) => u.userCode === code)?.account.email;
  const blocked = users.filter((u) => u.plazaBlocked);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.cloudPlaza();
      setPosts(page.posts);
      setMore(page.more === true);
    } catch (e) {
      setError(`読めませんでした: ${reason(e)}`);
    } finally {
      setLoading(false);
    }
  };
  // 続き（いま出ている いちばん古い投稿より、古い投稿）
  const loadMore = async () => {
    const last = posts?.at(-1);
    if (!last) return;
    setLoading(true);
    setError(null);
    try {
      const page = await api.cloudPlaza(last.createdAt);
      setPosts((list) => [...(list ?? []), ...page.posts.filter((p) => !list?.some((x) => x.userCode === p.userCode))]);
      setMore(page.more === true);
    } catch (e) {
      setError(`読めませんでした: ${reason(e)}`);
    } finally {
      setLoading(false);
    }
  };
  const remove = async (post: CloudPlazaPost) => {
    if (!window.confirm(`${post.userCode} の投稿を、ひろばから消します。この人は、「もどす」まで、ひろばに出せなくなります。よいですか？`)) return;
    setBusy(post.userCode);
    setError(null);
    try {
      await api.cloudPlazaRemove(post.userCode);
      setPosts((list) => list?.filter((p) => p.userCode !== post.userCode) ?? null);
      await onChanged();
    } catch (e) {
      setError(`消せませんでした: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };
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

  const picked = backgrounds.find((b) => b.id === pick) ?? backgrounds[0];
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
  const loadStage = () => work('stage', '読めませんでした', async () => setStage(await api.cloudPlazaStage()));
  const putStage = (id: string | null) =>
    work('stage', id === null ? '外せませんでした' : '置けませんでした', async () => {
      await api.cloudPlazaStageSet(id, id !== null && wide);
      setStage(await api.cloudPlazaStage());
    });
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
  // つうほう の相手を、ひろばから消す（投稿の「消す」と同じ。つうほう は、「済み」まで残す）
  const removeReported = async (report: CloudReport) => {
    if (!window.confirm(`${report.aboutCode} を、ひろばから消します。この人は、「もどす」まで、ひろばに出せなくなります（チャット・おてがみ も消えます）。よいですか？`)) return;
    await work(`remove:${report.id}`, '消せませんでした', async () => {
      await api.cloudPlazaRemove(report.aboutCode);
      setPosts((list) => list?.filter((p) => p.userCode !== report.aboutCode) ?? null);
      await onChanged();
    });
  };

  return (
    <section data-testid="plaza-admin">
      <h2>ひろば</h2>
      <p className="hint">利用者が、ひろばに出したドールです（1 人 1 体。30 日で消えます）。「消す」と、その人は、ひろばに出せなくなります。</p>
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
      <button disabled={loading} onClick={() => void load()} data-testid="plaza-admin-open">
        {loading ? '読んでいます…' : posts ? '読み直す' : 'ひろばの投稿を見る'}
      </button>
      {posts && posts.length === 0 && (
        <p className="hint" data-testid="plaza-admin-empty">
          投稿は、ありません。
        </p>
      )}
      {posts && posts.length > 0 && (
        <div className="thumbs" data-testid="plaza-admin-posts">
          {posts.map((post) => (
            <figure key={post.userCode} data-testid="plaza-admin-post">
              <img src={post.picture} alt="" style={{ height: 160, width: 'auto', objectFit: 'contain' }} />
              <figcaption>
                <code>{post.userCode}</code>
                <br />
                {mailOf(post.userCode) ?? ''}
                <br />
                {when(post.createdAt)}
                <br />
                <button disabled={busy !== null} onClick={() => void remove(post)} data-testid="plaza-admin-remove">
                  {busy === post.userCode ? '消しています…' : '消す'}
                </button>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {posts && more && (
        <button disabled={loading} onClick={() => void loadMore()} data-testid="plaza-admin-more">
          {loading ? '読んでいます…' : 'もっと見る'}
        </button>
      )}
      <h3>みんなのひろば の背景</h3>
      <p className="hint">スタジオの背景から 1 枚えらんで、みんなのひろば に置きます。「自動生成」で「ひろば用」に作った絵なら、印を付けてください（ドールの歩く範囲が、絵に合います）。</p>
      <button disabled={busy !== null} onClick={() => void loadStage()} data-testid="plaza-admin-stage-open">
        {busy === 'stage' ? '読んでいます…' : stage ? '読み直す' : 'いまの背景を見る'}
      </button>
      {stage && !stage.picture && (
        <p className="hint" data-testid="plaza-admin-stage-none">
          背景は、ありません（そら と しばふ の絵で出ます）。
        </p>
      )}
      {stage?.picture && (
        <p>
          <img src={stage.picture} alt="" style={{ height: 160, width: 'auto' }} data-testid="plaza-admin-stage-now" />{' '}
          <button disabled={busy !== null} onClick={() => void putStage(null)} data-testid="plaza-admin-stage-clear">
            外す
          </button>
        </p>
      )}
      {stage && (backgrounds.length === 0 ? (
        <p className="hint">スタジオに、背景がありません。</p>
      ) : (
        <p>
          <select value={picked?.id ?? ''} onChange={(e) => setPick(e.target.value)} data-testid="plaza-admin-stage-pick">
            {backgrounds.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>{' '}
          <label>
            <input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} data-testid="plaza-admin-stage-wide" /> ひろば用に作った絵
          </label>{' '}
          <button disabled={busy !== null || !picked} onClick={() => picked && void putStage(picked.id)} data-testid="plaza-admin-stage-set">
            この背景を置く
          </button>
        </p>
      ))}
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
                        {when(doll.createdAt)}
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
      <p className="hint">フレンドひろば の チャット・おてがみ で、利用者が「しらせる」を押したものです（90 日で消えます）。読んだら「済み」。困った相手は「消す」（その人は、ひろばに出せなくなります）。</p>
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
              {when(report.at)}・ひろば <code>{report.room}</code>・{report.kind === 'chat' ? 'チャット' : 'おてがみ'}・知らせた人 <code>{report.byCode}</code> {mailOf(report.byCode) ?? ''}・相手 <code>{report.aboutCode}</code> {mailOf(report.aboutCode) ?? ''}{' '}
              <button disabled={busy !== null} onClick={() => void doneReport(report.id)} data-testid="plaza-admin-report-done">
                {busy === report.id ? '…' : '済み'}
              </button>{' '}
              <button disabled={busy !== null} onClick={() => void removeReported(report)} data-testid="plaza-admin-report-remove">
                {busy === `remove:${report.id}` ? '消しています…' : '相手を消す'}
              </button>
              {report.lines.length === 0 ? (
                <p className="hint">言葉の写しは、ありません。</p>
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
