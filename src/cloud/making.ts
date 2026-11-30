/**
 * 作りかけの品目（v0.58.0）: できあがると服・背景・写真が入る所に出す「進み具合の円」の元（純粋関数 + 端末の中の覚え）。
 * サーバーは、品目が「順番待ち」か「作っている」かしか知らせない。円の進みは、作り始めてからの時間で見積もる（できあがる前に 100% にはしない）。
 */
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from './wire';
import type { StudioJob } from './backend';

export type MakingKind = 'clothes' | 'background' | 'photo';
export interface MakingSlot {
  key: string; // `${jobId}:${index}`
  dollId: string;
  categoryId: string; // 入るカテゴリ（背景は BACKGROUND_CATEGORY、写真は POSE_CATEGORY）
  kind: MakingKind;
  name: string;
  status: 'waiting' | 'working';
  startedAt: number; // 作り始めた（と、この端末が見た）時刻
}

// だいたいの、かかる時間の目安（この時間で、円がおよそ 6 割）
export const MAKING_TAU_MS: Record<MakingKind, number> = { clothes: 50_000, background: 15_000, photo: 25_000 };
// 順番待ちの間の円（少しだけ）と、できるまで止めておく上限
export const WAITING_PROGRESS = 0.04;
export const MAX_PROGRESS = 0.95;

const kindOf = (categoryId: string): MakingKind => (categoryId === POSE_CATEGORY ? 'photo' : categoryId === BACKGROUND_CATEGORY ? 'background' : 'clothes');

// 品目が「作っている」になったのを、はじめて見た時刻（品目のキー → 時刻）。端末の中だけ
const firstSeen = new Map<string, number>();

/**
 * まだできていない品目の一覧（順番待ち・作っている）。仕事の新しい順のまま。
 * 作り始めの時刻: 「作っている」をはじめて見た時刻。ただし、前の品目がまだ 1 つも終わっていないときは、仕事を頼んだ時刻（開き直しても、円が 0 にもどらないように）
 */
export function makingSlots(jobs: StudioJob[], now: number = Date.now(), seen: Map<string, number> = firstSeen): MakingSlot[] {
  const slots: MakingSlot[] = [];
  const live = new Set<string>();
  for (const job of jobs) {
    if (job.done) continue;
    for (const c of job.candidates) {
      if (c.status !== 'waiting' && c.status !== 'working') continue;
      const key = `${job.id}:${c.index}`;
      live.add(key);
      let startedAt = job.createdAt;
      if (c.status === 'working') {
        // 前の品目がまだ 1 つも終わっていなければ、頼んだときから作っている。終わった品目があれば、いつ始めたかは分からないので、いま
        const after = job.candidates.some((o) => o.index < c.index && (o.status === 'kept' || o.status === 'failed'));
        if (!seen.has(key)) seen.set(key, after ? now : Math.min(job.createdAt, now));
        startedAt = seen.get(key)!;
      }
      slots.push({ key, dollId: job.dollId, categoryId: c.categoryId, kind: kindOf(c.categoryId), name: c.name, status: c.status, startedAt });
    }
  }
  // 終わった品目の覚えは、消す
  for (const key of [...seen.keys()]) if (!live.has(key)) seen.delete(key);
  return slots;
}

// 円の進み（0〜MAX_PROGRESS）。順番待ちは WAITING_PROGRESS。作っている間は、時間とともに上限へ近づく
export function makingProgress(slot: Pick<MakingSlot, 'kind' | 'status' | 'startedAt'>, now: number): number {
  if (slot.status === 'waiting') return WAITING_PROGRESS;
  const t = Math.max(0, now - slot.startedAt);
  return WAITING_PROGRESS + (MAX_PROGRESS - WAITING_PROGRESS) * (1 - Math.exp(-t / MAKING_TAU_MS[slot.kind]));
}
