/**
 * ひろば（v0.89.0）: みんなのドールが、1 つのステージを歩き回るのを眺める。
 * v0.90.0: 背景の絵（裏側から取る）と、フレンドひろば（あいことばで入る。作った子には、送る・はいけい・とじる）
 * 自分のドールは、足もとに輪。自分が出ているときだけ「やめる」（ひろばから下げる）
 */
import { useEffect, useRef, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { StudioBackend } from '../cloud/backend';
import { fitsPlaza } from './sprite';
import { showCode } from './plazaLink';
import { backdropBox, screenHorizon } from './stage';
import { CloseX } from '../components/CloseX';
import { HORIZON, drawOrder, newWalker, placeWalker, stepWalker } from './walk';
import type { Walker } from './walk';

// 読めた絵（width・height は、絵そのものの大きさ）
export interface PlazaPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface PlazaScreenProps {
  backend: StudioBackend;
  room?: string; // フレンドひろば の あいことば（無ければ、みんなのひろば。v0.90.0）
  refresh?: number; // 変わると、読み直す（背景を変えたあと）
  onClose: () => void;
  loadImage?: (src: string) => Promise<PlazaPicture>; // テスト用（jsdom は絵を読めない）
  loadBackdrop?: (src: string) => Promise<PlazaPicture>; // 背景の絵の読み手（テスト用）
  // 作った子だけに出すボタン（あいことばを送る・背景を選ぶ・ひろばを とじる）
  onShare?: () => void;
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
              return { picture: await loadImage(doll.picture), walker: newWalker(Math.random), mine: doll.mine };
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
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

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
      <canvas ref={canvasRef} className="plaza-canvas" data-testid="plaza-canvas" data-ready={ready ? '1' : '0'} data-dolls={count} data-mine={mine ? '1' : '0'} data-stage={staged === null ? '0' : '1'} data-horizon={staged ?? HORIZON} />
      <CloseX onClick={onClose} testId="plaza-close" home />
      {room !== undefined && state === 'ok' && (
        <div className="plaza-room-bar">
          <span className="plaza-room-code" data-testid="plaza-room-code">
            あいことば {showCode(room)}
          </span>
          {owner && onShare && (
            <button type="button" onClick={onShare} data-testid="plaza-share">
              📨 おくる
            </button>
          )}
          {owner && onBackground && (
            <button type="button" onClick={onBackground} data-testid="plaza-bg">
              🖼 はいけい
            </button>
          )}
          {owner && onCloseRoom && (
            <button type="button" onClick={onCloseRoom} data-testid="plaza-room-close">
              🚪 とじる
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
      {mine && (
        <button type="button" className="plaza-leave" onClick={leave} disabled={leaving} data-testid="plaza-leave">
          やめる
        </button>
      )}
    </div>
  );
}
