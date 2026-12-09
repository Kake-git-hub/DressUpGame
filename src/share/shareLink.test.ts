import { describe, expect, it } from 'vitest';
import { giftUrl, readGiftCode, withoutGift } from './shareLink';

describe('くばるのリンク', () => {
  it('ゲームの URL に、印を付ける', () => {
    expect(giftUrl('https://example.com', '/DressUpGame/', 'abc123')).toBe('https://example.com/DressUpGame/?gift=abc123');
  });
  it('印を読む。形が違えば、読まない', () => {
    expect(readGiftCode('?gift=abc123&studio=fake')).toBe('abc123');
    expect(readGiftCode('?gift=FAKE-GIFT-my1')).toBe('FAKE-GIFT-my1');
    expect(readGiftCode('?gift=')).toBeNull();
    expect(readGiftCode('?gift=a b<script>')).toBeNull();
    expect(readGiftCode('?studio=fake')).toBeNull();
  });
  it('印だけを、URL から消す', () => {
    expect(withoutGift('https://example.com/DressUpGame/?studio=fake&gift=abc123#x')).toBe('/DressUpGame/?studio=fake#x');
    expect(withoutGift('https://example.com/DressUpGame/?gift=abc123')).toBe('/DressUpGame/');
  });
});
