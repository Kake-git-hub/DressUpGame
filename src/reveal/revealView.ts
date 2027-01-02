/**
 * 届いた演出に、何を出すか（純粋関数）
 */
import { BACKGROUND_CATEGORY, BACKGROUND_LABEL, isBackgroundItem, isPoseItem, POSE_CATEGORY, POSE_LABEL } from '../cloud/backend';
import type { MyItem, StudioJob } from '../cloud/backend';
import type { ManifestCategory } from '../content/manifest';
import type { DollData } from '../types';
import { t, tm } from '../i18n/core';

export interface RevealView {
  kind: 'arrived' | 'failed-only'; // failed-only = 1 点もできなかった（とびらは出さず、知らせだけ出す）
  items: MyItem[]; // 届いた服（セットは全部）。重なりの小さい順（着せる順）
  // できなかった品目: カテゴリの名前と、理由（サーバーの知らせ。無ければ空）。noRefund = チケットを使っていない（コラボの、さそわれた側。「もどしました」と言わない）
  failed: { label: string; note: string; noRefund?: boolean }[];
  warnings: string[]; // できた服の、検品の注意（「注意あり」の服）
  missing: number; // できたのに、この端末の控えに無い服の数（端末に保存できなかった）
  doll: DollData | null; // 着せて見せるドール。いまの素材に無ければ null（服の絵だけを出す）
  title: string; // 1 点なら服の名前、セットならセットの名前
  background: boolean; // 届いたのは、背景（ドールに着せずに、絵だけを見せる）
  pose: boolean; // 届いたのは、ポーズの絵（ドールに着せずに、絵だけを見せる。「アルバムで みる」へ）
}

const NO_CATEGORIES: ManifestCategory[] = [];

export function revealView(job: StudioJob, library: MyItem[], dolls: DollData[], categoriesByDoll: Record<string, ManifestCategory[]>): RevealView {
  const categories = categoriesByDoll[job.dollId] ?? NO_CATEGORIES;
  const categoryOf = (id: string) => categories.find((c) => c.id === id);
  const byId = new Map(library.map((item) => [item.id, item]));
  const kept = job.candidates.filter((c) => c.status === 'kept');
  const items = kept
    .flatMap((c) => (c.itemId && byId.has(c.itemId) ? [byId.get(c.itemId)!] : []))
    .sort((a, b) => (categoryOf(a.item.category)?.layer ?? 0) - (categoryOf(b.item.category)?.layer ?? 0));
  const labelOf = (id: string) => (id === BACKGROUND_CATEGORY ? t(BACKGROUND_LABEL) : id === POSE_CATEGORY ? t(POSE_LABEL) : t(categoryOf(id)?.label ?? id));
  const failed = job.candidates.filter((c) => c.status === 'failed').map((c) => ({ label: labelOf(c.categoryId), note: c.notes.map(tm).join(' '), ...(job.mirror ? { noRefund: true } : {}) }));
  return {
    kind: kept.length > 0 ? 'arrived' : 'failed-only',
    items,
    failed,
    warnings: kept.flatMap((c) => c.notes.map(tm)),
    missing: kept.length - items.length,
    doll: dolls.find((doll) => doll.id === job.dollId) ?? null,
    title: job.set?.name ?? items[0]?.item.name ?? kept[0]?.name ?? '',
    background: kept.length > 0 && kept.every((c) => c.categoryId === BACKGROUND_CATEGORY) && items.every(isBackgroundItem),
    pose: kept.length > 0 && kept.every((c) => c.categoryId === POSE_CATEGORY) && items.every(isPoseItem),
  };
}
