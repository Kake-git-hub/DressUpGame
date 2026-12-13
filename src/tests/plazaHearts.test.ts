/**
 * ひろばのハート（v0.94.0）: 出す・進める・返事から、まだ出していない物を選ぶ
 */
import { describe, expect, it } from 'vitest';
import { HEARTS_PER_BURST, HEART_EVERY, HEART_LIFE, freshHearts, heartLook, newBurst, stepHearts } from '../plaza/hearts';
import type { Burst, Heart } from '../plaza/hearts';

const half = () => 0.5;
const head = () => ({ x: 100, top: 50, h: 200 });

describe('ひろばのハート', () => {
  it('1 回のハートで、少しずつ ずらして HEARTS_PER_BURST 個 出る。出し終えたら、外れる', () => {
    const hearts: Heart[] = [];
    const bursts: Burst<string>[] = [newBurst('me')];
    stepHearts(hearts, bursts, 0, head, half);
    expect(hearts).toHaveLength(1);
    stepHearts(hearts, bursts, HEART_EVERY * 2, head, half);
    expect(hearts).toHaveLength(3);
    stepHearts(hearts, bursts, HEART_EVERY * 10, head, half);
    expect(hearts).toHaveLength(HEARTS_PER_BURST);
    expect(bursts).toHaveLength(0);
  });

  it('ハートは、頭の上から上へ のぼり、HEART_LIFE で消える', () => {
    const hearts: Heart[] = [];
    const bursts: Burst<string>[] = [newBurst('me')];
    stepHearts(hearts, bursts, 0, head, half);
    expect([hearts[0].x, hearts[0].y]).toEqual([100, 50]);
    stepHearts(hearts, [], 0.5, head, half);
    expect(hearts[0].y).toBeLessThan(50);
    stepHearts(hearts, [], HEART_LIFE, head, half);
    expect(hearts).toHaveLength(0);
  });

  it('ドールが いなくなったら、残りは出さない', () => {
    const hearts: Heart[] = [];
    const bursts: Burst<string>[] = [newBurst('gone')];
    stepHearts(hearts, bursts, 1, () => null, half);
    expect([hearts.length, bursts.length]).toEqual([0, 0]);
  });

  it('heartLook: おわりに うすくなる', () => {
    const heart: Heart = { x: 0, y: 0, vx: 0, vy: 0, size: 10, age: 0.5, sway: 0 };
    expect(heartLook(heart).alpha).toBe(1);
    expect(heartLook({ ...heart, age: HEART_LIFE * 0.9 }).alpha).toBeLessThan(0.5);
    expect(heartLook({ ...heart, age: 0 }).scale).toBeLessThan(1);
  });

  it('freshHearts: 同じハートは 1 回だけ。新しい時刻なら、また出す。自分の key は、覚えるだけで出さない', () => {
    const seen = new Map<string, number>();
    expect(freshHearts([{ key: 'a', at: 10 }, { key: 'me', at: 11 }], seen, 'me')).toEqual(['a']);
    expect(freshHearts([{ key: 'a', at: 10 }, { key: 'b', at: 12 }], seen, 'me')).toEqual(['b']);
    expect(freshHearts([{ key: 'a', at: 20 }], seen, 'me')).toEqual(['a']);
    expect(seen.get('me')).toBe(11);
  });
});

// v0.95.1: ほかの子のハートを聞く間（さいごのハートからの時間で決める）。前は、いつも 3 秒おき
describe('ハートを聞く間', () => {
  it('ハートが出た すぐあとは 0.7 秒おき、しばらくは 1.5 秒おき、だれも押さなくなったら 5 秒おき', async () => {
    const { pollDelay } = await import('../plaza/hearts');
    expect([pollDelay(0), pollDelay(14_000)]).toEqual([700, 700]);
    expect([pollDelay(16_000), pollDelay(4 * 60_000)]).toEqual([1500, 1500]);
    expect(pollDelay(6 * 60_000)).toBe(5000);
  });
});
