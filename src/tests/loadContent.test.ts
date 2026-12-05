/**
 * 配信された一覧ファイルを、アプリの型に変換するテスト
 */
import { describe, it, expect, vi } from 'vitest';
import { loadContent, loadContentSource, resolveContentUrl, DEFAULT_CONTENT_URL, backItemId, BACK_HAIR_TYPE } from '../content/loadContent';
import type { Manifest } from '../content/manifest';

const BASE = 'https://example.test/content/';

const manifest: Manifest = {
  version: 1,
  dolls: [
    {
      id: 'アニメ',
      name: 'アニメ',
      image: { file: 'files/doll.webp', canvasW: 1024, canvasH: 1024, box: { x: 300, y: 50, w: 400, h: 900 } },
      categories: [
        { id: 'トップス', label: 'トップス', layer: 4, menuOrder: 5, overlap: false, movable: false },
        { id: 'かざり', label: 'かざり', layer: 11, menuOrder: 9, overlap: true, movable: true },
      ],
      items: [
        {
          id: 'アニメ/トップス/セーター',
          name: 'セーター',
          category: 'トップス',
          image: { file: 'files/a.webp', canvasW: 1024, canvasH: 1024, box: { x: 292, y: 240, w: 440, h: 280 } },
          thumb: 'files/at.webp',
        },
        {
          id: 'アニメ/トップス/チア',
          name: 'チア',
          category: 'トップス',
          image: { file: 'files/b.webp', canvasW: 495, canvasH: 1024, box: { x: 10, y: 20, w: 30, h: 40 } },
          thumb: 'files/bt.webp',
          layer: 5,
          overlap: true,
        },
        {
          id: 'アニメ/かざり/ほし',
          name: 'ほし',
          category: 'かざり',
          image: { file: 'files/c.webp', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 10, h: 10 } },
          thumb: 'files/ct.webp',
        },
      ],
      backgrounds: [{ id: 'アニメ/bg/1', name: '1', file: 'files/bg1.jpg', thumb: 'files/bg1t.jpg' }],
    },
  ],
  backgrounds: [{ id: 'bg/shared', name: 'shared', file: 'files/s.jpg', thumb: 'files/st.jpg' }],
};

const okFetch = (body: unknown) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

describe('loadContent', () => {
  it('一覧ファイルを base の manifest.json から取得する', async () => {
    const f = okFetch(manifest);
    await loadContent(BASE, f);
    expect(String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toBe(`${BASE}manifest.json`);
  });

  it('ドールを変換する（画像は絶対 URL、切り抜き情報つき）', async () => {
    const { dolls } = await loadContent(BASE, okFetch(manifest));
    expect(dolls).toHaveLength(1);
    expect(dolls[0]).toMatchObject({
      id: 'アニメ',
      name: 'アニメ',
      bodyImageUrl: `${BASE}files/doll.webp`,
      canvasW: 1024,
      canvasH: 1024,
      box: { x: 300, y: 50, w: 400, h: 900 },
    });
  });

  it('服を変換する（カテゴリの値を引き継ぐ）', async () => {
    const { clothing } = await loadContent(BASE, okFetch(manifest));
    expect(clothing[0]).toMatchObject({
      id: 'アニメ/トップス/セーター',
      name: 'セーター',
      type: 'トップス',
      imageUrl: `${BASE}files/a.webp`,
      thumbnailUrl: `${BASE}files/at.webp`,
      dollId: 'アニメ',
      layerOrder: 4,
      baseZIndex: 4,
      categoryOrder: 5,
      allowOverlap: false,
      movable: false,
      canvasW: 1024,
      canvasH: 1024,
      box: { x: 292, y: 240, w: 440, h: 280 },
    });
  });

  // 一覧の最初の服に、項目を足した一覧
  const withItem = (extra: Record<string, unknown>): Manifest => {
    const m: Manifest = structuredClone(manifest);
    Object.assign(m.dolls[0].items[0], extra);
    return m;
  };

  it('ドールのすぐ上に描く分（under）を、服と同じキャンバスの位置で持つ', async () => {
    const under = { file: 'files/u.webp', canvasW: 1024, canvasH: 1024, box: { x: 440, y: 900, w: 120, h: 60 } };
    const { clothing } = await loadContent(BASE, okFetch(withItem({ under })));
    expect(clothing[0].under).toEqual({ url: `${BASE}files/u.webp`, canvasW: 1024, canvasH: 1024, box: under.box });
    const plain = await loadContent(BASE, okFetch(manifest));
    expect(plain.clothing[0].under).toBeUndefined();
  });

  it('うしろがみのサムネイル（backThumb）があれば、うしろがみの一覧の絵はそれ。無ければ絵そのもの', async () => {
    const back = { file: 'files/hb.webp', canvasW: 1024, canvasH: 1024, box: { x: 350, y: 30, w: 300, h: 600 } };
    const withThumb = await loadContent(BASE, okFetch(withItem({ back, backThumb: 'files/hbt.webp' })));
    expect(withThumb.clothing.find((c) => c.type === BACK_HAIR_TYPE)!.thumbnailUrl).toBe(`${BASE}files/hbt.webp`);
    const without = await loadContent(BASE, okFetch(withItem({ back })));
    expect(without.clothing.find((c) => c.type === BACK_HAIR_TYPE)!.thumbnailUrl).toBe(`${BASE}files/hb.webp`);
  });

  it('後ろに描く分（back）のある髪は、前髪と「うしろがみ」の 2 点に分ける', async () => {
    const withHair: Manifest = structuredClone(manifest);
    withHair.dolls[0].categories.push({ id: 'ヘア', label: 'ヘアスタイル', layer: 11, menuOrder: 11, overlap: false, movable: false });
    withHair.dolls[0].items.push({
      id: 'アニメ/ヘア/ロング',
      name: 'ロング',
      category: 'ヘア',
      image: { file: 'files/h.webp', canvasW: 1024, canvasH: 1024, box: { x: 400, y: 40, w: 200, h: 150 } },
      thumb: 'files/ht.webp',
      back: { file: 'files/hb.webp', canvasW: 1024, canvasH: 1024, box: { x: 350, y: 30, w: 300, h: 600 } },
    });
    const { clothing } = await loadContent(BASE, okFetch(withHair));
    const front = clothing.find((c) => c.id === 'アニメ/ヘア/ロング')!;
    const back = clothing.find((c) => c.id === backItemId('アニメ/ヘア/ロング'))!;
    // 前髪: もとのカテゴリのまま。対のうしろがみを指す
    expect(front).toMatchObject({ type: 'ヘアスタイル', imageUrl: `${BASE}files/h.webp`, layerOrder: 11, backItemId: back.id });
    // うしろがみ: ドールの後ろに描く別の 1 枚。対の前髪を指し、前髪の中心（キャンバスの中心から -12, -397）を軸にする
    expect(back).toMatchObject({
      frontItemId: front.id,
      pivot: { x: -12, y: -397 },
      name: 'ロング',
      type: BACK_HAIR_TYPE,
      imageUrl: `${BASE}files/hb.webp`,
      thumbnailUrl: `${BASE}files/hb.webp`,
      dollId: 'アニメ',
      allowOverlap: false,
      movable: false,
      canvasW: 1024,
      canvasH: 1024,
      box: { x: 350, y: 30, w: 300, h: 600 },
    });
    expect(back.layerOrder).toBeLessThan(0);
    expect(back.categoryOrder).toBeGreaterThan(11);
    expect(back.categoryOrder).toBeLessThan(12);
    expect(back.backItemId).toBeUndefined();
    expect(front.frontItemId).toBeUndefined();
    expect(front.pivot).toBeUndefined();
    expect(clothing).toHaveLength(5);
  });

  it('服が 1 点も無いドール（作りかけ）は、遊ぶ側に出さない。背景も出さない', async () => {
    const withEmpty: Manifest = structuredClone(manifest);
    withEmpty.dolls.push({
      id: 'おとこのこ',
      name: 'おとこのこ',
      image: { file: 'files/boy.webp', canvasW: 1024, canvasH: 1024, box: { x: 300, y: 50, w: 400, h: 900 } },
      categories: [{ id: 'トップス', label: 'トップス', layer: 4, menuOrder: 5, overlap: false, movable: false }],
      items: [],
      backgrounds: [{ id: 'おとこのこ/bg/1', name: '1', file: 'files/bg2.jpg', thumb: 'files/bg2t.jpg' }],
    });
    const content = await loadContent(BASE, okFetch(withEmpty));
    expect(content.dolls.map((d) => d.id)).toEqual(['アニメ']);
    expect(content.backgrounds.some((b) => b.dollId === 'おとこのこ')).toBe(false);
  });

  it('非表示にしたドールは、遊ぶ側に出さない（服も背景も出さない）', async () => {
    const m: Manifest = structuredClone(manifest);
    const other = structuredClone(m.dolls[0]);
    other.id = 'リアル';
    other.name = 'リアル';
    other.items = other.items.map((i) => ({ ...i, id: `リアル/${i.id}` }));
    other.backgrounds = [{ id: 'リアル/bg/1', name: '1', file: 'files/bg2.jpg', thumb: 'files/bg2t.jpg' }];
    other.hidden = true;
    m.dolls.push(other);
    const content = await loadContent(BASE, okFetch(m));
    expect(content.dolls.map((d) => d.id)).toEqual(['アニメ']);
    expect(content.clothing.some((c) => c.dollId === 'リアル')).toBe(false);
    expect(content.backgrounds.some((b) => b.dollId === 'リアル')).toBe(false);
  });

  it('「ゲームに出さない」にした服と背景（専用・共通）は、遊ぶ側に出さない', async () => {
    const m: Manifest = structuredClone(manifest);
    const hiddenItem = m.dolls[0].items[0].id;
    m.dolls[0].items[0].hidden = true;
    m.dolls[0].backgrounds[0].hidden = true;
    m.backgrounds[0].hidden = true;
    const content = await loadContent(BASE, okFetch(m));
    expect(content.clothing.some((c) => c.id === hiddenItem)).toBe(false);
    expect(content.clothing.length).toBeGreaterThan(0);
    expect(content.backgrounds).toEqual([]);
  });

  it('限定公開（onlyFor）の服と背景は、その利用者コードの人にだけ出す（ほかの人・コードが分からない端末には出さない）', async () => {
    const m: Manifest = structuredClone(manifest);
    const id = m.dolls[0].items[0].id;
    // スタジオは、限定公開に hidden も付ける（onlyFor を知らない前の版のアプリには、出さないため）
    m.dolls[0].items[0].hidden = true;
    m.dolls[0].items[0].onlyFor = ['ABCD2345'];
    m.backgrounds[0].hidden = true;
    m.backgrounds[0].onlyFor = ['ABCD2345', 'WXYZ6789'];
    const source = await loadContentSource(BASE, okFetch(m));
    expect(source.limited).toBe(true);
    const has = (viewer: string | null) => {
      const content = source.forViewer(viewer);
      return [content.clothing.some((c) => c.id === id), content.backgrounds.some((b) => b.id === m.backgrounds[0].id)];
    };
    expect(has(null)).toEqual([false, false]);
    expect(has('ZZZZ9999')).toEqual([false, false]);
    expect(has('ABCD2345')).toEqual([true, true]);
    expect(has(' abcd-2345 ')).toEqual([true, true]); // 書き方がちがっても、同じコード
    expect(has('WXYZ6789')).toEqual([false, true]);
    // loadContent の 3 つめで、相手を渡せる
    expect((await loadContent(BASE, okFetch(m), 'ABCD2345')).clothing.some((c) => c.id === id)).toBe(true);
    expect((await loadContent(BASE, okFetch(m))).clothing.some((c) => c.id === id)).toBe(false);
    // 限定公開が無い一覧
    expect((await loadContentSource(BASE, okFetch(manifest))).limited).toBe(false);
  });

  it('限定公開の服しか無いドールは、その利用者にだけ出す', async () => {
    const m: Manifest = structuredClone(manifest);
    const other = structuredClone(m.dolls[0]);
    other.id = 'リアル';
    other.name = 'リアル';
    other.items = other.items.map((i) => ({ ...i, id: `リアル/${i.id}`, hidden: true as const, onlyFor: ['ABCD2345'] }));
    m.dolls.push(other);
    const source = await loadContentSource(BASE, okFetch(m));
    expect(source.forViewer(null).dolls.map((d) => d.id)).toEqual(['アニメ']);
    expect(source.forViewer('ABCD2345').dolls.map((d) => d.id)).toEqual(['アニメ', 'リアル']);
  });

  it('服を全部「ゲームに出さない」にしたドールは、ほかに出せるドールがあれば出さない', async () => {
    const m: Manifest = structuredClone(manifest);
    const other = structuredClone(m.dolls[0]);
    other.id = 'リアル';
    other.name = 'リアル';
    other.items = other.items.map((i) => ({ ...i, id: `リアル/${i.id}`, hidden: true as const }));
    m.dolls.push(other);
    const content = await loadContent(BASE, okFetch(m));
    expect(content.dolls.map((d) => d.id)).toEqual(['アニメ']);
  });

  it('全部のドールを非表示にしたときは、服のあるドールを出す（何も出せなくならない）', async () => {
    const m: Manifest = structuredClone(manifest);
    m.dolls[0].hidden = true;
    const content = await loadContent(BASE, okFetch(m));
    expect(content.dolls.map((d) => d.id)).toEqual(['アニメ']);
  });

  it('どのドールにも服が無いときは、ドールをそのまま出す（始めたばかりの素材でも開ける）', async () => {
    const bare: Manifest = structuredClone(manifest);
    bare.dolls[0].items = [];
    const content = await loadContent(BASE, okFetch(bare));
    expect(content.dolls.map((d) => d.id)).toEqual(['アニメ']);
  });

  it('服ごとの layer / overlap の上書きを優先する', async () => {
    const { clothing } = await loadContent(BASE, okFetch(manifest));
    expect(clothing[1]).toMatchObject({ layerOrder: 5, allowOverlap: true, categoryOrder: 5, canvasW: 495 });
  });

  it('重ね着可・自由配置のカテゴリを引き継ぐ', async () => {
    const { clothing } = await loadContent(BASE, okFetch(manifest));
    expect(clothing[2]).toMatchObject({ type: 'かざり', allowOverlap: true, movable: true, layerOrder: 11 });
  });

  it('背景: ドール専用は dollId つき、共通は dollId なし', async () => {
    const { backgrounds } = await loadContent(BASE, okFetch(manifest));
    expect(backgrounds).toHaveLength(2);
    expect(backgrounds[0]).toMatchObject({ id: 'アニメ/bg/1', dollId: 'アニメ', imageUrl: `${BASE}files/bg1.jpg`, thumbnailUrl: `${BASE}files/bg1t.jpg` });
    expect(backgrounds[1].dollId).toBeUndefined();
  });

  it('HTTP 404 なら Error', async () => {
    const f = vi.fn(async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    await expect(loadContent(BASE, f)).rejects.toThrow();
  });

  it('通信できなければ Error', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(loadContent(BASE, f)).rejects.toThrow();
  });

  it('壊れた JSON なら Error', async () => {
    await expect(loadContent(BASE, okFetch('{broken'))).rejects.toThrow();
  });

  it('ドールが 1 体も無い一覧なら Error（空の画面にしない）', async () => {
    await expect(loadContent(BASE, okFetch({ version: 1, dolls: [], backgrounds: [] }))).rejects.toThrow();
  });

  it('応答が返ってこなければ、時間切れで Error', async () => {
    vi.useFakeTimers();
    const hang = vi.fn((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })
    ) as unknown as typeof fetch;
    const result = expect(loadContent(BASE, hang)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    vi.useRealTimers();
  });

  it('形の違う一覧なら Error', async () => {
    await expect(loadContent(BASE, okFetch({ version: 2 }))).rejects.toThrow();
  });
});

describe('resolveContentUrl', () => {
  const PAGE = 'https://kake-git-hub.github.io/DressUpGame/';
  it('指定が無ければ既定の配信 URL', () => {
    expect(resolveContentUrl('', PAGE)).toBe(DEFAULT_CONTENT_URL);
  });
  it('相対パスはページと同じ場所からの相対として使う', () => {
    expect(resolveContentUrl('?content=e2e-content/', PAGE)).toBe(`${PAGE}e2e-content/`);
  });
  it('末尾のスラッシュが無ければ補う', () => {
    expect(resolveContentUrl('?content=e2e-content', PAGE)).toBe(`${PAGE}e2e-content/`);
  });
  it.each(['http://evil.test/', 'https://evil.test/', '//evil.test/', 'javascript:alert(1)', '/\\evil.test/'])(
    '外部を指す値 %s は無視して既定を使う',
    (value) => {
      expect(resolveContentUrl(`?content=${encodeURIComponent(value)}`, PAGE)).toBe(DEFAULT_CONTENT_URL);
    }
  );
  it('ページの外へ出る相対パス（../）も同じオリジンなら使える', () => {
    expect(resolveContentUrl('?content=../other/', PAGE)).toBe('https://kake-git-hub.github.io/other/');
  });

  it('ドールに、メニューでの「セット」の位置（setsOrder）が付く。無ければ付かない', async () => {
    const m: Manifest = structuredClone(manifest);
    m.dolls[0].setsOrder = 3;
    const { dolls } = await loadContent(BASE, okFetch(m));
    expect(dolls[0].setsOrder).toBe(3);
    const plain = await loadContent(BASE, okFetch(manifest));
    expect(plain.dolls[0]).not.toHaveProperty('setsOrder');
  });

  it('セットの印（set）のある服には、セットの ID と名前が付く。うしろがみの分には付かない', async () => {
    const m: Manifest = structuredClone(manifest);
    m.dolls[0].sets = [{ id: 'アニメ/セット/うみ', name: 'うみ' }];
    m.dolls[0].categories.push({ id: 'ヘア', label: 'ヘアスタイル', layer: 11, menuOrder: 11, overlap: false, movable: false });
    m.dolls[0].items[0].set = 'アニメ/セット/うみ';
    m.dolls[0].items.push({
      id: 'アニメ/ヘア/ロング',
      name: 'ロング',
      category: 'ヘア',
      image: { file: 'files/h.webp', canvasW: 1024, canvasH: 1024, box: { x: 400, y: 40, w: 200, h: 150 } },
      thumb: 'files/ht.webp',
      back: { file: 'files/hb.webp', canvasW: 1024, canvasH: 1024, box: { x: 350, y: 30, w: 300, h: 600 } },
      set: 'アニメ/セット/うみ',
    });
    const { clothing } = await loadContent(BASE, okFetch(m));
    const inSet = clothing.filter((c) => c.sets?.some((x) => x.id === 'アニメ/セット/うみ'));
    expect(inSet.map((c) => c.id)).toEqual([m.dolls[0].items[0].id, 'アニメ/ヘア/ロング']);
    expect(inSet.every((c) => c.sets?.[0].name === 'うみ')).toBe(true);
    expect(clothing.find((c) => c.type === BACK_HAIR_TYPE)).not.toHaveProperty('sets');
    // 印の無い服には付かない
    expect(clothing.filter((c) => !c.sets).length).toBe(clothing.length - 2);
  });

  it('セットの服には、セットの並び（sets の中の番号）が付く', async () => {
    const m: Manifest = structuredClone(manifest);
    m.dolls[0].sets = [{ id: 'アニメ/セット/やま', name: 'やま' }, { id: 'アニメ/セット/うみ', name: 'うみ' }];
    m.dolls[0].items[0].set = 'アニメ/セット/うみ';
    const { clothing } = await loadContent(BASE, okFetch(m));
    expect(clothing.find((c) => c.id === m.dolls[0].items[0].id)!.sets).toEqual([{ id: 'アニメ/セット/うみ', name: 'うみ', order: 1 }]);
  });

  it('セットごとの重ね順（layers）は、そのセットの印にだけ付く', async () => {
    const m: Manifest = structuredClone(manifest);
    const id = m.dolls[0].items[0].id;
    m.dolls[0].sets = [{ id: 'アニメ/セット/やま', name: 'やま' }, { id: 'アニメ/セット/うみ', name: 'うみ', layers: { [id]: 30 } }];
    m.dolls[0].items[0].set = ['アニメ/セット/うみ', 'アニメ/セット/やま'];
    const { clothing } = await loadContent(BASE, okFetch(m));
    expect(clothing.find((c) => c.id === id)!.sets).toEqual([
      { id: 'アニメ/セット/うみ', name: 'うみ', order: 1, layer: 30 },
      { id: 'アニメ/セット/やま', name: 'やま', order: 0 },
    ]);
  });

  it('いくつものセットに入っている服には、そのセットが全部付く。一覧に無いセットの印は捨てる', async () => {
    const m: Manifest = structuredClone(manifest);
    m.dolls[0].sets = [{ id: 'アニメ/セット/やま', name: 'やま' }, { id: 'アニメ/セット/うみ', name: 'うみ' }];
    m.dolls[0].items[0].set = ['アニメ/セット/うみ', 'アニメ/セット/やま', 'アニメ/セット/ない'];
    const { clothing } = await loadContent(BASE, okFetch(m));
    expect(clothing.find((c) => c.id === m.dolls[0].items[0].id)!.sets).toEqual([
      { id: 'アニメ/セット/うみ', name: 'うみ', order: 1 },
      { id: 'アニメ/セット/やま', name: 'やま', order: 0 },
    ]);
  });
});

describe('丸ごと入れ替える隠す所（hideWhole）', () => {
  it('itemToClothing: 印を、服の hide.whole に移す（無ければ、付けない）', async () => {
    const { itemToClothing } = await import('../content/loadContent');
    const category = { id: 'かお', label: 'かお', layer: 10, menuOrder: 1, overlap: false, movable: false };
    const hide = { file: 'h.webp', canvasW: 1024, canvasH: 1024, box: { x: 1, y: 2, w: 3, h: 4 } };
    const base = { id: 'a', name: 'a', category: 'かお', image: { file: 'a.webp', canvasW: 1024, canvasH: 1024, box: { x: 0, y: 0, w: 10, h: 10 } }, thumb: 't.webp', hide };
    const url = (file: string) => `u/${file}`;
    expect(itemToClothing('d', category, { ...base, hideWhole: true }, url, [])[0].hide).toEqual({ url: 'u/h.webp', box: hide.box, whole: true });
    expect(itemToClothing('d', category, base, url, [])[0].hide).toEqual({ url: 'u/h.webp', box: hide.box });
  });
});
