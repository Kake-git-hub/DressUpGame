/**
 * 写真の画風（v0.64.0）: 表と、頼みの文・検品の文に足す行
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PHOTO_LOOK, isPhotoLookId, PHOTO_LOOK_API, PHOTO_LOOK_NAMES, PHOTO_LOOKS, SERVER_API } from '../../src/cloud/wire.ts';
import { cleanLook, LOOK_INSPECT_LINES, LOOK_PROMPTS, lookLines, restyled } from './photoLook.ts';

describe('写真の画風の表', () => {
  it('8 つ。はじめは そのまま。名前は作者が決めたもの', () => {
    expect([...PHOTO_LOOKS]).toEqual(['same', 'watercolor', 'crayon', 'clay', 'papercut', 'retro', 'pixel', 'felt']);
    expect(PHOTO_LOOK_NAMES).toEqual({ same: 'そのまま', watercolor: 'すいさい', crayon: 'クレヨン', clay: 'ねんど', papercut: 'きりえ', retro: 'マンガ', pixel: 'ドットえ', felt: 'フェルト' });
    expect(DEFAULT_PHOTO_LOOK).toBe('same');
    expect([SERVER_API, PHOTO_LOOK_API]).toEqual([16, 16]);
  });

  it('知らない id は そのまま（toString・__proto__・数・長い文）', () => {
    expect(cleanLook('clay')).toBe('clay');
    for (const bad of ['toString', '__proto__', 'constructor', 3, undefined, null, {}, 'x'.repeat(500), 'Clay']) {
      expect(cleanLook(bad)).toBe('same');
      expect(isPhotoLookId(bad)).toBe(false);
    }
  });

  it('restyled: そのまま・無しは、描き直さない', () => {
    expect([restyled(undefined), restyled('same'), restyled('felt')]).toEqual([false, false, true]);
  });

  it('説明は、そのまま のほかの 7 つ。点の目・ビーズの目を書かない', () => {
    expect(Object.keys(LOOK_PROMPTS).sort()).toEqual(PHOTO_LOOKS.filter((id) => id !== 'same').sort());
    for (const text of Object.values(LOOK_PROMPTS)) {
      expect(text.length).toBeGreaterThan(40);
      expect(text).not.toMatch(/\bdots?\b|bead|simple (oval )?eyes/i);
    }
  });

  it('足す行: 画風・同じ子・顔・目（点にしない）・服の字', () => {
    const one = lookLines('felt', false).join('\n');
    const many = lookLines('felt', true).join('\n');
    for (const text of [one, many]) {
      expect(text).toContain(LOOK_PROMPTS.felt);
      expect(text).toContain('never a plain dot');
      expect(text).toContain('same hairstyle and hair colour');
      expect(text).toContain('Lettering that is part of an outfit');
      expect(text).toContain('Draw every face from scratch');
    }
    expect(one).toContain("the character's face");
    expect(many).toContain("every character's face");
    expect(many).toContain("never copied onto another character's clothes");
    expect(one).not.toContain('another character');
  });

  it('検品に足す行: 顔がもとの画風のまま・点の目', () => {
    const text = LOOK_INSPECT_LINES.join('\n');
    expect(LOOK_INSPECT_LINES).toHaveLength(2);
    expect(text).toMatch(/anime/);
    expect(text).toMatch(/dot/);
  });

  it('食い違いを作らない（レビューの指摘）: ウインク・閉じた目のポーズ／服の字と「字を描かない」／フェルトの背景', () => {
    const text = lookLines('felt', false).join('\n');
    expect(text).toContain('unless the pose asks for a wink or closed eyes');
    expect(text).toContain('the only exception to the rule against text');
    for (const prompt of Object.values(LOOK_PROMPTS)) expect(prompt).not.toMatch(/background/i);
  });
});
