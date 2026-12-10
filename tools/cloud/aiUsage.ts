/**
 * AI の使用量（ぶんせき用）: 呼び出しごとのトークンを、種類（ふく・ポーズ・集合写真…）と段階（企画・描く・点検）に分けて数える。
 *
 * 数えるだけで、生成のしかたは変えない。書けなくても、生成は続ける。
 * 置き場は、1 日 1 つの文書（数の足し算だけ）。名前は `{種類}:{段階}:{項目}`、作った点数は `{種類}:pieces`。
 */
import { BACKGROUND_CATEGORY } from '../../src/cloud/wire.ts';
import type { StatsKind, WireStatsAi, WireStatsAiDay, WireStatsAiRow, WireStatsAiStep } from '../../src/cloud/wire.ts';
import type { AiClients, AiUsage } from '../studio/ai.ts';
import { GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../studio/ai.ts';
import type { JobDoc } from './store.ts';

const PHOTO_THEME = '写真の顔';

// 頼んだものの種類
export function kindOf(job: JobDoc): StatsKind {
  if (job.hunt) return 'hunt';
  if (job.group) return 'group';
  if (job.pose) return 'pose';
  if (job.candidates.some((c) => c.categoryId === BACKGROUND_CATEGORY)) return 'background';
  if (job.set) return 'set';
  if (job.photo || job.theme === PHOTO_THEME) return 'face';
  return 'clothes';
}

export const AI_KINDS: StatsKind[] = ['clothes', 'set', 'face', 'background', 'pose', 'group', 'hunt'];
export const AI_STEPS: WireStatsAiStep[] = ['plan', 'draw', 'check'];
const FIELDS = ['calls', 'failed', 'input', 'output', 'image', 'thought'] as const;
type Field = (typeof FIELDS)[number];

// 1 回の呼び出し（関数の 1 回）の間、数をためる。最後に flush で 1 回だけ書く
export class AiTally {
  private readonly counts = new Map<string, number>();
  private add(key: string, n: number) {
    if (n > 0) this.counts.set(key, (this.counts.get(key) ?? 0) + n);
  }
  record(kind: StatsKind, step: WireStatsAiStep, usage: AiUsage) {
    const at = `${kind}:${step}:`;
    this.add(`${at}calls`, 1);
    if (!usage.ok) this.add(`${at}failed`, 1);
    this.add(`${at}input`, usage.input);
    this.add(`${at}output`, usage.output);
    this.add(`${at}image`, usage.image);
    this.add(`${at}thought`, usage.thought);
  }
  // 1 点に取りかかった
  piece(kind: StatsKind) {
    this.add(`${kind}:pieces`, 1);
  }
  // 使用量を数える AI（数えられない AI は、そのまま返す）。文の AI は textStep、絵の AI は 'draw' に数える
  meter(ai: AiClients, kind: StatsKind, textStep: WireStatsAiStep): AiClients {
    return {
      text: ai.text?.metered?.((usage) => this.record(kind, textStep, usage)) ?? ai.text,
      image: ai.image?.metered?.((usage) => this.record(kind, 'draw', usage)) ?? ai.image,
    };
  }
  // ためた数を書いて、空にする。書けなくても、投げない
  async flush(store: { addAiUsage(day: string, adds: Record<string, number>): Promise<void> }, day: string): Promise<void> {
    if (this.counts.size === 0) return;
    const adds = Object.fromEntries(this.counts);
    this.counts.clear();
    await store.addAiUsage(day, adds).catch(() => undefined);
  }
}

/**
 * 料金のめやす（USD / 100 万トークン。https://aistudio.google.com/docs/pricing、2026-11-30 に読んだ値）。
 * 既定のモデル（GEMINI_IMAGE_MODEL・GEMINI_TEXT_MODEL）の値段。モデルや値段が変わったら、ここを直す。
 * 考えた分は、出力とは別に数えられているものとして足す（公式の例の数え方から。はっきりとは書かれていない）。
 */
export const AI_PRICES = {
  image: { model: GEMINI_IMAGE_MODEL, input: 1.5, text: 7.5, image: 30 },
  // 文のモデルは、2027-01-01 から 2 倍
  text: { model: GEMINI_TEXT_MODEL, before: '2027-01-01', input: 0.75, output: 3.75, inputAfter: 1.5, outputAfter: 7.5 },
};
export function usdOf(day: string, step: WireStatsAiStep, n: Record<Field, number>): number {
  if (step === 'draw') {
    const p = AI_PRICES.image;
    return (n.input * p.input + n.image * p.image + (Math.max(0, n.output - n.image) + n.thought) * p.text) / 1e6;
  }
  const p = AI_PRICES.text;
  const late = day >= p.before;
  return (n.input * (late ? p.inputAfter : p.input) + (n.output + n.thought) * (late ? p.outputAfter : p.output)) / 1e6;
}

// 日ごとの数から、ぶんせきの表（種類 × 段階の合計と、料金のめやす。days = 日ごとの合計）
export function summarizeAi(days: { day: string; counts: Record<string, number> }[]): WireStatsAi {
  const rows = new Map<string, WireStatsAiRow>();
  const pieces = Object.fromEntries(AI_KINDS.map((k) => [k, 0])) as Record<StatsKind, number>;
  let from: string | null = null;
  const byDay = new Map<string, WireStatsAiDay>();
  for (const { day, counts } of days) {
    let any = false;
    for (const kind of AI_KINDS) {
      const made = Number(counts[`${kind}:pieces`]) || 0;
      pieces[kind] += made;
      if (made > 0) any = true;
      for (const step of AI_STEPS) {
        const n = Object.fromEntries(FIELDS.map((f) => [f, Number(counts[`${kind}:${step}:${f}`]) || 0])) as Record<Field, number>;
        if (n.calls === 0) continue;
        any = true;
        const row = rows.get(`${kind}:${step}`) ?? { kind, step, calls: 0, failed: 0, input: 0, output: 0, image: 0, thought: 0, usd: 0 };
        for (const f of FIELDS) row[f] += n[f];
        const cost = usdOf(day, step, n);
        row.usd += cost;
        rows.set(`${kind}:${step}`, row);
        const d = byDay.get(day) ?? { day, calls: 0, images: 0, usd: 0 };
        d.calls += n.calls;
        if (step === 'draw') d.images += n.calls;
        d.usd += cost;
        byDay.set(day, d);
      }
    }
    if (any && (from === null || day < from)) from = day;
  }
  const list = AI_KINDS.flatMap((kind) => AI_STEPS.flatMap((step) => rows.get(`${kind}:${step}`) ?? []));
  const dayList = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { from, pieces, rows: list, usd: list.reduce((n, r) => n + r.usd, 0), days: dayList };
}
