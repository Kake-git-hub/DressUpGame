/**
 * ひろば（v0.89.0）: みんなのドールが、1 つのステージを歩き回るのを眺める。
 * 自分のドールは、足もとに輪。自分が出ているときだけ「やめる」（ひろばから下げる）
 */
import { useEffect, useRef, useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { fitsPlaza } from './sprite';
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
  backgroundUrl?: string; // 無い・読めないときは、空と地面を描く
  onClose: () => void;
  loadImage?: (src: string) => Promise<PlazaPicture>; // テスト用（jsdom は絵を読めない）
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

const FAIL_TEXT = 'うまく いかなかったよ';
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
  const scale = Math.max(w / backdrop.width, h / backdrop.height);
  const bw = backdrop.width * scale;
  const bh = backdrop.height * scale;
  g.drawImage(backdrop.image, (w - bw) / 2, h - bh, bw, bh);
}

function drawDoll(g: CanvasRenderingContext2D, doll: Doll, w: number, h: number, time: number) {
  const p = placeWalker(doll.walker, w, h, time);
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

export function PlazaScreen({ backend, backgroundUrl, onClose, loadImage = loadPicture }: PlazaScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dollsRef = useRef<Doll[]>([]);
  const backdropRef = useRef<PlazaPicture | null>(null);
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(0);
  const [mine, setMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  // ひろばのドールを読む（開いたときに 1 回）。読めない絵の 1 体は、飛ばす
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = await backend.plazaView();
        const loaded = await Promise.all(
          list.map(async (doll): Promise<Doll | null> => {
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
      } catch {
        if (alive) setError(FAIL_TEXT);
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, loadImage]);

  // 背景の絵（読めなければ、空と地面のまま）
  useEffect(() => {
    let alive = true;
    backdropRef.current = null;
    if (backgroundUrl)
      loadImage(backgroundUrl).then(
        (picture) => alive && (backdropRef.current = picture),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [backgroundUrl, loadImage]);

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
      if (backdropRef.current) drawBackdrop(g, backdropRef.current, w, h);
      else drawPlainStage(g, w, h);
      const walkers = dolls.map((d) => d.walker);
      for (const i of drawOrder(walkers)) drawDoll(g, dolls[i], w, h, now / 1000);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const leave = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await backend.plazaLeave();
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
      <canvas ref={canvasRef} className="plaza-canvas" data-testid="plaza-canvas" data-ready={ready ? '1' : '0'} data-dolls={count} data-mine={mine ? '1' : '0'} />
      <CloseX onClick={onClose} testId="plaza-close" home />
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
