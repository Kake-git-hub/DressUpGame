// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AiClients, AiUsage, UsageReport } from '../studio/ai.ts';
import { AiTally, summarizeAi, usdOf } from './aiUsage.ts';
import { MemoryStore } from './memoryStore.ts';

const use = (over: Partial<AiUsage>): AiUsage => ({ model: 'm', ok: true, input: 0, output: 0, image: 0, thought: 0, ...over });

// 呼ばれるたびに、決まった使用量を知らせる偽物
const fakeAi = (textUse: AiUsage, imageUse: AiUsage): AiClients => {
  const text = (report?: UsageReport): NonNullable<AiClients['text']> => ({
    metered: (to) => text(to),
    async json<T>() {
      report?.(textUse);
      return {} as T;
    },
  });
  const image = (report?: UsageReport): NonNullable<AiClients['image']> => ({
    metered: (to) => image(to),
    async generate() {
      report?.(imageUse);
      return Buffer.from('png');
    },
  });
  return { text: text(), image: image() };
};

describe('AiTally', () => {
  it('種類と段階ごとにためて、flush で 1 回だけ書く', async () => {
    const store = new MemoryStore();
    const tally = new AiTally();
    const ai = tally.meter(fakeAi(use({ input: 100, output: 20, thought: 30 }), use({ input: 1300, output: 1120, image: 1120, thought: 400 })), 'pose', 'check');
    tally.piece('pose');
    await ai.image!.generate({ prompt: 'x', images: [] });
    await ai.image!.generate({ prompt: 'x', images: [] });
    await ai.text!.json({ system: 's', prompt: 'p', schema: {} });
    tally.record('pose', 'draw', use({ ok: false }));
    await tally.flush(store, '2026-11-30');
    await tally.flush(store, '2026-11-30'); // 空なので、書かない
    expect(await store.listAiUsage()).toEqual([
      {
        day: '2026-11-30',
        counts: { 'pose:pieces': 1, 'pose:draw:calls': 3, 'pose:draw:failed': 1, 'pose:draw:input': 2600, 'pose:draw:output': 2240, 'pose:draw:image': 2240, 'pose:draw:thought': 800, 'pose:check:calls': 1, 'pose:check:input': 100, 'pose:check:output': 20, 'pose:check:thought': 30 },
      },
    ]);
  });
  it('数えられない AI は、そのまま使う。書けなくても、投げない', async () => {
    const plain: AiClients = { text: { json: async <T>() => ({}) as T }, image: null };
    const tally = new AiTally();
    const ai = tally.meter(plain, 'clothes', 'plan');
    expect(ai.text).toBe(plain.text);
    expect(ai.image).toBeNull();
    tally.piece('clothes');
    await expect(tally.flush({ addAiUsage: async () => Promise.reject(new Error('down')) }, '2026-11-30')).resolves.toBeUndefined();
  });
});

describe('料金のめやす', () => {
  it('絵: 入力 $1.5・絵の出力 $30・文と考えた分 $7.5（100 万トークンあたり）', () => {
    expect(usdOf('2026-11-30', 'draw', { calls: 1, failed: 0, input: 1_000_000, output: 1_100_000, image: 1_000_000, thought: 100_000 })).toBeCloseTo(1.5 + 30 + 0.2 * 7.5, 6);
  });
  it('文: 2027-01-01 から 2 倍', () => {
    const n = { calls: 1, failed: 0, input: 1_000_000, output: 600_000, image: 0, thought: 400_000 };
    expect(usdOf('2026-12-31', 'check', n)).toBeCloseTo(0.75 + 3.75, 6);
    expect(usdOf('2027-01-01', 'plan', n)).toBeCloseTo(1.5 + 7.5, 6);
  });
});

describe('summarizeAi', () => {
  it('日をまたいで足し、数のある行だけを、種類 → 段階の順に返す', () => {
    const s = summarizeAi([
      { day: '2026-12-02', counts: { 'group:pieces': 1, 'group:draw:calls': 2, 'group:draw:failed': 1, 'group:draw:input': 4000, 'group:draw:output': 1120, 'group:draw:image': 1120 } },
      { day: '2026-12-01', counts: { 'clothes:pieces': 2, 'clothes:plan:calls': 4, 'clothes:plan:input': 1000, 'group:draw:calls': 1, 'group:draw:image': 1120, 'group:draw:output': 1120, junk: 5 } },
    ]);
    expect(s.from).toBe('2026-12-01');
    expect(s.pieces).toEqual({ clothes: 2, set: 0, face: 0, background: 0, pose: 0, group: 1, hunt: 0 });
    expect(s.rows.map((r) => `${r.kind}:${r.step}`)).toEqual(['clothes:plan', 'group:draw']);
    expect(s.rows[1]).toMatchObject({ calls: 3, failed: 1, input: 4000, output: 2240, image: 2240, thought: 0 });
    expect(s.usd).toBeCloseTo(s.rows[0].usd + s.rows[1].usd, 9);
    expect(s.rows[1].usd).toBeCloseTo((4000 * 1.5 + 2240 * 30) / 1e6, 9);
    // 日ごと（数のある日だけ・古い順。images = 絵の AI の呼び出し）
    expect(s.days!.map((d) => [d.day, d.calls, d.images])).toEqual([
      ['2026-12-01', 5, 1],
      ['2026-12-02', 2, 2],
    ]);
    expect(s.days![0].usd).toBeCloseTo((1000 * 0.75 + 1120 * 30) / 1e6, 9);
    expect(s.days![1].usd).toBeCloseTo((4000 * 1.5 + 1120 * 30) / 1e6, 9);
    expect(s.days!.reduce((n, d) => n + d.usd, 0)).toBeCloseTo(s.usd, 9);
  });
  it('まだ何も無ければ、from は null', () => {
    expect(summarizeAi([])).toMatchObject({ from: null, rows: [], usd: 0, days: [] });
  });
  it('点数だけの日（呼び出しが無い）は、日ごとの表に入れない', () => {
    expect(summarizeAi([{ day: '2026-12-03', counts: { 'pose:pieces': 1 } }])).toMatchObject({ from: '2026-12-03', days: [] });
  });
});
