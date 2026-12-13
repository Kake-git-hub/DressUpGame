/**
 * ひろばのハート（v0.94.0）: ドールの頭の上から、ハートが ふわふわ上がる。
 * 1 回のハート（burst）で、HEARTS_PER_BURST 個を、少しずつ ずらして出す。計算だけ（描くのは PlazaScreen）
 */
export const HEARTS_PER_BURST = 6;
export const HEART_EVERY = 0.11; // 次の 1 個までの秒
export const HEART_LIFE = 1.5; // 1 個が消えるまでの秒
export const HEART_SEND_GAP_MS = 800; // サーバーへ知らせる間（これより短い連打は、手元だけ）
// ほかの子のハートを聞く間（v0.95.1: 前は、いつも 3 秒おきで、相手の画面に出るのが遅かった）
export const HEART_POLL_HOT_MS = 700; // ハートが出た すぐあと（やりとりの間）
export const HEART_POLL_MS = 1500; // しばらくの間
export const HEART_POLL_SLOW_MS = 5000; // だれも押さなくなったとき
export const HEART_HOT_MS = 15_000; // さいごのハートから、これだけの間は、いちばん こまめに聞く
export const HEART_BUSY_MS = 5 * 60_000; // さいごのハートから、これだけの間は こまめに聞く
// idle = さいごのハート（自分・ほかの子）からの時間（ms）
export const pollDelay = (idle: number) => (idle < HEART_HOT_MS ? HEART_POLL_HOT_MS : idle < HEART_BUSY_MS ? HEART_POLL_MS : HEART_POLL_SLOW_MS);
export const HEART_OVERLAP_MS = 3000; // 聞き直すときに、重ねる長さ（書きこみの遅れで、取りこぼさないように）

export interface Heart {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  sway: number; // ゆれの ずれ
}
// 出している途中のハート。owner = どのドールか（呼ぶ側が決める印）
export interface Burst<T> {
  owner: T;
  left: number; // これから出す数
  wait: number; // 次の 1 個までの秒
}

export const newBurst = <T,>(owner: T): Burst<T> => ({ owner, left: HEARTS_PER_BURST, wait: 0 });

// 頭の上（x, top）から出る 1 個。h = ドールの高さ（大きさと速さを、これに合わせる）
export function newHeart(x: number, top: number, h: number, rand: () => number): Heart {
  return { x: x + (rand() - 0.5) * h * 0.3, y: top, vx: (rand() - 0.5) * h * 0.25, vy: -h * (0.45 + rand() * 0.25), size: h * (0.1 + rand() * 0.07), age: 0, sway: rand() * 6 };
}

// dt 秒ぶん進める。head = そのドールの頭の上の場所と高さ（もう いなければ null = 出さない）。消えたハート・出し終えた burst は、外す
export function stepHearts<T>(hearts: Heart[], bursts: Burst<T>[], dt: number, head: (owner: T) => { x: number; top: number; h: number } | null, rand: () => number): void {
  for (const burst of bursts) {
    burst.wait -= dt;
    while (burst.left > 0 && burst.wait <= 0) {
      const at = head(burst.owner);
      if (!at) {
        burst.left = 0;
        break;
      }
      hearts.push(newHeart(at.x, at.top, at.h, rand));
      burst.left -= 1;
      burst.wait += HEART_EVERY;
    }
  }
  for (let i = bursts.length - 1; i >= 0; i--) if (bursts[i].left <= 0) bursts.splice(i, 1);
  for (const heart of hearts) {
    heart.age += dt;
    heart.x += (heart.vx + Math.sin(heart.age * 5 + heart.sway) * heart.size * 0.8) * dt;
    heart.y += heart.vy * dt;
  }
  for (let i = hearts.length - 1; i >= 0; i--) if (hearts[i].age >= HEART_LIFE) hearts.splice(i, 1);
}

// 見え方: はじめに ふくらんで、おわりに うすくなる
export function heartLook(heart: Heart): { alpha: number; scale: number } {
  const t = heart.age / HEART_LIFE;
  return { alpha: t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4), scale: Math.min(1, 0.3 + heart.age * 6) };
}

// 返事のハートから、まだ出していない物を選ぶ。seen（key → 最後に出した時刻）を書きかえる。skip = 自分の key（手元で、もう出した）
export function freshHearts(hearts: { key: string; at: number }[], seen: Map<string, number>, skip?: string): string[] {
  const keys: string[] = [];
  for (const heart of hearts) {
    if ((seen.get(heart.key) ?? -Infinity) >= heart.at) continue;
    seen.set(heart.key, heart.at);
    if (heart.key !== skip) keys.push(heart.key);
  }
  return keys;
}
