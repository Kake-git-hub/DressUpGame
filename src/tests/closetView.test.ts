/**
 * クローゼットの並び（どのドール・どのカテゴリ・どの順番で出すか）のテスト
 */
import { describe, expect, it } from 'vitest';
import { closetDolls, closetGroups, reordered, moveTargets, OTHER_LABEL, UNUSABLE_DOLL_NAME } from '../closet/closetView';
import { BACKGROUND_CATEGORY } from '../cloud/backend';
import type { MyItem } from '../cloud/backend';
import type { ManifestCategory } from '../content/manifest';
import type { DollData } from '../types';

const doll = (id: string, name: string): DollData => ({ id, name, bodyImageUrl: `${id}.webp`, canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1, h: 1 } }) as DollData;
const category = (id: string, menuOrder: number): ManifestCategory => ({ id, label: `${id}のなまえ`, layer: 1, menuOrder, overlap: false, movable: false });
const item = (id: string, dollId: string, categoryId: string, order = 1): MyItem => ({
  id,
  dollId,
  item: { id, name: id, category: categoryId, image: { file: 'image', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 1, h: 1 } }, thumb: 'thumb' },
  files: {},
  createdAt: order,
  hue: 0,
  order,
  updatedAt: order,
  notes: [],
});
const dolls = [doll('girl', 'おんなのこ'), doll('boy', 'おとこのこ'), doll('baby', 'あかちゃん')];

describe('closetDolls', () => {
  it('自分の服のあるドールだけ。いまのドールが先頭、そのあとは素材の順', () => {
    const items = [item('a', 'girl', 't'), item('b', 'baby', 't'), item('c', 'boy', 't')];
    expect(closetDolls(items, dolls, 'baby')).toEqual([
      { id: 'baby', name: 'あかちゃん', usable: true },
      { id: 'girl', name: 'おんなのこ', usable: true },
      { id: 'boy', name: 'おとこのこ', usable: true },
    ]);
    // いまのドールに服が無ければ、出さない
    expect(closetDolls([item('a', 'girl', 't')], dolls, 'boy').map((d) => d.id)).toEqual(['girl']);
  });
  it('ゲームに出ていないドールの服は、最後に「いまは つかえない ドール」として出る（usable: false）', () => {
    const items = [item('a', 'zz-gone', 't'), item('b', 'girl', 't'), item('c', 'aa-gone', 't'), item('d', 'aa-gone', 't')];
    expect(closetDolls(items, dolls, 'girl')).toEqual([
      { id: 'girl', name: 'おんなのこ', usable: true },
      { id: 'aa-gone', name: UNUSABLE_DOLL_NAME, usable: false },
      { id: 'zz-gone', name: UNUSABLE_DOLL_NAME, usable: false },
    ]);
    expect(UNUSABLE_DOLL_NAME).toBe('いまは つかえない ドール');
  });
  it('服が無ければ、空', () => {
    expect(closetDolls([], dolls, 'girl')).toEqual([]);
  });
});

describe('closetGroups', () => {
  const categories = [category('dress', 2), category('top', 1)];
  it('カテゴリは、メニューの順。組の中は、order の大きい順。ほかのドールの服は入らない', () => {
    const items = [item('d1', 'girl', 'dress', 5), item('t-old', 'girl', 'top', 1), item('t-new', 'girl', 'top', 9), item('x', 'boy', 'top', 99)];
    const groups = closetGroups(items, 'girl', categories);
    expect(groups.map((g) => [g.categoryId, g.label, g.items.map((i) => i.id)])).toEqual([
      ['top', 'topのなまえ', ['t-new', 't-old']],
      ['dress', 'dressのなまえ', ['d1']],
    ]);
  });
  it('素材に無いカテゴリの服は、最後に「そのほか」にまとめる', () => {
    const items = [item('a', 'girl', 'gone-1', 1), item('b', 'girl', 'top', 1), item('c', 'girl', 'gone-2', 2)];
    const groups = closetGroups(items, 'girl', categories);
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['topのなまえ', ['b']],
      [OTHER_LABEL, ['c', 'a']],
    ]);
    expect(OTHER_LABEL).toBe('そのほか');
  });
  it('カテゴリの一覧が無い（使えないドール）ときは、全部「そのほか」', () => {
    expect(closetGroups([item('a', 'gone', 'top')], 'gone', []).map((g) => g.label)).toEqual([OTHER_LABEL]);
  });
});

describe('reordered（ドラッグでならびかえ）', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('はなした服の前・後ろへ入る', () => {
    expect(reordered(ids, 'a', 'c', false)).toEqual(['b', 'a', 'c', 'd']);
    expect(reordered(ids, 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd']);
    expect(reordered(ids, 'd', 'a', false)).toEqual(['d', 'a', 'b', 'c']);
    expect(reordered(ids, 'c', 'a', true)).toEqual(['a', 'c', 'b', 'd']);
  });
  it('並びが変わらない・自分の上・組に無い服は、null', () => {
    expect(reordered(ids, 'b', 'b', true)).toBeNull();
    expect(reordered(ids, 'b', 'c', false)).toBeNull();
    expect(reordered(ids, 'b', 'a', true)).toBeNull();
    expect(reordered(ids, 'zzz', 'a', true)).toBeNull();
    expect(reordered(ids, 'a', 'zzz', true)).toBeNull();
  });
});

describe('作りかけ（v0.58.0）', () => {
  it('作っている途中のドールは、服が 1 点も無くてもタブに出る。カテゴリ・背景の組も、空のまま出る（できたら入る所）', () => {
    expect(closetDolls([], dolls, 'girl', ['boy']).map((d) => d.id)).toEqual(['boy']);
    const categories = [category('dress', 2), category('top', 1), category('hat', 3)];
    const groups = closetGroups([item('d1', 'girl', 'dress')], 'girl', categories, ['top', BACKGROUND_CATEGORY]);
    expect(groups.map((g) => [g.categoryId, g.items.length])).toEqual([
      ['top', 0],
      ['dress', 1],
      [BACKGROUND_CATEGORY, 0],
    ]);
  });
});

describe('moveTargets（べつのドールへ移す先）', () => {
  const cats = { girl: [category('t', 1), category('hat', 2)], boy: [category('t', 1), category('hat', 2)], baby: [category('t', 1)] };
  it('ゲームに出ている、ほかのドールで、同じカテゴリを持つもの（素材の順）。いまのドールは出ない', () => {
    expect(moveTargets(item('a', 'girl', 't'), dolls, cats).map((d) => d.id)).toEqual(['boy', 'baby']);
    expect(moveTargets(item('a', 'girl', 'hat'), dolls, cats).map((d) => d.id)).toEqual(['boy']);
    // ゲームに出ていないドールの服も、出ているドールへ移せる
    expect(moveTargets(item('a', 'gone', 't'), dolls, cats).map((d) => d.id)).toEqual(['girl', 'boy', 'baby']);
    // カテゴリを知らないドール（素材に無い）へは、移せない
    expect(moveTargets(item('a', 'girl', 't'), dolls, { girl: cats.girl })).toEqual([]);
  });
  it('背景・写真・さがしものの絵は、移せない', () => {
    for (const id of [BACKGROUND_CATEGORY, '__pose', '__hunt']) expect(moveTargets(item('a', 'girl', id), dolls, { ...cats, boy: [...cats.boy, category(id, 9)] })).toEqual([]);
  });
});
