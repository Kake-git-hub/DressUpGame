/**
 * クローゼットの並び（純粋関数）: どのドール・どのカテゴリ・どの順番で出すか
 */
import { BACKGROUND_CATEGORY, BACKGROUND_LABEL, byClosetOrder, isBackgroundItem, isPoseItem } from '../cloud/backend';
import { HUNT_CATEGORY } from '../cloud/wire';
import type { MyItem } from '../cloud/backend';
import type { ManifestCategory } from '../content/manifest';
import type { DollData } from '../types';
import { t } from '../i18n/core';

export interface ClosetDoll {
  id: string;
  name: string;
  usable: boolean; // いま、ゲームに出ている
}
export interface ClosetGroup {
  categoryId: string; // 素材に無いカテゴリをまとめた組は、空
  label: string;
  items: MyItem[];
}

export const UNUSABLE_DOLL_NAME = 'いまは つかえない ドール';
export const OTHER_LABEL = 'そのほか';

/**
 * 自分の服のあるドール。いまのドール → ほかのゲームに出ているドール（素材の順）→ ゲームに出ていないドール（ID の順）。
 * ゲームに出ていないドール（公開をやめた、など）の服も、見て消せるように出す。
 */
// making = 作っている途中の服・背景のドール（まだ 1 点も無くても、タブを出す。v0.58.0）
export function closetDolls(items: MyItem[], dolls: DollData[], currentDollId: string, making: string[] = []): ClosetDoll[] {
  const owned = new Set([...items.filter((item) => !isPoseItem(item)).map((item) => item.dollId), ...making]);
  const usable = dolls.filter((doll) => owned.has(doll.id)).map((doll): ClosetDoll => ({ id: doll.id, name: doll.name, usable: true }));
  const known = new Set(dolls.map((doll) => doll.id));
  const gone = [...owned].filter((id) => !known.has(id)).sort().map((id): ClosetDoll => ({ id, name: t(UNUSABLE_DOLL_NAME), usable: false }));
  return [...usable.filter((doll) => doll.id === currentDollId), ...usable.filter((doll) => doll.id !== currentDollId), ...gone];
}

// そのドールの服を、カテゴリごとに。カテゴリは、メニューの順。組の中は、ゲームのメニューと同じ順番。素材に無いカテゴリの服は、最後に「そのほか」。
// 自分の背景は、服のあとに「はいけい」の組（「そのほか」の前）。
// making = そのドールで作っている途中のカテゴリ（BACKGROUND_CATEGORY を含む）: まだ 1 点も無くても、組を出す（できたら入る所に、進み具合の円を出すため。v0.58.0）
export function closetGroups(items: MyItem[], dollId: string, categories: ManifestCategory[], making: string[] = []): ClosetGroup[] {
  const mine = items.filter((item) => item.dollId === dollId && !isPoseItem(item)).sort(byClosetOrder);
  const coming = new Set(making);
  const groups = [...categories]
    .sort((a, b) => a.menuOrder - b.menuOrder)
    .map((category): ClosetGroup => ({ categoryId: category.id, label: category.label, items: mine.filter((item) => item.item.category === category.id) }))
    .filter((group) => group.items.length > 0 || coming.has(group.categoryId));
  const backgrounds = mine.filter(isBackgroundItem);
  if (backgrounds.length > 0 || coming.has(BACKGROUND_CATEGORY)) groups.push({ categoryId: BACKGROUND_CATEGORY, label: t(BACKGROUND_LABEL), items: backgrounds });
  const known = new Set(categories.map((category) => category.id));
  const others = mine.filter((item) => !known.has(item.item.category) && !isBackgroundItem(item));
  return others.length > 0 ? [...groups, { categoryId: '', label: t(OTHER_LABEL), items: others }] : groups;
}

// ドラッグでならびかえ（v0.77.0）: fromId を、toId の前（after = false）・後ろ（after = true）へ動かしたあとの ID の並び。
// 並びが変わらない・どちらかが無いときは null
export function reordered(ids: string[], fromId: string, toId: string, after: boolean): string[] | null {
  if (fromId === toId || !ids.includes(fromId) || !ids.includes(toId)) return null;
  const rest = ids.filter((id) => id !== fromId);
  rest.splice(rest.indexOf(toId) + (after ? 1 : 0), 0, fromId);
  return rest.every((id, i) => id === ids[i]) ? null : rest;
}

// べつのドールへ移す（v0.76.0）: 移せる先 = ゲームに出ている、ほかのドールで、同じカテゴリを持つもの。背景・写真・さがしものの絵は、移せない
export function moveTargets(item: MyItem, dolls: DollData[], categoriesByDoll: Record<string, ManifestCategory[]>): DollData[] {
  if (isBackgroundItem(item) || isPoseItem(item) || item.item.category === HUNT_CATEGORY) return [];
  return dolls.filter((doll) => doll.id !== item.dollId && (categoriesByDoll[doll.id] ?? []).some((category) => category.id === item.item.category));
}
