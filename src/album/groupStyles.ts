/**
 * 集合写真のポーズのタイル（v0.58.0）: 写真と同じ「おまかせ」「じゆうに」だけ。はじめは おまかせ
 */
import { GROUP_POSE_NAMES } from '../cloud/wire';
import type { GroupPoseId } from '../cloud/wire';

export const GROUP_POSE_TILES: { id: GroupPoseId; label: string; emoji: string }[] = [
  { id: 'random', label: GROUP_POSE_NAMES.random, emoji: '🎲' },
  { id: 'custom', label: GROUP_POSE_NAMES.custom, emoji: '✏️' },
];
export const DEFAULT_GROUP_POSE: GroupPoseId = 'random';
