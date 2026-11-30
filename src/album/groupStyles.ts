/**
 * 集合写真のポーズ・テーマのタイル（v0.58.0）。はじめに選んでいるのは、いままでの集合写真と同じ「なかよく」「1まいめの ばしょ」
 */
import { GROUP_POSE_NAMES, GROUP_THEME_NAMES } from '../cloud/wire';
import type { GroupPoseId, GroupThemeId } from '../cloud/wire';

const POSE_EMOJI: Record<GroupPoseId, string> = {
  friends: '🤝',
  peace: '✌️',
  jump: '🤸',
  shoulder: '🫂',
  heart: '🫶',
  dance: '💃',
  cheer: '🙌',
  random: '🎲',
  custom: '✏️',
};
const THEME_EMOJI: Record<GroupThemeId, string> = {
  first: '🖼️',
  park: '🌳',
  beach: '🏖️',
  castle: '🏰',
  party: '🎂',
  snow: '⛄',
  flowers: '🌷',
  space: '🚀',
  stage: '🎤',
  custom: '✏️',
};

export const GROUP_POSE_TILES: { id: GroupPoseId; label: string; emoji: string }[] = (Object.keys(POSE_EMOJI) as GroupPoseId[]).map((id) => ({ id, label: GROUP_POSE_NAMES[id], emoji: POSE_EMOJI[id] }));
export const GROUP_THEME_TILES: { id: GroupThemeId; label: string; emoji: string }[] = (Object.keys(THEME_EMOJI) as GroupThemeId[]).map((id) => ({ id, label: GROUP_THEME_NAMES[id], emoji: THEME_EMOJI[id] }));
export const DEFAULT_GROUP_POSE: GroupPoseId = 'friends';
export const DEFAULT_GROUP_THEME: GroupThemeId = 'first';
