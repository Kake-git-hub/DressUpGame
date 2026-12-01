import { describe, expect, it } from 'vitest';
import { BOY_IDEAS, GIRL_IDEAS, pickThemeIdeas, SCENE_IDEAS, THEME_IDEA_COUNT, themeIdeaPool } from '../appStudio/themeIdeas';

// 決まった順の乱数（0 以上 1 未満）
const seeded = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const words = (list: readonly { word: string }[]) => list.map((idea) => idea.word);

describe('「つくる」のテーマの例', () => {
  it('ドールに合う言葉だけ: おとこのこ に、おひめさま などは出ない。おんなのこ に、おうじさま などは出ない。背景は、ばしょの言葉', () => {
    expect(themeIdeaPool('おとこのこ', false)).toBe(BOY_IDEAS);
    expect(themeIdeaPool('boy 2', false)).toBe(BOY_IDEAS);
    expect(themeIdeaPool('おんなのこ', false)).toBe(GIRL_IDEAS);
    expect(themeIdeaPool('', false)).toBe(GIRL_IDEAS);
    expect(themeIdeaPool('おとこのこ', true)).toBe(SCENE_IDEAS);
    expect(words(BOY_IDEAS).join(' ')).not.toMatch(/ひめ|ようせい|アイドル|にんぎょ|バレリーナ|リボン|およめ|チアガール/);
    expect(words(GIRL_IDEAS).join(' ')).not.toMatch(/おうじ|かいぞく|にんじゃ|きょうりゅう/);
  });
  it('どの組も、言葉は重ならない・ひらがなとカタカナだけ・5 個より多い（くじになる）', () => {
    for (const pool of [GIRL_IDEAS, BOY_IDEAS, SCENE_IDEAS]) {
      expect(new Set(words(pool)).size).toBe(pool.length);
      expect(pool.length).toBeGreaterThan(THEME_IDEA_COUNT * 2);
      for (const idea of pool) {
        expect(idea.word).toMatch(/^[ぁ-んァ-ヶー]+$/);
        expect(idea.emoji).not.toBe('');
      }
    }
  });
  it('くじ: 5 個・重ならない・その組の中から。引くたびに変わる（乱数の端でも、こわれない）', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const got = words(pickThemeIdeas('おとこのこ', false, seeded(seed)));
      expect(got).toHaveLength(5);
      expect(new Set(got).size).toBe(5);
      for (const word of got) expect(words(BOY_IDEAS)).toContain(word);
      seen.add(got.join(','));
    }
    expect(seen.size).toBeGreaterThan(20);
    for (const edge of [0, 0.999999, 1]) expect(pickThemeIdeas('おんなのこ', false, () => edge)).toHaveLength(5);
  });
});
