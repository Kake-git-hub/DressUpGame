/**
 * ひろばの言葉（v0.96.0）の、計算だけの部品: 断りの文・吹き出しの寿命・札の置き場所・言葉の一覧の足し方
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

// 吹き出し: 1 人に 1 つ（新しい言葉で、置きかわる）。BUBBLE_MS たつと消える
export const BUBBLE_MS = 6000;
export interface Bubble {
  text: string;
  until: number;
}
export function addBubble(bubbles: Map<string, Bubble>, pid: string, text: string, now: number): void {
  bubbles.set(pid, { text, until: now + BUBBLE_MS });
}
// 消えた吹き出しを外して、残りの数を返す
export function trimBubbles(bubbles: Map<string, Bubble>, now: number): number {
  for (const [pid, bubble] of bubbles) if (bubble.until <= now) bubbles.delete(pid);
  return bubbles.size;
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
