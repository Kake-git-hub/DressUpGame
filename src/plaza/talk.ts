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
// 吹き出しどうしが重ならない高さ（v0.99.0）: 下にあるものから順に置き、重なるものは、その上へ積む。答えは、boxes と同じ順の top
const BUBBLE_GAP = 5;
export function stackBubbles(boxes: readonly BubbleBox[]): number[] {
  const tops = boxes.map((b) => b.top);
  const placed: number[] = [];
  for (const i of boxes.map((_, n) => n).sort((a, b) => boxes[b].top - boxes[a].top)) {
    const me = boxes[i];
    for (;;) {
      const hit = placed.find((n) => me.left < boxes[n].left + boxes[n].width && boxes[n].left < me.left + me.width && tops[i] < tops[n] + boxes[n].height + BUBBLE_GAP && tops[n] < tops[i] + me.height + BUBBLE_GAP);
      if (hit === undefined) break;
      tops[i] = tops[hit] - me.height - BUBBLE_GAP;
    }
    tops[i] = Math.max(6, tops[i]); // 画面の上に当たったら、重なってもよい
    placed.push(i);
  }
  return tops;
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
