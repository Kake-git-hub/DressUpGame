/**
 * 「つくる」の 🎲 ぜんぶ おまかせ: なにを作るか・テーマ・メインカラー・絵柄を、くじで決める。
 * セットは入れない（チケットが何枚もかかるので、くじでは選ばない）。決めたあとは、さいごの段で確かめてから作る。
 */
// くじで出るテーマ（テーマの例の 10 個も入っている）
export const DICE_THEMES = [
  'うみ', 'おひめさま', 'おかし', 'さくら', 'ほし', 'ゆき', 'うさぎ', 'ハロウィン', 'クリスマス', 'ユニコーン',
  'にじ', 'もり', 'おはな', 'いちご', 'ねこ', 'にんぎょ', 'ようせい', 'まほうつかい', 'うちゅう', 'おまつり',
  'ピクニック', 'アイドル', 'バレリーナ', 'たんけん', 'パジャマ', 'あめのひ', 'なつやすみ', 'おつきさま', 'チョコレート', 'くだもの',
  'どうぶつえん', 'すいぞくかん', 'てんし', 'おばけ', 'かいぞく', 'にんじゃ', 'きょうりゅう', 'ひまわり', 'ゆうやけ', 'ほうせき',
];

export interface DiceChoices {
  targets: string[]; // 作れるもの（カテゴリの ID。背景を作れるなら、背景の ID も）
  styles: string[]; // 絵柄の ID
  colors: string[]; // メインカラーの ID（出せないサーバーなら、空）
}
export interface DiceRoll {
  target: string;
  theme: string;
  styleId: string;
  colorId: string | null; // null = おまかせ
}

/** くじを引く。作れるもの・絵柄が 1 つも無ければ null */
export function rollDice({ targets, styles, colors }: DiceChoices, rand: () => number = Math.random): DiceRoll | null {
  if (targets.length === 0 || styles.length === 0) return null;
  const pick = <T,>(list: T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  return { target: pick(targets), theme: pick(DICE_THEMES), styleId: pick(styles), colorId: pick<string | null>([null, ...colors]) };
}
