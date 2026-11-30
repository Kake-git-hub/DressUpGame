// 作りかけの品目と、進み具合の円の見積もり（v0.58.0）
import { describe, expect, it } from 'vitest';
import { makingProgress, makingSlots, MAX_PROGRESS, WAITING_PROGRESS } from '../cloud/making';
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from '../cloud/wire';
import type { StudioJob } from '../cloud/backend';

const job = (id: string, createdAt: number, statuses: ('waiting' | 'working' | 'kept' | 'failed')[], categoryId = 'トップス', done = false): StudioJob => ({
  id,
  dollId: 'girl',
  done,
  tickets: statuses.length,
  createdAt,
  candidates: statuses.map((status, index) => ({ index, name: `n${index}`, categoryId, status, notes: [] })),
});

describe('makingSlots', () => {
  it('終わっていない仕事の、順番待ち・作っているの品目だけ。種類はカテゴリで決まる', () => {
    const seen = new Map<string, number>();
    const slots = makingSlots([job('a', 0, ['kept', 'working', 'waiting']), job('b', 0, ['working'], POSE_CATEGORY), job('c', 0, ['waiting'], BACKGROUND_CATEGORY), job('d', 0, ['working'], 'トップス', true)], 1000, seen);
    expect(slots.map((s) => `${s.key}:${s.kind}:${s.status}`)).toEqual(['a:1:clothes:working', 'a:2:clothes:waiting', 'b:0:photo:working', 'c:0:background:waiting']);
  });
  it('作り始め: 仕事のいちばん目の品目は、頼んだ時刻。あとの品目は、「作っている」をはじめて見た時刻。終わった品目の覚えは消す', () => {
    const seen = new Map<string, number>();
    expect(makingSlots([job('a', 100, ['working', 'waiting'])], 5000, seen).map((s) => s.startedAt)).toEqual([100, 100]);
    expect(makingSlots([job('a', 100, ['kept', 'working'])], 9000, seen).map((s) => s.startedAt)).toEqual([9000]);
    expect(makingSlots([job('a', 100, ['kept', 'working'])], 12000, seen).map((s) => s.startedAt)).toEqual([9000]);
    makingSlots([], 13000, seen);
    expect(seen.size).toBe(0);
  });
});

describe('makingProgress', () => {
  it('順番待ちは少しだけ。作っている間は、時間とともに進むが、できあがるまで上限をこえない', () => {
    expect(makingProgress({ kind: 'clothes', status: 'waiting', startedAt: 0 }, 1e9)).toBe(WAITING_PROGRESS);
    const at = (t: number) => makingProgress({ kind: 'clothes', status: 'working', startedAt: 0 }, t);
    expect(at(0)).toBeCloseTo(WAITING_PROGRESS);
    expect(at(30_000)).toBeGreaterThan(at(10_000));
    expect(at(1e9)).toBeLessThanOrEqual(MAX_PROGRESS);
    // 写真は、服より速く進む
    expect(makingProgress({ kind: 'photo', status: 'working', startedAt: 0 }, 20_000)).toBeGreaterThan(at(20_000));
  });
});
