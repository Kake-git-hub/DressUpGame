/**
 * フレンドひろば の リンク（?plaza=あいことば）と、端末が覚える ひろば
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { looksLikeCollab, plazaShareText, plazaUrl, readPlazaCode, tidyCode, withoutPlaza } from '../plaza/plazaLink';
import { ROOMS_MAX, forgetRoom, postDests, readRooms, rememberRoom } from '../plaza/rooms';

describe('ひろばのリンク', () => {
  it('plazaUrl: ゲームの URL に、あいことばを付ける（LINE は、いつものブラウザで開く）', () => {
    expect(plazaUrl('https://example.com', '/DressUpGame/', 'ABCD2345')).toBe('https://example.com/DressUpGame/?plaza=ABCD2345&openExternalBrowser=1');
  });
  it('tidyCode: 小文字・空白・ハイフンを気にしない。8 文字でなければ null', () => {
    expect(tidyCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(tidyCode('ABCD2345')).toBe('ABCD2345');
    // コピーした文（前置き付き）のまま貼っても通る
    for (const pasted of ['ひろば:ABCD-2345', 'ひろば：ａｂｃｄ－２３４５', 'コード: abcd 2345', plazaShareText('ABCD2345')]) expect(tidyCode(pasted)).toBe('ABCD2345');
    expect([plazaShareText('ABCD2345'), looksLikeCollab('コラボ:0420'), looksLikeCollab('ひろば:ABCD-2345')]).toEqual(['ひろば:ABCD-2345', true, false]);
    expect(tidyCode('コラボ:0420')).toBeNull();
    for (const bad of ['', 'ABCD234', 'ABCD23456', 'ABCD234!', 'あいうえおかきく']) expect(tidyCode(bad)).toBeNull();
  });
  it('readPlazaCode: URL の ?plaza= を読む（形がちがえば null）', () => {
    expect(readPlazaCode('?plaza=abcd2345&x=1')).toBe('ABCD2345');
    expect(readPlazaCode('?plaza=%3Cscript%3E')).toBeNull();
    expect(readPlazaCode('?x=1')).toBeNull();
  });
  it('withoutPlaza: plaza だけを消す（ほかの引数は残す）', () => {
    expect(withoutPlaza('https://example.com/DressUpGame/?studio=fake&plaza=ABCD2345&openExternalBrowser=1#a')).toBe('/DressUpGame/?studio=fake#a');
  });
});

describe('端末が覚える ひろば', () => {
  beforeEach(() => localStorage.clear());
  it('新しい順に、ROOMS_MAX 個まで。同じ ひろば は、先頭へ', () => {
    expect(readRooms(localStorage)).toEqual([]);
    rememberRoom(localStorage, 'AAAA2222');
    rememberRoom(localStorage, 'BBBB2222');
    rememberRoom(localStorage, 'AAAA2222');
    expect(readRooms(localStorage)).toEqual(['AAAA2222', 'BBBB2222']);
    for (let i = 0; i < ROOMS_MAX + 3; i++) rememberRoom(localStorage, `ROOM${String(2222 + i)}`);
    expect(readRooms(localStorage)).toHaveLength(ROOMS_MAX);
    expect(readRooms(localStorage)[0]).toBe(`ROOM${2222 + ROOMS_MAX + 2}`);
  });
  it('忘れる。形のちがう あいことば・こわれた保存は、無いものとして扱う', () => {
    rememberRoom(localStorage, 'AAAA2222');
    rememberRoom(localStorage, 'bad code');
    expect(readRooms(localStorage)).toEqual(['AAAA2222']);
    forgetRoom(localStorage, 'AAAA2222');
    expect(readRooms(localStorage)).toEqual([]);
    localStorage.setItem('dressup_plaza_rooms', '{not json');
    expect(readRooms(localStorage)).toEqual([]);
    localStorage.setItem('dressup_plaza_rooms', JSON.stringify(['AAAA2222', 5, '<x>']));
    expect(readRooms(localStorage)).toEqual(['AAAA2222']);
  });
});

describe('「ひろばに だす」の出す先（v0.102.0）', () => {
  it('一覧から、じぶんの ひろば の分を除く（「じぶんの ひろば」と 2 つ並ばないように）', () => {
    expect(postDests(['AAAA2222', 'MINE2222', 'BBBB2222'], 'MINE2222', null)).toEqual({ rooms: ['AAAA2222', 'BBBB2222'], picked: null });
    expect(postDests(['AAAA2222'], null, 'AAAA2222')).toEqual({ rooms: ['AAAA2222'], picked: 'AAAA2222' });
  });
  it('選んでいたのが じぶんの ひろば だった・一覧から消えた ときは、じぶんの ひろば（null）', () => {
    expect(postDests(['MINE2222'], 'MINE2222', 'MINE2222')).toEqual({ rooms: [], picked: null });
    expect(postDests(['AAAA2222'], undefined, 'GONE2222')).toEqual({ rooms: ['AAAA2222'], picked: null });
  });
});
