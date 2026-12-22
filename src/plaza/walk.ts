/**
 * ひろばの歩き（正面から見たステージ）。u = 左右（0 〜 1）、v = 奥行き（0 = 奥、1 = 手前）。
 * 試作（docs/superpowers/specs/2026-12-12-plaza-spike/demo.template.html の stepFlat・drawFlat）と同じ動き
 */
export const HORIZON = 0.46; // 地面のはじまり（画面の高さに対して）
const FAR_SCALE = 0.42; // 奥のドールの大きさ（手前を 1 として）
const SPEED = 0.09; // 1 秒に進む距離（u の単位。速さ 1 のとき）

export interface Walker {
  u: number;
  v: number;
  tu: number; // 行き先
  tv: number;
  wait: number; // 立ち止まる残りの秒
  speed: number;
  phase: number; // 止まっているときの、ゆれの ずれ
  left: boolean; // 左を向いている
  walk: number; // 歩きの進み（跳ねと傾きに使う）
  moving: boolean;
}

// ほかのドールとの間。これより近いと、よける（u の単位。v は、半分の重さで測る）
const GAP = 0.22;
const TRIES = 16; // 行き先の候補の数
const apart = (au: number, av: number, bu: number, bv: number) => Math.hypot(au - bu, (av - bv) * 0.5);

// 場所をくじで決める。ほかのドールがいれば、候補のうち、みんなの今の場所と行き先から いちばん遠い所
function pickSpot(rand: () => number, others: readonly Walker[]): { u: number; v: number } {
  let best = { u: rand(), v: rand() };
  if (others.length === 0) return best;
  const room = (s: { u: number; v: number }) => Math.min(...others.map((o) => Math.min(apart(s.u, s.v, o.u, o.v), apart(s.u, s.v, o.tu, o.tv))));
  let most = room(best);
  for (let i = 1; i < TRIES; i++) {
    const spot = { u: rand(), v: rand() };
    const space = room(spot);
    if (space > most) [best, most] = [spot, space];
  }
  return best;
}

// others = もう いるドール（重ならない所に出す）
export function newWalker(rand: () => number, others: readonly Walker[] = []): Walker {
  const at = pickSpot(rand, others);
  const to = pickSpot(rand, others);
  return { u: at.u, v: at.v, tu: to.u, tv: to.v, wait: rand() * 2, speed: 0.75 + rand() * 0.5, phase: rand() * 6, left: rand() < 0.5, walk: 0, moving: false };
}

// dt 秒ぶん進める。着いたら、次の行き先をくじで決める（半分は、0.6〜3.1 秒 立ち止まる）
// all = ひろばの みんな（自分が入っていてもよい）。近くのドールをよけて歩き、空いている所を行き先にする（v0.99.0）
export function stepWalker(w: Walker, dt: number, rand: () => number, all: readonly Walker[] = []): void {
  const others = all.filter((o) => o !== w);
  // 立ち止まっていても、すぐそばに来られたら、空いている所へ歩きだす
  if (w.wait > 0 && others.some((o) => apart(w.u, w.v, o.u, o.v) < GAP * 0.5)) {
    w.wait = 0;
    const to = pickSpot(rand, others);
    w.tu = to.u;
    w.tv = to.v;
  }
  if (w.wait > 0) {
    w.wait = Math.max(0, w.wait - dt);
    w.moving = false;
    return;
  }
  const du = w.tu - w.u;
  const dv = w.tv - w.v;
  // 奥行きは、画面では短く見えるので、半分の重さで測る
  const dist = Math.hypot(du, dv * 0.5);
  // 行き先のそばに だれかいるなら、手前で着いたことにする（取り合わない）
  const taken = dist < GAP && others.some((o) => apart(w.tu, w.tv, o.u, o.v) < GAP * 0.7);
  if (dist < 0.01 || taken) {
    const to = pickSpot(rand, others);
    w.tu = to.u;
    w.tv = to.v;
    w.moving = false;
    if (rand() < 0.5) w.wait = 0.6 + rand() * 2.5;
    return;
  }
  const part = Math.min(1, (SPEED * w.speed * dt) / dist);
  // 近くのドールから離れる向きに、少し押される（近いほど強い。歩く速さの 2.5 倍まで）
  let pu = 0;
  let pv = 0;
  for (const o of others) {
    const near = apart(w.u, w.v, o.u, o.v);
    if (near >= GAP || near === 0) continue;
    pu += ((w.u - o.u) / near) * (1 - near / GAP);
    pv += (((w.v - o.v) * 0.5) / near) * (1 - near / GAP);
  }
  const push = (SPEED * w.speed * dt * 2.5) / Math.max(1, Math.hypot(pu, pv));
  w.u = Math.min(1, Math.max(0, w.u + du * part + pu * push));
  w.v = Math.min(1, Math.max(0, w.v + dv * part + pv * 2 * push));
  w.moving = true;
  w.walk += dt * w.speed * 7;
  if (Math.abs(du) > 0.02) w.left = du < 0;
}

export interface Placed {
  x: number; // 足もと
  y: number;
  h: number; // ドールの高さ
  hop: number; // 上へ跳ねる量
  tilt: number; // 傾き（ラジアン）
  flip: boolean; // 絵を左右に反転する（もとの絵は、左向きとして扱う）
}

// 歩く場所（v0.99.0 で、上と左右へ広げた）
const TOP_EDGE = 0.04; // 奥の端（地面の高さに対して。地平線の すぐ下）
const BOTTOM_EDGE = 0.92; // 手前の端
const FOOT_ROOM = 76; // 画面の下の、言葉を書く欄の分（px）。足が欄に かくれない
const SPREAD = 0.92; // 左右の幅（画面の幅に対して）

// 画面（width × height）の中の、足もとの場所と大きさ
// horizon = 歩く場所の上の端（画面の高さに対して。背景の絵に合わせる。無ければ HORIZON）
export function placeWalker(w: Walker, width: number, height: number, time: number, horizon = HORIZON): Placed {
  const ground = height * horizon;
  const floor = height - ground;
  const far = ground + floor * TOP_EDGE;
  // 地面がせまい画面でも、地面の半分は歩けるようにする
  const near = Math.max(ground + floor * 0.5, Math.min(ground + floor * BOTTOM_EDGE, height - FOOT_ROOM));
  const scale = FAR_SCALE + (1 - FAR_SCALE) * w.v;
  const h = Math.min(height * 0.3, width * 0.3) * scale; // 縦画面では、幅で決まる（21 体でも見分けられる大きさ）
  return {
    x: width / 2 + (w.u - 0.5) * width * SPREAD,
    y: far + (near - far) * w.v,
    h,
    hop: w.moving ? Math.abs(Math.sin(w.walk)) * h * 0.04 : Math.sin(time * 2 + w.phase) * 1.2,
    tilt: w.moving ? Math.sin(w.walk) * 0.04 : 0,
    flip: !w.left,
  };
}

// 描く順（奥から手前）の添字
export function drawOrder(walkers: readonly Walker[]): number[] {
  return walkers.map((_, i) => i).sort((a, b) => walkers[a].v - walkers[b].v);
}

// 押した場所（x, y）にいるドールの添字（手前のドールが先。いなければ -1）。v0.94.0: 押したドールを、大きく見る
// sizes = 絵の縦横（ドールの幅を決める）。押しやすいように、まわりに pad px の余裕を持たせる
export function hitWalker(walkers: readonly Walker[], sizes: readonly { width: number; height: number }[], x: number, y: number, width: number, height: number, time: number, horizon = HORIZON, pad = 6): number {
  const order = drawOrder(walkers);
  for (let n = order.length - 1; n >= 0; n--) {
    const i = order[n];
    const p = placeWalker(walkers[i], width, height, time, horizon);
    const half = (p.h * sizes[i].width) / sizes[i].height / 2 + pad;
    if (x >= p.x - half && x <= p.x + half && y >= p.y - p.h - pad && y <= p.y + pad) return i;
  }
  return -1;
}
