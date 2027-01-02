/**
 * ひろば（v0.89.0）: みんなのドールが、1 つのステージを歩き回るのを眺める。
 * v0.92.0: 背景の絵（裏側から取る）と、フレンドひろば（あいことばで入る。作った子には、送る・はいけい・とじる）
 * 自分のドールは、足もとに輪。自分が出ているときだけ、上のメニューに「ドールを けす」（ひろばから下げる）
 * v0.94.0: ほかの子のドールを押すと、その絵を大きく見る。それ以外の所を押すと、自分のドールからハートが出て、同じ ひろば を見ている人にも出る（数秒おきに聞く）
 * v0.96.0: ドールを押すと、札（もらったハートの数・ハートを贈る・おてがみ・おおきく みる）。フレンドひろば では、下に チャットの欄（言葉は、ドールの上の吹き出しと、一覧）と、上に おてがみ。
 *          言葉を読める・送れるのは、ドールを出している子だけ。サーバーが古ければ、どれも出さない（ドールを押すと、いままでどおり大きい絵）
 * v0.103.0: ドールの足もとに なまえ。開いている間に、ほかの子のドールか背景が変わったら、読み直す（歩いている場所は、そのまま）
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { BackendError } from '../cloud/backend';
import type { PlazaChatLine, PlazaPulse, StudioBackend } from '../cloud/backend';
import { CHAT_LOG_MAX, CHAT_MAX } from '../cloud/wire';
import { ChatLog } from './ChatLog';
import { DollCard } from './DollCard';
import { MailBox } from './MailBox';
import { TalkInput } from './TalkInput';
import { BUBBLE_FONT, addBubble, bubbleAt, bubbleBox, bubbleLines, layoutBubbles, lastSaid, mergeLines, trimBubbles } from './talk';
import type { Bubble, BubbleBox } from './talk';
import { fitsPlaza } from './sprite';
import { showCode } from './plazaLink';
import { FRIEND_ROOM } from './rooms';
import { backdropBox, screenHorizon } from './stage';
import { HEART_HOT_MS, HEART_OVERLAP_MS, HEART_POLL_MS, HEART_SEND_GAP_MS, pollDelay, freshHearts, heartLook, newBurst, stepHearts } from './hearts';
import type { Burst, Heart } from './hearts';
import { CloseX } from '../components/CloseX';
import { HALF_WIDTH, HORIZON, dollSize, drawOrder, hitWalker, newWalker, placeWalker, stepWalker } from './walk';
import type { Walker } from './walk';
import { t } from '../i18n/t';

// 読めた絵（width・height は、絵そのものの大きさ）
export interface PlazaPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface PlazaScreenProps {
  backend: StudioBackend;
  room: string; // その ひろば の あいことば（v0.92.0。共通の ひろば は、v0.102.0 で無くした）
  refresh?: number; // 変わると、読み直す（背景を変えたあと）
  onClose: () => void;
  loadImage?: (src: string) => Promise<PlazaPicture>; // テスト用（jsdom は絵を読めない）
  loadBackdrop?: (src: string) => Promise<PlazaPicture>; // 背景の絵の読み手（テスト用）
  // あいことばを押した（コピー・共有。その ひろば にいる だれでも）
  onShare?: () => void;
  // 作った子だけに出すボタン（背景を選ぶ・ひろばを とじる）
  onBackground?: () => void;
  onCloseRoom?: () => void;
  onHost?: (host: string) => void; // 作った子の なまえが分かった（一覧に出すために覚える。v0.103.0）
  onGone?: () => void; // その ひろば が、もう無かった
  // 見た の操作のあと（知らせを聞き直してもらう。v0.97.0）: 開いて はじめて読めた（ハートを見た）・おてがみ を読んだ
  onSeen?: () => void;
}

const loadPicture = (src: string) =>
  new Promise<PlazaPicture>((resolve, reject) => {
    const image = new Image();
    image.onload = () => (fitsPlaza(image.naturalWidth, image.naturalHeight) ? resolve({ image, width: image.naturalWidth, height: image.naturalHeight }) : reject(new Error(t('えを よめなかったよ'))));
    image.onerror = () => reject(new Error(t('えを よめなかったよ')));
    image.src = src;
  });

interface Doll {
  picture: PlazaPicture;
  walker: Walker;
  mine: boolean;
  key?: string; // ハートの あて先
  big?: true; // 大きい絵がある（押したときに取る）
  src: string; // 絵（大きく見るとき）
  pid?: string; // フレンドひろば での、その人の印（言葉の主・おてがみ の あて先）
  hearts: number; // もらったハートの数
  name?: string; // その子の なまえ（v0.103.0）
}

// 背景の絵（ドールの絵より大きい。上限は、端末を止めない大きさ）
const STAGE_MAX = 2048;
const loadStage = (src: string) =>
  new Promise<PlazaPicture>((resolve, reject) => {
    const image = new Image();
    const ok = () => image.naturalWidth > 0 && image.naturalHeight > 0 && image.naturalWidth <= STAGE_MAX && image.naturalHeight <= STAGE_MAX;
    image.onload = () => (ok() ? resolve({ image, width: image.naturalWidth, height: image.naturalHeight }) : reject(new Error(t('えを よめなかったよ'))));
    image.onerror = () => reject(new Error(t('えを よめなかったよ')));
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

function drawDoll(g: CanvasRenderingContext2D, doll: Doll, w: number, h: number, time: number, horizon: number, size: number) {
  const p = placeWalker(doll.walker, w, h, time, horizon, size);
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

// なまえ（足もとの すぐ下。白いふちの字。画面の左右から はみ出さない）
const NAME_FONT = 14;
function drawName(g: CanvasRenderingContext2D, name: string, p: { x: number; y: number; h: number }, mine: boolean, w: number) {
  g.save();
  g.font = `700 ${NAME_FONT}px sans-serif`;
  g.textBaseline = 'top';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.lineWidth = 4;
  g.strokeStyle = '#fff';
  g.fillStyle = mine ? '#d6336c' : '#5a3a4a';
  const half = g.measureText(name).width / 2 + 4;
  const x = Math.min(Math.max(p.x, half), Math.max(half, w - half));
  const y = p.y + p.h * 0.06 + 3;
  g.strokeText(name, x, y);
  g.fillText(name, x, y);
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
const NOTE_MS = 2500;

// 吹き出し（ドールの頭の上。画面の左右から はみ出さない）。右上に、閉じる印の ×
const BUBBLE_X = 14; // × の分の幅
// 吹き出しの箱（ドールの頭 x, top の すぐ上）
function measureBubble(g: CanvasRenderingContext2D, text: string, x: number, top: number, w: number): BubbleBox {
  const lines = bubbleLines(text);
  g.font = `700 ${BUBBLE_FONT}px sans-serif`;
  return bubbleBox(Math.max(...lines.map((line) => g.measureText(line).width)) + BUBBLE_X, lines.length, x, top, w);
}
// しっぽ: ドールの頭（x, head）まで のばす（離れた吹き出しも、だれの言葉か分かる）。ドールより先に描く（ほかの子の体を かくさない）
function drawTail(g: CanvasRenderingContext2D, box: BubbleBox, x: number, head: number) {
  const bottom = box.top + box.height;
  const root = Math.min(Math.max(x, box.left + 14), box.left + box.width - 14);
  g.fillStyle = 'rgba(255, 255, 255, 0.96)';
  g.beginPath();
  g.moveTo(root - 6, bottom - 1);
  g.lineTo(x, Math.max(bottom + 8, head - 4));
  g.lineTo(root + 6, bottom - 1);
  g.closePath();
  g.fill();
}
function drawBubble(g: CanvasRenderingContext2D, text: string, box: BubbleBox) {
  const lines = bubbleLines(text);
  const size = BUBBLE_FONT;
  const { left, top: y, width, height } = box;
  g.save();
  g.fillStyle = 'rgba(255, 255, 255, 0.96)';
  g.strokeStyle = RING;
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(left, y, width, height, 12);
  g.fill();
  g.stroke();
  g.fillStyle = '#5a3a4a';
  g.font = `700 ${size}px sans-serif`;
  g.textBaseline = 'top';
  lines.forEach((line, i) => g.fillText(line, left + 10, y + 7 + i * size * 1.3));
  // 閉じる印
  g.fillStyle = '#b08a9a';
  g.font = `700 11px sans-serif`;
  g.fillText('×', left + width - 15, y + 5);
  g.restore();
}

export function PlazaScreen({ backend, room, refresh = 0, onClose, loadImage = loadPicture, loadBackdrop = loadStage, onShare, onBackground, onCloseRoom, onGone, onHost, onSeen }: PlazaScreenProps) {
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const viewedRef = useRef(false); // 開いてから、ひろばを読めたか（見た の知らせは、はじめの 1 回だけ）
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const liftsRef = useRef(new Map<string, { dx: number; dy: number; slide: number }>()); // 吹き出しを、頭の上から ずらしている量（px）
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
  const [host, setHost] = useState<string | null>(null); // 作った子の なまえ
  const hostRef = useRef(onHost);
  hostRef.current = onHost;
  // 開いてから、ドールか背景が変わった: 読み直す（reload が変わる）。reloadingRef = 読み直している間は、重ねて頼まない
  const [reload, setReload] = useState(0);
  const reloadRef = useRef(0);
  const reloadingRef = useRef(false);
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
  // ひろばの言葉（v0.96.0）
  const [canReport, setCanReport] = useState(false); // サーバーが、ドールの通報に対応している（v0.111.0）
  const [canChat, setCanChat] = useState(false); // サーバーが、言葉に対応している
  const [talk, setTalk] = useState(false); // 言葉を読める・送れる（自分のドールがある）
  const [chatOff, setChatOff] = useState(false); // 作った子が、おはなし を切った
  const [out, setOut] = useState(false); // この ひろば から、出された
  const [lines, setLines] = useState<PlazaChatLine[]>([]);
  const linesRef = useRef<PlazaChatLine[]>([]);
  const chatSinceRef = useRef(0); // 言葉を、どこまで聞いたか（サーバーが返す chatAt。はじめは、ひろばを開いた時刻）
  const [box, setBox] = useState(false); // ドールは無いが、前の おてがみ がある（✉ から読める）
  const bubblesRef = useRef(new Map<string, Bubble>());
  const closedRef = useRef(new Set<string>()); // 閉じた言葉の id。ひろばを出たら忘れる = 入り直すと、また出る（v0.99.5）
  const bubbleBoxesRef = useRef(new Map<string, BubbleBox>()); // いま描いている吹き出しの箱（押すと閉じる）
  const [bubbles, setBubbles] = useState(0);
  const mutedRef = useRef(new Set<string>());
  const [mailCount, setMailCount] = useState(0);
  const [mailTick, setMailTick] = useState(0);
  const [card, setCard] = useState<{ doll: Doll; x: number; top: number } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [mail, setMail] = useState<{ start: string | null } | null>(null);
  const [outAsk, setOutAsk] = useState<Doll | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const gaveRef = useRef(0);
  const talkOn = canChat && talk;
  const talkOnRef = useRef(talkOn);
  talkOnRef.current = talkOn;
  // v0.96.5: ひろばを開いたら、さいごの言葉の吹き出しを また出す（閉じた分も、入り直せば出る。入ったまま読み直したときは、出さない）。一覧も、ここで そろう
  useEffect(() => {
    if (!talkOn || !ready) return;
    let alive = true;
    backend.chatLog(room).then(
      (log) => {
        if (!alive) return;
        const heard = log.filter((line) => !mutedRef.current.has(line.pid));
        const merged = mergeLines(linesRef.current, heard, CHAT_LOG_MAX);
        linesRef.current = merged.lines;
        setLines(merged.lines);
        for (const [pid, line] of lastSaid(heard, closedRef.current)) if (!bubblesRef.current.has(pid)) addBubble(bubblesRef.current, pid, line.text, Date.now(), line.id);
        setBubbles(bubblesRef.current.size);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [talkOn, ready, room, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // ひろばのドールと背景を読む（開いたとき・refresh が変わったとき）。読めない絵の 1 体は、飛ばす
  useEffect(() => {
    let alive = true;
    const quiet = reloadRef.current !== reload; // ひとりでに読み直した（うまくいかなくても、知らせは出さない。次に聞いたとき、また読み直す）
    reloadRef.current = reload;
    (async () => {
      try {
        const view = await backend.plazaView(room);
        if (!alive) return;
        // サーバーは、読んだときに自分のドールのハートを見たことにする。開いて はじめの 1 回と、変わったので読み直したときだけ、知らせを聞き直してもらう
        if (!viewedRef.current || quiet) {
          viewedRef.current = true;
          onSeenRef.current?.();
        }
        setState(view.status);
        setOwner(view.owner);
        setHost(view.host ?? null);
        if (view.host) hostRef.current?.(view.host);
        setTalk(view.talk === true);
        setBox(view.box === true);
        setChatOff(view.chatOff === true);
        setOut(view.out === true);
        if (chatSinceRef.current === 0) chatSinceRef.current = view.now ?? Date.now();
        if (view.status === 'gone') goneRef.current?.();
        const loaded = await Promise.all(
          view.dolls.map(async (doll): Promise<Doll | null> => {
            try {
              return { picture: await loadImage(doll.picture), walker: newWalker(Math.random), mine: doll.mine, ...(doll.key ? { key: doll.key } : {}), ...(doll.big ? { big: true as const } : {}), src: doll.picture, ...(doll.pid ? { pid: doll.pid } : {}), hearts: doll.hearts ?? 0, ...(doll.name ? { name: doll.name } : {}) };
            } catch {
              return null;
            }
          }),
        );
        if (!alive) return;
        const dolls = loaded.filter((d): d is Doll => d !== null);
        // はじめから、重ならない所に出す。ひとりでに読み直したときは、もう歩いていた子は、そのままの場所から
        const before = new Map(quiet ? dollsRef.current.flatMap((d) => (d.pid ? [[d.pid, d.walker] as [string, Walker]] : [])) : []);
        dolls.forEach((d, i) => (d.walker = (d.pid ? before.get(d.pid) : undefined) ?? newWalker(Math.random, dolls.slice(0, i).map((o) => o.walker))));
        dollsRef.current = dolls;
        // 読み直したら、札は閉じる（押したドールが、もう いないかもしれない）
        setCard(null);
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
        if (alive && !quiet) setError(e instanceof BackendError && e.code === 'old-server' ? t(OLD_TEXT) : t(FAIL_TEXT));
      } finally {
        if (alive) {
          setReady(true);
          reloadingRef.current = false;
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, room, refresh, reload, loadImage, loadBackdrop]);

  // 毎コマ、歩かせて描く。画面の大きさは、コマごとに合わせ直す（向きを変えても、そのまま）
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const dolls = dollsRef.current;
      const walkers = dolls.map((d) => d.walker);
      for (const walker of walkers) stepWalker(walker, dt, Math.random, walkers);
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
      let said: { pid: string; text: string; x: number; head: number; box: BubbleBox }[] = [];
      // 吹き出し: その言葉を言った子のドールの上
      // v0.96.1: 時間では消えない（押すと閉じる）。ひろばに いなくなった子の分だけ外す
      bubbleBoxesRef.current.clear();
      if (bubblesRef.current.size > 0) {
        const left = trimBubbles(bubblesRef.current, new Set(dolls.flatMap((d) => (d.pid ? [d.pid] : []))));
        setBubbles((n) => (n === left ? n : left));
        said = dolls.flatMap((doll) => {
          const bubble = doll.pid ? bubblesRef.current.get(doll.pid) : undefined;
          if (!bubble) return [];
          const p = placeWalker(doll.walker, w, h, now / 1000, horizon, dollSize(dollsRef.current.length));
          return [{ pid: doll.pid!, text: bubble.text, x: p.x, head: p.y - p.h, box: measureBubble(g, bubble.text, p.x, p.y - p.h, w) }];
        });
        // ほかの子のドールと、ほかの吹き出しを よける。急に とばないように、少しずつ動かす
        const lifts = liftsRef.current;
        for (const pid of lifts.keys()) if (!said.some((b) => b.pid === pid)) lifts.delete(pid);
        const bodies = walkers.map((walker) => {
          const p = placeWalker(walker, w, h, now / 1000, horizon, dollSize(dollsRef.current.length));
          return { left: p.x - p.h * HALF_WIDTH, top: p.y - p.h, width: p.h * HALF_WIDTH * 2, height: p.h };
        });
        layoutBubbles(said.map((b) => ({ box: b.box, x: b.x, slide: lifts.get(b.pid)?.slide })), bodies, w).forEach((to, i) => {
          const { pid, box } = said[i];
          const goal = { dx: to.left - box.left, dy: to.top - box.top };
          const before = lifts.get(pid) ?? goal;
          const part = Math.min(1, dt * 8);
          const move = { dx: before.dx + (goal.dx - before.dx) * part, dy: before.dy + (goal.dy - before.dy) * part, slide: to.slide };
          lifts.set(pid, move);
          box.left += move.dx;
          box.top += move.dy;
        });
        said.sort((a, c) => a.box.top - c.box.top);
      }
      // しっぽ → ドール → 吹き出し の順に描く
      for (const b of said) drawTail(g, b.box, b.x, b.head);
      for (const i of drawOrder(walkers)) drawDoll(g, dolls[i], w, h, now / 1000, horizon, dollSize(dolls.length));
      for (const b of said) {
        drawBubble(g, b.text, b.box);
        bubbleBoxesRef.current.set(b.pid, b.box);
      }
      // なまえ: ドールの足もと（ほかの子の体に かくれないように、全員を描いたあと）
      for (const doll of dolls) if (doll.name) drawName(g, doll.name, placeWalker(doll.walker, w, h, now / 1000, horizon, dollSize(dolls.length)), doll.mine, w);
      // ハート: ドールの頭の上から出して、いちばん手前に描く
      viewRef.current = { w, h, horizon, time: now / 1000 };
      stepHearts(
        heartsRef.current,
        burstsRef.current,
        dt,
        (doll) => {
          if (!dollsRef.current.includes(doll)) return null;
          const p = placeWalker(doll.walker, w, h, now / 1000, horizon, dollSize(dollsRef.current.length));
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

  // 言葉・ドールの通報が使えるサーバーか
  useEffect(() => {
    let alive = true;
    backend.canReportPicture().then(
      (can) => alive && setCanReport(can),
      () => undefined,
    );
    backend.canChat().then(
      (can) => alive && setCanChat(can),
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
  const play = (pulse: PlazaPulse) => {
    sinceRef.current = pulse.now - HEART_OVERLAP_MS;
    const mineKey = dollsRef.current.find((d) => d.mine)?.key;
    // もらった数
    for (const heart of pulse.hearts) {
      if (heart.n === undefined) continue;
      const doll = dollsRef.current.find((d) => d.key === heart.key);
      if (doll) doll.hearts = heart.n;
    }
    // 言葉: 新しい分を一覧に足して、ほかの子の言葉は 吹き出しに（自分の言葉は、送ったときに もう出した）
    if (pulse.chat) {
      setChatOff(pulse.chatOff === true);
      // 次に聞くのは、サーバーが言う所から（うけとらない相手の言葉・消された言葉を、聞くたびに読み直さない）
      if (pulse.chatAt !== undefined) chatSinceRef.current = Math.max(chatSinceRef.current, pulse.chatAt);
      const merged = mergeLines(linesRef.current, pulse.chat.filter((line) => !mutedRef.current.has(line.pid)), CHAT_LOG_MAX);
      if (merged.fresh.length > 0) {
        linesRef.current = merged.lines;
        setLines(merged.lines);
        if (pulse.chatAt === undefined) chatSinceRef.current = Math.max(chatSinceRef.current, ...merged.fresh.map((line) => line.at));
        lastHeartRef.current = Date.now();
        for (const line of merged.fresh) {
          if (!line.mine) addBubble(bubblesRef.current, line.pid, line.text, Date.now(), line.id);
          else {
            // 自分の吹き出し（送ったときに出した分）に、言葉の id を付ける（閉じたことを覚えるため）
            const own = bubblesRef.current.get(line.pid);
            if (own && own.id === undefined && own.text === line.text) own.id = line.id;
          }
        }
        setBubbles(bubblesRef.current.size);
      }
    }
    if (pulse.news && !reloadingRef.current) {
      reloadingRef.current = true;
      setReload((n) => n + 1);
    }
    if (pulse.mail !== undefined) {
      const count = pulse.mail;
      setMailCount((now) => {
        if (count > now) setMailTick((n) => n + 1);
        return count;
      });
    }
    for (const key of freshHearts(pulse.hearts, seenRef.current, mineKey)) {
      const doll = dollsRef.current.find((d) => d.key === key);
      if (doll) burst(doll);
    }
  };
  const playRef = useRef(play);
  playRef.current = play;

  // 聞くときに付ける物（言葉を読める人は、言葉も聞く）
  const pulseArgs = () => ({ room, ...(sinceRef.current !== undefined ? { since: sinceRef.current } : {}), ...(talkOnRef.current ? { chatSince: chatSinceRef.current } : {}) });
  const argsRef = useRef(pulseArgs);
  argsRef.current = pulseArgs;
  // すぐ聞く（自分が送った・読んだあと）
  const pulseNow = () => {
    lastHeartRef.current = Date.now();
    backend.plazaPulse(pulseArgs()).then(
      (pulse) => playRef.current(pulse),
      () => undefined,
    );
  };

  // ほかの子のハートを、数秒おきに聞く（だれも押さない間は、ゆっくり。画面を見ていない間は、聞かない）
  useEffect(() => {
    if (!ready || !canHeart || state !== 'ok' || count === 0) return;
    let alive = true;
    let timer = 0;
    let asking = false;
    let away = document.hidden; // アプリを離れていた（戻って、まだ聞いていない）
    const ask = async () => {
      if (!document.hidden) {
        asking = true;
        const back = away; // この「聞く」より前に離れていた（聞いている途中で離れた分は、次に聞くとき）
        away = false;
        try {
          const pulse = await backend.plazaPulse(argsRef.current());
          if (alive) {
            playRef.current(pulse);
            // 離れている間に来たコメント・ハートは、いま聞いて見たことになった。知らせを聞き直してもらう
            // （戻った すぐに聞いた知らせは、まだ見ていない のまま。聞き直さないと、アイコンの 1 が残る。v0.101.0）
            if (back) onSeenRef.current?.();
          }
        } catch {
          // 聞けなくても、次にまた聞く
          away ||= back;
        }
        asking = false;
      }
      if (alive) timer = window.setTimeout(ask, pollDelay(Date.now() - lastHeartRef.current));
    };
    // 戻ったら、待たずに聞く（通知を押して戻った子に、言葉がすぐ出るように）
    const onVisible = () => {
      if (document.hidden) {
        away = true;
        return;
      }
      if (asking) return;
      window.clearTimeout(timer);
      void ask();
    };
    document.addEventListener('visibilitychange', onVisible);
    // 開いた すぐあとは、「しばらくの間」の間で聞く
    lastHeartRef.current = Math.max(lastHeartRef.current, Date.now() - HEART_HOT_MS);
    timer = window.setTimeout(ask, HEART_POLL_MS);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.clearTimeout(timer);
    };
  }, [backend, room, ready, canHeart, state, count]);

  // 見るのをやめた（アプリを離れた・ひろばを閉じた）と知らせる: すぐあとの返事から、通知で届くように（v0.101.0）。
  // 知らせられなくても、サーバーは 20 秒で「見ていない」とみなす
  useEffect(() => {
    const bye = () => {
      if (talkOnRef.current) backend.plazaPulse({ room, bye: true }).catch(() => undefined);
    };
    const onHidden = () => {
      if (document.hidden) bye();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      bye();
    };
  }, [backend, room]);

  // 押した場所にいるドール（手前が先。いなければ null）
  const dollAt = (x: number, y: number): Doll | null => {
    const { w, h, horizon, time } = viewRef.current;
    if (w <= 0 || h <= 0) return null;
    const dolls = dollsRef.current;
    const i = hitWalker(dolls.map((d) => d.walker), dolls.map((d) => d.picture), x, y, w, h, time, horizon, undefined, dollSize(dolls.length));
    return i < 0 ? null : dolls[i];
  };
  // テスト用: いまのドールの場所（頭と足の まん中）を、canvas から聞けるようにする
  useEffect(() => {
    const canvas = canvasRef.current as (HTMLCanvasElement & { plazaSpots?: () => { x: number; y: number; mine: boolean }[] }) | null;
    if (!canvas) return;
    // 吹き出しの まん中
    (canvas as HTMLCanvasElement & { plazaBubbles?: () => { pid: string; x: number; y: number; mine: boolean }[] }).plazaBubbles = () =>
      [...bubbleBoxesRef.current].map(([pid, b]) => ({ pid, x: b.left + b.width / 2, y: b.top + b.height / 2, mine: dollsRef.current.some((d) => d.mine && d.pid === pid) }));
    canvas.plazaSpots = () => {
      const { w, h, horizon, time } = viewRef.current;
      return dollsRef.current.map((d) => {
        const p = placeWalker(d.walker, w, h, time, horizon, dollSize(dollsRef.current.length));
        return { x: p.x, y: p.y - p.h / 2, mine: d.mine };
      });
    };
  }, []);

  // ほかの子のドールの絵を、大きく見る
  const openZoom = (hit: Doll) => {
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
  };
  // 札の「ハート」: そのドールに贈る。サーバーの返事で、そのドールからハートが出る（続けて押した分は、手元だけ）
  const give = (doll: Doll) => {
    if (!dollsRef.current.some((d) => d.mine)) {
      setCard(null);
      setHint(true);
      return;
    }
    if (!doll.key) return;
    const now = Date.now();
    if (now - gaveRef.current < HEART_SEND_GAP_MS) {
      burst(doll);
      return;
    }
    gaveRef.current = now;
    lastHeartRef.current = now;
    backend.plazaPulse({ ...pulseArgs(), heartTo: doll.key }).then(
      (pulse) => playRef.current(pulse),
      () => undefined,
    );
  };
  // チャットを送る: 送れたら、自分のドールの上に すぐ吹き出しを出して、聞き直す
  const say = async (text: string) => {
    const status = await backend.chatSend(room, text);
    if (status === 'ok') {
      const me = dollsRef.current.find((d) => d.mine);
      if (me?.pid) {
        addBubble(bubblesRef.current, me.pid, text, Date.now());
        setBubbles(bubblesRef.current.size);
      }
      pulseNow();
    }
    return status;
  };
  // 一覧を開く: さいきんの言葉を読む
  const openLog = () => {
    setLogOpen(true);
    backend.chatLog(room).then(
      (log) => {
        // サーバーの一覧に そろえる（作った子が消した言葉・出された子の言葉を、ここで落とす）
        linesRef.current = mergeLines([], log.filter((line) => !mutedRef.current.has(line.pid)), CHAT_LOG_MAX).lines;
        setLines(linesRef.current);
      },
      () => undefined,
    );
  };
  const dropLines = (keep: (line: PlazaChatLine) => boolean) => {
    linesRef.current = linesRef.current.filter(keep);
    setLines(linesRef.current);
  };
  // うけとらない: その子の言葉を、手元からも消す
  const mute = (pid: string) => {
    mutedRef.current.add(pid);
    bubblesRef.current.delete(pid);
    dropLines((line) => line.pid !== pid);
    setCard(null);
    backend.plazaMute(room, pid).then(
      () => setNote(t('この子の ことばは、もう とどかないよ')),
      () => setNote(t(FAIL_TEXT)),
    );
  };
  // つうほう: チャットの 1 件・その子との おてがみ・ドール（絵と なまえ と ことば の写しが、作者に届く）
  const report = (what: { chat: string } | { mail: string } | { doll: string; pid?: string }) => {
    setCard(null);
    backend.plazaReport(room, what).then(
      (status) => setNote(status === 'ok' ? t('つうほう したよ。おしえてくれて ありがとう') : status === 'limit' ? t('きょうは ここまで。また あした') : 'doll' in what ? t('この子は もう いないみたい') : t('つうほう できる ことばが ないよ')),
      () => setNote(t(FAIL_TEXT)),
    );
  };
  // 札の「つうほう」: ドールを、まるごと。古いサーバーなら、その子の さいごのチャット。無ければ、その子との おてがみ
  const reportDoll = ({ key, pid }: Doll) => {
    if (canReport && key) return report({ doll: key, ...(pid ? { pid } : {}) });
    if (!pid) return;
    const last = [...linesRef.current].reverse().find((line) => line.pid === pid);
    report(last ? { chat: last.id } : { mail: pid });
  };
  // 作った子: チャットの 1 件を消す・ひろばから出す・おはなし の入り切り
  const removeLine = (line: PlazaChatLine) => {
    dropLines((l) => l.id !== line.id);
    backend.chatRemove(room, line.id).catch(() => setNote(t(FAIL_TEXT)));
  };
  const putOut = async (doll: Doll) => {
    setOutAsk(null);
    if (!doll.pid) return;
    const pid = doll.pid;
    try {
      await backend.roomOut(pid);
      dollsRef.current = dollsRef.current.filter((d) => d !== doll);
      setCount(dollsRef.current.length);
      bubblesRef.current.delete(pid);
      dropLines((line) => line.pid !== pid);
    } catch {
      setNote(t(FAIL_TEXT));
    }
  };
  const toggleChat = async () => {
    const next = !chatOff;
    try {
      await backend.roomChat(!next);
      setChatOff(next);
    } catch {
      setNote(t(FAIL_TEXT));
    }
  };
  useEffect(() => {
    if (note === null) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);
  // 言った子の絵（一覧・おてがみ で出す）
  const faces = useMemo(() => new Map(dollsRef.current.flatMap((d) => (d.pid ? [[d.pid, d.src] as [string, string]] : []))), [count, logOpen, mail]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => new Map(dollsRef.current.flatMap((d) => (d.pid && d.name ? [[d.pid, d.name] as [string, string]] : []))), [count, mail]); // eslint-disable-line react-hooks/exhaustive-deps

  // 画面を押す: ほかの子のドールなら、その絵を大きく見る。それ以外は、自分のドールから、すぐハートを出す（サーバーへは、間をあけて知らせる）
  const tap = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // v0.96.1: 吹き出しを押すと、その吹き出しを閉じる（その子が次に言うと、また出る）
    const said = bubbleAt(bubbleBoxesRef.current, event.clientX - box.left, event.clientY - box.top);
    if (said !== null) {
      const closed = bubblesRef.current.get(said)?.id;
      if (closed !== undefined) closedRef.current.add(closed);
      bubblesRef.current.delete(said);
      bubbleBoxesRef.current.delete(said);
      setBubbles(bubblesRef.current.size);
      return;
    }
    const hit = dollAt(event.clientX - box.left, event.clientY - box.top);
    // v0.96.0: ドールを押すと、札（サーバーが古ければ、いままでどおり: ほかの子のドールは、すぐ大きい絵）
    if (hit && canChat) {
      const { w, h, horizon, time } = viewRef.current;
      const p = placeWalker(hit.walker, w, h, time, horizon, dollSize(dollsRef.current.length));
      setCard({ doll: hit, x: p.x, top: p.y - p.h });
      return;
    }
    if (hit && !hit.mine) {
      openZoom(hit);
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
    backend.plazaPulse({ room, heart: true, ...(sinceRef.current !== undefined ? { since: sinceRef.current } : {}) }).then(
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
      setTalk(false);
    } catch {
      setError(t(FAIL_TEXT));
    } finally {
      setLeaving(false);
    }
  };

  // 下の チャットの場所を出すか（サーバーが対応していて、出されていない）
  const chatArea = canChat && state === 'ok' && ready && !out;

  return (
    <div className="plaza-screen" data-testid="plaza-screen" data-chat={chatArea ? '1' : '0'}>
      <canvas ref={canvasRef} className="plaza-canvas" data-testid="plaza-canvas" data-ready={ready ? '1' : '0'} data-dolls={count} data-mine={mine ? '1' : '0'} data-stage={staged === null ? '0' : '1'} data-horizon={staged ?? HORIZON} data-hearts={hearts} data-bubbles={bubbles} data-lines={lines.length} onPointerDown={tap} />
      <CloseX onClick={onClose} testId="plaza-close" home />
      {state === 'ok' && (
        <div className="plaza-room-bar" data-testid="plaza-bar">
          {ready && (
            <span className="plaza-room-host" data-testid="plaza-host">
              {host ? t('{host}の ひろば', { host }) : owner ? t('じぶんの ひろば') : t(FRIEND_ROOM)}
            </span>
          )}
          {/* あいことば: 字は出さない（v0.103.1）。押すと、あいことばだけをコピーして、共有の窓を開く（v0.94.0。「おくる」のボタンは、これに まとめた） */}
          <button type="button" className="plaza-room-code" onClick={onShare} aria-label={t('あいことば {showCode} を コピーする・おくる', { showCode: showCode(room) })} data-testid="plaza-room-code">
            {t('🔑 あいことば')}
          </button>
          {owner && onBackground && (
            <button type="button" onClick={onBackground} data-testid="plaza-bg">
              {t('🖼 はいけい')}
            </button>
          )}
          {owner && onCloseRoom && (
            <button type="button" onClick={onCloseRoom} data-testid="plaza-room-close">
              {t('🚪 とじる')}
            </button>
          )}
          {mine && (
            <button type="button" onClick={leave} disabled={leaving} data-testid="plaza-leave">
              {t('🧸 ドールを けす')}
            </button>
          )}
          {owner && canChat && (
            <button type="button" onClick={() => void toggleChat()} aria-pressed={!chatOff} data-testid="plaza-chat-toggle">
              {t('💬 おはなし')}{' '}{chatOff ? t('なし') : t('あり')}
            </button>
          )}
          {(talkOn || (canChat && box)) && (
            <button type="button" onClick={() => setMail({ start: null })} aria-label={t('おてがみ {mailCount}', { mailCount })} data-testid="plaza-mail-open">
              ✉{mailCount > 0 && <span className="plaza-mail-badge" data-testid="plaza-mail-count">{mailCount}</span>}
            </button>
          )}
        </div>
      )}
      {state === 'gone' && (
        <p className="plaza-notice" data-testid="plaza-gone">
          {t('この ひろばは、もう ないよ')}
        </p>
      )}
      {state === 'limit' && (
        <p className="plaza-notice" data-testid="plaza-limit">
          {t('あいことばを たくさん まちがえたよ。あした、もういちど ためしてね')}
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
          {t(HINT_TEXT)}
        </p>
      )}
      {chatArea && talk && !chatOff && (
        <div className="plaza-chat-bar" data-testid="plaza-chat-bar">
          <button type="button" className="plaza-chat-open" onClick={openLog} aria-label={t('おはなしの いちらん')} data-testid="plaza-chat-log-open">
            💬
          </button>
          <TalkInput max={CHAT_MAX} placeholder={t('ここに かく…')} send={say} testId="plaza-chat" />
        </div>
      )}
      {chatArea && talk && chatOff && (
        <p className="plaza-chat-hint plaza-chat-foot" data-testid="plaza-chat-off">
          {t('いまは おはなし できないよ')}
        </p>
      )}
      {chatArea && !talk && (
        <p className="plaza-chat-hint plaza-chat-foot" data-testid="plaza-chat-hint">
          {t('ドールを だすと、おはなし できるよ')}
        </p>
      )}
      {card && (
        <DollCard
          x={card.x}
          top={card.top}
          width={viewRef.current.w}
          height={viewRef.current.h}
          name={card.doll.name}
          hearts={card.doll.hearts}
          mine={card.doll.mine}
          onHeart={canHeart && card.doll.key ? () => give(card.doll) : undefined}
          onMail={talkOn && !chatOff && card.doll.pid ? () => (setMail({ start: card.doll.pid! }), setCard(null)) : undefined}
          onZoom={() => (openZoom(card.doll), setCard(null))}
          onMute={talkOn && card.doll.pid ? () => mute(card.doll.pid!) : undefined}
          onReport={(canReport && card.doll.key) || (talkOn && card.doll.pid) ? () => reportDoll(card.doll) : undefined}
          reportsPicture={canReport}
          onOut={owner && canChat && card.doll.pid ? () => (setOutAsk(card.doll), setCard(null)) : undefined}
          onClose={() => setCard(null)}
        />
      )}
      {logOpen && <ChatLog lines={lines} faces={faces} owner={owner} onReport={(line) => report({ chat: line.id })} onMute={(line) => mute(line.pid)} onRemove={removeLine} onClose={() => setLogOpen(false)} />}
      {mail && (
        <MailBox
          backend={backend}
          room={room}
          faces={faces}
          names={names}
          start={mail.start}
          tick={mailTick}
          canSend={talkOn && !chatOff}
          onRead={() => {
            pulseNow();
            onSeenRef.current?.();
          }}
          onMute={(pid) => (mute(pid), setMail(null))}
          onReport={(pid) => report({ mail: pid })}
          onClose={() => setMail(null)}
        />
      )}
      {outAsk && (
        <div className="plaza-sheet-overlay plaza-over" data-testid="plaza-out-sheet">
          <div className="plaza-sheet">
            <p className="plaza-close-text">{t('この子を ひろばから だす？')}<br />{t('もう、この ひろばには はいれなくなるよ')}</p>
            <button type="button" className="plaza-sheet-button" onClick={() => void putOut(outAsk)} data-testid="plaza-out-yes">
              {t('だす')}
            </button>
            <button type="button" className="plaza-sheet-plain" onClick={() => setOutAsk(null)} data-testid="plaza-out-no">
              {t('やめる')}
            </button>
          </div>
        </div>
      )}
      {note && (
        <button type="button" className="plaza-talk-note" onClick={() => setNote(null)} data-testid="plaza-talk-note">
          {note}
        </button>
      )}
    </div>
  );
}
