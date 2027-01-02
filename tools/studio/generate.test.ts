import { describe, expect, it } from 'vitest';
import type { ManifestDoll } from '../../src/content/manifest.ts';
import type { TextAi } from './ai.ts';
import { accessoryPrompt, categoryKind, categoryRules, facePrompt, hairPrompt, isAccessoryCategory, isLongHair, itemPrompt, planItems, planSet, swapPrompt, withComment } from './generate.ts';
import { STYLE_PRESETS, findStyle } from '../../src/studio/stylePresets.ts';
import { matchSkin } from './processFace.ts';

describe('categoryKind / categoryRules', () => {
  it('顔のカテゴリは髪を描かせない', () => {
    expect(categoryKind('かお')).toBe('face');
    expect(categoryKind('顔パーツ')).toBe('face');
    expect(categoryRules('かお').join('\n')).toMatch(/no hair/i);
  });
  it('髪型のカテゴリは顔を描かせない', () => {
    for (const label of ['ヘアスタイル', 'かみがた', '髪型', 'かみ', 'hair']) expect(categoryKind(label)).toBe('hair');
    expect(categoryRules('ヘアスタイル').join('\n')).toMatch(/facial features/i);
  });
  it('髪かざりや服は、どちらでもない', () => {
    for (const label of ['かみかざり', 'トップス', 'くつした', 'ぼうし']) {
      expect(categoryKind(label)).toBeNull();
      expect(categoryRules(label)).toEqual([]);
    }
  });
  it('くつ・ブーツは靴として扱う（閉じた靴に限る決まりは無い）。くつしたは靴ではない', () => {
    for (const label of ['くつ', '靴', 'ブーツ', 'shoes']) expect(categoryKind(label)).toBe('shoes');
    for (const label of ['くつした', 'ソックス', '靴下']) expect(categoryKind(label)).toBeNull();
    expect(categoryRules('くつ')).toEqual([]);
  });
});

describe('hairPrompt', () => {
  it('髪が肌に影を落とさないように指示する（影は髪と一緒に色変わりしてしまうため）', () => {
    const prompt = hairPrompt({ category: 'ヘア', name: 'ボブ', description: 'A black bob.', colors: [] }, 'ヘアスタイル', '', [0, 255, 0], null);
    expect(prompt).toMatch(/casts no shadow/);
    expect(prompt).toMatch(/face stays completely blank/);
  });
});

describe('itemPrompt', () => {
  // 本物の生成で、シルエットはまっすぐなのに、かぶと・パーカー・マントだけが「ななめ前から見た絵」になった（2026-12-02）
  it('シルエットに描く品目は、正面から・まっすぐ・中心を体の中心に合わせて描くように頼む（全身の図でも、上半身の図でも）', () => {
    const item = { category: 'ぼうし', name: 'かぶと', description: 'A black helmet.', colors: [] };
    for (const upper of [false, true]) {
      const prompt = itemPrompt(item, 'ぼうし', '', [0, 255, 0], [255, 0, 255], null, upper);
      expect(prompt).toMatch(/strict, flat front view/);
      expect(prompt).toMatch(/no three-quarter view/);
      expect(prompt).toMatch(/vertical centre line of the mannequin/);
    }
  });
});

describe('体の中心線（案内の線）', () => {
  // 言葉で頼むだけでは、トップス 8 点中 2〜3 点が、ななめ前向きのままだった。中心線を見せると、8 点とも合った（2026-12-04）
  it('中心線を描いたシルエットを渡すときは、線の意味と「服の中心をこの線に」を伝える', () => {
    const item = { category: 'トップス', name: 'シャツ', description: 'A white shirt.', colors: [] };
    for (const upper of [false, true]) {
      const prompt = itemPrompt(item, 'トップス', '', [0, 255, 0], [255, 0, 255], null, upper, true);
      expect(prompt).toMatch(/slightly darker vertical line runs down the middle of the mannequin/);
      expect(prompt).toMatch(/must run exactly along the mannequin's centre-front line/);
    }
    expect(itemPrompt(item, 'トップス', '', [0, 255, 0], [255, 0, 255], null, false)).not.toMatch(/centre-front line/);
  });
});

describe('アクセサリー', () => {
  it('アクセサリー・こものは、単体で描く品目。服・ぼうし・かみかざりは違う', () => {
    for (const label of ['アクセサリー', 'アクセ', 'こもの', 'accessories']) expect(isAccessoryCategory(label)).toBe(true);
    for (const label of ['トップス', 'ぼうし', 'かみかざり', 'くつ', 'かお']) expect(isAccessoryCategory(label)).toBe(false);
  });
  it('指示文は、ドールを描かせず、その物だけを真ん中に大きく・正面から描くように頼む（作者の指示、2026-12-04）', () => {
    const prompt = accessoryPrompt({ category: 'アクセサリー', name: 'はね', description: 'White angel wings.', colors: [] }, 'アクセサリー', '', [0, 255, 0], null);
    expect(prompt).toMatch(/on its own/);
    expect(prompt).toMatch(/No person, no doll, no mannequin/);
    expect(prompt).toMatch(/large and centred/);
    expect(prompt).toMatch(/worn on the back[^.]*still draw the whole object on its own/);
    expect(prompt).not.toMatch(/silhouette/);
  });
});

describe('アクセサリーの企画（v0.96.8）', () => {
  it('身につける物に寄せず、テーマの物そのものを作るように頼む（1 点でも、セットでも）。アクセサリーの無い頼みは、変わらない', async () => {
    const doll = { id: 'd', name: 'おんなのこ', categories: [{ id: 'アクセサリー', label: 'アクセサリー' }, { id: 'ドレス', label: 'ドレス' }] } as unknown as ManifestDoll;
    const seen: { system: string; prompt: string }[] = [];
    const text: TextAi = { json: async <T>(input: { system: string; prompt: string }) => { seen.push(input); return { name: 'せっと', items: [{ category: 'アクセサリー', name: 'どーなつ', description: 'A doughnut.', colors: [] }, { category: 'ドレス', name: 'どれす', description: 'A dress.', colors: [] }] } as T; } };
    await planItems(text, doll, { theme: 'ドーナツ', count: 1, categories: ['アクセサリー'], style: '' });
    await planSet(text, doll, { theme: 'ドーナツ', categories: ['アクセサリー', 'ドレス'], style: '' });
    for (const { system, prompt } of seen) {
      expect(prompt).toMatch(/- アクセサリー \(one single object drawn on its own/);
      expect(prompt).toMatch(/does NOT have to be something that is worn or carried/);
      expect(prompt).toMatch(/the item is that thing itself[^.]*never a bag/);
      expect(prompt).toMatch(/For an accessory category, that body-part condition does not apply/);
      expect(system).toMatch(/does not have to be wearable/);
    }
    seen.length = 0;
    await planItems(text, doll, { theme: 'ドーナツ', count: 1, categories: ['ドレス'], style: '' });
    expect(seen[0].system).not.toMatch(/accessory category/);
    expect(seen[0].prompt).not.toMatch(/accessory category/);
  });
});

describe('ソックスの丈', () => {
  it('企画への頼みで、ソックスには「丈を説明に書く・ハイソックスに決めつけない」と伝える（1 点でも、セットでも）', async () => {
    const doll = { id: 'd', name: 'おんなのこ', categories: [{ id: 'ソックス', label: 'ソックス' }, { id: 'ドレス', label: 'ドレス' }] } as unknown as ManifestDoll;
    const prompts: string[] = [];
    const text: TextAi = { json: async <T>(input: { prompt: string }) => { prompts.push(input.prompt); return { name: 'せっと', items: [{ category: 'ソックス', name: 'そっくす', description: 'Ankle socks.', colors: [] }, { category: 'ドレス', name: 'どれす', description: 'A dress.', colors: [] }] } as T; } };
    await planItems(text, doll, { theme: 'うみ', count: 1, categories: ['ソックス'], style: '' });
    await planSet(text, doll, { theme: 'うみ', categories: ['ソックス', 'ドレス'], style: '' });
    for (const prompt of prompts) {
      expect(prompt).toMatch(/- ソックス \(always state the length of the socks/);
      expect(prompt).toMatch(/do not default to knee-high/);
      expect(prompt).not.toMatch(/- ドレス \(always state the length/);
    }
  });
});

describe('ロングヘア', () => {
  it('説明に "knee-length" などがあれば、ひざまでのロングヘア', () => {
    expect(isLongHair('Knee-length wavy pink hair with a ribbon.')).toBe(true);
    expect(isLongHair('Very long straight hair that reaches the knees.')).toBe(true);
    expect(isLongHair('Long hair down to the knees.')).toBe(true);
    expect(isLongHair('A black bob.')).toBe(false);
    expect(isLongHair('Waist-length twin tails.')).toBe(false);
  });
  it('ロングヘアの指示文は、ひざの下までの図だと伝え、ひざで終わるように頼む。ふつうの髪は腰まで', () => {
    const long = hairPrompt({ category: 'ヘア', name: 'ながいかみ', description: 'Knee-length silver hair.', colors: [] }, 'ヘアスタイル', '', [0, 255, 0], null);
    expect(long).toMatch(/down to just below the knees/);
    expect(long).toMatch(/end at the knees/);
    const short = hairPrompt({ category: 'ヘア', name: 'ボブ', description: 'A black bob.', colors: [] }, 'ヘアスタイル', '', [0, 255, 0], null);
    expect(short).toMatch(/head to hips/);
    expect(short).not.toMatch(/knees/);
  });
});

describe('企画に足す行（extra）', () => {
  const doll = { id: 'd', name: 'おんなのこ', categories: [{ id: 'ドレス', label: 'ドレス' }, { id: 'くつ', label: 'くつ' }] } as unknown as ManifestDoll;
  const capture = () => {
    const prompts: string[] = [];
    const text: TextAi = { json: async <T>(input: { prompt: string }) => { prompts.push(input.prompt); return { name: 'せっと', items: [{ category: 'ドレス', name: 'どれす', description: 'A dress.', colors: ['#ff0000'] }, { category: 'くつ', name: 'くつ', description: 'Shoes.', colors: ['#0000ff'] }] } as T; } };
    return { text, prompts };
  };
  it('英語の画面からの頼みは、英語の名前（20 文字まで。サーバーが 20 文字で切る）。付けなければ、日本語の名前', async () => {
    const { text, prompts } = capture();
    const common = { theme: 'Sea', style: 'anime' };
    await planItems(text, doll, { ...common, count: 1, categories: ['ドレス'], english: true });
    await planSet(text, doll, { ...common, categories: ['ドレス', 'くつ'], english: true });
    for (const prompt of prompts) {
      expect(prompt).toContain('friendly English name');
      expect(prompt).toContain('20 characters');
      expect(prompt).not.toMatch(/name: .*Japanese/);
    }
    await planItems(text, doll, { ...common, count: 1, categories: ['ドレス'] });
    expect(prompts.at(-1)).toContain('- name: a short, friendly Japanese name in hiragana/katakana only (no kanji), at most 12 characters, unique within this plan.');
  });
  it('planItems: extra が無ければ、頼みの文は変わらない。あれば、最後に足す', async () => {
    const { text, prompts } = capture();
    await planItems(text, doll, { theme: 'はる', count: 1, categories: ['ドレス'], style: 'anime' });
    await planItems(text, doll, { theme: 'はる', count: 1, categories: ['ドレス'], style: 'anime', extra: [] });
    await planItems(text, doll, { theme: 'はる', count: 1, categories: ['ドレス'], style: 'anime', extra: ['Design hints:', '- pattern: polka dots'] });
    expect(prompts[1]).toBe(prompts[0]);
    expect(prompts[2]).toBe(`${prompts[0]}\n\nDesign hints:\n- pattern: polka dots`);
  });
  it('planSet も同じ', async () => {
    const { text, prompts } = capture();
    await planSet(text, doll, { theme: 'はる', categories: ['ドレス', 'くつ'], style: 'anime' });
    await planSet(text, doll, { theme: 'はる', categories: ['ドレス', 'くつ'], style: 'anime', extra: ['X'] });
    expect(prompts[1]).toBe(`${prompts[0]}\n\nX`);
  });
});

describe('テーマが名指しした物を作る（顔に 仮面、など）', () => {
  const doll = { id: 'd', name: 'おんなのこ', categories: [{ id: 'かお', label: 'かお' }, { id: 'ぼうし', label: 'ぼうし' }] } as unknown as ManifestDoll;
  const capture = () => {
    const prompts: string[] = [];
    const text: TextAi = { json: async <T>(input: { prompt: string }) => { prompts.push(input.prompt); return { name: 'せっと', items: [{ category: 'かお', name: 'かめん', description: 'A white mask.', colors: ['#ffffff'] }, { category: 'ぼうし', name: 'ぼうし', description: 'A hat.', colors: ['#0000ff'] }] } as T; } };
    return { text, prompts };
  };
  it('企画: テーマが決める（いつもの物に置きかえない）。顔のカテゴリは、仮面・フェイスペイント・めがね も作れる（髪は、いままでどおり描かない）', async () => {
    const { text, prompts } = capture();
    await planItems(text, doll, { theme: 'かめん', count: 1, categories: ['かお'], style: 'anime' });
    await planSet(text, doll, { theme: 'かめん', categories: ['かお', 'ぼうし'], style: 'anime' });
    for (const p of prompts) {
      expect(p).toContain('The theme decides what the item is');
      expect(p).toContain('Do not replace it with a more ordinary item');
      expect(p).toMatch(/- かお \(normally the face only:.*a mask, face paint, glasses or an eye patch.*Never any hair\.\)/);
    }
    expect(prompts[0]).toContain('It must fit inside the outline of the head');
  });
  it('顔の頼みの文: 説明が頼んだ物（仮面 など）は、頭の輪郭の中に描く。頼んでいない物・髪は、描かない', () => {
    const p = facePrompt({ category: 'かお', name: 'かめん', description: 'A white half mask over the eyes.', colors: [] }, 'かお', '', null);
    expect(p).toContain('Paint this onto the head: A white half mask over the eyes.');
    expect(p).toContain('If the description asks for something worn on the face (a mask, face paint, glasses, an eye patch and so on), draw it exactly as described');
    expect(p).toContain('inside the outline of the head');
    expect(p).toContain('Apart from what the description asks for, do not add hair');
  });
  it('肌の色合わせ: 顔を広くおおう仮面の色を、肌とまちがえない（残った肌だけで比べる。肌が残っていなければ、何もしない）', () => {
    const n = 400;
    const skin = [240, 200, 180];
    const doll = new Uint8ClampedArray(n * 4);
    const made = new Uint8ClampedArray(n * 4);
    const mask = new Uint8Array(n).fill(255);
    for (let p = 0; p < n; p++) {
      doll.set([...skin, 255], p * 4);
      // 7 割は白い仮面、3 割は、AI が少し濃く塗り直した肌
      made.set(p < n * 0.7 ? [255, 255, 255, 255] : [220, 180, 160, 255], p * 4);
    }
    matchSkin(made, doll, mask);
    expect([...made.slice((n - 1) * 4, (n - 1) * 4 + 3)]).toEqual(skin); // 肌は、ドールに合う
    expect(made[1]).toBeGreaterThan(250); // 仮面は、肌色に寄らない（緑・青が落ちない）
    const all = new Uint8ClampedArray(n * 4).fill(255);
    matchSkin(all, doll, mask);
    expect([...all.slice(0, 3)]).toEqual([255, 255, 255]);
  });
});

// v0.64.0: アイテムの絵柄。髪・くつ・てぶくろは、アニメ（と 絵柄なし）のときだけ「ドールと同じ画風で」。ほかは、えらんだ絵柄で描く
describe('髪・くつ・てぶくろの絵柄（v0.64.0）', () => {
  const item = { category: 'x', name: 'x', description: 'A thing.', colors: [] };
  const anime = findStyle('anime').prompt;
  const DOLL_HAIR = '- Draw the hair in the same art style and with the same thin dark outlines as the doll.';
  const DOLL_SWAP = '- Draw the item in the same art style and with the same thin outlines as the doll.';
  it('アニメ・絵柄なしは、いままでの文（ドールと同じ画風で）', () => {
    for (const style of ['', anime]) {
      expect(hairPrompt(item, 'ヘアスタイル', style, [0, 255, 0], null)).toContain(DOLL_HAIR);
      for (const kind of ['feet', 'hands'] as const) expect(swapPrompt(item, 'くつ', style, [0, 255, 0], kind, null)).toContain(DOLL_SWAP);
      expect(hairPrompt(item, 'ヘアスタイル', style, [0, 255, 0], null)).not.toContain('does NOT have to match');
    }
  });
  it('ほかの絵柄は、えらんだ絵柄で描く（ドールに合わせない）。髪には、描き方の行も', () => {
    for (const preset of STYLE_PRESETS.filter((s) => s.id !== 'anime')) {
      const hair = hairPrompt(item, 'ヘアスタイル', preset.prompt, [0, 255, 0], null);
      expect(hair).not.toContain(DOLL_HAIR);
      expect(hair).toContain('It does NOT have to match the art style or the outlines of the doll');
      expect(hair).toContain('IMPORTANT, the technique');
      expect(hair).toContain('Keep the doll exactly as it is'); // 体は、動かさない
      for (const kind of ['feet', 'hands'] as const) {
        const swap = swapPrompt(item, 'くつ', preset.prompt, [0, 255, 0], kind, null);
        expect(swap).not.toContain(DOLL_SWAP);
        expect(swap).toContain('It does NOT have to match the art style or the outlines of the doll');
      }
    }
  });
  it('顔は、絵柄で変えない（作者: ドールの顔を なるべく そのまま）', () => {
    const face = facePrompt(item, 'かお', findStyle('felt').prompt, null);
    expect(face).not.toContain('does NOT have to match');
    expect(face).not.toContain('Eye design');
  });
});

describe('withComment（作り直すときの、作者のコメント）', () => {
  it('説明文のあとに、直してほしいことを足す', () => {
    const out = withComment('A red shirt.', ' そでを みじかく ');
    expect(out).toMatch(/^A red shirt\.\n/);
    expect(out).toMatch(/overrides the description above/);
    expect(out).toMatch(/そでを みじかく$/);
  });
  it('コメントが空なら、説明文のまま', () => {
    expect(withComment('A red shirt.', '  ')).toBe('A red shirt.');
    expect(withComment('A red shirt.', undefined)).toBe('A red shirt.');
  });
  it('もう一度作り直すときは、前のコメントを残して、新しいコメントを足す（同じ見出しは 1 つ）', () => {
    const out = withComment(withComment('A red shirt.', 'そでを みじかく'), 'えりを つけて');
    expect(out.match(/overrides the description above/g)).toHaveLength(1);
    expect(out).toMatch(/- そでを みじかく\n- えりを つけて$/);
  });
  it('長くても 1000 字に収め、コメントは落とさない', () => {
    const out = withComment('x'.repeat(1000), 'そでを みじかく');
    expect(out.length).toBeLessThanOrEqual(1000);
    expect(out).toMatch(/そでを みじかく$/);
  });
});
