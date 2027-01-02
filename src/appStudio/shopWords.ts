/**
 * 注文の演出（OrderShow）の、お店ごとの語
 */
import { inLang } from '../i18n/core';
// お店ごとの語（店の名前・店のしるし・絵が無いときの店員の絵文字・できあがりの届け先）。文の数は、どのお店も同じ
export interface ShopWords {
  icon: string; // 店の名前の前のしるし
  name: string; // 店の名前
  plain: string; // 絵が無いときの、店員の絵文字
  home: string; // できたものが届く所（「クローゼット」「アルバム」）
}
export const CLOTHES_SHOP: ShopWords = inLang({ icon: '🏪', name: 'ようふくやさん', plain: '🧵', home: 'クローゼット' });
export const PHOTO_SHOP: ShopWords = inLang({ icon: '📷', name: 'しゃしんやさん', plain: '📷', home: 'アルバム' });
