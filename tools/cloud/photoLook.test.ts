/**
 * 写真の画風（v0.64.0）: 表と、頼みの文・検品の文に足す行
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PHOTO_LOOK, isPhotoLookId, PHOTO_LOOK_API, PHOTO_LOOK_NAMES, PHOTO_LOOKS, SERVER_API } from '../../src/cloud/wire.ts';
import { cleanLook, FACE_MATERIALS, keepsFace, LOOK_INSPECT_LINES, lookInspectLines, LOOK_PROMPTS, lookLines, restyled } from './photoLook.ts';

describe('写真の画風の表', () => {
  it('8 つ。はじめは そのまま。名前は作者が決めたもの', () => {
    expect([...PHOTO_LOOKS]).toEqual(['same', 'watercolor', 'crayon', 'clay', 'papercut', 'retro', 'pixel', 'felt']);
    expect(PHOTO_LOOK_NAMES).toEqual({ same: 'そのまま', watercolor: 'えのぐ', crayon: 'クレヨン', clay: 'ねんど', papercut: 'おりがみ', retro: 'マンガ', pixel: 'ドットえ', felt: 'フェルト' });
    expect(DEFAULT_PHOTO_LOOK).toBe('same');
    expect([SERVER_API, PHOTO_LOOK_API]).toEqual([29, 16]);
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
    }
    expect(one).toContain("the character's face");
    expect(many).toContain("every character's face");
    expect(many).toContain("never copied onto another character's clothes");
    expect(one).not.toContain('another character');
  });

  it('検品に足す行: 顔がもとの画風のまま・点の目', () => {
    const text = LOOK_INSPECT_LINES.join('\n');
    expect(LOOK_INSPECT_LINES).toHaveLength(3);
    expect(text).toMatch(/anime/);
    expect(text).toMatch(/dot/);
  });

  it('食い違いを作らない（レビューの指摘）: ウインク・閉じた目のポーズ／服の字と「字を描かない」／フェルトの背景', () => {
    const text = lookLines('felt', false).join('\n');
    expect(text).toContain('unless the pose asks for a wink or closed eyes');
    expect(text).toContain('the only exception to the rule against text');
    for (const prompt of Object.values(LOOK_PROMPTS)) expect(prompt).not.toMatch(/background/i);
  });

  it('目の形は、もとの顔のまま（作者: 「画風ではなく形の話」「ウインクなどは許容」）。変えるのは、描き方だけ', () => {
    for (const many of [false, true]) {
      const text = lookLines('clay', many).join('\n');
      expect(text).toContain('Keep the SHAPE of each face as it is');
      expect(text).toContain('the shape of the eyes');
      expect(text).toContain('Only HOW it is drawn changes');
      expect(text).toContain('wink');
      expect(text).not.toContain('Draw every face from scratch');
      expect(text).not.toContain('the eyes and the proportions are redesigned');
    }
    // 画風の説明は、目の形を決めない
    for (const prompt of Object.values(LOOK_PROMPTS)) expect(prompt).not.toMatch(/narrow eyes|round eyes|eye shape/i);
    expect(LOOK_INSPECT_LINES.join('\n')).toContain('shape of the eyes');
  });

  it('顔も、服と同じ材料で作る（6 回目の試し: きりえの集合写真で、顔だけアニメの塗りが残った）', () => {
    expect(Object.keys(FACE_MATERIALS).sort()).toEqual(Object.keys(LOOK_PROMPTS).sort());
    for (const many of [false, true]) {
      const text = lookLines('clay', many).join('\n');
      expect(text).toContain(FACE_MATERIALS.clay);
      expect(text).toContain('made of the same material as the clothes');
      expect(text).toContain('Keep the SHAPE of each face as it is'); // 形は、保つ
    }
    expect(lookLines('clay', true).join('\n')).toContain('never printed or drawn on');
    for (const text of Object.values(FACE_MATERIALS)) expect(text).not.toMatch(/\bdots?\b|bead/i);
    expect(LOOK_INSPECT_LINES.join('\n')).toContain('Compare each face with the clothes');
    expect(FACE_MATERIALS.felt).not.toMatch(/skin|sewn/i); // 内容の決まりで断られた言い回し（試しの 7 回目）
  });

  it('v0.74.0: おりがみ（id は papercut）は、顔を折り紙にしない（作者: 「顔は折り紙でなくていい むしろ」）。検品も、顔が描き直されていないことで落とさない', () => {
    expect(Object.keys(LOOK_PROMPTS).filter((id) => keepsFace(id as never))).toEqual(['papercut']);
    for (const many of [false, true]) {
      const text = lookLines('papercut', many).join('\n');
      expect(text).toContain('redraw everything except the faces');
      expect(text).toContain('a face is NOT built from folded or cut paper');
      expect(text).toContain('origami');
      expect(text).not.toContain('made of the same material as the clothes');
      expect(text).not.toContain(FACE_MATERIALS.papercut);
      expect(text).toContain('the only exception to the rule against text');
    }
    expect(lookLines('papercut', true).join('\n')).toContain('never printed or drawn on');
    expect(lookInspectLines('papercut')).toEqual([LOOK_INSPECT_LINES[0], LOOK_INSPECT_LINES[2]]);
    expect(lookInspectLines('papercut').join('\n')).not.toContain('Compare each face with the clothes');
    expect(lookInspectLines('felt')).toEqual(LOOK_INSPECT_LINES);
  });
  it('v0.74.0: えのぐ は、線を描かない・太い筆のあと', () => {
    expect(LOOK_PROMPTS.watercolor).toMatch(/NO outlines at all/);
    expect(LOOK_PROMPTS.watercolor).toMatch(/broad brush strokes/);
  });
  it('v0.75.1: ドットえ・フェルト は、細かくしない（粗く・大づかみに）と言う。顔も同じ', () => {
    expect(LOOK_PROMPTS.pixel).toMatch(/very low-resolution/);
    expect(LOOK_PROMPTS.pixel).toMatch(/big square blocks/);
    expect(LOOK_PROMPTS.pixel).toMatch(/no small pixels/);
    expect(FACE_MATERIALS.pixel).toMatch(/big square blocks/);
    expect(LOOK_PROMPTS.felt).toMatch(/only a few large pieces/);
    expect(LOOK_PROMPTS.felt).toMatch(/big chunky blanket stitches/);
    expect(LOOK_PROMPTS.felt).toMatch(/no fine embroidery/);
    expect(FACE_MATERIALS.felt).toMatch(/thick yarn stitches/);
    // 「made by a child」は、内容の決まりで断られた（v0.75.1 の試し）
    for (const text of [...Object.values(LOOK_PROMPTS), ...Object.values(FACE_MATERIALS)]) expect(text).not.toMatch(/\bchild/i);
  });
});
