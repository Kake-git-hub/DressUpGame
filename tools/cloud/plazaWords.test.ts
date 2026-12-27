// @vitest-environment node
// ひろばの言葉の形をととのえる（v0.96.0）
import { describe, expect, it } from 'vitest';
import { tidyText } from './plazaWords.ts';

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
  it('見えない字だけの言葉は、空として断る。言葉の間の見えない字は、抜く', () => {
    expect(tidyText('\u200b\u200d\u2060', 60)).toBeNull();
    expect(tidyText('\u3164', 60)).toBeNull();
    expect(tidyText('こん\u200bにちは\u202e', 60)).toBe('こんにちは');
  });
});
