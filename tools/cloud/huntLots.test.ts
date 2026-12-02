// さがしものの絵のくじ（絵柄・見え方・場面のひねり・色合い・まぎれこむ物・おまかせのテーマ）
import { describe, expect, it } from 'vitest';
import { drawHuntLots, HUNT_EXTRAS, HUNT_PALETTES, HUNT_STYLES, HUNT_THEMES, HUNT_TWISTS, HUNT_VIEWS, huntLotLines, pickHuntTheme } from './huntLots.ts';

const ids = (table: { id: string }[]) => table.map((row) => row.id);

describe('くじの表', () => {
  it('数は、絵柄 10・見え方 4・ひねり 12・色合い 5・まぎれこむ物 60・テーマ 40', () => {
    expect([HUNT_STYLES.length, HUNT_VIEWS.length, HUNT_TWISTS.length, HUNT_PALETTES.length, HUNT_EXTRAS.length, HUNT_THEMES.length]).toEqual([10, 4, 12, 5, 60, 40]);
  });
  it('id は、表の中で重ならない', () => {
    for (const table of [HUNT_STYLES, HUNT_VIEWS, HUNT_TWISTS, HUNT_PALETTES, HUNT_EXTRAS]) expect(new Set(ids(table)).size).toBe(table.length);
    expect(new Set(HUNT_THEMES).size).toBe(HUNT_THEMES.length);
  });
});

describe('drawHuntLots', () => {
  it('乱数が 0 なら、どの表も先頭。まぎれこむ物は、重ならない 4 つ', () => {
    const lots = drawHuntLots(() => 0);
    expect([lots.style, lots.view, lots.twist, lots.palette]).toEqual([HUNT_STYLES[0].id, HUNT_VIEWS[0].id, HUNT_TWISTS[0].id, HUNT_PALETTES[0].id]);
    expect(lots.extras).toHaveLength(4);
    expect(new Set(lots.extras).size).toBe(4);
  });
  it('最近の絵柄は、引かない', () => {
    expect(drawHuntLots(() => 0, [HUNT_STYLES[0].id]).style).toBe(HUNT_STYLES[1].id);
    expect(drawHuntLots(() => 0, [HUNT_STYLES[0].id, HUNT_STYLES[1].id, HUNT_STYLES[2].id]).style).toBe(HUNT_STYLES[3].id);
  });
  it('全部の絵柄が最近でも、どれかを引く', () => {
    expect(ids(HUNT_STYLES)).toContain(drawHuntLots(() => 0.5, ids(HUNT_STYLES)).style);
  });
  it('乱数が 0.5・0.999・1 でも、表の中から引く', () => {
    for (const r of [0.5, 0.999, 1]) {
      const lots = drawHuntLots(() => r);
      expect(ids(HUNT_STYLES)).toContain(lots.style);
      expect(ids(HUNT_VIEWS)).toContain(lots.view);
      expect(ids(HUNT_TWISTS)).toContain(lots.twist);
      expect(ids(HUNT_PALETTES)).toContain(lots.palette);
      expect(lots.extras).toHaveLength(4);
      expect(new Set(lots.extras).size).toBe(4);
      for (const extra of lots.extras) expect(ids(HUNT_EXTRAS)).toContain(extra);
    }
  });
  it('乱数が変わると、ちがう絵柄になる', () => {
    expect(drawHuntLots(() => 0.95).style).not.toBe(drawHuntLots(() => 0).style);
  });
});

describe('pickHuntTheme', () => {
  it('表の中から 1 つ', () => {
    expect(pickHuntTheme(() => 0)).toBe(HUNT_THEMES[0]);
    expect(HUNT_THEMES).toContain(pickHuntTheme(() => 0.999));
    expect(HUNT_THEMES).toContain(pickHuntTheme(() => 1));
  });
});

describe('huntLotLines', () => {
  it('絵柄・見え方・ひねり・色合い・まぎれこむ物の 5 行', () => {
    const lots = drawHuntLots(() => 0);
    const lines = huntLotLines(lots);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain(HUNT_STYLES[0].prompt);
    expect(lines[4]).toContain(HUNT_EXTRAS.find((e) => e.id === lots.extras[0])!.prompt);
  });
  it('知らない id の行は、出さない（落ちない）', () => {
    expect(huntLotLines({ style: 'nope', view: 'nope', twist: 'nope', palette: 'nope', extras: ['nope'] })).toEqual([]);
    expect(huntLotLines({ style: HUNT_STYLES[2].id, view: 'toString', twist: '__proto__', palette: 'nope', extras: [] })).toHaveLength(1);
  });
});
