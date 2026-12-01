// 「つくる」のテーマの例（タップで入るボタン）。開くたびに、くじで THEME_IDEA_COUNT 個。
// ドールに合う言葉だけを出す（おとこのこ に「おひめさま」を出さない）。背景は、ドールによらない言葉
export interface ThemeIdea {
  emoji: string;
  word: string;
}
export const THEME_IDEA_COUNT = 5;

const i = (emoji: string, word: string): ThemeIdea => ({ emoji, word });

export const GIRL_IDEAS: readonly ThemeIdea[] = [
  i('👑', 'おひめさま'),
  i('🧚', 'ようせい'),
  i('🎤', 'アイドル'),
  i('🧜', 'にんぎょ'),
  i('🪄', 'まほうつかい'),
  i('🩰', 'バレリーナ'),
  i('🦄', 'ユニコーン'),
  i('🎀', 'リボン'),
  i('🌸', 'おはな'),
  i('🍰', 'ケーキやさん'),
  i('🐰', 'うさぎ'),
  i('💖', 'ハート'),
  i('🍓', 'いちご'),
  i('👰', 'およめさん'),
  i('📣', 'チアガール'),
];
export const BOY_IDEAS: readonly ThemeIdea[] = [
  i('🤴', 'おうじさま'),
  i('🦸', 'ヒーロー'),
  i('🏴‍☠️', 'かいぞく'),
  i('🥷', 'にんじゃ'),
  i('🚀', 'うちゅうひこうし'),
  i('⚔️', 'ゆうしゃ'),
  i('🦖', 'きょうりゅう'),
  i('⚽', 'サッカー'),
  i('🚒', 'しょうぼうし'),
  i('🧭', 'たんけんか'),
  i('🤠', 'カウボーイ'),
  i('🐉', 'ドラゴン'),
  i('🏎️', 'レーサー'),
  i('🛡️', 'きし'),
  i('🤖', 'ロボット'),
];
export const SCENE_IDEAS: readonly ThemeIdea[] = [
  i('🌊', 'うみ'),
  i('🌳', 'もり'),
  i('🏰', 'おしろ'),
  i('🌌', 'うちゅう'),
  i('❄️', 'ゆき'),
  i('🌸', 'さくら'),
  i('🎡', 'ゆうえんち'),
  i('🌈', 'にじ'),
  i('🎃', 'ハロウィン'),
  i('🎄', 'クリスマス'),
  i('🌻', 'おはなばたけ'),
  i('🍭', 'おかしのくに'),
];

// ドールを見分ける印は、名前しか無い（サーバーの themeWidth.ts と同じ決まり）
const BOY_DOLL = /おとこ|男|boy/i;

export const themeIdeaPool = (dollName: string, background: boolean): readonly ThemeIdea[] => (background ? SCENE_IDEAS : BOY_DOLL.test(dollName) ? BOY_IDEAS : GIRL_IDEAS);

// くじ: 重ならない count 個（random は 0 以上 1 未満）
export function pickThemeIdeas(dollName: string, background: boolean, random: () => number, count = THEME_IDEA_COUNT): ThemeIdea[] {
  const pool = [...themeIdeaPool(dollName, background)];
  for (let n = pool.length - 1; n > 0; n--) {
    const j = Math.min(n, Math.floor(random() * (n + 1)));
    [pool[n], pool[j]] = [pool[j], pool[n]];
  }
  return pool.slice(0, count);
}
