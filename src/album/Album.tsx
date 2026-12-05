/**
 * アルバム: ポーズで作った絵の一覧と、大きく見る画面（左右にスライドで次々に見る・ダウンロード・きょうゆう・けす）。子どもも使う画面なので、文は出さない。
 * 「とうこう」（v0.55.0）: 大きい画面から、見ている写真を、このアプリの URL と一緒に X・Instagram へ（services/postPicture）。
 * 「しゅうごうしゃしん」（v0.54.0）: 一覧で写真を 2〜4 枚選んで（1 枚 = 1 人）、みんなが写った 1 枚を頼む（下の帯 = GroupOrder）。集合写真は、選べない。
 * 見るだけなら、つながっていなくてもよい（端末の控えから出す）。けすのは、サーバーが先。
 * スライドは pointer events（指もマウスも同じ）。縦のスクロールは、touch-action: pan-y でブラウザに任せる。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ShopArt } from '../appStudio/OrderShow';
import { BackendError, isGroupItem } from '../cloud/backend';
import type { MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { shareUrl } from '../home/share';
import { postToInstagram, postToX, stampPicture } from '../services/postPicture';
import type { PostResult } from '../services/postPicture';
import { canSharePicture, downloadPicture, savePicture, toPng } from '../services/savePicture';
import { ALBUM_MAX, GROUP_MAX, GROUP_MIN } from '../cloud/wire';
import { albumItems } from './albumView';
import { makingSlots } from '../cloud/making';
import { MakingTile } from '../components/MakingRing';
import { GroupOrder } from './GroupOrder';
import { CloseX } from '../components/CloseX';

export interface AlbumProps {
  session: CloudSession;
  library: Library;
  onClose: () => void;
  onLibraryChanged: () => void | Promise<void>;
  save?: (blob: Blob, fileName: string) => Promise<void>; // 「きょうゆう」（共有の窓）
  download?: (blob: Blob, fileName: string) => void | Promise<void>; // 「ダウンロード」（共有の窓を通さない）
  canShare?: boolean; // 共有の窓が使える端末か（無ければ、端末を見て決める）
  // 投稿（X・Instagram）。無ければ、本物（postPicture）。appUrl = 一緒に載せる、このアプリの URL
  post?: { x: (blob: Blob, fileName: string, url: string) => Promise<PostResult>; instagram: (blob: Blob, fileName: string, url: string) => Promise<PostResult>; stamp: (blob: Blob, url: string) => Promise<Blob> };
  appUrl?: string;
  askAdult?: boolean; // 集合写真を頼む前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  onOpenStudio?: () => void; // ログイン（「つくる」へ）
  onOrdered?: () => void; // 集合写真のチケットを切ったあとの OK（ホームへ。無ければ、選ぶのを終えるだけ）
  art?: ShopArt; // 注文の演出の絵（写真屋さんとスタジオ）
}

// 裏側の文（日本語）だけ、そのまま出す。ブラウザなどの文は、見せない
const messageOf = (error: unknown) => (error instanceof BackendError && error.message ? error.message : 'うまくいきませんでした');

const SETTLE_MS = 220; // はなしたあと、となりの絵がすべって入る時間
// スライドの決まり: これより少ない動きは「押した」（ボタンの上から始めたときの見分け）。幅の 2 割より多く動かすか、すばやくはじいたら進む
const TAP_PX = 8;
const COMMIT_RATIO = 0.2;
const FLICK_MS = 300;
const FLICK_PX = 30;
const REAL_POST = { x: postToX, instagram: postToInstagram, stamp: stampPicture };
// 投稿のあとに出す、ひとこと（共有の窓を閉じたときは、何も出さない）
const POST_HINT: Record<'x' | 'instagram', Record<PostResult, string>> = {
  x: { shared: '', cancelled: '', opened: 'しゃしんを ダウンロードしました。X の がめんで、しゃしんを つけてね' },
  instagram: { shared: 'URL を コピーしました。ストーリーズの リンクや キャプションに はりつけてね', cancelled: '', opened: 'しゃしんを ダウンロードして、URL を コピーしました。Instagram で、しゃしんを えらんで、はりつけてね' },
};

export function Album({ session, library, onClose, onLibraryChanged, save = savePicture, download = downloadPicture, canShare, post = REAL_POST, appUrl, askAdult = false, onOpenStudio, onOrdered, art }: AlbumProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [items, setItems] = useState<MyItem[] | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set()); // この回の一覧で NEW を付ける絵
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // 投稿: posting = X か Instagram かを選ぶ札を出している。postHint = 投稿のあとの、ひとこと
  const [posting, setPosting] = useState(false);
  const [postHint, setPostHint] = useState<string | null>(null);
  // 集合写真: picking = 写真を選んでいる間。picked = 選んだ写真の ID（選んだ順）
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // スライド: dx = 絵の列の横の動き（px）。dragging = 指・マウスで動かしている間。settling = となりの絵がすべって入っている間
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [instant, setInstant] = useState(false); // 切り替えの 1 コマだけ、動きを付けない
  const settling = useRef(false);
  const drag = useRef<{ x: number; y: number; id: number; at: number; moved: boolean } | null>(null);
  const swiped = useRef(false); // なぞったあとに来るクリックは、無かったことにする
  const windowRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  // 開いたときに、つなぐ（まだなら）。開いている間は、進み具合をこまめに聞く
  useEffect(() => {
    session.setFast(true);
    void session.connect();
    return () => session.setFast(false);
  }, [session]);
  // 作った絵が届いた・ほかの端末で変わったときも、読み直す
  const stamp = `${state.jobs.map((job) => `${job.id}:${job.done}`).join(',')}|${state.newItemIds.join(',')}|${state.status}`;
  useEffect(() => {
    let alive = true;
    void library.all().then((all) => {
      if (alive) setItems(all);
    });
    return () => {
      alive = false;
    };
  }, [library, stamp]);

  const pictures = useMemo(() => albumItems(items ?? []), [items]);
  // 作っている途中の写真（ポーズ・集合写真）。新しい順の一覧の先頭（できたら入る所）に、進み具合の円を出す
  const making = useMemo(() => makingSlots(state.jobs).filter((slot) => slot.kind === 'photo'), [state.jobs]);
  // 新しいポーズの絵の印は、見せたら全部消す（服の印は残す）。この回の一覧には、NEW を付ける
  useEffect(() => {
    const poseIds = new Set(pictures.map((item) => item.id));
    const seen = state.newItemIds.filter((id) => poseIds.has(id));
    if (seen.length === 0) return;
    setFresh((before) => new Set([...before, ...seen]));
    for (const id of seen) session.markSeen(id);
  }, [pictures, state.newItemIds, session]);

  // 集合写真に選べる写真（集合写真でないもの）。消えた写真は、選んだ中からも外す
  const pickable = useMemo(() => new Set(pictures.filter((item) => !isGroupItem(item)).map((item) => item.id)), [pictures]);
  const chosen = useMemo(() => picked.filter((id) => pickable.has(id)), [picked, pickable]);
  const togglePick = (id: string) => {
    if (!pickable.has(id)) return;
    setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < GROUP_MAX ? [...chosen, id] : chosen);
  };
  const stopPicking = () => {
    setPicking(false);
    setPicked([]);
  };

  const index = openId ? pictures.findIndex((item) => item.id === openId) : -1;
  const open = index >= 0 ? pictures[index] : null;
  const prev = index > 0 ? pictures[index - 1] : null;
  const next = index >= 0 ? (pictures[index + 1] ?? null) : null;
  const back = () => {
    // すべっている途中でも、もどる（あとから、次の絵が開き直さないように、待ちを消す）
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
    settling.current = false;
    swiped.current = false;
    drag.current = null;
    setDragging(false);
    setInstant(false);
    setDx(0);
    setOpenId(null);
    setAsking(false);
    setPosting(false);
    setPostHint(null);
    setError(null);
  };

  const windowWidth = () => windowRef.current?.getBoundingClientRect().width || window.innerWidth;
  // delta = +1 なら次、-1 なら前の絵へ、すべって入る（はしでは動かない。作業中・すべっている間は止まる）
  const slide = useCallback(
    (delta: 1 | -1) => {
      const target = delta === 1 ? next : prev;
      if (!target || busy || settling.current) return;
      settling.current = true;
      setDragging(false);
      setDx(-delta * windowWidth());
      timers.current.push(
        window.setTimeout(() => {
          setOpenId(target.id);
          setAsking(false); // たずねている間に動いても、べつの絵を消さない
          setPosting(false);
          setPostHint(null);
          setError(null);
          setInstant(true);
          setDx(0);
          settling.current = false;
          timers.current.push(window.setTimeout(() => setInstant(false), 40));
        }, SETTLE_MS),
      );
    },
    [next, prev, busy],
  );
  // ← →（キーボード）
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') slide(1);
      else if (event.key === 'ArrowLeft') slide(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, slide]);

  const clampDx = (value: number) => (value < 0 && !next ? 0 : value > 0 && !prev ? 0 : value);
  // 絵の上、または「‹」「›」の上から始めたときだけ、スライドの候補にする（下のボタンの列は、対象外）
  const onDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (busy || settling.current || drag.current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (!(event.target as Element).closest('.album-big-picture, .album-arrow')) return;
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, at: Date.now(), moved: false };
  };
  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const moved = event.clientX - start.x;
    if (!start.moved) {
      if (Math.abs(moved) < TAP_PX) return; // まだ、押しただけかもしれない
      start.moved = true;
      swiped.current = true;
      setDragging(true);
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId); // 絵の外に出ても、追いかける
      } catch {
        /* 取れなくても、動かせる */
      }
    }
    setDx(clampDx(moved));
  };
  const onUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = null;
    if (!start.moved) return; // 押しただけ（ボタンなら、そのままクリックになる）
    timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
    const moved = clampDx(event.clientX - start.x);
    setDragging(false);
    const far = Math.abs(moved) > windowWidth() * COMMIT_RATIO;
    const flick = Date.now() - start.at < FLICK_MS && Math.abs(moved) > FLICK_PX;
    if (far || flick) slide(moved < 0 ? 1 : -1);
    else setDx(0); // 足りなければ、もどる
  };
  const onCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return; // べつの指の取り消しでは、止めない
    if (drag.current?.moved) timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
    drag.current = null;
    setDragging(false);
    setDx(0);
  };
  const onClickCapture = (event: React.MouseEvent) => {
    if (!swiped.current) return;
    swiped.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  const keep = async (item: MyItem, run: (blob: Blob, fileName: string) => void | Promise<void>) => {
    const picture = item.files[item.item.image.file];
    if (!picture || busy) return;
    setBusy(true);
    setError(null);
    try {
      await run(await toPng(picture), `dressup-pose-${Date.now()}.png`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  // 見ている写真を、下にアプリの名前と URL を入れて、X・Instagram へ（失敗したら、札のまま、文を出す）
  const sendPost = async (item: MyItem, to: 'x' | 'instagram') => {
    const picture = item.files[item.item.image.file];
    if (!picture || busy) return;
    setBusy(true);
    setError(null);
    setPostHint(null);
    try {
      const url = appUrl ?? shareUrl(window.location.origin, import.meta.env.BASE_URL);
      const result = await post[to](await post.stamp(await toPng(picture), url), `dressup-pose-${Date.now()}.png`, url);
      const hint = POST_HINT[to][result];
      if (hint) setPostHint(hint);
      else if (result === 'shared') setPosting(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  // サーバー → 端末の控え の順に消す（失敗したら、大きい画面のまま）
  const remove = async (item: MyItem) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await session.backend.deleteMyItem(item.id);
      await library.remove(item.id);
      setItems(await library.all());
      await onLibraryChanged();
      // 消したら、次の絵（無ければ前、1 枚も無ければ一覧）へ
      setOpenId((next ?? prev)?.id ?? null);
      setAsking(false);
      setError(null);
    } catch (e) {
      setAsking(false);
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="album-overlay" data-testid="album" data-picking={picking ? 'true' : undefined}>
      <div className="album-panel">
        <header className="album-header">
          <h2>
            <span aria-hidden="true">{picking ? '👥' : '📷'}</span> {picking ? 'しゅうごうしゃしん' : 'アルバム'}
            {/* 何枚あるか（上限は ALBUM_MAX 枚。そのまま・ポーズ・集合写真を合わせて） */}
            {!picking && items !== null && (
              <span className="album-total" data-testid="album-total" data-full={pictures.length >= ALBUM_MAX ? 'true' : undefined}>
                {pictures.length} / {ALBUM_MAX}
              </span>
            )}
          </h2>
          {/* 集合写真の入り口（選べる写真が 2 枚より少ないときは、出さない） */}
          {!picking && pickable.size >= GROUP_MIN && (
            <button type="button" className="album-group-open" onClick={() => setPicking(true)} data-testid="album-group">
              <span aria-hidden="true">👥</span> しゅうごうしゃしん
            </button>
          )}
          <button type="button" className="album-close" onClick={onClose} aria-label="とじる" data-testid="album-close">
            ✕
          </button>
        </header>

        {items === null ? (
          <p className="album-loading">よみこみちゅう…</p>
        ) : pictures.length === 0 && making.length === 0 ? (
          <p className="album-empty" data-testid="album-empty">
            📷
          </p>
        ) : (
          <div className="album-grid">
            {making.map((slot) => (
              <MakingTile key={slot.key} slot={slot} className="album-item album-making" />
            ))}
            {pictures.map((item) => (
              <button
                key={item.id}
                type="button"
                className="album-item"
                onClick={() => (picking ? togglePick(item.id) : setOpenId(item.id))}
                disabled={picking && (!pickable.has(item.id) || (chosen.length >= GROUP_MAX && !chosen.includes(item.id)))}
                aria-pressed={picking ? chosen.includes(item.id) : undefined}
                data-testid="album-item"
                data-item={item.id}
                data-group={isGroupItem(item) ? 'true' : undefined}
                data-new={fresh.has(item.id) ? 'true' : undefined}
              >
                <BlobImage blob={item.files[item.item.thumb]} alt="" />
                {picking && chosen.includes(item.id) && (
                  <span className="album-pick" data-testid="album-pick">
                    {chosen.indexOf(item.id) + 1}
                  </span>
                )}
                {fresh.has(item.id) && (
                  <span className="album-new" data-testid="album-new">
                    NEW
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {picking && <GroupOrder session={session} picked={chosen} askAdult={askAdult} onOpenStudio={onOpenStudio} onCancel={stopPicking} onDone={() => { stopPicking(); onOrdered?.(); }} art={art} />}

      {open && (
        <div className="album-big" data-testid="album-big" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel} onClickCapture={onClickCapture}>
          {/* けす は、左上（下のボタンと、押しまちがえないように） */}
          <button type="button" className="album-delete" disabled={busy} onClick={() => !settling.current && setAsking(true)} data-testid="album-delete">
            けす
          </button>
          {/* もどる は、右上の ✕（v0.58.0） */}
          <span className="album-big-close">
            <CloseX onClick={back} disabled={busy} testId="album-back" label="もどる" />
          </span>
          <p className="album-count" data-testid="album-count">
            {index + 1} / {pictures.length}
          </p>
          <div className="album-big-picture" data-testid="album-big-image" data-item={open.id} ref={windowRef}>
            <div className="album-track" data-testid="album-track" data-dragging={dragging ? 'true' : undefined} style={{ transform: `translateX(${dx}px)`, transition: dragging || instant ? 'none' : `transform ${SETTLE_MS}ms ease-out` }}>
              {/* 前・いま・次の 3 枚を、同じ列に並べる（切り替わっても、絵は作り直さない） */}
              {[prev, open, next].map((item, i) =>
                item ? (
                  <div className={`album-pane${i === 0 ? ' prev' : i === 2 ? ' next' : ''}`} key={item.id}>
                    <BlobImage blob={item.files[item.item.image.file]} alt="" />
                  </div>
                ) : null,
              )}
            </div>
          </div>
          {prev && (
            <button type="button" className="album-arrow left" disabled={busy} onClick={() => slide(-1)} aria-label="まえ" data-testid="album-prev">
              ‹
            </button>
          )}
          {next && (
            <button type="button" className="album-arrow right" disabled={busy} onClick={() => slide(1)} aria-label="つぎ" data-testid="album-next">
              ›
            </button>
          )}
          {error && (
            <p className="album-error" data-testid="album-error">
              {error}
            </p>
          )}
          <div className="album-actions">
            <button type="button" className="primary" disabled={busy} onClick={() => !settling.current && void keep(open, download)} data-testid="album-download">
              ダウンロード
            </button>
            {(canShare ?? canSharePicture()) && (
              <button type="button" disabled={busy} onClick={() => !settling.current && void keep(open, save)} data-testid="album-save">
                きょうゆう
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => !settling.current && (setPostHint(null), setPosting(true))} data-testid="album-post">
              とうこう
            </button>
          </div>
          {/* 投稿の札: X か Instagram かを選ぶ（絵の下に、アプリの名前と URL が入る） */}
          {posting && (
            <div className="album-confirm" data-testid="album-post-card">
              <div className="album-confirm-card">
                <div className="album-confirm-thumb">
                  <BlobImage blob={open.files[open.item.thumb]} alt="" />
                </div>
                <div className="album-post-row">
                  <button type="button" className="album-post-x" disabled={busy} onClick={() => void sendPost(open, 'x')} data-testid="album-post-x">
                    X に とうこう
                  </button>
                  <button type="button" className="album-post-instagram" disabled={busy} onClick={() => void sendPost(open, 'instagram')} data-testid="album-post-instagram">
                    <span aria-hidden="true">📸</span> Instagram に とうこう
                  </button>
                </div>
                {postHint && (
                  <p className="album-post-hint" data-testid="album-post-hint">
                    {postHint}
                  </p>
                )}
                {error && (
                  <p className="album-error" data-testid="album-post-error">
                    {error}
                  </p>
                )}
                <div className="album-confirm-row">
                  <button type="button" disabled={busy} onClick={() => (setPosting(false), setPostHint(null), setError(null))} data-testid="album-post-close">
                    とじる
                  </button>
                </div>
              </div>
            </div>
          )}
          {/* クローゼットと同じ確かめ（絵を見せて、もう 1 回たずねる） */}
          {asking && (
            <div className="album-confirm" data-testid="album-confirm">
              <div className="album-confirm-card">
                <div className="album-confirm-thumb">
                  <BlobImage blob={open.files[open.item.thumb]} alt="" />
                </div>
                <p>
                  この しゃしんを けしますか？
                  <br />
                  （もとに もどせません）
                </p>
                <div className="album-confirm-row">
                  <button type="button" className="danger" disabled={busy} onClick={() => void remove(open)} data-testid="album-delete-yes">
                    けす
                  </button>
                  <button type="button" disabled={busy} onClick={() => setAsking(false)} data-testid="album-delete-no">
                    やめる
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
