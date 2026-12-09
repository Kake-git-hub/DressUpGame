import { describe, expect, it } from 'vitest';
import { externalUrl, giftUrl, inAppBrowser, readGiftCode, withoutGift } from './shareLink';

describe('くばるのリンク', () => {
  it('ゲームの URL に、印を付ける', () => {
    expect(giftUrl('https://example.com', '/DressUpGame/', 'abc123')).toBe('https://example.com/DressUpGame/?gift=abc123&openExternalBrowser=1');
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
    expect(withoutGift('https://example.com/DressUpGame/?gift=abc123&openExternalBrowser=1')).toBe('/DressUpGame/');
  });
  it('アプリの中のブラウザ（LINE・インスタなど）を見分ける。いつものブラウザは null', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    expect(inAppBrowser(`${iphone} Mobile/15E148 Safari/604.1 Line/14.9.0`)).toBe('LINE');
    expect(inAppBrowser(`${iphone} Mobile/15E148 Instagram 330.0.0.0 (iPhone15,2; iOS 17_5)`)).toBe('Instagram');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0]')).toBe('Facebook');
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0 Mobile Safari/537.36')).toBe('アプリ');
    expect(inAppBrowser(`${iphone} Version/17.5 Mobile/15E148 Safari/604.1`)).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36')).toBeNull();
    expect(inAppBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36')).toBeNull();
  });
  it('いつものブラウザで開かせる URL: Android は intent、iPhone は x-safari-https', () => {
    const href = 'https://example.com/DressUpGame/?gift=abc123';
    expect(externalUrl(href, 'Mozilla/5.0 (Linux; Android 14; wv) Instagram')).toMatch(/^intent:\/\/example\.com\/DressUpGame\/\?gift=abc123#Intent;scheme=https;.*S\.browser_fallback_url=https%3A%2F%2Fexample\.com.*;end$/);
    expect(externalUrl(href, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Instagram')).toBe(`x-safari-${href}`);
    expect(externalUrl(href, 'Mozilla/5.0 (Windows NT 10.0)')).toBe(href);
  });
});
