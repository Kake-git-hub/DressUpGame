// @vitest-environment node
// ひろばの言葉の点検（v0.96.0）
import { describe, expect, it } from 'vitest';
import { badText, fold, tidyText } from './plazaWords.ts';

describe('tidyText', () => {
  it('改行を空白にして、前後を切る', () => {
    expect(tidyText(' a\nb ', 60)).toBe('a b');
    expect(tidyText('a \t\r\n  b', 60)).toBe('a b');
  });
  it('空・空白だけは、断る', () => {
    expect(tidyText('   ', 60)).toBeNull();
    expect(tidyText('\n　', 60)).toBeNull();
    expect(tidyText('', 60)).toBeNull();
  });
  it('字数は、見た目の字で数える', () => {
    expect(tidyText('あ'.repeat(60), 60)).toBe('あ'.repeat(60));
    expect(tidyText('あ'.repeat(61), 60)).toBeNull();
    expect(tidyText('😀'.repeat(60), 60)).toBe('😀'.repeat(60));
  });
});

describe('fold', () => {
  it('カタカナ・全角・空白・くり返しを そろえる', () => {
    expect(fold('シ　ネ')).toBe('しね');
    expect(fold('ばーーーか')).toBe('ばーか');
    expect(fold('ＡＢｃ')).toBe('abc');
  });
});

describe('badText', () => {
  it.each(['しね', 'シ　ネ', 'ばーーか', 'バカ', 'http://x.jp', 'みて www.example.com', '@abc_12', '090-1234-5678', '０９０１２３４５６７８', 'a@b.jp', 'でんわ 03 1234 5678'])('断る: %s', (text) => {
    expect(badText(text)).toBe(true);
  });
  it.each(['こんにちは！ 12さい', 'かわいいね', 'ありがとう😀', 'ばかんす', '2025ねん 12がつ', 'わたしね、うれしい'])('通す: %s', (text) => {
    expect(badText(text)).toBe(false);
  });
});

describe('漢字・英字の形・見えない字（レビュー 5）', () => {
  it('漢字で打った よくない言葉も、断る', () => {
    for (const text of ['死ね', '死ねよ', 'おまえ 殺す', '馬鹿', '馬鹿だね', '消えろ', '黙れ', '死んでしまえ', 'ぶっ殺す', '気持ち悪い', '自殺しろ', '大嫌い']) expect(badText(text), text).toBe(true);
  });
  it('漢字・英字で書いた、連絡先や会う さそいも、断る', () => {
    for (const text of ['住所教えて', '電話番号は？', 'ＬＩＮＥ おしえて', 'ライン交換しよう', 'LINE教えて', 'インスタ教えて', '二人で会おうよ', '写真送って', '学校どこ？', 'どこに住んでるの']) expect(badText(text), text).toBe(true);
  });
  it('ふつうの漢字の言葉は、通す', () => {
    for (const text of ['馬がすき', '学校たのしい', '写真かわいいね', '死んだふり', '電話した？', '消しゴムある？']) expect(badText(text), text).toBe(false);
  });
  it('見えない字だけの言葉は、空として断る。言葉の間の見えない字は、抜く', () => {
    expect(tidyText('\u200b\u200d\u2060', 60)).toBeNull();
    expect(tidyText('\u3164', 60)).toBeNull();
    expect(tidyText('こん\u200bにちは\u202e', 60)).toBe('こんにちは');
    expect(badText(tidyText('し\u200bね', 60)!)).toBe(true);
  });
});
