// ひろばの言葉（v0.96.0）の、計算だけの部品
import { describe, expect, it } from 'vitest';
import { BUBBLE_LINE, addBubble, bubbleAt, closedBubbles, lastSaid, markClosed, bubbleBox, bubbleLines, cardSpot, markRules, mergeLines, layoutBubbles, rulesSeen, talkText, trimBubbles } from '../plaza/talk';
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
  it('1 人に 1 つ（新しい言葉で置きかわる）。時間がたっても消えない（v0.96.1）', () => {
    const bubbles = new Map<string, Bubble>();
    addBubble(bubbles, 'a', 'いち', 1000);
    addBubble(bubbles, 'a', 'に', 2000);
    addBubble(bubbles, 'b', 'さん', 2000);
    expect(bubbles.get('a')?.text).toBe('に');
    expect(trimBubbles(bubbles, new Set(['a', 'b']))).toBe(2);
  });
  it('ひろばに いなくなった子の吹き出しは、外す', () => {
    const bubbles = new Map<string, Bubble>();
    addBubble(bubbles, 'a', 'いち', 1000);
    addBubble(bubbles, 'b', 'に', 1000);
    expect(trimBubbles(bubbles, new Set(['b']))).toBe(1);
    expect([...bubbles.keys()]).toEqual(['b']);
  });
  it('吹き出しの場所: 頭の上。画面の左右・上から はみ出さない', () => {
    expect(bubbleBox(100, 1, 200, 300, 800)).toEqual({ left: 140, top: 300 - (1 * 15 * 1.3 + 12) - 12, width: 120, height: 1 * 15 * 1.3 + 12 });
    expect(bubbleBox(100, 1, 10, 300, 800).left).toBe(6);
    expect(bubbleBox(100, 1, 795, 300, 800).left).toBe(800 - 120 - 6);
    expect(bubbleBox(100, 2, 200, 5, 800).top).toBe(6);
  });
  it('押した所の吹き出し（重なれば、あとに描いた 手前の方）。外れたら null', () => {
    const boxes = new Map([
      ['a', { left: 0, top: 0, width: 100, height: 40 }],
      ['b', { left: 50, top: 10, width: 100, height: 40 }],
    ]);
    expect(bubbleAt(boxes, 10, 10)).toBe('a');
    expect(bubbleAt(boxes, 60, 20)).toBe('b');
    expect(bubbleAt(boxes, 300, 300)).toBeNull();
  });
  it('layoutBubbles（v0.99.3）: ほかのドールにも、ほかの吹き出しにも、かぶらない。じゃまが無ければ、頭の すぐ上のまま', () => {
    const spot = (x: number, top: number, width = 160) => ({ box: { left: Math.min(Math.max(x - width / 2, 6), 390 - width - 6), top, width, height: 32 }, x });
    const doll = (x: number, top: number) => ({ left: x - 25, top, width: 50, height: 120 });
    expect(layoutBubbles([spot(200, 300)], [doll(200, 344)], 390)).toEqual([{ left: 120, top: 300, slide: 0.5 }]);
    expect(layoutBubbles([], [], 390)).toEqual([]);
    const cases = [
      { spots: [spot(100, 400), spot(150, 380), spot(200, 390)], dolls: [doll(100, 444), doll(150, 424), doll(200, 434)] },
      { spots: [spot(370, 500), spot(200, 440)], dolls: [doll(365, 544), doll(200, 484), doll(330, 430)] }, // 右の端の子の吹き出しが、奥の子に かかる所
    ];
    for (const { spots, dolls } of cases) {
      const boxes = layoutBubbles(spots, dolls, 390).map((at, i) => ({ ...spots[i].box, left: at.left, top: at.top }));
      const all = [...boxes, ...dolls];
      boxes.forEach((a, i) => {
        all.forEach((b, j) => i !== j && expect(a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height).toBe(false));
        expect(a.left).toBeGreaterThanOrEqual(6);
        expect(a.left + a.width).toBeLessThanOrEqual(384);
        expect(spots[i].x).toBeGreaterThan(a.left); // 頭の真上に かかっている
        expect(spots[i].x).toBeLessThan(a.left + a.width);
      });
    }
    // 場所が まったく無くても、画面の上からは出ない
    expect(layoutBubbles([spot(100, 10)], [{ left: 0, top: 0, width: 390, height: 60 }], 390)[0].top).toBe(6);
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

describe('吹き出しを、開き直しても出す（v0.96.5）', () => {
  const line = (id: string, pid: string, at: number, text = id) => ({ id, pid, text, at, mine: false });
  it('1 人ごとに、さいごの言葉。閉じた言葉は出さない（その前の言葉にも戻らない）', () => {
    const said = lastSaid([line('1', 'a', 1), line('2', 'a', 2), line('3', 'b', 3), line('4', 'c', 4)], new Set(['4']));
    expect([...said].map(([pid, l]) => `${pid}:${l.id}`)).toEqual(['a:2', 'b:3']);
  });
  it('閉じた吹き出しを、端末が覚える（新しい 200 件まで。読めない端末でも こわれない）', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(closedBubbles(storage).size).toBe(0);
    markClosed(storage, 'x');
    markClosed(storage, 'x');
    expect([...closedBubbles(storage)]).toEqual(['x']);
    for (let i = 0; i < 250; i++) markClosed(storage, `n${i}`);
    const kept = closedBubbles(storage);
    expect(kept.size).toBe(200);
    expect(kept.has('n249')).toBe(true);
    expect(kept.has('x')).toBe(false);
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } };
    expect(closedBubbles(broken).size).toBe(0);
    expect(() => markClosed(broken, 'y')).not.toThrow();
    store.set('dressup_plaza_closed', '{こわれ');
    expect(closedBubbles(storage).size).toBe(0);
  });
});
