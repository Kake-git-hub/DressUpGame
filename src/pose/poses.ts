/**
 * ポーズの画面のタイル（そのまま + 10 個）と、服を着ているかの見分け
 */
import { POSE_NAMES } from '../cloud/wire';
import type { PoseId } from '../cloud/wire';

const EMOJI: Record<PoseId, string> = {
  peace: '✌️',
  wave: '👋',
  jump: '🤸',
  twirl: '💫',
  sit: '🧎',
  heart: '🫶',
  dance: '💃',
  walk: '🚶',
  random: '🎲',
  custom: '✏️',
};

export const POSE_TILES: { id: PoseId; label: string; emoji: string }[] = (Object.keys(EMOJI) as PoseId[]).map((id) => ({ id, label: POSE_NAMES[id], emoji: EMOJI[id] }));

// 「そのまま」（いままでの保存）のタイル
export const AS_IS = { label: 'そのまま', emoji: '📷' };

// ドレスかトップスを着ているか（ポーズは、服を着た絵を描き直すので、着ていないと頼めない）
const CLOTHES = /ドレス|ワンピ|dress|トップス|シャツ|ブラウス|上着|tops?/i;
export const wearsClothes = (types: string[]): boolean => types.some((type) => CLOTHES.test(type));
