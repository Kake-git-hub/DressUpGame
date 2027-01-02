/**
 * ポーズの画面のタイル（そのまま・おまかせ・じゆうに）と、服を着ているかの見分け
 */
import { POSE_NAMES } from '../cloud/wire';
import type { PoseId } from '../cloud/wire';
import { inLang } from '../i18n/core';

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

// 画面に出すのは、おまかせ・じゆうに だけ（v0.58.0。決まったポーズのタイルは外した。サーバーは、古いアプリのために、決まったポーズも受け取る）
export const POSE_TILES: { id: PoseId; label: string; emoji: string }[] = (['random', 'custom'] as PoseId[]).map((id) => ({ id, label: POSE_NAMES[id], emoji: EMOJI[id] }));

// 「そのまま」（いままでの保存）のタイル
export const AS_IS = inLang({ label: 'そのまま', emoji: '📷' });

// ドレスかトップスを着ているか（ポーズは、服を着た絵を描き直すので、着ていないと頼めない）
const CLOTHES = /ドレス|ワンピ|dress|トップス|シャツ|ブラウス|上着|tops?/i;
export const wearsClothes = (types: string[]): boolean => types.some((type) => CLOTHES.test(type));
