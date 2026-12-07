import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE_ID, STYLE_PRESETS, findStyle, stylesFor } from '../studio/stylePresets';

describe('絵柄の選択肢', () => {
  it('「マンガ」がアニメのすぐ後ろにある', () => {
    expect(STYLE_PRESETS.map((s) => s.id).slice(0, 2)).toEqual(['anime', 'manga']);
    expect(findStyle('manga').label).toBe('マンガ');
  });
  it('マンガの指示は、線とトーンと「色つき」を言う', () => {
    const p = findStyle('manga').prompt;
    expect(p).toMatch(/manga/i);
    expect(p).toMatch(/screentone/i);
    expect(p).toMatch(/full colou?r/i);
  });
  it('ID は重ならない。知らない ID・空は既定（アニメ）に戻る', () => {
    expect(new Set(STYLE_PRESETS.map((s) => s.id)).size).toBe(STYLE_PRESETS.length);
    expect(findStyle('no-such-style').id).toBe(DEFAULT_STYLE_ID);
    expect(findStyle(null).id).toBe('anime');
  });
  it('v0.64.0: クレヨン・フェルト・きりえ・ねんど・ドットえ が増えた（サーバーの版 16 から）。前からの 6 つは、版を問わない', () => {
    expect(STYLE_PRESETS.map((s) => `${s.id}:${s.label}:${s.minApi ?? 0}`)).toEqual(['anime:アニメ:0', 'manga:マンガ:0', 'real:リアル:0', 'pastel:ゆめかわパステル:0', 'picturebook:えのぐ:0', 'pop:ポップ:0', 'crayon:クレヨン:16', 'felt:フェルト:16', 'clay:ねんど:16', 'pixel:ドットえ:16', 'origami:おりがみ:22']);
    expect(stylesFor(15).map((s) => s.id)).toEqual(['anime', 'manga', 'real', 'pastel', 'picturebook', 'pop']);
    expect(stylesFor(16)).toHaveLength(10);
  });
  it('v0.73.0: おりがみ（折り紙の貼り絵）が増えた（サーバーの版 22 から）。折る・貼る・折り目を言う', () => {
    expect(stylesFor(21).map((s) => s.id)).not.toContain('origami');
    expect(stylesFor(22).at(-1)).toMatchObject({ id: 'origami', label: 'おりがみ' });
    const p = findStyle('origami').prompt;
    expect(p).toMatch(/origami/i);
    expect(p).toMatch(/collage/i);
    expect(p).toMatch(/fold/i);
    expect(p).toMatch(/pasted/i);
  });
  it('v0.74.0: 「絵本・水彩」は「えのぐ」（絵の具と筆で塗った絵）。きりえ は無くして、おりがみ に読み替える', () => {
    expect(findStyle('picturebook').label).toBe('えのぐ');
    expect(findStyle('picturebook').prompt).toMatch(/poster paint/);
    expect(findStyle('picturebook').prompt).toMatch(/broad brush strokes/);
    expect(findStyle('picturebook').prompt).toMatch(/NO outlines at all/);
    expect(STYLE_PRESETS.map((s) => s.id)).not.toContain('papercut');
    expect(findStyle('papercut').id).toBe('origami');
    expect(findStyle('toString').id).toBe('anime');
  });
  it('v0.73.0: フェルト・ドットえ は、細かくしない（粗く・大づかみに）と言う', () => {
    expect(findStyle('felt').prompt).toMatch(/only a few large pieces/);
    expect(findStyle('felt').prompt).toMatch(/big chunky blanket stitches/);
    expect(findStyle('felt').prompt).toMatch(/no fine embroidery/);
    expect(findStyle('felt').prompt).not.toMatch(/\bchild/i); // 写真では、この言葉で断られた（v0.74.1）
    expect(findStyle('pixel').prompt).toMatch(/Very low-resolution/);
    expect(findStyle('pixel').prompt).toMatch(/big square block/);
    expect(findStyle('pixel').prompt).toMatch(/No small pixels/);
  });
});
