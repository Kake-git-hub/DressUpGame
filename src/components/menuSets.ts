/**
 * メニューの「セット」: 服を、入っているセットごとにまとめる（純粋関数）
 */
import { OUTFIT_ID_PREFIX, OUTFIT_NAME_MAX } from '../cloud/wire';
import type { OutfitEntry, UserOutfit } from '../cloud/wire';
import type { ClothingItemData } from '../types';

export interface MenuSet {
  id: string;
  name: string;
  items: ClothingItemData[];
  // じぶんのセット（v0.71.0）: 覚えた服と位置。あれば、着せるときは、この並びで丸ごと着せる（items は、メニューの絵と「着ているか」に使う）
  outfit?: OutfitEntry[];
}

/**
 * じぶんのセットを、メニューのセットにする。このドールのセットだけ。いま無い服は、とばす。1 点も無いセットは、出さない。
 * items は、うしろがみ（frontItemId のあるもの）を入れない（前髪と一緒に着る。ふつうのセットと同じ）。並びは、重なりの小さい順
 */
export function userMenuSets(outfits: UserOutfit[], items: ClothingItemData[], dollId: string): MenuSet[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const layer = (i: ClothingItemData) => i.setLayer ?? i.layerOrder ?? i.baseZIndex ?? 0;
  return outfits.flatMap((outfit): MenuSet[] => {
    if (outfit.dollId !== dollId) return [];
    const entries = outfit.entries.filter((entry) => byId.has(entry.id));
    const shown = entries.map((entry) => byId.get(entry.id)!).filter((item) => !item.frontItemId).sort((a, b) => layer(a) - layer(b));
    return shown.length > 0 ? [{ id: outfit.id, name: outfit.name, items: shown, outfit: entries }] : [];
  });
}

/**
 * 1 点がいくつものセットに入っていれば、そのどれにも入る。うしろがみ（frontItemId のあるもの）は入れない（前髪と一緒に着る）。
 * セットの並びは、セットの順番（スタジオで決めたもの）。順番の無いセット（自分の服など）は、あとに服の順で。
 * パーツは、重なりの小さい順（着せる順）。セットだけの重ね順のある服は、setLayer を付けた写し
 */
export function menuSets(items: ClothingItemData[]): MenuSet[] {
  const map = new Map<string, { set: MenuSet; order: number }>();
  for (const item of items) {
    if (item.frontItemId) continue;
    for (const mark of item.sets ?? []) {
      const entry = map.get(mark.id) ?? { set: { id: mark.id, name: mark.name, items: [] }, order: mark.order ?? Infinity };
      // このセットだけの重ね順があれば、セットとして着せたときに使う（ほかのセットや 1 点で着たときには付かない）
      entry.set.items.push(mark.layer !== undefined ? { ...item, setLayer: mark.layer } : item);
      map.set(mark.id, entry);
    }
  }
  const layer = (i: ClothingItemData) => i.setLayer ?? i.layerOrder ?? i.baseZIndex ?? 0;
  return Array.from(map.values())
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ set }) => ({ ...set, items: [...set.items].sort((a, b) => layer(a) - layer(b)) }));
}

// メニューで「セット」を、並べたカテゴリの何番めの前に置くか。categoryOrders: 並べたカテゴリの並び順。
// 位置が無ければ先頭。あれば、それより小さい並び順のカテゴリの後ろ（同じなら、セットが先）
export const setsIndex = (categoryOrders: number[], setsOrder?: number): number =>
  setsOrder === undefined ? 0 : categoryOrders.filter((order) => order < setsOrder).length;

/**
 * もとからあるセット（つくった・もらった・公開のセット）への上書き（v0.72.4）
 *
 * もとのセットそのものは変えられない（公開の素材・服に付いた印）ので、「そのセットの代わり」のじぶんのセットを、決まった ID で覚える。
 * メニューでは、もとのセットの場所に、代わりのセットを出す（mergeSets）。代わりのセットを消すと、もとのセットにもどる。
 * ID は、もとのセットの ID から作る（サーバーの決まり: `uset:` で始まり 80 字まで）
 */
export function overrideId(setId: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < setId.length; i++) {
    const c = setId.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b + c, 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return `${OUTFIT_ID_PREFIX}for-${a.toString(36)}-${b.toString(36)}-${setId.length.toString(36)}`;
}
// 上書きのセットの名前（もとのセットの名前。長ければ切る）
export const overrideName = (name: string): string => name.trim().slice(0, OUTFIT_NAME_MAX) || 'セット';

/**
 * メニューに出すセットの並び: じぶんのセット（新しい順）→ もとからあるセット。
 * もとからあるセットに、代わりのじぶんのセットがあれば、その場所に代わりを出して、前の並びからは外す
 */
export function mergeSets(userSets: MenuSet[], readySets: MenuSet[]): MenuSet[] {
  const byId = new Map(userSets.map((set) => [set.id, set]));
  const replaced = new Set<string>();
  const ready = readySets.map((set) => {
    const mine = byId.get(overrideId(set.id));
    if (!mine) return set;
    replaced.add(mine.id);
    return mine;
  });
  return [...userSets.filter((set) => !replaced.has(set.id)), ...ready];
}
