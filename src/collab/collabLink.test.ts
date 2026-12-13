import { beforeEach, describe, expect, it } from 'vitest';
import { cleanShortCode, looksLikePlaza, clearCollab, collabUrl, pendingCollab, readCollabCode, rememberCollab, withoutCollab } from './collabLink';

describe('コラボのリンク', () => {
  beforeEach(() => sessionStorage.clear());
  it('作る・読む: ?collab= と、LINE が外のブラウザで開く印。形の違う印は読まない', () => {
    const url = collabUrl('https://example.com', '/DressUpGame/', 'abc123');
    expect(url).toBe('https://example.com/DressUpGame/?collab=abc123&openExternalBrowser=1');
    expect(readCollabCode(new URL(url).search)).toBe('abc123');
    expect([readCollabCode('?collab=a'), readCollabCode('?collab=a%20b%20c'), readCollabCode('?gift=abc123'), readCollabCode('')]).toEqual([null, null, null, null]);
  });
  it('消す: collab と openExternalBrowser だけ消して、ほかの引数は残す', () => {
    expect(withoutCollab('https://example.com/DressUpGame/?fake=1&collab=abc123&openExternalBrowser=1#x')).toBe('/DressUpGame/?fake=1#x');
    window.history.replaceState(null, '', '/?fake=1&collab=abc123');
    clearCollab();
    expect(window.location.search).toBe('?fake=1');
  });
  it('覚える: タブの中だけ。null で忘れる', () => {
    expect(pendingCollab()).toBeNull();
    rememberCollab('abc123');
    expect(pendingCollab()).toBe('abc123');
    rememberCollab(null);
    expect(pendingCollab()).toBeNull();
  });
  it('手で入れたコード: 全角の数字は半角に、数字のほかは落とす、4 けたまで', () => {
    expect([cleanShortCode('１２３４'), cleanShortCode(' 12 3a4 '), cleanShortCode('123456'), cleanShortCode('あ')]).toEqual(['1234', '1234', '1234', '']);
    // コピーした文のまま貼っても通る。ひろばの あいことば は、見分ける
    expect([cleanShortCode('コラボ:0420'), cleanShortCode('コラボ：０４２０'), cleanShortCode('コード: 0420')]).toEqual(['0420', '0420', '0420']);
    expect([looksLikePlaza('ひろば:ABCD-2345'), looksLikePlaza('コラボ:0420'), looksLikePlaza('0420')]).toEqual([true, false, false]);
  });
});
