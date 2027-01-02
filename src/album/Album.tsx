/**
 * アルバム: ポーズで作った絵の一覧と、大きく見る画面（左右にスライドで次々に見る・ダウンロード・きょうゆう・けす）。子どもも使う画面なので、文は出さない。
 * 「とうこう」（v0.55.0）: 大きい画面から、見ている写真を、このアプリの URL と一緒に X・Instagram へ（services/postPicture）。
 * 「しゅうごうしゃしん」（v0.54.0）: 一覧で写真を 2〜4 枚選んで（1 枚 = 1 人）、みんなが写った 1 枚を頼む（下の帯 = GroupOrder）。集合写真は、選べない。
 * 「＋5」（v0.69.0）: 枚数の横。チケット 1 枚で、上限が 5 枚ふえる（ずっと残る）。確かめの札（と、askAdult なら保護者の確認）を通す。
 * 「えらんで けす」（v0.69.0）: 一覧で写真をいくつも選んで、まとめて消す（集合写真も選べる）。
 * ズーム（v0.69.0）: 大きい画面で、2 本指でつまむ・ダブルタップ・ホイール。拡大中は、なぞると絵の中を動く（次の絵へは、等倍にもどしてから）。
 * 見るだけなら、つながっていなくてもよい（端末の控えから出す）。けすのは、サーバーが先。
 * スライドは pointer events（指もマウスも同じ）。縦のスクロールは、touch-action: pan-y でブラウザに任せる。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ShopArt } from '../appStudio/OrderShow';
import { ReportPicture } from '../components/ReportPicture';
import { BackendError, isCollabItem, isGroupItem } from '../cloud/backend';
import type { CollabMine, MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { shareUrl } from '../home/share';
import { postToInstagram, postToX, stampPicture } from '../services/postPicture';
import type { PostResult } from '../services/postPicture';
import { canSharePicture, downloadPicture, savePicture, toPng } from '../services/savePicture';
import { ALBUM_MAX, ALBUM_STEP, COLLAB_MAX_EACH, GROUP_MAX, GROUP_MIN } from '../cloud/wire';
import type { WireCollabStyle } from '../cloud/wire';
import { AdultGate } from '../appStudio/AdultGate';
import { clampZoom, NO_ZOOM, ZOOM_TAP, zoomAt } from './zoom';
import type { Zoom } from './zoom';
import { albumItems, isMine } from './albumView';
import { makingSlots } from '../cloud/making';
import { MakingTile } from '../components/MakingRing';
import { GroupOrder } from './GroupOrder';
import { CollabOrder } from './CollabOrder';
import { CollabInvite } from '../collab/CollabInvite';
import { CollabJoin } from '../collab/CollabJoin';
import { invitedCode } from '../collab/collabLink';
import { inLang, t, tx } from '../i18n/t';
import '../trade/trade.css';
import '../share/share.css';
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
  onLogin?: () => void; // ログイン（ホームのアカウントの窓へ）
  onOrdered?: () => void; // 集合写真のチケットを切ったあとの OK（無ければ、選ぶのを終えて、アルバムに残る。v0.78.0 から、App は渡さない）
  art?: ShopArt; // 注文の演出の絵（写真屋さんとスタジオ）
  onCollabPlay?: () => void; // コラボの参加の窓の「あそびに いって つくる」（v0.107.0）
  openInvited?: boolean; // 開いたら、さそわれている コラボの窓を出す（遊ぶ画面から もどったとき。v0.107.0）
  onPlaza?: (item: MyItem) => void; // 「ひろばに だす」（v0.94.0。見ている写真のドールを、ひろばへ。無ければ、ボタンを出さない）
  onSeen?: () => void; // 見た の操作のあと（collabMine が joined を返した = あいてが選んだ を見た。知らせを聞き直してもらう。v0.97.0）
}

// 裏側の文（日本語）だけ、そのまま出す。ブラウザなどの文は、見せない
const messageOf = (error: unknown) => (error instanceof BackendError && error.message ? error.message : t('うまく いかなかったよ'));

const SETTLE_MS = 220; // はなしたあと、となりの絵がすべって入る時間
// スライドの決まり: これより少ない動きは「押した」（ボタンの上から始めたときの見分け）。幅の 2 割より多く動かすか、すばやくはじいたら進む
const TAP_PX = 8;
const COMMIT_RATIO = 0.2;
const FLICK_MS = 300;
const FLICK_PX = 30;
// ダブルタップの決まり: この間に、この近さで、2 回押す
const DOUBLE_MS = 300;
const DOUBLE_PX = 30;
const REAL_POST = { x: postToX, instagram: postToInstagram, stamp: stampPicture };
// 投稿のあとに出す、ひとこと（共有の窓を閉じたときは、何も出さない）
const POST_HINT: Record<'x' | 'instagram', Record<PostResult, string>> = inLang({
  x: { shared: '', cancelled: '', opened: 'しゃしんを ダウンロードしたよ。X の がめんで、しゃしんを つけてね' },
  instagram: { shared: 'URL を コピーしたよ。ストーリーズの リンクや キャプションに はりつけてね', cancelled: '', opened: 'しゃしんを ダウンロードして、URL を コピーしたよ。Instagram で、しゃしんを えらんで、はりつけてね' },
});

export function Album({ session, library, onClose, onLibraryChanged, save = savePicture, download = downloadPicture, canShare, post = REAL_POST, appUrl, askAdult = false, onLogin, onOrdered, art, onPlaza, onSeen, onCollabPlay, openInvited = false }: AlbumProps) {
  const seenRef = useRef(onSeen);
  seenRef.current = onSeen;

  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [items, setItems] = useState<MyItem[] | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set()); // この回の一覧で NEW を付ける絵
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // 投稿: posting = X か Instagram かを選ぶ札を出している。postHint = 投稿のあとの、ひとこと
  const [posting, setPosting] = useState(false);
  const [postHint, setPostHint] = useState<string | null>(null);
  // 集合写真: picking = 写真を選んでいる間。picked = 選んだ写真の ID（選んだ順）
  // コラボ（v0.80.0）: picking = 'collab' のあいだは、自分の写真を 1〜2 枚。invite = さそう画面（リンクの印と、出した写真）
  const [picking, setPicking] = useState<null | 'group' | 'collab'>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [canCollab, setCanCollab] = useState(false);
  const [invite, setInvite] = useState<{ code: string; short?: string; itemIds: string[] } | null>(null);
  const [collabMenu, setCollabMenu] = useState(false); // 「さそう」「コードを いれる」の札（v0.90.0）
  // 札に出す「いま だしている コラボ」（v0.96.4）: undefined = 聞いている間・聞けなかった。null = 無い
  const [collabNow, setCollabNow] = useState<CollabMine | undefined>(undefined);
  const [entering, setEntering] = useState<{ code: string | null } | null>(() => (openInvited ? { code: invitedCode() } : null)); // コードを入れて参加する窓（code = 覚えている さそい。無ければ、入れる段から）
  const [enterGuest, setEnterGuest] = useState(false); // その窓に「ログイン」を出すか
  // さそい直し（v0.96.9）: 作れなかったコラボの お題（あれば、コラボの写真選びを、その お題で始める）
  const [retryStyle, setRetryStyle] = useState<WireCollabStyle | undefined>(undefined);
  const pickMax = picking === 'collab' ? COLLAB_MAX_EACH : GROUP_MAX;
  // まとめて消す: selecting = 消す写真を選んでいる間。marked = 選んだ写真の ID。sweeping = 確かめの札を出している
  const [selecting, setSelecting] = useState(false);
  const [marked, setMarked] = useState<string[]>([]);
  const [sweeping, setSweeping] = useState(false);
  // 枚数をふやす: canMore = ふやせるサーバーか。adding = 確かめの札。gate = 保護者の確認
  const [canMore, setCanMore] = useState(false);
  const [adding, setAdding] = useState(false);
  const [gate, setGate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ズーム: zoom = いまの絵の倍率とずれ。gesturing = つまんでいる・動かしている間（動きを付けない）
  const [zoom, setZoomState] = useState<Zoom>(NO_ZOOM);
  const [gesturing, setGesturing] = useState(false);
  const zoomRef = useRef<Zoom>(NO_ZOOM);
  const setZoom = (next: Zoom) => {
    zoomRef.current = next;
    setZoomState(next);
  };
  const fingers = useRef(new Map<number, { x: number; y: number }>()); // 絵の上にある指（つまむのに使う）
  const pinch = useRef<{ dist: number; mx: number; my: number; from: Zoom } | null>(null);
  const pan = useRef<{ x: number; y: number; id: number; from: Zoom; moved: boolean } | null>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);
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
  // 端末の控えには、ほかの利用者だったころの写真も残る（サーバーには無いので、選ぶと断られる）。つないだあとは、いまの利用者の写真だけ
  const userCode = state.user?.userCode ?? null;
  const pickable = useMemo(() => new Set(pictures.filter((item) => !isGroupItem(item) && isMine(item, userCode)).map((item) => item.id)), [pictures, userCode]);
  const chosen = useMemo(() => picked.filter((id) => pickable.has(id)), [picked, pickable]);
  const togglePick = (id: string) => {
    if (!pickable.has(id)) return;
    setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < pickMax ? [...chosen, id] : chosen);
  };
  const stopPicking = () => {
    setPicking(null);
    setPicked([]);
    setRetryStyle(undefined);
  };
  // 作れなかったコラボを、同じ写真・お題で さそい直す（写真は、まだアルバムにある分だけ選んでおく。変えてもよい）
  const retryCollab = (failed: Extract<CollabMine, { status: 'failed' }>) => {
    setError(null);
    setPicked(failed.itemIds.filter((id) => pickable.has(id)).slice(0, COLLAB_MAX_EACH));
    setRetryStyle(failed.style);
    setPicking('collab');
  };
  // コラボの入り口: まだ使われていない自分のリンクがあれば、そのさそう画面（送り直し・とりけし）。無ければ、写真を選ぶ
  const openCollab = async () => {
    setError(null);
    const mine = await session.backend.collabMine().catch(() => null);
    // joined なら、サーバーが「あいてが選んだ」を見たことにしている
    if (mine?.status === 'joined') seenRef.current?.();
    if (mine?.status === 'open') setInvite({ code: mine.code, short: mine.short, itemIds: mine.itemIds });
    else if (mine?.status === 'failed') retryCollab(mine);
    else setPicking('collab');
  };
  // 札を開くたびに、いま出しているコラボを聞く（聞けなければ、何も出さない）
  useEffect(() => {
    if (!collabMenu) return;
    let alive = true;
    setCollabNow(undefined);
    session.backend.collabMine().then(
      (mine) => {
        if (mine?.status === 'joined') seenRef.current?.(); // サーバーが「あいてが選んだ」を見たことにしている
        if (alive) setCollabNow(mine);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, collabMenu]);
  // コードを入れて参加する（v0.90.0）。ログインしていない人には、窓の中に「ログイン」を出す
  const enterCollab = () => {
    setError(null);
    setEntering({ code: invitedCode() });
  };
  const enteringNow = entering !== null;
  useEffect(() => {
    if (!enteringNow) return;
    let alive = true;
    session.backend.account.prepare().then(
      (info) => alive && setEnterGuest(info.kind === 'guest'),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, enteringNow]);

  // まとめて消す: 消えた写真は、選んだ中からも外す
  const shownIds = useMemo(() => new Set(pictures.map((item) => item.id)), [pictures]);
  const doomed = useMemo(() => marked.filter((id) => shownIds.has(id)), [marked, shownIds]);
  const toggleMark = (id: string) => setMarked(doomed.includes(id) ? doomed.filter((x) => x !== id) : [...doomed, id]);
  const stopSelecting = () => {
    setSelecting(false);
    setMarked([]);
    setSweeping(false);
    setError(null);
  };
  // 1 枚ずつ、サーバー → 端末の控え の順に消す。途中で失敗したら、そこで止める（消せた分は消えたまま、残りは選んだまま）
  const sweep = async () => {
    if (busy || doomed.length === 0) return;
    setBusy(true);
    setError(null);
    let failed: unknown = null;
    try {
      for (const id of doomed) {
        await session.backend.deleteMyItem(id);
        await library.remove(id);
      }
    } catch (e) {
      failed = e;
    }
    try {
      setItems(await library.all());
      await onLibraryChanged();
    } catch (e) {
      failed = failed ?? e;
    }
    setBusy(false);
    setSweeping(false);
    if (failed) setError(messageOf(failed));
    else stopSelecting();
  };

  // 枚数をふやす（チケット 1 枚で ALBUM_STEP 枚）
  const ready = state.status === 'ready';
  const user = state.user;
  const albumMax = user?.albumMax ?? ALBUM_MAX;
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    session.backend.canAlbumMore().then(
      (ok) => alive && setCanMore(ok),
      () => undefined,
    );
    session.backend.canCollab().then(
      (ok) => alive && setCanCollab(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, ready]);
  const canPay = Boolean(user && (user.admin || user.tickets >= 1));
  const addRoom = async () => {
    if (busy || !canPay) return;
    setBusy(true);
    setError(null);
    try {
      await session.backend.addAlbumRoom();
      setAdding(false);
    } catch (e) {
      // 返事が届かなかったときは、ふえたかどうかを、聞き直す
      if (!(e instanceof BackendError) || e.uncertain) void session.refresh();
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const stopAdding = () => {
    setAdding(false);
    setError(null);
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
    resetZoom();
    setOpenId(null);
    setAsking(false);
    setPosting(false);
    setPostHint(null);
    setError(null);
  };

  const windowWidth = () => windowRef.current?.getBoundingClientRect().width || window.innerWidth;
  // 絵の窓の大きさと、その中心（画面の上の位置）
  const windowBox = () => {
    const rect = windowRef.current?.getBoundingClientRect();
    const w = rect?.width || window.innerWidth;
    const h = rect?.height || window.innerHeight;
    return { w, h, cx: (rect?.left ?? 0) + w / 2, cy: (rect?.top ?? 0) + h / 2 };
  };
  const resetZoom = useCallback(() => {
    fingers.current.clear();
    pinch.current = null;
    pan.current = null;
    lastTap.current = null;
    setGesturing(false);
    zoomRef.current = NO_ZOOM;
    setZoomState(NO_ZOOM);
  }, []);
  // (x, y)（画面の上の位置）を中心に、倍率を scale にする
  const zoomTo = (scale: number, x: number, y: number) => {
    const box = windowBox();
    setZoom(zoomAt(zoomRef.current, scale, x - box.cx, y - box.cy, box.w, box.h));
  };
  // delta = +1 なら次、-1 なら前の絵へ、すべって入る（はしでは動かない。作業中・すべっている間は止まる）
  const slide = useCallback(
    (delta: 1 | -1) => {
      const target = delta === 1 ? next : prev;
      if (!target || busy || settling.current) return;
      settling.current = true;
      setDragging(false);
      resetZoom(); // 次の絵は、等倍から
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
    [next, prev, busy, resetZoom],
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

  // ホイールで拡大・縮小（ページを動かさないように、じかに聞く）
  const zooming = open !== null;
  useEffect(() => {
    const el = windowRef.current;
    if (!zooming || !el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (settling.current) return;
      zoomTo(zoomRef.current.scale * Math.exp(-event.deltaY * 0.002), event.clientX, event.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- zoomTo は、ref と窓だけを見る
  }, [zooming]);

  const capture = (event: React.PointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId); // 絵の外に出ても、追いかける
    } catch {
      /* 取れなくても、動かせる */
    }
  };
  const clampDx = (value: number) => (value < 0 && !next ? 0 : value > 0 && !prev ? 0 : value);
  // 絵の上、または「‹」「›」の上から始めたときだけ、スライドの候補にする（下のボタンの列は、対象外）
  const onDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (busy || settling.current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (!(event.target as Element).closest('.album-big-picture, .album-arrow')) return;
    if ((event.target as Element).closest('.album-big-picture')) {
      fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const [a, b] = [...fingers.current.values()];
      if (b) {
        // 2 本めの指: つまむ（スライド・動かすのは、やめる）
        pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, from: zoomRef.current };
        pan.current = null;
        drag.current = null;
        lastTap.current = null;
        swiped.current = true;
        setDragging(false);
        setDx(0);
        setGesturing(true);
        capture(event);
        return;
      }
      if (zoomRef.current.scale > 1) {
        // 拡大中の 1 本: 絵の中を動かす（次の絵へは進まない）
        pan.current = { x: event.clientX, y: event.clientY, id: event.pointerId, from: zoomRef.current, moved: false };
        return;
      }
    } else if (zoomRef.current.scale > 1) return; // 拡大中の「‹」「›」は、押すだけ
    if (drag.current) return; // もう 1 本の指で、なぞっている
    drag.current = { x: event.clientX, y: event.clientY, id: event.pointerId, at: Date.now(), moved: false };
  };
  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current) {
      const [a, b] = [...fingers.current.values()];
      if (!b) return;
      const box = windowBox();
      const from = pinch.current;
      const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      // つまみ始めた点を中心に拡大して、指の真ん中が動いた分だけ、ずらす
      const scaled = zoomAt(from.from, (from.from.scale * Math.hypot(a.x - b.x, a.y - b.y)) / from.dist, from.mx - box.cx, from.my - box.cy, box.w, box.h);
      setZoom(clampZoom({ scale: scaled.scale, x: scaled.x + (mx - from.mx), y: scaled.y + (my - from.my) }, box.w, box.h));
      return;
    }
    const held = pan.current;
    if (held && held.id === event.pointerId) {
      const [mx, my] = [event.clientX - held.x, event.clientY - held.y];
      if (!held.moved) {
        if (Math.hypot(mx, my) < TAP_PX) return;
        held.moved = true;
        swiped.current = true;
        setGesturing(true);
        capture(event);
      }
      const box = windowBox();
      setZoom(clampZoom({ scale: held.from.scale, x: held.from.x + mx, y: held.from.y + my }, box.w, box.h));
      return;
    }
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const moved = event.clientX - start.x;
    if (!start.moved) {
      if (Math.abs(moved) < TAP_PX) return; // まだ、押しただけかもしれない
      start.moved = true;
      swiped.current = true;
      setDragging(true);
      capture(event);
    }
    setDx(clampDx(moved));
  };
  // 絵を 2 回続けて押したら、押した所を中心に拡大（もう拡大していれば、等倍へ）
  const tapped = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!(event.target as Element).closest('.album-big-picture') || settling.current) return;
    const now = Date.now();
    const before = lastTap.current;
    if (before && now - before.at < DOUBLE_MS && Math.hypot(event.clientX - before.x, event.clientY - before.y) < DOUBLE_PX) {
      lastTap.current = null;
      if (zoomRef.current.scale > 1) setZoom(NO_ZOOM);
      else zoomTo(ZOOM_TAP, event.clientX, event.clientY);
    } else lastTap.current = { x: event.clientX, y: event.clientY, at: now };
  };
  const onUp = (event: React.PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(event.pointerId);
    if (pinch.current) {
      // つまむのを終える（残った指では、動かさない。ほぼ等倍なら、等倍にもどす）
      pinch.current = null;
      setGesturing(false);
      if (zoomRef.current.scale < 1.05) setZoom(NO_ZOOM);
      timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
      return;
    }
    const held = pan.current;
    if (held && held.id === event.pointerId) {
      pan.current = null;
      setGesturing(false);
      if (held.moved) timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
      else tapped(event);
      return;
    }
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = null;
    if (!start.moved) return tapped(event); // 押しただけ（ボタンなら、そのままクリックになる）
    timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
    const moved = clampDx(event.clientX - start.x);
    setDragging(false);
    const far = Math.abs(moved) > windowWidth() * COMMIT_RATIO;
    const flick = Date.now() - start.at < FLICK_MS && Math.abs(moved) > FLICK_PX;
    if (far || flick) slide(moved < 0 ? 1 : -1);
    else setDx(0); // 足りなければ、もどる
  };
  const onCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(event.pointerId);
    if (pinch.current || pan.current?.id === event.pointerId) {
      pinch.current = null;
      pan.current = null;
      setGesturing(false);
      timers.current.push(window.setTimeout(() => (swiped.current = false), 0));
      return;
    }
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
      resetZoom();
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
    <div className="album-overlay" data-testid="album" data-picking={picking || selecting ? 'true' : undefined}>
      <div className="album-panel">
        <header className="album-header">
          <h2>
            <span aria-hidden="true">{picking === 'collab' ? '🤝' : picking ? '👥' : selecting ? '🗑' : '📷'}</span> {picking === 'collab' ? t('コラボ') : picking ? t('しゅうごうしゃしん') : selecting ? t('えらんで けす') : t('アルバム')}
            {/* 何枚あるか（上限は、その人の albumMax。そのまま・ポーズ・集合写真を合わせて） */}
            {!picking && !selecting && items !== null && (
              <span className="album-total" data-testid="album-total" data-full={pictures.length >= albumMax ? 'true' : undefined}>
                {t('{n} / {albumMax} まい', { n: pictures.length, albumMax })}
              </span>
            )}
            {/* 枚数をふやす（チケット 1 枚で 5 枚。ふやせるサーバーに、つながっているときだけ） */}
            {!picking && !selecting && items !== null && ready && user && canMore && (
              <button type="button" className="album-more" onClick={() => (setError(null), setAdding(true))} aria-label={t('{max} まい ふやす', { max: ALBUM_STEP })} data-testid="album-more">
                {t('＋ ふやす')}
              </button>
            )}
          </h2>
          {/* 集合写真の入り口（選べる写真が 2 枚より少ないときは、出さない） */}
          {!picking && !selecting && pickable.size >= GROUP_MIN && (
            <button type="button" className="album-group-open" onClick={() => setPicking('group')} data-testid="album-group">
              <span aria-hidden="true">👥</span>{' '}{t('しゅうごうしゃしん')}
            </button>
          )}
          {/* コラボの入り口（べつの利用者と、写真を出し合う。サーバーが古いときは、出さない）。押すと、「さそう」「コードを いれる」の札 */}
          {!picking && !selecting && canCollab && (
            <button type="button" className="album-group-open album-collab-open" onClick={() => (setError(null), setCollabMenu(true))} data-testid="album-collab">
              <span aria-hidden="true">🤝</span>{' '}{t('コラボ')}
            </button>
          )}
          {/* まとめて消す の入り口 */}
          {!picking && !selecting && pictures.length >= 1 && (
            <button type="button" className="album-select-open" onClick={() => (setError(null), setSelecting(true))} data-testid="album-select">
              <span aria-hidden="true">🗑</span>{' '}{t('えらんで けす')}
            </button>
          )}
          <button type="button" className="album-close" onClick={onClose} aria-label={t('ホームへ')} data-testid="album-close">
            🏠
          </button>
        </header>

        {items === null ? (
          <p className="album-loading">{t('よみこみちゅう…')}</p>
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
                onClick={() => (selecting ? toggleMark(item.id) : picking ? togglePick(item.id) : setOpenId(item.id))}
                disabled={(selecting && busy) || (picking !== null && (!pickable.has(item.id) || (chosen.length >= pickMax && !chosen.includes(item.id))))}
                aria-pressed={selecting ? doomed.includes(item.id) : picking ? chosen.includes(item.id) : undefined}
                data-testid="album-item"
                data-item={item.id}
                data-group={isGroupItem(item) ? 'true' : undefined}
                data-new={fresh.has(item.id) ? 'true' : undefined}
              >
                <BlobImage blob={item.files[item.item.thumb]} alt="" />
                {isCollabItem(item) && (
                  <span className="album-collab-mark" data-testid="album-collab-mark" aria-label={t('コラボ')}>
                    🤝
                  </span>
                )}
                {picking && chosen.includes(item.id) && (
                  <span className="album-pick" data-testid="album-pick">
                    {chosen.indexOf(item.id) + 1}
                  </span>
                )}
                {selecting && doomed.includes(item.id) && (
                  <span className="album-pick album-check" data-testid="album-check">
                    ✓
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

      {picking === 'collab' && (
        <CollabOrder
          session={session}
          picked={chosen}
          askAdult={askAdult}
          onLogin={onLogin}
          onCancel={stopPicking}
          initial={retryStyle}
          onOpened={(code, short, itemIds) => {
            stopPicking();
            setInvite({ code, short, itemIds });
          }}
        />
      )}
      {collabMenu && (
        <div className="trade-overlay share-overlay" data-testid="album-collab-menu">
          <div className="trade-panel">
            <header className="trade-header">
              <h2>
                <span aria-hidden="true">🤝</span>{' '}{t('コラボ')}
              </h2>
              <button type="button" className="trade-close" onClick={() => setCollabMenu(false)} aria-label={t('とじる')} data-testid="album-collab-menu-close">
                ✕
              </button>
            </header>
            <div className="trade-body">
              <p className="trade-small">{t('ともだちと、しゃしんを だしあって、1 まいの しゃしんを つくるよ')}</p>
              <div className="trade-row">
                <button type="button" className="trade-btn" onClick={() => (setCollabMenu(false), void openCollab())} disabled={pickable.size < 1 || collabNow?.status === 'open'} data-testid="album-collab-invite">
                  <span aria-hidden="true">💌</span>{' '}{t('さそう')}
                </button>
                <button type="button" className="trade-btn" onClick={() => (setCollabMenu(false), enterCollab())} data-testid="album-collab-enter">
                  {invitedCode() ? (
                    <>
                      <span aria-hidden="true">📩</span>{' '}{t('さそいの つづき')}
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true">🔢</span>{' '}{t('コードを いれる')}
                    </>
                  )}
                </button>
              </div>
              {pickable.size < 1 && (
                <p className="trade-small" data-testid="album-collab-empty">
                  {t('さそうには、さきに しゃしんを とってね')}
                </p>
              )}
              {collabNow !== undefined && (
                <div className="collab-mine">
                  <p className="collab-mine-title">{t('いま だしている コラボ')}</p>
                  {collabNow?.status === 'open' ? (
                    <button type="button" className="collab-mine-row" onClick={() => (setCollabMenu(false), setInvite({ code: collabNow.code, short: collabNow.short, itemIds: collabNow.itemIds }))} data-testid="album-collab-mine">
                      <span className="collab-photos">
                        {pictures
                          .filter((item) => collabNow.itemIds.includes(item.id))
                          .map((item) => (
                            <span key={item.id} className="collab-photo">
                              <BlobImage blob={item.files[item.item.thumb]} alt="" />
                            </span>
                          ))}
                      </span>
                      <span className="collab-mine-info">
                        {collabNow.short && (
                          <>
                            <span className="collab-mine-label">{t('コード')}</span>
                            <span className="collab-mine-code" data-testid="album-collab-mine-code">
                              {collabNow.short}
                            </span>
                          </>
                        )}
                        <span className="collab-mine-label">{t('あいてを まっているよ')}</span>
                      </span>
                      <span className="collab-mine-go" aria-hidden="true">
                        ＞
                      </span>
                    </button>
                  ) : collabNow?.status === 'failed' ? (
                    <button type="button" className="collab-mine-row" onClick={() => (setCollabMenu(false), retryCollab(collabNow))} data-testid="album-collab-retry">
                      <span className="collab-photos">
                        {pictures
                          .filter((item) => collabNow.itemIds.includes(item.id))
                          .map((item) => (
                            <span key={item.id} className="collab-photo">
                              <BlobImage blob={item.files[item.item.thumb]} alt="" />
                            </span>
                          ))}
                      </span>
                      <span className="collab-mine-info">
                        <span className="collab-mine-label">{t('つくれなかったよ')}</span>
                        <span className="collab-mine-label">{t('おなじ じょうけんで もういちど')}</span>
                      </span>
                      <span className="collab-mine-go" aria-hidden="true">
                        ＞
                      </span>
                    </button>
                  ) : null}
                  {collabNow?.status === 'open' ? (
                    <p className="trade-small" data-testid="album-collab-waiting">
                      {t('まっている あいだは、あたらしく さそえないよ')}
                    </p>
                  ) : collabNow?.status === 'failed' ? (
                    <p className="trade-small" data-testid="album-collab-mine-failed">
                      {t('コラボしゃしんを つくれなかったよ（🎫 は もどしたよ）。おすと、おなじ しゃしんと ポーズで さそいなおせるよ')}
                    </p>
                  ) : collabNow?.status === 'joined' ? (
                    <p className="trade-small" data-testid="album-collab-mine-joined">
                      {t('{name}が えらんだよ！ つくっているよ', { name: collabNow.name ?? t('あいて') })}
                    </p>
                  ) : (
                    <p className="trade-small" data-testid="album-collab-mine-none">
                      {t('いま だしている コラボは ないよ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {entering && <CollabJoin code={entering.code} session={session} library={library} onClose={() => setEntering(null)} onPlay={onCollabPlay} onLogin={enterGuest ? onLogin : undefined} />}
      {invite && <CollabInvite session={session} code={invite.code} short={invite.short} photos={pictures.filter((item) => invite.itemIds.includes(item.id))} onClose={() => setInvite(null)} onSeen={onSeen} />}
      {picking === 'group' && <GroupOrder session={session} picked={chosen} askAdult={askAdult} onLogin={onLogin} onCancel={stopPicking} onDone={() => { stopPicking(); onOrdered?.(); }} art={art} />}

      {/* まとめて消す の帯と、確かめの札 */}
      {selecting && (
        <div className="album-group-bar" data-testid="album-select-bar">
          <div className="album-group-info">
            <span className="album-group-count" data-testid="album-select-count">
              <span aria-hidden="true">🗑</span>{' '}{t('{n} まい', { n: doomed.length })}
            </span>
            {error && !sweeping && (
              <span className="album-error" data-testid="album-select-error">
                {error}
              </span>
            )}
          </div>
          <div className="album-actions">
            <button type="button" className="danger" disabled={busy || doomed.length === 0} onClick={() => (setError(null), setSweeping(true))} data-testid="album-select-delete">
              {t('けす')}
            </button>
            <button type="button" disabled={busy} onClick={stopSelecting} data-testid="album-select-cancel">
              {t('やめる')}
            </button>
          </div>
        </div>
      )}
      {selecting && sweeping && (
        <div className="album-confirm album-float" data-testid="album-select-confirm">
          <div className="album-confirm-card">
            <div className="album-confirm-thumbs">
              {pictures
                .filter((item) => doomed.includes(item.id))
                .slice(0, 6)
                .map((item) => (
                  <BlobImage key={item.id} blob={item.files[item.item.thumb]} alt="" />
                ))}
            </div>
            <p>
              {t('えらんだ {n} まいの しゃしんを けす？', { n: doomed.length })}
              <br />
              {t('（もとに もどせないよ）')}
            </p>
            <div className="album-confirm-row">
              <button type="button" className="danger" disabled={busy} onClick={() => void sweep()} data-testid="album-select-yes">
                {t('けす')}
              </button>
              <button type="button" disabled={busy} onClick={() => setSweeping(false)} data-testid="album-select-no">
                {t('やめる')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 枚数をふやす の確かめ（保護者の確認の間は、札を隠す） */}
      {adding && !gate && user && (
        <div className="album-confirm album-float" data-testid="album-more-card">
          <div className="album-confirm-card">
            <p className="album-more-title">
              <span aria-hidden="true">🎫</span>{' '}{t('チケット 1 まいで、')}
              <br />
              {t('アルバムを {max} まい ふやすよ', { max: ALBUM_STEP })}
            </p>
            <p className="album-more-change" data-testid="album-more-change">
              {tx('{albumMax} まい → <b>{n} まい</b>', { albumMax, n: albumMax + ALBUM_STEP })}
            </p>
            <p className="album-more-tickets" data-testid="album-more-tickets">
              {user.admin ? t('管理者（制限なし）・🎫 のこり {tickets} まい', { tickets: user.tickets }) : t('🎫 のこり {tickets} まい', { tickets: user.tickets })}
            </p>
            {error && (
              <p className="album-error" data-testid="album-more-error">
                {error}
              </p>
            )}
            <div className="album-confirm-row">
              <button type="button" className="primary" disabled={busy || !canPay} onClick={() => (askAdult ? setGate(true) : void addRoom())} data-testid="album-more-yes">
                {t('🎫 1 ふやす')}
              </button>
              <button type="button" disabled={busy} onClick={stopAdding} data-testid="album-more-no">
                {t('やめる')}
              </button>
            </div>
          </div>
        </div>
      )}
      {gate && (
        <AdultGate
          onCancel={() => setGate(false)}
          onPass={() => {
            setGate(false);
            void addRoom();
          }}
        />
      )}

      {open && (
        <div className="album-big" data-testid="album-big" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel} onClickCapture={onClickCapture}>
          {/* けす は、左上（下のボタンと、押しまちがえないように） */}
          <button type="button" className="album-delete" disabled={busy} onClick={() => !settling.current && setAsking(true)} data-testid="album-delete">
            {t('けす')}
          </button>
          {/* もどる は、右上の ✕（v0.58.0） */}
          <span className="album-big-close">
            <CloseX onClick={back} disabled={busy} testId="album-back" label={t('もどる')} />
          </span>
          <p className="album-count" data-testid="album-count">
            {index + 1} / {pictures.length}
          </p>
          <div className="album-big-picture" data-testid="album-big-image" data-item={open.id} data-zoom={zoom.scale.toFixed(2)} ref={windowRef}>
            <div className="album-track" data-testid="album-track" data-dragging={dragging ? 'true' : undefined} style={{ transform: `translateX(${dx}px)`, transition: dragging || instant ? 'none' : `transform ${SETTLE_MS}ms ease-out` }}>
              {/* 前・いま・次の 3 枚を、同じ列に並べる（切り替わっても、絵は作り直さない） */}
              {[prev, open, next].map((item, i) =>
                item ? (
                  <div
                    className={`album-pane${i === 0 ? ' prev' : i === 2 ? ' next' : ''}`}
                    key={item.id}
                    // いまの絵だけ、拡大する（つまんでいる・動かしている間は、動きを付けない）
                    // 切り替えの 1 コマは、絵の場所（前・いま・次）が入れ替わる。ここで動きを付けると、入った絵が、もう 1 回よこから入り直す（v0.96.4）
                    style={
                      instant
                        ? { transition: 'none' }
                        : i === 1 && zoom.scale > 1
                          ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`, transition: gesturing ? 'none' : undefined }
                          : undefined
                    }
                  >
                    <BlobImage blob={item.files[item.item.image.file]} alt="" />
                  </div>
                ) : null,
              )}
            </div>
          </div>
          {prev && (
            <button type="button" className="album-arrow left" disabled={busy} onClick={() => slide(-1)} aria-label={t('まえ')} data-testid="album-prev">
              ‹
            </button>
          )}
          {next && (
            <button type="button" className="album-arrow right" disabled={busy} onClick={() => slide(1)} aria-label={t('つぎ')} data-testid="album-next">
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
              {t('ダウンロード')}
            </button>
            {(canShare ?? canSharePicture()) && (
              <button type="button" disabled={busy} onClick={() => !settling.current && void keep(open, save)} data-testid="album-save">
                {t('きょうゆう')}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => !settling.current && (setPostHint(null), setPosting(true))} data-testid="album-post">
              {t('とうこう')}
            </button>
            {onPlaza && (
              <button type="button" disabled={busy} onClick={() => !settling.current && onPlaza(open)} data-testid="album-plaza">
                {t('⛲ ひろばに だす')}
              </button>
            )}
          </div>
          <ReportPicture key={open.id} backend={session.backend} itemId={open.id} disabled={busy} dark />
          {/* 投稿の札: X か Instagram かを選ぶ（絵の下に、アプリの名前と URL が入る） */}
          {posting && (
            <div className="album-confirm" data-testid="album-post-card">
              <div className="album-confirm-card">
                <div className="album-confirm-thumb">
                  <BlobImage blob={open.files[open.item.thumb]} alt="" />
                </div>
                <div className="album-post-row">
                  <button type="button" className="album-post-x" disabled={busy} onClick={() => void sendPost(open, 'x')} data-testid="album-post-x">
                    {t('X に とうこう')}
                  </button>
                  <button type="button" className="album-post-instagram" disabled={busy} onClick={() => void sendPost(open, 'instagram')} data-testid="album-post-instagram">
                    <span aria-hidden="true">📸</span>{' '}{t('Instagram に とうこう')}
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
                    {t('とじる')}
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
                  {t('この しゃしんを けす？')}
                  <br />
                  {t('（もとに もどせないよ）')}
                </p>
                <div className="album-confirm-row">
                  <button type="button" className="danger" disabled={busy} onClick={() => void remove(open)} data-testid="album-delete-yes">
                    {t('けす')}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setAsking(false)} data-testid="album-delete-no">
                    {t('やめる')}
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
