/**
 * ひろば（v0.89.0）: みんなのドールが、1 つのステージを歩き回るのを眺める。
 * v0.92.0: 背景の絵（裏側から取る）と、フレンドひろば（あいことばで入る。作った子には、送る・はいけい・とじる）
 * 自分のドールは、足もとに輪。自分が出ているときだけ、上のメニューに「ドールを けす」（ひろばから下げる）
 * v0.94.0: ほかの子のドールを押すと、その絵を大きく見る。それ以外の所を押すと、自分のドールからハートが出て、同じ ひろば を見ている人にも出る（数秒おきに聞く）
 */
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { BackendError } from '../cloud/backend';
import type { StudioBackend } from '../cloud/backend';
import { fitsPlaza } from './sprite';
import { showCode } from './plazaLink';
import { backdropBox, screenHorizon } from './stage';
import { HEART_HOT_MS, HEART_OVERLAP_MS, HEART_POLL_MS, HEART_SEND_GAP_MS, pollDelay, freshHearts, heartLook, newBurst, stepHearts } from './hearts';
import type { Burst, Heart } from './hearts';
import { CloseX } from '../components/CloseX';
import { HORIZON, drawOrder, hitWalker, newWalker, placeWalker, stepWalker } from './walk';
import type { Walker } from './walk';

// 読めた絵（width・height は、絵そのものの大きさ）
export interface PlazaPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface PlazaScreenProps {
  backend: StudioBackend;
  room?: string; // フレンドひろば の あいことば（無ければ、みんなのひろば。v0.92.0）
  refresh?: number; // 変わると、読み直す（背景を変えたあと）
  onClose: () => void;
  loadImage?: (src: string) => Promise<PlazaPicture>; // テスト用（jsdom は絵を読めない）
  loadBackdrop?: (src: string) => Promise<PlazaPicture>; // 背景の絵の読み手（テスト用）
  // あいことばを押した（コピー・共有。その ひろば にいる だれでも）
  onShare?: () => void;
  // 作った子だけに出すボタン（背景を選ぶ・ひろばを とじる）
  onBackground?: () => void;
  onCloseRoom?: () => void;
  onGone?: () => void; // その ひろば が、もう無かった
}

const loadPicture = (src: string) =>
  new Promise<PlazaPicture>((resolve, reject) => {
    const image = new Image();
    image.onload = () => (fitsPlaza(image.naturalWidth, image.naturalHeight) ? resolve({ image, width: image.naturalWidth, height: image.naturalHeight }) : reject(new Error('えを よめなかったよ')));
    image.onerror = () => reject(new Error('えを よめなかったよ'));
    image.src = src;
  });

interface Doll {
  picture: PlazaPicture;
  walker: Walker;
  mine: boolean;
  key?: string; // ハートの あて先
  big?: true; // 大きい絵がある（押したときに取る）
  src: string; // 絵（大きく見るとき）
}

// 背景の絵（ドールの絵より大きい。上限は、端末を止めない大きさ）
const STAGE_MAX = 2048;
const loadStage = (src: string) =>
  new Promise<PlazaPicture>((resolve, reject) => {
    const image = new Image();
    const ok = () => image.naturalWidth > 0 && image.naturalHeight > 0 && image.naturalWidth <= STAGE_MAX && image.naturalHeight <= STAGE_MAX;
    image.onload = () => (ok() ? resolve({ image, width: image.naturalWidth, height: image.naturalHeight }) : reject(new Error('えを よめなかったよ')));
    image.onerror = () => reject(new Error('えを よめなかったよ'));
    image.src = src;
  });

const FAIL_TEXT = 'うまく いかなかったよ';
const OLD_TEXT = 'いまは つかえないよ';
const RING = '#ff4f93';
const SHADOW = 'rgba(122, 59, 90, 0.2)';

// 背景の絵が無いときの、空と地面
function drawPlainStage(g: CanvasRenderingContext2D, w: number, h: number) {
  const ground = h * HORIZON;
  const sky = g.createLinearGradient(0, 0, 0, ground);
  sky.addColorStop(0, '#9fd8ff');
  sky.addColorStop(1, '#eaf8ff');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, ground);
  const floor = g.createLinearGradient(0, ground, 0, h);
  floor.addColorStop(0, '#ffe9f2');
  floor.addColorStop(1, '#ffc9de');
  g.fillStyle = floor;
  g.fillRect(0, ground, w, h - ground);
}

// 背景の絵を、画面いっぱいに敷く（はみ出す分は切る。下をそろえる = 地面が見える側を残す）
function drawBackdrop(g: CanvasRenderingContext2D, backdrop: PlazaPicture, w: number, h: number) {
  const box = backdropBox(backdrop.width, backdrop.height, w, h);
  g.drawImage(backdrop.image, box.x, box.y, box.w, box.h);
}

function drawDoll(g: CanvasRenderingContext2D, doll: Doll, w: number, h: number, time: number, horizon: number) {
  const p = placeWalker(doll.walker, w, h, time, horizon);
  const dw = (p.h * doll.picture.width) / doll.picture.height;
  g.fillStyle = SHADOW;
  g.beginPath();
  g.ellipse(p.x, p.y, p.h * 0.17, p.h * 0.045, 0, 0, Math.PI * 2);
  g.fill();
  if (doll.mine) {
    g.strokeStyle = RING;
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(p.x, p.y, p.h * 0.22, p.h * 0.06, 0, 0, Math.PI * 2);
    g.stroke();
  }
  g.save();
  g.translate(p.x, p.y - p.hop);
  g.rotate(p.tilt);
  g.scale(p.flip ? -1 : 1, 1);
  g.drawImage(doll.picture.image, -dw / 2, -p.h * 0.97, dw, p.h);
  g.restore();
}

// ハート 1 個（上が くぼんだ形）
function drawHeart(g: CanvasRenderingContext2D, heart: Heart) {
  const { alpha, scale } = heartLook(heart);
  const s = heart.size * scale;
  g.save();
  g.globalAlpha = alpha;
  g.translate(heart.x, heart.y);
  g.fillStyle = RING;
  g.strokeStyle = '#fff';
  g.lineWidth = Math.max(1, s * 0.12);
  g.beginPath();
  g.moveTo(0, s * 0.35);
  g.bezierCurveTo(-s * 1.1, -s * 0.35, -s * 0.5, -s * 1.05, 0, -s * 0.4);
  g.bezierCurveTo(s * 0.5, -s * 1.05, s * 1.1, -s * 0.35, 0, s * 0.35);
  g.closePath();
  g.stroke();
  g.fill();
  g.restore();
}

const HINT_TEXT = 'ドールを だすと、ハートを おくれるよ';

export function PlazaScreen({ backend, room, refresh = 0, onClose, loadImage = loadPicture, loadBackdrop = loadStage, onShare, onBackground, onCloseRoom, onGone }: PlazaScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dollsRef = useRef<Doll[]>([]);
  // 背景の絵と、絵の高さに対する 地平線の位置
  const backdropRef = useRef<{ picture: PlazaPicture; horizon: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(0);
  const [mine, setMine] = useState(false);
  const [owner, setOwner] = useState(false);
  const [staged, setStaged] = useState<number | null>(null); // 背景を敷いているときの、絵の地平線
  const [state, setState] = useState<'ok' | 'gone' | 'limit'>('ok');
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  // ハート: 飛んでいるハート・出している途中・ドールごとの「最後に出した時刻」・画面の大きさと地平線（毎コマ書く）
  const heartsRef = useRef<Heart[]>([]);
  const burstsRef = useRef<Burst<Doll>[]>([]);
  const seenRef = useRef(new Map<string, number>());
  const sinceRef = useRef<number | undefined>(undefined);
  const sentRef = useRef(0);
  const lastHeartRef = useRef(0); // さいごにハートが出た時刻（自分・ほかの子）。聞く間を決める
  const viewRef = useRef({ w: 0, h: 0, horizon: HORIZON, time: 0 });
  const [canHeart, setCanHeart] = useState(false);
  const [hearts, setHearts] = useState(0); // 出したハートの回数（自分 + ほかの子）
  const [hint, setHint] = useState(false);
  // 大きく見ている絵（big = べつに取った、くっきりした絵に入れ替えた）
  const [zoom, setZoom] = useState<{ src: string; big: boolean } | null>(null);
  // 大きい絵は、押したときだけ取る（v0.95.0）。取るまでは、歩いている絵を引きのばして見せる。取った絵は、この画面の間 覚える
  const bigRef = useRef(new Map<string, string>());
  const zoomKeyRef = useRef<string | null>(null);
  // 大きい絵の上で、押し始めたか。指で押すと、ドールを押した その指の「クリック」が、出たばかりの大きい絵に届く。それでは閉じない（v0.94.1）
  const zoomPressRef = useRef(false);
  const closeZoom = () => {
    if (zoomPressRef.current) setZoom(null);
  };

  // ひろばのドールと背景を読む（開いたとき・refresh が変わったとき）。読めない絵の 1 体は、飛ばす
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const view = await backend.plazaView(room);
        if (!alive) return;
        setState(view.status);
        setOwner(view.owner);
        if (view.status === 'gone') goneRef.current?.();
        const loaded = await Promise.all(
          view.dolls.map(async (doll): Promise<Doll | null> => {
            try {
              return { picture: await loadImage(doll.picture), walker: newWalker(Math.random), mine: doll.mine, ...(doll.key ? { key: doll.key } : {}), ...(doll.big ? { big: true as const } : {}), src: doll.picture };
            } catch {
              return null;
            }
          }),
        );
        if (!alive) return;
        const dolls = loaded.filter((d): d is Doll => d !== null);
        dollsRef.current = dolls;
        setCount(dolls.length);
        setMine(dolls.some((d) => d.mine));
        // 背景の絵（読めなければ、空と地面のまま。知らせは出さない）
        let backdrop: { picture: PlazaPicture; horizon: number } | null = null;
        if (view.stage) {
          try {
            const url = await backend.plazaStage(room, view.stage.at);
            if (url) backdrop = { picture: await loadBackdrop(url), horizon: view.stage.horizon };
          } catch {
            backdrop = null;
          }
        }
        if (!alive) return;
        backdropRef.current = backdrop;
        setStaged(backdrop ? backdrop.horizon : null);
      } catch (e) {
        // 裏側が古い（フレンドひろば を、まだ使えない）ときは、そう知らせる
        if (alive) setError(e instanceof BackendError && e.code === 'old-server' ? OLD_TEXT : FAIL_TEXT);
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, room, refresh, loadImage, loadBackdrop]);

  // 毎コマ、歩かせて描く。画面の大きさは、コマごとに合わせ直す（向きを変えても、そのまま）
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const dolls = dollsRef.current;
      for (const doll of dolls) stepWalker(doll.walker, dt, Math.random);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio);
        canvas.height = Math.round(h * ratio);
      }
      const g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, w, h);
      const backdrop = backdropRef.current;
      if (backdrop) drawBackdrop(g, backdrop.picture, w, h);
      else drawPlainStage(g, w, h);
      // 歩く場所は、背景の絵の地平線に合わせる
      const horizon = backdrop ? screenHorizon(backdrop.picture.width, backdrop.picture.height, w, h, backdrop.horizon) : HORIZON;
      const walkers = dolls.map((d) => d.walker);
      for (const i of drawOrder(walkers)) drawDoll(g, dolls[i], w, h, now / 1000, horizon);
      // ハート: ドールの頭の上から出して、いちばん手前に描く
      viewRef.current = { w, h, horizon, time: now / 1000 };
      stepHearts(
        heartsRef.current,
        burstsRef.current,
        dt,
        (doll) => {
          if (!dollsRef.current.includes(doll)) return null;
          const p = placeWalker(doll.walker, w, h, now / 1000, horizon);
          return { x: p.x, top: p.y - p.h, h: p.h };
        },
        Math.random,
      );
      for (const heart of heartsRef.current) drawHeart(g, heart);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  // ハートが使えるサーバーか（古ければ、押しても何も出さない）
  useEffect(() => {
    let alive = true;
    backend.canHeart().then(
      (can) => alive && setCanHeart(can),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [backend]);

  const burst = (doll: Doll) => {
    burstsRef.current.push(newBurst(doll));
    lastHeartRef.current = Date.now();
    setHearts((n) => n + 1);
  };
  // 返事のハートを、そのドールから出す（自分の分は、押したときに もう出した）
  const play = (pulse: { now: number; hearts: { key: string; at: number }[] }) => {
    sinceRef.current = pulse.now - HEART_OVERLAP_MS;
    const mineKey = dollsRef.current.find((d) => d.mine)?.key;
    for (const key of freshHearts(pulse.hearts, seenRef.current, mineKey)) {
      const doll = dollsRef.current.find((d) => d.key === key);
      if (doll) burst(doll);
    }
  };
  const playRef = useRef(play);
  playRef.current = play;

  // ほかの子のハートを、数秒おきに聞く（だれも押さない間は、ゆっくり。画面を見ていない間は、聞かない）
  useEffect(() => {
    if (!ready || !canHeart || state !== 'ok' || count === 0) return;
    let alive = true;
    let timer = 0;
    const ask = async () => {
      if (!document.hidden) {
        try {
          const pulse = await backend.plazaPulse({ ...(room !== undefined ? { room } : {}), ...(sinceRef.current !== undefined ? { since: sinceRef.current } : {}) });
          if (alive) playRef.current(pulse);
        } catch {
          // 聞けなくても、次にまた聞く
        }
      }
      if (alive) timer = window.setTimeout(ask, pollDelay(Date.now() - lastHeartRef.current));
    };
    // 開いた すぐあとは、「しばらくの間」の間で聞く
    lastHeartRef.current = Math.max(lastHeartRef.current, Date.now() - HEART_HOT_MS);
    timer = window.setTimeout(ask, HEART_POLL_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [backend, room, ready, canHeart, state, count]);

  // 押した場所にいるドール（手前が先。いなければ null）
  const dollAt = (x: number, y: number): Doll | null => {
    const { w, h, horizon, time } = viewRef.current;
    if (w <= 0 || h <= 0) return null;
    const dolls = dollsRef.current;
    const i = hitWalker(dolls.map((d) => d.walker), dolls.map((d) => d.picture), x, y, w, h, time, horizon);
    return i < 0 ? null : dolls[i];
  };
  // テスト用: いまのドールの場所（頭と足の まん中）を、canvas から聞けるようにする
  useEffect(() => {
    const canvas = canvasRef.current as (HTMLCanvasElement & { plazaSpots?: () => { x: number; y: number; mine: boolean }[] }) | null;
    if (!canvas) return;
    canvas.plazaSpots = () => {
      const { w, h, horizon, time } = viewRef.current;
      return dollsRef.current.map((d) => {
        const p = placeWalker(d.walker, w, h, time, horizon);
        return { x: p.x, y: p.y - p.h / 2, mine: d.mine };
      });
    };
  }, []);

  // 画面を押す: ほかの子のドールなら、その絵を大きく見る。それ以外は、自分のドールから、すぐハートを出す（サーバーへは、間をあけて知らせる）
  const tap = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const hit = dollAt(event.clientX - box.left, event.clientY - box.top);
    if (hit && !hit.mine) {
      zoomPressRef.current = false;
      const key = hit.big ? hit.key : undefined;
      zoomKeyRef.current = key ?? null;
      const known = key ? bigRef.current.get(key) : undefined;
      setZoom(known ? { src: known, big: true } : { src: hit.src, big: false });
      if (key && !known) {
        backend.plazaBig(key, room).then(
          (picture) => {
            if (!picture) return;
            bigRef.current.set(key, picture);
            if (zoomKeyRef.current === key) setZoom((now) => (now ? { src: picture, big: true } : now));
          },
          () => undefined,
        );
      }
      return;
    }
    if (!canHeart) return;
    const me = dollsRef.current.find((d) => d.mine);
    if (!me) {
      setHint(true);
      return;
    }
    burst(me);
    const now = Date.now();
    if (now - sentRef.current < HEART_SEND_GAP_MS) return;
    sentRef.current = now;
    backend.plazaPulse({ ...(room !== undefined ? { room } : {}), heart: true, ...(sinceRef.current !== undefined ? { since: sinceRef.current } : {}) }).then(
      (pulse) => playRef.current(pulse),
      () => undefined,
    );
  };
  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => setHint(false), 2500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await backend.plazaLeave(room);
      dollsRef.current = dollsRef.current.filter((d) => !d.mine);
      setCount(dollsRef.current.length);
      setMine(false);
    } catch {
      setError(FAIL_TEXT);
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className="plaza-screen" data-testid="plaza-screen">
      <canvas ref={canvasRef} className="plaza-canvas" data-testid="plaza-canvas" data-ready={ready ? '1' : '0'} data-dolls={count} data-mine={mine ? '1' : '0'} data-stage={staged === null ? '0' : '1'} data-horizon={staged ?? HORIZON} data-hearts={hearts} onPointerDown={tap} />
      <CloseX onClick={onClose} testId="plaza-close" home />
      {((room !== undefined && state === 'ok') || mine) && (
        <div className="plaza-room-bar" data-testid="plaza-bar">
          {/* あいことば: 押すと、あいことばだけをコピーして、共有の窓を開く（v0.94.0。「おくる」のボタンは、これに まとめた） */}
          {room !== undefined && state === 'ok' && (
            <button type="button" className="plaza-room-code" onClick={onShare} aria-label={`あいことば ${showCode(room)} を コピーする・おくる`} data-testid="plaza-room-code">
              🔑 {showCode(room)}
            </button>
          )}
          {room !== undefined && state === 'ok' && owner && onBackground && (
            <button type="button" onClick={onBackground} data-testid="plaza-bg">
              🖼 はいけい
            </button>
          )}
          {room !== undefined && state === 'ok' && owner && onCloseRoom && (
            <button type="button" onClick={onCloseRoom} data-testid="plaza-room-close">
              🚪 とじる
            </button>
          )}
          {mine && (
            <button type="button" onClick={leave} disabled={leaving} data-testid="plaza-leave">
              🧸 ドールを けす
            </button>
          )}
        </div>
      )}
      {state === 'gone' && (
        <p className="plaza-notice" data-testid="plaza-gone">
          この ひろばは、もう ないよ
        </p>
      )}
      {state === 'limit' && (
        <p className="plaza-notice" data-testid="plaza-limit">
          あいことばを たくさん まちがえたよ。あした、もういちど ためしてね
        </p>
      )}
      {error && (
        <p className="plaza-error" data-testid="plaza-error">
          {error}
        </p>
      )}
      {zoom && (
        <div
          className="plaza-zoom"
          onPointerDown={() => {
            zoomPressRef.current = true;
          }}
          onClick={closeZoom}
          data-testid="plaza-zoom"
        >
          <img src={zoom.src} alt="" draggable={false} data-big={zoom.big ? '1' : '0'} />
          <CloseX onClick={() => setZoom(null)} testId="plaza-zoom-close" />
        </div>
      )}
      {hint && (
        <p className="plaza-hint" data-testid="plaza-hint">
          {HINT_TEXT}
        </p>
      )}
    </div>
  );
}
