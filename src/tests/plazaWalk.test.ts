/**
 * ひろばの歩き（正面から見たステージ。u = 左右、v = 奥 0 〜 手前 1）
 */
import { describe, expect, it } from 'vitest';
import { HALF_WIDTH, HORIZON, dollSize, drawOrder, hitWalker, newWalker, placeWalker, stepWalker } from '../plaza/walk';
import type { Walker } from '../plaza/walk';

const walker = (over: Partial<Walker> = {}): Walker => ({ u: 0.5, v: 0.5, tu: 0.5, tv: 0.5, wait: 0, speed: 1, phase: 0, left: false, walk: 0, moving: false, ...over });
// 決まった順に数を返す、くじ
const lots = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe('ひろばの歩き', () => {
  it('newWalker: 場所と行き先は 0〜1、速さは 0.75〜1.25、待ちは 0〜2', () => {
    for (const r of [0, 0.5, 0.999]) {
      const w = newWalker(() => r);
      for (const value of [w.u, w.v, w.tu, w.tv]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
      expect(w.speed).toBeGreaterThanOrEqual(0.75);
      expect(w.speed).toBeLessThanOrEqual(1.25);
      expect(w.wait).toBeGreaterThanOrEqual(0);
      expect(w.wait).toBeLessThanOrEqual(2);
    }
  });

  it('待っている間は動かない', () => {
    const w = walker({ wait: 1, tu: 0.9 });
    stepWalker(w, 0.5, lots(0.5));
    expect([w.u, w.v, w.moving]).toEqual([0.5, 0.5, false]);
    expect(w.wait).toBeCloseTo(0.5);
  });

  it('行き先へ近づき、左へ行くとき left が true、右へ行くとき false', () => {
    const w = walker({ u: 0.8, tu: 0.2 });
    stepWalker(w, 0.05, lots(0.5));
    expect(w.u).toBeLessThan(0.8);
    expect(w.u).toBeGreaterThan(0.2);
    expect([w.left, w.moving]).toEqual([true, true]);
    const right = walker({ u: 0.2, tu: 0.8, left: true });
    stepWalker(right, 0.05, lots(0.5));
    expect(right.left).toBe(false);
  });

  it('着いたら、新しい行き先をくじで決める', () => {
    const w = walker({ u: 0.3, v: 0.3, tu: 0.3, tv: 0.3 });
    stepWalker(w, 0.05, lots(0.7, 0.1, 0.9));
    expect([w.tu, w.tv]).toEqual([0.7, 0.1]);
    expect(w.wait).toBe(0); // 3 つめのくじ 0.9 → 立ち止まらない
    const rests = walker({ u: 0.3, v: 0.3, tu: 0.3, tv: 0.3 });
    stepWalker(rests, 0.05, lots(0.7, 0.1, 0.2, 0.5));
    expect(rests.wait).toBeGreaterThanOrEqual(0.6);
    expect(rests.wait).toBeLessThanOrEqual(3.1);
  });

  it('u・v は、何歩進めても 0〜1 の中', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const w = newWalker(rand);
    for (let i = 0; i < 5000; i++) {
      stepWalker(w, 0.05, rand);
      expect(w.u).toBeGreaterThanOrEqual(0);
      expect(w.u).toBeLessThanOrEqual(1);
      expect(w.v).toBeGreaterThanOrEqual(0);
      expect(w.v).toBeLessThanOrEqual(1);
    }
  });

  it('大きすぎる dt でも、行き先を通り過ぎない', () => {
    const w = walker({ u: 0.4, tu: 0.5 });
    stepWalker(w, 100, lots(0.5));
    expect(w.u).toBeCloseTo(0.5);
  });

  it('奥ほど小さい: v=0 の高さは v=1 の 0.5 倍', () => {
    const far = placeWalker(walker({ v: 0 }), 800, 600, 0);
    const near = placeWalker(walker({ v: 1 }), 800, 600, 0);
    expect(far.h / near.h).toBeCloseTo(0.5);
    expect(far.y).toBeLessThan(near.y);
  });

  it('足もとは、地面の中。左右は、画面の中', () => {
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
      const p = placeWalker(walker({ u, v }), 800, 600, 0);
      expect(p.y).toBeGreaterThanOrEqual(600 * HORIZON);
      expect(p.y).toBeLessThanOrEqual(600);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(800);
    }
  });

  it('手前の端でも、足もとは 言葉を書く欄より上（v0.99.0）。左右は、体が画面から はみ出さない', () => {
    for (const [w, h] of [[390, 844], [844, 390], [1180, 820]]) expect(placeWalker(walker({ v: 1 }), w, h, 0, 0.58).y).toBeLessThanOrEqual(Math.max(h - 92, h * 0.79));
    for (const v of [0, 1]) {
      const [l, r] = [placeWalker(walker({ u: 0, v }), 400, 800, 0), placeWalker(walker({ u: 1, v }), 400, 800, 0)];
      expect(l.x - l.h * HALF_WIDTH).toBeCloseTo(4);
      expect(r.x + r.h * HALF_WIDTH).toBeCloseTo(396);
    }
    // 地面がせまくても、奥と手前の差は なくならない
    expect(placeWalker(walker({ v: 1 }), 844, 390, 0, 0.85).y).toBeGreaterThan(placeWalker(walker({ v: 0 }), 844, 390, 0, 0.85).y);
  });

  // 1 分 歩かせて、ドールの絵（幅は高さの 0.4）が重なっている割合を、2 人ずつの組で数える
  const overlap = (count: number, avoid: boolean) => {
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const all: Walker[] = [];
    for (let i = 0; i < count; i++) all.push(newWalker(rand, avoid ? [...all] : []));
    let hits = 0;
    let pairs = 0;
    for (let t = 0; t < 4000; t++) {
      for (const w of all) stepWalker(w, 0.05, rand, avoid ? all : []);
      if (t % 10) continue;
      const at = all.map((w) => placeWalker(w, 390, 800, 0, 0.58, dollSize(count)));
      for (let i = 0; i < count; i++)
        for (let j = 0; j < i; j++) {
          pairs++;
          const [a, b] = [at[i], at[j]];
          if (Math.abs(a.x - b.x) < (a.h + b.h) * 0.2 && a.y > b.y - b.h && b.y > a.y - a.h) hits++;
        }
    }
    return hits / pairs;
  };
  it.each([3, 8, 21])('よけて歩くと、重なりが減る（%i 体。v0.99.0）', (count) => {
    const [before, after] = [overlap(count, false), overlap(count, true)];
    expect(after).toBeLessThan(before * 0.7);
  });

  it('ドールの大きさ: 5 人までは同じ。混むと、10 人までは少しずつ小さく（v0.99.4）', () => {
    expect([1, 5, 10, 21].map((n) => Math.round(dollSize(n) * 100) / 100)).toEqual([0.46, 0.46, 0.36, 0.36]);
    expect(placeWalker(walker({ v: 1 }), 393, 852, 0).h).toBeCloseTo(393 * 0.46);
  });

  it('縦画面でも、ドールの高さは画面の幅に合わせて決まる', () => {
    const p = placeWalker(walker({ v: 1 }), 390, 844, 0);
    expect(p.h).toBeLessThanOrEqual(390 * 0.5);
    expect(p.h).toBeGreaterThan(40);
  });

  it('右へ進むときは、絵を左右に反転する', () => {
    expect(placeWalker(walker({ left: true }), 800, 600, 0).flip).toBe(false);
    expect(placeWalker(walker({ left: false }), 800, 600, 0).flip).toBe(true);
  });

  it('drawOrder: 奥から手前の順', () => {
    expect(drawOrder([walker({ v: 0.9 }), walker({ v: 0.1 }), walker({ v: 0.5 })])).toEqual([1, 2, 0]);
    expect(drawOrder([])).toEqual([]);
  });
});

describe('押した場所のドール（v0.94.0）', () => {
  const size = { width: 100, height: 250 };
  it('ドールの絵の上を押すと、そのドール。外なら -1', () => {
    const w = walker();
    const p = placeWalker(w, 800, 600, 0);
    expect(hitWalker([w], [size], p.x, p.y - p.h / 2, 800, 600, 0)).toBe(0);
    expect(hitWalker([w], [size], p.x, p.y - p.h - 30, 800, 600, 0)).toBe(-1); // 頭の上
    expect(hitWalker([w], [size], p.x + p.h, p.y - p.h / 2, 800, 600, 0)).toBe(-1); // 横
  });
  it('重なっているときは、手前のドール', () => {
    const far = walker({ v: 0.5 });
    const near = walker({ v: 0.55 });
    const p = placeWalker(far, 800, 600, 0);
    expect(hitWalker([near, far], [size, size], p.x, p.y - p.h / 2, 800, 600, 0)).toBe(0);
    expect(hitWalker([far, near], [size, size], p.x, p.y - p.h / 2, 800, 600, 0)).toBe(1);
  });
});
