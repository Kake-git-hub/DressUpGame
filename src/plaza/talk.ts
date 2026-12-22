/**
 * ひろばの言葉（v0.96.0）の、計算だけの部品: 断りの文・吹き出しの場所と押した所・札の置き場所・言葉の一覧の足し方
 */
import type { PlazaChatLine, TalkStatus } from '../cloud/backend';

// 送れなかったときの文（ok は、文なし）
const TALK_TEXT: Record<Exclude<TalkStatus, 'ok'>, string> = {
  guest: 'Google で ログインすると、おはなし できるよ',
  nodoll: 'ドールを だすと、おはなし できるよ',
  off: 'いまは おはなし できないよ',
  limit: 'きょうは ここまで。また あした',
  fast: 'すこし まってから おくってね',
  same: 'おなじ ことばは つづけて おくれないよ',
  word: 'その ことばは おくれないよ',
  refused: 'おくれなかったよ',
  gone: 'この ひろばは、もう ないよ',
  wait: 'おへんじが くるまで まってね',
  away: 'いまは いないよ',
};
export const talkText = (status: TalkStatus): string | null => (status === 'ok' ? null : TALK_TEXT[status]);

// 吹き出し: 1 人に 1 つ（新しい言葉で、置きかわる）。v0.96.1: 時間では消えない（押すと閉じる。その子が次に言うと、また出る）
export interface Bubble {
  text: string;
  at: number;
  id?: string; // その言葉の id（閉じたことを、端末が覚えるため。送った すぐあとは、まだ無い）
}
export function addBubble(bubbles: Map<string, Bubble>, pid: string, text: string, now: number, id?: string): void {
  bubbles.set(pid, { text, at: now, ...(id !== undefined ? { id } : {}) });
}
// v0.96.5: ひろばを開き直したときの吹き出し = 1 人ごとの、さいごの言葉。閉じた言葉なら、その人の吹き出しは出さない（前の言葉にも戻らない）
export function lastSaid(lines: PlazaChatLine[], closed: Set<string>): Map<string, PlazaChatLine> {
  const last = new Map<string, PlazaChatLine>();
  for (const line of lines) {
    const now = last.get(line.pid);
    if (!now || line.at >= now.at) last.set(line.pid, line);
  }
  for (const [pid, line] of last) if (closed.has(line.id)) last.delete(pid);
  return last;
}
// 閉じた吹き出し（言葉の id）を、端末が覚える。新しい CLOSED_MAX 件まで
const CLOSED_KEY = 'dressup_plaza_closed';
export const CLOSED_MAX = 200;
export function closedBubbles(storage: Pick<Storage, 'getItem'>): Set<string> {
  try {
    const list: unknown = JSON.parse(storage.getItem(CLOSED_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}
export function markClosed(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string): void {
  try {
    const list = [...closedBubbles(storage)].filter((x) => x !== id);
    storage.setItem(CLOSED_KEY, JSON.stringify([...list, id].slice(-CLOSED_MAX)));
  } catch {
    // 覚えられない端末では、開き直すと また出る
  }
}
// ひろばに いなくなった子の吹き出しを外して、残りの数を返す
export function trimBubbles(bubbles: Map<string, Bubble>, here: Set<string>): number {
  for (const pid of bubbles.keys()) if (!here.has(pid)) bubbles.delete(pid);
  return bubbles.size;
}
// 吹き出しの箱（字の幅 textWidth・行数 lines。ドールの頭 x, top の上。画面の幅 w の中に収める）
export const BUBBLE_FONT = 15;
export interface BubbleBox {
  left: number;
  top: number;
  width: number;
  height: number;
}
export function bubbleBox(textWidth: number, lines: number, x: number, top: number, w: number): BubbleBox {
  const width = textWidth + 20;
  const height = lines * BUBBLE_FONT * 1.3 + 12;
  return { left: Math.min(Math.max(x - width / 2, 6), Math.max(6, w - width - 6)), top: Math.max(6, top - height - 12), width, height };
}
// 吹き出しの置き場所（v0.99.3）: ほかの子のドールにも、ほかの吹き出しにも かぶらない所。
// 頭の すぐ上から、左右へずらすか、上へ上げる。動かす量が いちばん少ない所を選ぶ（しっぽが届くように、箱は いつも頭の真上にかかる）
const BUBBLE_GAP = 4;
const SLIDES = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92]; // 箱の幅の どこに、頭が来るか
const KEEP = 24; // 前のコマと同じ ずらし方を、これだけ ひいきする（行ったり来たり しない）
export interface BubbleSpot {
  box: BubbleBox; // 頭の すぐ上に置いたときの箱（bubbleBox）
  x: number; // 頭
  slide?: number; // 前のコマの ずらし方
}
export function layoutBubbles(spots: readonly BubbleSpot[], dolls: readonly BubbleBox[], w: number): { left: number; top: number; slide: number }[] {
  const out: { left: number; top: number; slide: number }[] = [];
  const taken: BubbleBox[] = [...dolls];
  // 手前（下）の子の吹き出しから置く
  for (const i of spots.map((_, n) => n).sort((a, b) => spots[b].box.top - spots[a].box.top)) {
    const { box, x, slide: before } = spots[i];
    let best = { left: box.left, top: box.top, slide: 0.5 };
    let least = Infinity;
    for (const slide of SLIDES) {
      const left = Math.min(Math.max(x - box.width * slide, 6), Math.max(6, w - box.width - 6));
      let top = box.top;
      for (;;) {
        const hit = taken.find((o) => left < o.left + o.width + BUBBLE_GAP && o.left < left + box.width + BUBBLE_GAP && top < o.top + o.height + BUBBLE_GAP && o.top < top + box.height + BUBBLE_GAP);
        if (!hit) break;
        top = hit.top - box.height - BUBBLE_GAP - 0.01;
      }
      // 画面の上に当たるなら、重なってもよい（ほかに場所が無いときだけ選ばれる）
      const cost = box.top - top + Math.abs(slide - 0.5) * box.width * 0.4 - (slide === before ? KEEP : 0) + (top < 6 ? 1000 : 0);
      if (cost < least) [best, least] = [{ left, top: Math.max(6, top), slide }, cost];
    }
    out[i] = best;
    taken.push({ ...box, left: best.left, top: best.top });
  }
  return out;
}
// 押した所にある吹き出しの持ち主（重なれば、あとに描いた 手前の方）。無ければ null
export function bubbleAt(boxes: Map<string, BubbleBox>, x: number, y: number): string | null {
  let found: string | null = null;
  for (const [pid, b] of boxes) if (x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height) found = pid;
  return found;
}
// 吹き出しの字（長い言葉は、2 行に分ける。1 行 BUBBLE_LINE 字まで。入りきらない分は「…」）
export const BUBBLE_LINE = 16;
export function bubbleLines(text: string): string[] {
  const chars = [...text];
  if (chars.length <= BUBBLE_LINE) return [text];
  const second = chars.slice(BUBBLE_LINE);
  return [chars.slice(0, BUBBLE_LINE).join(''), second.length > BUBBLE_LINE ? `${second.slice(0, BUBBLE_LINE - 1).join('')}…` : second.join('')];
}

// ドールの札の置き場所: ドールの頭（x, top）の上に置く。画面（w × h）から はみ出すときは、中へ寄せる（上に入らなければ、下へ）
export function cardSpot(x: number, top: number, w: number, h: number, cardW: number, cardH: number, margin = 8): { left: number; top: number } {
  const left = Math.min(Math.max(x - cardW / 2, margin), Math.max(margin, w - cardW - margin));
  const above = top - cardH - margin;
  const place = above >= margin ? above : Math.min(top + margin, h - cardH - margin);
  return { left, top: Math.max(margin, place) };
}

// 言葉の一覧に、新しい分を足す（同じ id は 1 回だけ・古い順・max 件まで）。fresh = 足した分
export function mergeLines(now: PlazaChatLine[], more: PlazaChatLine[], max: number): { lines: PlazaChatLine[]; fresh: PlazaChatLine[] } {
  const known = new Set(now.map((line) => line.id));
  const fresh = more.filter((line) => !known.has(line.id) && (known.add(line.id), true));
  if (fresh.length === 0) return { lines: now, fresh };
  return { lines: [...now, ...fresh].sort((a, b) => a.at - b.at).slice(-max), fresh };
}

// きまりの札を、もう見たか（端末が覚える）
const RULES_KEY = 'dressup_plaza_rules';
export const rulesSeen = (storage: Pick<Storage, 'getItem'>): boolean => {
  try {
    return storage.getItem(RULES_KEY) === '1';
  } catch {
    return false;
  }
};
export const markRules = (storage: Pick<Storage, 'setItem'>): void => {
  try {
    storage.setItem(RULES_KEY, '1');
  } catch {
    // 覚えられなくても、送れる（次も札が出るだけ）
  }
};
