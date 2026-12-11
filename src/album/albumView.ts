/**
 * アルバムの並び・ホームの印（純粋関数）
 */
import { isPoseItem, POSE_CATEGORY } from '../cloud/backend';
import type { MyItem, StudioJob } from '../cloud/backend';

// いまの利用者の写真か（userCode が分からない = まだつないでいない間は、決めない）
export const isMine = (item: Pick<MyItem, 'owner'>, userCode: string | null): boolean => userCode === null || item.owner === userCode;

// アルバムに出すのは、ポーズの絵だけ。新しい順（作った時刻の大きい順 → ID）
export function albumItems(items: MyItem[]): MyItem[] {
  return items.filter(isPoseItem).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * ホームの ●。アルバム = 新しいポーズの絵がある・作っている途中のポーズがある。
 * クローゼット = ポーズでない新しい印・ポーズでない作りかけ。
 */
export function homeDots(newItemIds: string[], jobs: StudioJob[], poseIds: ReadonlySet<string>): { closet: boolean; album: boolean } {
  const working = jobs.filter((job) => !job.done);
  const isPoseJob = (job: StudioJob) => job.candidates.length > 0 && job.candidates.every((c) => c.categoryId === POSE_CATEGORY);
  return {
    closet: newItemIds.some((id) => !poseIds.has(id)) || working.some((job) => !isPoseJob(job)),
    album: newItemIds.some((id) => poseIds.has(id)) || working.some(isPoseJob),
  };
}
