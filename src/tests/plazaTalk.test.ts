// ひろばの言葉（v0.96.0）の、計算だけの部品
import { describe, expect, it } from 'vitest';
import { BUBBLE_LINE, BUBBLE_MS, addBubble, bubbleLines, cardSpot, markRules, mergeLines, rulesSeen, talkText, trimBubbles } from '../plaza/talk';
import type { Bubble } from '../plaza/talk';

const line = (id: string, at: number) => ({ id, pid: 'p', text: id, at, mine: false });

describe('talkText', () => {
  it('ok は文なし。ほかは、ひらがなの文', () => {
    expect(talkText('ok')).toBeNull();
    expect(talkText('word')).toBe('その ことばは おくれないよ');
    expect(talkText('wait')).toBe('おへんじが くるまで まってね');
  });
});

describe('吹き出し', () => {
  it('1 人に 1 つ。6 秒で消える', () => {
    const bubbles = new Map<string, Bubble>();
    addBubble(bubbles, 'a', 'いち', 1000);
    addBubble(bubbles, 'a', 'に', 2000);
    addBubble(bubbles, 'b', 'さん', 2000);
    expect(bubbles.get('a')?.text).toBe('に');
    expect(trimBubbles(bubbles, 2000 + BUBBLE_MS - 1)).toBe(2);
    expect(trimBubbles(bubbles, 2000 + BUBBLE_MS)).toBe(0);
  });
  it('長い言葉は 2 行。入りきらない分は …', () => {
    expect(bubbleLines('みじかい')).toEqual(['みじかい']);
    expect(bubbleLines('あ'.repeat(BUBBLE_LINE + 3))).toEqual(['あ'.repeat(BUBBLE_LINE), 'あああ']);
    const long = bubbleLines('あ'.repeat(60));
    expect(long[1]).toBe(`${'あ'.repeat(BUBBLE_LINE - 1)}…`);
    expect(bubbleLines('😀'.repeat(BUBBLE_LINE))).toEqual(['😀'.repeat(BUBBLE_LINE)]);
  });
});

describe('札の置き場所', () => {
  it('ふつうは、頭の上の まん中', () => {
    expect(cardSpot(200, 300, 400, 600, 160, 200)).toEqual({ left: 120, top: 92 });
  });
  it('左・右の端では、中へ寄せる', () => {
    expect(cardSpot(10, 300, 400, 600, 160, 200).left).toBe(8);
    expect(cardSpot(395, 300, 400, 600, 160, 200).left).toBe(400 - 160 - 8);
  });
  it('上に入らなければ、下へ。それでも入らなければ、画面の中に収める', () => {
    expect(cardSpot(200, 100, 400, 600, 160, 200).top).toBe(108);
    const low = cardSpot(200, 150, 400, 300, 160, 200);
    expect(low.top).toBeGreaterThanOrEqual(8);
    expect(low.top + 200).toBeLessThanOrEqual(300 - 8);
  });
});

describe('mergeLines', () => {
  it('同じ id は 1 回だけ。古い順。max 件まで', () => {
    const first = mergeLines([], [line('b', 2), line('a', 1), line('b', 2)], 50);
    expect(first.lines.map((l) => l.id)).toEqual(['a', 'b']);
    expect(first.fresh.map((l) => l.id)).toEqual(['b', 'a']);
    const second = mergeLines(first.lines, [line('b', 2), line('c', 3)], 2);
    expect(second.lines.map((l) => l.id)).toEqual(['b', 'c']);
    expect(second.fresh.map((l) => l.id)).toEqual(['c']);
    expect(mergeLines(second.lines, [line('c', 3)], 2).lines).toBe(second.lines);
  });
});

describe('きまりの札', () => {
  it('見たことを、端末が覚える', () => {
    localStorage.clear();
    expect(rulesSeen(localStorage)).toBe(false);
    markRules(localStorage);
    expect(rulesSeen(localStorage)).toBe(true);
  });
});
