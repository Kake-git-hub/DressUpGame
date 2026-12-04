/**
 * 写真の画風のタイル（v0.64.0）: ポーズ写真と集合写真で同じ。はじめは「そのまま」（いままでの写真）
 */
import { PHOTO_LOOK_NAMES, PHOTO_LOOKS } from '../cloud/wire';
import type { PhotoLookId } from '../cloud/wire';

const EMOJI: Record<PhotoLookId, string> = { same: '✨', watercolor: '🎨', crayon: '🖍️', clay: '🧸', papercut: '✂️', retro: '📖', pixel: '👾', felt: '🧵' };
export const LOOK_TITLE = 'えの ふんいき';
export const LOOK_TILES: { id: PhotoLookId; label: string; emoji: string }[] = PHOTO_LOOKS.map((id) => ({ id, label: PHOTO_LOOK_NAMES[id], emoji: EMOJI[id] }));
