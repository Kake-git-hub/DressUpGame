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
