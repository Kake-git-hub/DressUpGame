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
    expect(STYLE_PRESETS.map((s) => `${s.id}:${s.label}:${s.minApi ?? 0}`)).toEqual(['anime:アニメ:0', 'manga:マンガ:0', 'real:リアル:0', 'pastel:ゆめかわパステル:0', 'picturebook:絵本・水彩:0', 'pop:ポップ:0', 'crayon:クレヨン:16', 'felt:フェルト:16', 'papercut:きりえ:16', 'clay:ねんど:16', 'pixel:ドットえ:16']);
    expect(stylesFor(15).map((s) => s.id)).toEqual(['anime', 'manga', 'real', 'pastel', 'picturebook', 'pop']);
    expect(stylesFor(16)).toHaveLength(11);
  });
});
