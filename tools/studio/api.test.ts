// @vitest-environment node
/**
 * スタジオの API のテスト（HTTP サーバーを立てずに、関数を直接呼ぶ。AI は偽物）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImageAi, TextAi } from './ai.ts';
import { AiError } from './ai.ts';
import { StudioApi } from './api.ts';
import type { ApiResponse } from './api.ts';
import { Budget } from './budget.ts';

let dir: string;
let api: StudioApi;
let budget: Budget;
let dollId: string;
let imageCalls: { prompt: string; images: Buffer[] }[];
let textCalls: { system: string; prompt: string }[];
let verdicts: { ok: boolean; reason: string; fix?: string }[];

// 人型（頭・胴・腕・脚）の透過画像
async function dollPng(): Promise<Buffer> {
  const skin = '#f0c8a8';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="1000">
    <circle cx="250" cy="80" r="70" fill="${skin}"/><rect x="225" y="140" width="50" height="40" fill="${skin}"/>
    <rect x="170" y="175" width="160" height="330" fill="${skin}"/>
    <rect x="60" y="180" width="60" height="330" fill="${skin}" transform="rotate(12 90 180)"/>
    <rect x="380" y="180" width="60" height="330" fill="${skin}" transform="rotate(-12 410 180)"/>
    <rect x="170" y="500" width="70" height="480" fill="${skin}"/><rect x="260" y="500" width="70" height="480" fill="${skin}"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// 偽の画像生成: 渡されたシルエット画像の胴に、赤い服を描いて返す
// 偽の画像生成（単体のアクセサリー）: もとの絵が無いとき、頼まれた背景色の真ん中に、赤い物を描いて返す
const fakeStandalone = async (prompt: string): Promise<Buffer> => {
  const background = `#${/\(#([0-9A-F]{6})\) background/i.exec(prompt)?.[1] ?? '00FF00'}`;
  const thing = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c81e28' } }).png().toBuffer();
  return sharp({ create: { width: 800, height: 800, channels: 3, background } }).composite([{ input: thing }]).png().toBuffer();
};
const fakeImage: ImageAi = {
  async generate(input) {
    imageCalls.push(input);
    if (input.images.length === 0 && /^Draw exactly one object/.test(input.prompt)) return fakeStandalone(input.prompt);
    if (input.images.length === 0) return sharp({ create: { width: 1200, height: 800, channels: 3, background: '#88bbee' } }).png().toBuffer();
    const meta = await sharp(input.images[0]).metadata();
    const w = meta.width!;
    const cloth = await sharp({ create: { width: Math.round(w * 0.24), height: Math.round(w * 0.2), channels: 3, background: '#c81e28' } }).png().toBuffer();
    return sharp(input.images[0]).composite([{ input: cloth, left: Math.round(w * 0.38), top: Math.round(w * 0.22) }]).png().toBuffer();
  },
};
const fakeText: TextAi = {
  async json<T>(input: { system?: string; prompt: string; schema: Record<string, unknown> }): Promise<T> {
    textCalls?.push({ system: input.system ?? '', prompt: input.prompt });
    const props = (input.schema.properties ?? {}) as Record<string, unknown>;
    if (!('items' in props) && 'description' in props) return { description: 'A plain blue dress with ribbons.' } as T;
    if ('ok' in props) return (verdicts.shift() ?? { ok: true, reason: 'よくできています' }) as T;
    // セットの企画（名前つき）: 同じカテゴリの 2 点目・無いカテゴリ・崩れた色の並び、を混ぜて返す
    if ('name' in props && 'items' in props) {
      return {
        name: 'うみのセット',
        items: [
          { category: 'アクセサリー', name: 'かいがら', description: 'A shell necklace.', colors: ["#48d1cc','#f5f5f0','#1e3f66"] },
          { category: 'トップス', name: 'あおいシャツ', description: 'A blue shirt.', colors: ['#2040c0'] },
          { category: 'トップス', name: 'もうひとつ', description: 'Another shirt.', colors: [] },
          { category: 'ない', name: 'むこう', description: 'x', colors: [] },
        ],
      } as T;
    }
    if (/Number of backgrounds/.test(input.prompt)) return { items: [{ name: 'うみべ', description: 'A calm beach.' }, { name: 'おしろ', description: 'A castle hall.' }] } as T;
    return {
      items: [
        { category: 'トップス', name: 'あかいシャツ', description: 'A red shirt.', colors: ['#c81e28'] },
        { category: 'ない', name: 'むこう', description: 'x', colors: [] },
        { category: 'トップス', name: 'みどりのシャツ', description: 'A green shirt.', colors: ['#20c040', '#ffffff'] },
      ],
    } as T;
  },
};

function call(method: string, url: string, body?: unknown, host = 'localhost:5173', origin?: string): Promise<ApiResponse> {
  const u = new URL(url, 'http://x');
  const data = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return api.handle({ method, path: u.pathname, query: u.searchParams, host, origin, body: data });
}
async function ok<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await call(method, url, body);
  if (res.status !== 200) throw new Error(`${res.status} ${res.body.toString()}`);
  return JSON.parse(res.body.toString()) as T;
}
const errorOf = async (res: Promise<ApiResponse>) => {
  const r = await res;
  return { status: r.status, error: (JSON.parse(r.body.toString()) as { error: string }).error };
};

// 1 品目あたり 2 回まで（＝検品で不合格なら 1 回だけ作り直す。既定と同じ）
function makeApi(ai = { text: fakeText as TextAi | null, image: fakeImage as ImageAi | null }, limits = { perDay: 20, perRun: 10 }, maxAttempts: number | null = 2) {
  budget = new Budget(path.join(dir, '.usage.json'), limits);
  api = new StudioApi({ contentDir: path.join(dir, 'content'), ai, budget, maxAttempts: maxAttempts ?? undefined }); // null = 既定
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-'));
  imageCalls = [];
  textCalls = [];
  verdicts = [];
  makeApi();
  await api.store.init();
  dollId = (await ok<{ doll: { id: string } }>('POST', '/api/dolls?name=テスト', await dollPng())).doll.id;
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('基本', () => {
  it('status: キーの有無と上限、git の状態を返す', async () => {
    const s = await ok<{ ai: object; budget: object; git: { isRepo: boolean } }>('GET', '/api/status');
    expect(s.ai).toEqual({ text: true, image: true });
    expect(s.budget).toMatchObject({ usedToday: 0, perDay: 20, perRun: 10 });
    expect(s.git.isRepo).toBe(false);
  });
  it('Host が外部なら 403', async () => {
    expect((await call('GET', '/api/status', undefined, 'evil.example.com')).status).toBe(403);
    expect((await call('GET', '/api/status', undefined, '127.0.0.1:5173')).status).toBe(200);
  });
  it('ほかのサイトからの呼び出し（Origin が別）は 403。同じ PC の画面からは通る', async () => {
    expect((await call('POST', '/api/publish', {}, 'localhost:5173', 'https://evil.example.com')).status).toBe(403);
    expect((await call('GET', '/api/status', undefined, 'localhost:5173', 'null')).status).toBe(403);
    expect((await call('GET', '/api/status', undefined, 'localhost:5173', 'http://localhost:5173')).status).toBe(200);
  });
  it('素材フォルダの中身を返す。フォルダの外は 400、無いファイルは 404', async () => {
    const res = await call('GET', '/content/manifest.json');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body.toString()).dolls).toHaveLength(1);
    expect((await call('GET', '/content/..%2F.usage.json')).status).toBe(400);
    expect((await call('GET', '/content/files/none.webp')).status).toBe(404);
    expect((await call('GET', '/content/%E0')).status).toBe(400);
    await fs.mkdir(path.join(dir, 'content/.git'), { recursive: true });
    await fs.writeFile(path.join(dir, 'content/.git/config'), 'x');
    expect((await call('GET', '/content/.git/config')).status).toBe(404);
  });
  it('無い API は 404、JSON でない本文は 400', async () => {
    expect((await call('GET', '/api/none')).status).toBe(404);
    expect((await call('POST', '/api/items', Buffer.from('x'))).status).toBe(400);
  });
});

describe('ドールと型紙', () => {
  it('ドールを追加すると、部位と、カテゴリごとの範囲が推定される', async () => {
    const t = await ok<{ parts: Record<string, { x: number; y: number; w: number; h: number }>; regions: Record<string, object | null> }>('GET', `/api/template?doll=${dollId}`);
    expect(t.parts.head.y).toBeLessThan(40);
    expect(t.parts.feet.y).toBeGreaterThan(900);
    expect(t.parts.torso.y).toBeGreaterThan(t.parts.head.y);
    expect(t.parts.legs.y).toBeGreaterThan(t.parts.torso.y);
    expect(t.regions['くつ']).not.toBeNull();
    expect(t.regions['アクセサリー']).toBeNull();
  });
  it('型紙を保存できる。形が違えば 400', async () => {
    const t = await ok<{ parts: Record<string, { x: number; y: number; w: number; h: number }> }>('GET', `/api/template?doll=${dollId}`);
    const head = { ...t.parts.head, y: t.parts.head.y + 3 };
    // 以前の型紙の絵柄の項目は、送られてきても保存しない
    const saved = await ok<Record<string, unknown> & typeof t>('PUT', '/api/template', { dollId, template: { ...t, parts: { ...t.parts, head }, style: 'x', styleRefs: [] } });
    expect(saved.parts.head).toEqual(head);
    expect(Object.keys(saved).sort()).toEqual(['parts', 'regions']);
    expect((await ok<typeof t>('GET', `/api/template?doll=${dollId}`)).parts.head).toEqual(head);
    expect((await call('PUT', '/api/template', { dollId, template: { style: 1 } })).status).toBe(400);
    // 壊れた値は保存されず、型紙は読めるまま
    expect((await call('PUT', '/api/template', { dollId, template: { ...t, parts: null } })).status).toBe(400);
    expect((await call('PUT', '/api/template', { dollId, template: { ...t, parts: { ...(t as unknown as { parts: object }).parts, head: { x: 0, y: 0, w: 0, h: 5 } } } })).status).toBe(400);
    expect((await call('GET', `/api/template?doll=${dollId}`)).status).toBe(200);
  });
  it('基準画像: 体の中心が指定色、隅が背景色', async () => {
    const res = await call('GET', `/api/silhouette?doll=${dollId}&color=ff00ff&bg=00ffff`);
    expect(res.type).toBe('image/png');
    const { data, info } = await sharp(res.body as Buffer).raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBe(2048);
    const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    expect(at(1024, 700)).toEqual([255, 0, 255]);
    expect(at(5, 5)).toEqual([0, 255, 255]);
    expect((await call('GET', `/api/silhouette?doll=${dollId}&color=zz`)).status).toBe(400);
    expect((await call('GET', '/api/silhouette?doll=いない')).status).toBe(404);
  });
});

describe('くつの肌（under）', () => {
  it('肌の絵を一緒に送ると保存され、サムネイルは靴＋肌から作る。大きさが違えば 400', async () => {
    const content = await ok<{ dolls: { image: { canvasW: number; canvasH: number } }[] }>('GET', '/api/content');
    const { canvasW, canvasH } = content.dolls[0].image;
    const layer = async (color: string, left: number, top: number, w: number, h: number) =>
      sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: await sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer(), left, top }])
        .png()
        .toBuffer();
    const shoe = await layer('#7a3b1e', 400, 900, 200, 80);
    const under = await layer('#f0c8a8', 450, 880, 100, 40);
    type WithUnder = { thumb: string; under?: { file: string; box: { x: number; y: number; w: number; h: number } } };
    const saved = await ok<WithUnder>('POST', '/api/items', { dollId, category: 'くつ', name: 'ぱんぷす', png: shoe.toString('base64'), under: under.toString('base64') });
    expect(saved.under?.box).toEqual({ x: 450, y: 880, w: 100, h: 40 });
    // サムネイルの上の端は、肌（880）から始まる: 靴だけなら 200×80、肌も入れると 200×100
    const thumb = await sharp(path.join(dir, 'content', saved.thumb)).metadata();
    expect(thumb.height! / thumb.width!).toBeCloseTo(100 / 200, 1);
    const small = await sharp(under).resize(100, 100).png().toBuffer();
    expect((await call('POST', '/api/items', { dollId, category: 'くつ', name: 'ぱんぷす2', png: shoe.toString('base64'), under: small.toString('base64') })).status).toBe(400);
  }, 30_000);
});

describe('髪（前髪と後ろ髪）', () => {
  // 頭の上にかぶり、体の左右に垂れる金色の髪（ドールのキャンバス大の PNG）
  async function hairPng(): Promise<string> {
    const content = await ok<{ dolls: { image: { canvasW: number; canvasH: number; box: { x: number; y: number; w: number; h: number } } }[] }>('GET', '/api/content');
    const { canvasW, canvasH, box } = content.dolls[0].image;
    const k = box.w / 500; // dollPng は 500×1000
    const at = (x: number, y: number) => [Math.round(box.x + x * k), Math.round(box.y + y * k)];
    const [hx, hy] = at(170, 5); // 頭（中心 250,80・半径 70）の上半分にかぶる
    const [lx, ly] = at(120, 5); // 頭の左に垂れる房（体の外）
    const [rx] = at(335, 5);
    const gold = (w: number, h: number) => sharp({ create: { width: Math.round(w * k), height: Math.round(h * k), channels: 4, background: '#f0c85a' } }).png().toBuffer();
    const png = await sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([
        { input: await gold(160, 70), left: hx, top: hy },
        { input: await gold(50, 400), left: lx, top: ly },
        { input: await gold(50, 400), left: rx, top: ly },
      ])
      .png()
      .toBuffer();
    return png.toString('base64');
  }
  type Saved = { id: string; image: { box: { w: number; h: number } }; back?: { file: string; box: { w: number; h: number } } };
  const addHairCategory = () => ok('PUT', '/api/categories', { dollId, category: { label: 'ヘアスタイル', layer: 11, menuOrder: 11, overlap: true, movable: false } });

  it('髪のカテゴリに保存すると、前髪（image）と後ろ髪（back）に分かれる。ほかのカテゴリは分かれない', async () => {
    await addHairCategory();
    const png = await hairPng();
    const hair = await ok<Saved>('POST', '/api/items', { dollId, category: 'ヘアスタイル', name: 'きんぱつ', png });
    expect(hair.back).toBeDefined();
    expect(hair.back!.box.h).toBeGreaterThan(hair.image.box.h * 2); // 後ろ髪は垂れた房まで、前髪は頭の上だけ
    expect(hair.back!.box.w).toBeGreaterThan(hair.image.box.w);
    await fs.access(path.join(dir, 'content', hair.back!.file));
    const top = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'きんのふく', png });
    expect(top.back).toBeUndefined();
  }, 30_000);

  it('armsFree（ひじから先の無い型紙で描いた服）を送ると、服に印が残る。差し替えで指定が無ければ残り、false なら外れる', async () => {
    const png = await hairPng();
    type Flagged = { id: string; armsFree?: boolean };
    const made = await ok<Flagged>('POST', '/api/items', { dollId, category: 'トップス', name: 'すかーと', png, armsFree: true });
    expect(made.armsFree).toBe(true);
    expect((await ok<Flagged>('POST', '/api/items', { dollId, category: 'トップス', name: 'すかーと', png, replaceId: made.id })).armsFree).toBe(true);
    expect((await ok<Flagged>('POST', '/api/items', { dollId, category: 'トップス', name: 'すかーと', png, replaceId: made.id, armsFree: false })).armsFree).toBeUndefined();
    expect((await ok<Flagged>('POST', '/api/items', { dollId, category: 'トップス', name: 'ふつう', png })).armsFree).toBeUndefined();
  }, 30_000);

  it('前の範囲（front）を一緒に送ると、それで前髪・後ろ髪に分かれ、うしろがみのサムネイルが付く', async () => {
    await addHairCategory();
    const png = await hairPng();
    // 前の範囲 = 頭の上にかぶった髪だけ（キャンバスの上から 12% まで）
    const meta = await sharp(Buffer.from(png, 'base64')).metadata();
    const band = Math.round(meta.height! * 0.12);
    const front = await sharp({ create: { width: meta.width!, height: meta.height!, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: meta.width!, height: band, channels: 4, background: '#ffffff' } }).png().toBuffer(), left: 0, top: 0 }])
      .png()
      .toBuffer();
    type WithThumbs = Saved & { thumb: string; backThumb?: string };
    const hair = await ok<WithThumbs>('POST', '/api/items', { dollId, category: 'ヘアスタイル', name: 'まえがみ', png, front: front.toString('base64') });
    expect(hair.back).toBeDefined();
    expect(hair.image.box.h).toBeLessThanOrEqual(band);
    expect(hair.backThumb).toBeDefined();
    // うしろがみのサムネイル: 体の所は、うすい灰むらさきの形（塗りつぶしは見えない）
    const { data, info } = await sharp(path.join(dir, 'content', hair.backThumb!)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let body = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && Math.abs(data[i] - 226) < 6 && Math.abs(data[i + 1] - 222) < 6 && Math.abs(data[i + 2] - 236) < 6) body++;
    expect(body).toBeGreaterThan(info.width * info.height * 0.05);
    // 前の範囲の大きさが違えば 400
    const small = await sharp(front).resize(100, 100).png().toBuffer();
    expect((await call('POST', '/api/items', { dollId, category: 'ヘアスタイル', name: 'まえがみ2', png, front: small.toString('base64') })).status).toBe(400);
  }, 30_000);

  it('前の範囲が無い髪（手持ちの絵）も、分けたときは、うしろがみのサムネイルが付く', async () => {
    await addHairCategory();
    const hair = await ok<Saved & { backThumb?: string }>('POST', '/api/items', { dollId, category: 'ヘアスタイル', name: 'きんぱつ', png: await hairPng() });
    expect(hair.back).toBeDefined();
    expect(hair.backThumb).toBeDefined();
  }, 30_000);

  it('保存済みの 1 枚の髪を、あとから分けられる。2 回目は断る', async () => {
    await addHairCategory();
    const saved = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'むかしのかみ', png: await hairPng() });
    await ok('PATCH', '/api/items', { id: saved.id, category: 'ヘアスタイル' });
    const split = await ok<Saved>('POST', '/api/items/split-hair', { id: saved.id });
    expect(split.id).toBe(saved.id);
    expect(split.back).toBeDefined();
    expect(split.image.box.h).toBeLessThan(saved.image.box.h);
    expect((await call('POST', '/api/items/split-hair', { id: saved.id })).status).toBe(400);
    expect((await call('POST', '/api/items/split-hair', { id: 'ない' })).status).toBe(404);
  }, 30_000);
});

describe('服の追加', () => {
  it('画像を処理して、保存できる', async () => {
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const r = await ok<{ png: string; source: string; warnings: unknown[]; keyColors: { silhouette: number[] } }>('POST', `/api/process?doll=${dollId}`, generated);
    expect(r.warnings).toEqual([]);
    expect(r.keyColors.silhouette[1]).toBeGreaterThan(240);
    const item = await ok<{ id: string; image: { box: { w: number } } }>('POST', '/api/items', { dollId, category: 'トップス', name: 'あか', png: r.png });
    expect(item.id).toBe('テスト/トップス/あか');
    expect(item.image.box.w).toBeGreaterThan(200);
    await ok('PATCH', '/api/items', { id: item.id, name: 'あかいふく' });
    expect((await ok<{ dolls: { items: { name: string }[] }[] }>('GET', '/api/content')).dolls[0].items[0].name).toBe('あかいふく');
    await ok('DELETE', `/api/items?id=${encodeURIComponent(item.id)}`);
    expect((await call('DELETE', `/api/items?id=${encodeURIComponent(item.id)}`)).status).toBe(404);
  }, 30_000);
  it('一覧から: 顔の「頭を入れ替える」を、あとから付け外しできる', async () => {
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const { png } = await ok<{ png: string }>('POST', `/api/process?doll=${dollId}`, generated);
    type Mask = { file: string; canvasW: number; canvasH: number; box: { x: number; y: number; w: number; h: number } };
    type Saved = { id: string; hide?: Mask };
    const template = await ok<{ parts: { head: { x: number; y: number; w: number; h: number } } }>('GET', `/api/template?doll=${encodeURIComponent(dollId)}`);
    const neck = template.parts.head.y + template.parts.head.h;
    const item = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'おめん', png });
    // 顔のカテゴリでなければ、付けられない
    expect((await call('POST', '/api/items/head-swap', { id: item.id, on: true })).status).toBe(409);
    await ok('PATCH', '/api/items', { id: item.id, category: 'かお' });
    const on = await ok<Saved>('POST', '/api/items/head-swap', { id: item.id, on: true });
    // 隠す所は、ドールの頭（首から上）
    expect(on.hide).toBeDefined();
    expect(on.hide!.box.y + on.hide!.box.h).toBe(neck);
    expect(on.hide!.box.y).toBe(template.parts.head.y);
    expect((await call('GET', `/content/${on.hide!.file}`)).status).toBe(200);
    // 服を動かしても、隠す所は頭のまま
    const moved = await ok<Saved>('POST', '/api/items/transform', { id: item.id, scale: 1, dx: 30, dy: 40 });
    expect(moved.hide!.box).toEqual(on.hide!.box);
    // 外す
    expect('hide' in (await ok<Saved>('POST', '/api/items/head-swap', { id: item.id, on: false }))).toBe(false);
    // 付けたまま、顔でないカテゴリへ移すと、外れる
    await ok('POST', '/api/items/head-swap', { id: item.id, on: true });
    expect('hide' in (await ok<Saved>('PATCH', '/api/items', { id: item.id, category: 'トップス' }))).toBe(false);
    expect((await call('POST', '/api/items/head-swap', { id: item.id })).status).toBe(400);
    expect((await call('POST', '/api/items/head-swap', { id: 'ない', on: true })).status).toBe(404);
  }, 30_000);
  it('一覧から: ドールの改名・非表示、カテゴリの中の服の並び替え、服の位置と大きさの変更', async () => {
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const { png } = await ok<{ png: string }>('POST', `/api/process?doll=${dollId}`, generated);
    type Saved = { id: string; image: { box: { x: number; y: number; w: number; h: number } } };
    const a = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'a', png });
    const b = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'b', png });
    expect(await ok('PATCH', '/api/dolls', { id: dollId, name: 'おんなのこ', hidden: true })).toMatchObject({ id: dollId, name: 'おんなのこ', hidden: true });
    await ok('POST', '/api/items/order', { dollId, category: 'トップス', ids: [b.id, a.id] });
    expect((await ok<{ dolls: { items: { id: string }[] }[] }>('GET', '/api/content')).dolls[0].items.map((i) => i.id)).toEqual([b.id, a.id]);
    expect((await call('POST', '/api/items/order', { dollId, category: 'トップス', ids: [b.id] })).status).toBe(409);
    const moved = await ok<Saved>('POST', '/api/items/transform', { id: a.id, scale: 1, dx: 5, dy: -7 });
    expect(moved.image.box).toMatchObject({ x: a.image.box.x + 5, y: a.image.box.y - 7, w: a.image.box.w });
    expect((await call('POST', '/api/items/transform', { id: a.id, scale: 'x', dx: 0, dy: 0 })).status).toBe(400);
    expect((await call('PATCH', '/api/dolls', { id: 'いない', hidden: true })).status).toBe(404);
    // 服の「ゲームに出さない」
    expect(await ok('PATCH', '/api/items', { id: a.id, hidden: true })).toMatchObject({ id: a.id, hidden: true });
    expect((await call('PATCH', '/api/items', { id: a.id, hidden: 'yes' })).status).toBe(400);
    expect('hidden' in (await ok<{ id: string }>('PATCH', '/api/items', { id: a.id, hidden: false }))).toBe(false);
    // 背景の「ゲームに出さない」
    const bg = await ok<{ id: string }>('POST', `/api/backgrounds?doll=&name=${encodeURIComponent('うみ')}`, await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3080ff' } }).png().toBuffer());
    expect(await ok('PATCH', '/api/backgrounds', { id: bg.id, hidden: true })).toMatchObject({ id: bg.id, hidden: true });
    expect((await ok<{ backgrounds: { hidden?: boolean }[] }>('GET', '/api/content')).backgrounds[0].hidden).toBe(true);
    expect((await call('PATCH', '/api/backgrounds', { id: bg.id, hidden: 1 })).status).toBe(400);
    expect((await call('PATCH', '/api/backgrounds', { id: 'ない', hidden: true })).status).toBe(404);
    // 限定公開（この利用者コードの人にだけ出す）: hidden も付く。書き方はそろえる。重なりは 1 つに
    await ok('PATCH', '/api/backgrounds', { id: bg.id, hidden: false });
    expect(await ok('PATCH', '/api/items', { id: a.id, onlyFor: [' abcd-2345 ', 'WXYZ6789', 'ABCD2345'] })).toMatchObject({ id: a.id, hidden: true, onlyFor: ['ABCD2345', 'WXYZ6789'] });
    expect(await ok('PATCH', '/api/backgrounds', { id: bg.id, onlyFor: ['ABCD2345'] })).toMatchObject({ id: bg.id, hidden: true, onlyFor: ['ABCD2345'] });
    expect((await call('PATCH', '/api/items', { id: a.id, onlyFor: 'ABCD2345' })).status).toBe(400);
    expect((await call('PATCH', '/api/items', { id: a.id, onlyFor: ['だめ'] })).status).toBe(400);
    // 相手を空にすると、限定はやめるが、出さないまま（うっかり全員に出さない）
    const cleared = await ok<{ hidden?: boolean; onlyFor?: string[] }>('PATCH', '/api/items', { id: a.id, onlyFor: [] });
    expect(cleared.hidden).toBe(true);
    expect('onlyFor' in cleared).toBe(false);
    // 「ゲームに出さない」を外す（全員に出す）と、限定もやめる
    const open = await ok<Record<string, unknown>>('PATCH', '/api/backgrounds', { id: bg.id, hidden: false });
    expect('hidden' in open || 'onlyFor' in open).toBe(false);
  }, 30_000);
  it('利用者の服: アプリのサーバーを、合い鍵つきで呼ぶ（設定が無ければ 503。サーバーの失敗は、理由を伝える）', async () => {
    expect((await call('GET', '/api/cloud/users')).status).toBe(503);
    expect((await ok<{ cloud: boolean }>('GET', '/api/status')).cloud).toBe(false);
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    let fail: Response | null = null;
    const cloudFetch = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { op: string };
      calls.push({ url, auth: new Headers(init.headers).get('authorization'), body });
      if (fail) return fail;
      if (body.op === 'users') return Response.json({ users: [{ userCode: 'ABCD2345', made: 2 }], truncated: false });
      if (body.op === 'items') return Response.json({ items: [{ id: 'my:1', name: 'シャツ' }] });
      if (body.op === 'stats') return Response.json({ stats: { at: 1 } });
      if (body.op === 'tickets') return Response.json({ userCode: 'ABCD2345', tickets: 8 });
      return Response.json({ type: 'image/webp', data: Buffer.from('絵').toString('base64') });
    }) as unknown as typeof fetch;
    const withCloud = new StudioApi({ contentDir: path.join(dir, 'content'), ai: { text: null, image: null }, budget, cloud: { url: 'https://cloud.test/studioAdmin', key: 'k'.repeat(24), fetch: cloudFetch } });
    const get = async (target: string) => {
      const url = new URL(target, 'http://localhost');
      return withCloud.handle({ method: 'GET', path: url.pathname, query: url.searchParams, host: 'localhost:5173', body: Buffer.alloc(0) });
    };
    expect(JSON.parse(String((await get('/api/status')).body)).cloud).toBe(true);
    expect(JSON.parse(String((await get('/api/cloud/users')).body))).toEqual({ users: [{ userCode: 'ABCD2345', made: 2 }], truncated: false });
    expect(JSON.parse(String((await get('/api/cloud/items?code=ABCD2345')).body)).items).toHaveLength(1);
    const image = await get(`/api/cloud/image?code=ABCD2345&id=${encodeURIComponent('my:1')}&size=full`);
    expect(image).toMatchObject({ status: 200, type: 'image/webp' });
    expect((image.body as Buffer).toString()).toBe('絵');
    expect(calls.map((c) => c.body)).toEqual([{ op: 'users' }, { op: 'items', userCode: 'ABCD2345' }, { op: 'image', userCode: 'ABCD2345', id: 'my:1', size: 'full' }]);
    expect(calls.every((c) => c.url === 'https://cloud.test/studioAdmin' && c.auth === `Bearer ${'k'.repeat(24)}`)).toBe(true);
    expect((await get('/api/cloud/items')).status).toBe(400);
    // チケットを配る（v0.78.0）: 枚数は、1 以上の整数だけ通す（上限は、アプリのサーバーが見る）
    const tickets = async (body: unknown) => {
      const r = await withCloud.handle({ method: 'POST', path: '/api/cloud/tickets', query: new URLSearchParams(), host: 'localhost:5173', body: Buffer.from(JSON.stringify(body)) });
      return { status: r.status, body: JSON.parse(String(r.body)) as unknown };
    };
    expect(await tickets({ code: 'ABCD2345', count: 5 })).toEqual({ status: 200, body: { userCode: 'ABCD2345', tickets: 8 } });
    expect(calls.at(-1)!.body).toEqual({ op: 'tickets', userCode: 'ABCD2345', count: 5 });
    for (const bad of [{ code: 'ABCD2345' }, { code: 'ABCD2345', count: 0 }, { code: 'ABCD2345', count: 1.5 }, { code: 'ABCD2345', count: '5' }, { code: ' ', count: 5 }, { count: 5 }]) expect((await tickets(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(calls.filter((c) => (c.body as { op: string }).op === 'tickets')).toHaveLength(1);
    fail = Response.json({ error: '合い鍵が違います' }, { status: 401 });
    const refused = await get('/api/cloud/users');
    expect(refused.status).toBe(502);
    expect(String(refused.body)).toContain('合い鍵が違います');
    fail = new Response('Not Found', { status: 404 });
    expect(String((await get('/api/cloud/users')).body)).toContain('載せ直し');
    // ぶんせき: 同じ口の stats。知らない（古い）サーバーは 400 で断るので、載せ直しを案内する
    fail = null;
    expect(JSON.parse(String((await get('/api/cloud/stats')).body))).toEqual({ stats: { at: 1 } });
    expect(calls.at(-1)?.body).toEqual({ op: 'stats' });
    fail = Response.json({ error: '呼び出しの形が正しくありません' }, { status: 400 });
    const old = await get('/api/cloud/stats');
    expect(old.status).toBe(502);
    expect(String(old.body)).toContain('サーバーが古い版です');
    fail = Response.json({ error: '合い鍵が違います' }, { status: 401 });
    expect(String((await get('/api/cloud/stats')).body)).toContain('合い鍵が違います');
  });
  it('give: ゲームに出ていないドールの服・背景は、渡さない（クローゼットで「いまは つかえない ドール」になるので）。共通の背景は、出ているドールを選べば渡せる', async () => {
    // 出ているドール（服が 1 点ある）と、隠したドール
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const { png } = await ok<{ png: string }>('POST', `/api/process?doll=${dollId}`, generated);
    await ok('POST', '/api/items', { dollId, category: 'トップス', name: 'シャツ', png });
    const hiddenId = (await ok<{ doll: { id: string } }>('POST', '/api/dolls?name=かくし', await dollPng())).doll.id;
    const hiddenItem = await ok<{ id: string }>('POST', '/api/items', { dollId: hiddenId, category: 'トップス', name: 'かくしのシャツ', png });
    await ok('PATCH', '/api/dolls', { id: hiddenId, hidden: true });
    const bgData = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3080ff' } }).webp().toBuffer();
    const own = await api.store.addBackground(hiddenId, { name: 'かくしのへや', data: bgData });
    const shared = await api.store.addBackground(null, { name: 'みんなのまち', data: bgData });
    const sent: { op: string; dollId?: string }[] = [];
    const giveFetch = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as { op: string; dollId?: string });
      return Response.json({ id: 'my:pc-1', name: 'x', already: false });
    }) as unknown as typeof fetch;
    const giver = new StudioApi({ contentDir: path.join(dir, 'content'), ai: { text: null, image: null }, budget, cloud: { url: 'https://cloud.test/studioAdmin', key: 'k'.repeat(24), fetch: giveFetch } });
    const give = async (body: unknown) => {
      const r = await giver.handle({ method: 'POST', path: '/api/cloud/give', query: new URLSearchParams(), host: 'localhost:5173', body: Buffer.from(JSON.stringify(body)) });
      return { status: r.status, error: (JSON.parse(String(r.body)) as { error?: string }).error ?? '' };
    };
    type Content = { backgrounds: { id: string }[]; dolls: { id: string; items: { id: string }[]; backgrounds: { id: string }[] }[] };
    // 隠したドールの服・そのドールの背景・隠したドールを選んだ共通の背景: 断る。サーバーへは送らず、素材も消さない
    for (const body of [
      { kind: 'item', id: hiddenItem.id, toCode: 'EFGH6789' },
      { kind: 'background', id: own.id, toCode: 'EFGH6789' },
      { kind: 'background', id: shared.id, toCode: 'EFGH6789', dollId: hiddenId },
    ]) {
      const refused = await give(body);
      expect(refused.status).toBe(400);
      expect(refused.error).toContain('ゲームに出ていない');
    }
    expect(sent).toEqual([]);
    const kept = await ok<Content>('GET', '/api/content');
    const hiddenDoll = kept.dolls.find((d) => d.id === hiddenId)!;
    expect(hiddenDoll.items.some((i) => i.id === hiddenItem.id)).toBe(true);
    expect(hiddenDoll.backgrounds.some((b) => b.id === own.id)).toBe(true);
    expect(kept.backgrounds.some((b) => b.id === shared.id)).toBe(true);
    // 共通の背景は、出ているドールを選べば、そのドールの背景として渡る
    expect((await give({ kind: 'background', id: shared.id, toCode: 'EFGH6789', dollId })).status).toBe(200);
    expect(sent).toMatchObject([{ op: 'give', dollId }]);
  }, 30_000);
  it('利用者の服を、スタジオにコピーする: 服は絵をそのまま写して一覧に入る（2 回めは増えない）。背景は背景に。写真は断る', async () => {
    // 利用者の服のもと: スタジオで 1 点作って、その絵を「サーバーにある服」として返す
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const { png } = await ok<{ png: string }>('POST', `/api/process?doll=${dollId}`, generated);
    type Saved = { id: string; image: { file: string; canvasW: number; canvasH: number; box: unknown }; thumb: string };
    const made = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'もと', png });
    const read = (file: string) => fs.readFile(path.join(dir, 'content', file));
    const imageData = await read(made.image.file);
    const thumbData = await read(made.thumb);
    await call('DELETE', `/api/items?id=${encodeURIComponent(made.id)}`);
    const bgData = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#3080ff' } }).webp().toBuffer();
    const cloudItem = (id: string) => {
      const base = { dollId, hue: 0 };
      if (id === 'my:bg') return { ...base, kind: 'background', item: { id, name: 'すなはま', category: '__background', image: { file: 'files/background.webp', canvasW: 64, canvasH: 64, box: { x: 0, y: 0, w: 64, h: 64 } }, thumb: 'files/background-thumb.webp' }, files: { 'files/background.webp': bgData.toString('base64'), 'files/background-thumb.webp': bgData.toString('base64') } };
      if (id === 'my:photo') return { ...base, kind: 'photo', item: { id, name: 'ピース', category: '__pose', image: { file: 'files/p.webp' }, thumb: 'files/p-thumb.webp' }, files: {} };
      if (id === 'my:broken') return { ...base, kind: 'clothes', item: { id, name: 'こわれ', category: 'トップス', image: { ...made.image, file: 'files/image.webp' }, thumb: 'files/thumb.webp' }, files: { 'files/thumb.webp': thumbData.toString('base64') } };
      return { ...base, kind: 'clothes', item: { id, name: 'うみのシャツ', category: 'トップス', image: { ...made.image, file: 'files/image.webp' }, thumb: 'files/thumb.webp' }, files: { 'files/image.webp': imageData.toString('base64'), 'files/thumb.webp': thumbData.toString('base64') } };
    };
    const cloudFetch = (async (_url: string, init: RequestInit) => Response.json(cloudItem((JSON.parse(String(init.body)) as { id: string }).id))) as unknown as typeof fetch;
    const withCloud = new StudioApi({ contentDir: path.join(dir, 'content'), ai: { text: null, image: null }, budget, cloud: { url: 'https://cloud.test/studioAdmin', key: 'k'.repeat(24), fetch: cloudFetch } });
    const copy = async (id: string) => {
      const r = await withCloud.handle({ method: 'POST', path: '/api/cloud/copy', query: new URLSearchParams(), host: 'localhost:5173', body: Buffer.from(JSON.stringify({ code: 'ABCD2345', id })) });
      return { status: r.status, body: JSON.parse(String(r.body)) as { kind?: string; id?: string; name?: string; error?: string } };
    };
    type Content = { dolls: { items: (Saved & { name: string })[]; backgrounds: { name: string; file: string }[] }[] };
    const first = await copy('my:1');
    expect(first).toMatchObject({ status: 200, body: { kind: 'clothes', name: 'うみのシャツ', id: `${dollId}/トップス/うみのシャツ` } });
    let content = await ok<Content>('GET', '/api/content');
    const item = content.dolls[0].items.find((i) => i.id === first.body.id)!;
    // 絵は、作り直さずに、そのまま（位置も同じ）
    expect(item.image).toEqual(made.image);
    expect((await read(item.image.file)).equals(imageData)).toBe(true);
    expect((await read(item.thumb)).equals(thumbData)).toBe(true);
    // もう 1 回コピーしても、増えない
    expect((await copy('my:1')).body.id).toBe(first.body.id);
    expect((await ok<Content>('GET', '/api/content')).dolls[0].items.filter((i) => i.name === 'うみのシャツ')).toHaveLength(1);
    // 背景
    expect(await copy('my:bg')).toMatchObject({ status: 200, body: { kind: 'background', name: 'すなはま' } });
    content = await ok<Content>('GET', '/api/content');
    expect(content.dolls[0].backgrounds.map((b) => b.name)).toContain('すなはま');
    // 写真は断る。絵が欠けた服は、一覧に入れない
    expect((await copy('my:photo')).status).toBe(400);
    expect((await copy('my:broken')).status).toBe(422);
    expect((await ok<Content>('GET', '/api/content')).dolls[0].items.some((i) => i.name === 'こわれ')).toBe(false);

    // スタジオの服・背景を、利用者に移す（give）: 絵ごとサーバーへ渡して、素材フォルダからは消す。利用者の服を、ほかの利用者へ移す（move）は、そのまま取り次ぐ
    type Sent = { op: string; userCode: string; picture?: string | null; horizon?: number; toCode?: string; id?: string; dollId?: string; item?: { name: string; category: string; image: { file: string; canvasW: number }; thumb: string; set?: unknown; hidden?: unknown; onlyFor?: unknown }; files?: Record<string, string> };
    const sent: Sent[] = [];
    let fail = false;
    const giveFetch = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Sent;
      sent.push(body);
      if (fail) return Response.json({ error: 'この利用者コードの利用者は、いません' }, { status: 400 });
      if (body.op === 'plaza') return Response.json({ posts: [{ userCode: 'ABCD2345', dollId: 'd', createdAt: 5, picture: 'data:image/webp;base64,AAAA' }] });
      if (body.op === 'plazaRemove' || body.op === 'plazaUnblock' || body.op === 'roomRemove' || body.op === 'plazaStageSet' || body.op === 'reportDone') return Response.json({ ok: true });
      if (body.op === 'rooms') return Response.json({ rooms: [{ code: 'ABCD2345', userCode: 'EFGH6789', createdAt: 1, lastAt: 2, background: true }], more: false });
      if (body.op === 'roomLook') return Response.json({ dolls: [] });
      if (body.op === 'reports') return Response.json({ reports: [], more: false });
      if (body.op === 'plazaStage') return Response.json({ stage: { at: 3, horizon: 0.5 }, picture: 'data:image/webp;base64,AAAA' });
      return Response.json(body.op === 'move' ? { id: body.id, name: 'シャツ', toCode: 'EFGH6789' } : { id: 'my:pc-1', name: body.item!.name, already: false });
    }) as unknown as typeof fetch;
    const giver = new StudioApi({ contentDir: path.join(dir, 'content'), ai: { text: null, image: null }, budget, cloud: { url: 'https://cloud.test/studioAdmin', key: 'k'.repeat(24), fetch: giveFetch } });
    const post = async (route: string, body: unknown) => {
      const r = await giver.handle({ method: 'POST', path: route, query: new URLSearchParams(), host: 'localhost:5173', body: Buffer.from(JSON.stringify(body)) });
      return { status: r.status, body: JSON.parse(String(r.body)) as { name?: string; already?: boolean; error?: string } };
    };
    await ok('PATCH', '/api/items', { id: item.id, onlyFor: ['ABCD2345'] });
    // 渡せなければ、素材フォルダは変えない
    fail = true;
    expect((await post('/api/cloud/give', { kind: 'item', id: item.id, toCode: 'ZZZZ9999' })).status).toBe(502);
    expect((await ok<Content>('GET', '/api/content')).dolls[0].items.some((i) => i.id === item.id)).toBe(true);
    fail = false;
    expect(await post('/api/cloud/give', { kind: 'item', id: item.id, toCode: 'EFGH6789' })).toEqual({ status: 200, body: { name: 'うみのシャツ', already: false } });
    const gave = sent.at(-1)!;
    expect(gave).toMatchObject({ op: 'give', userCode: 'EFGH6789', dollId, item: { name: 'うみのシャツ', category: 'トップス', image: { file: item.image.file } } });
    expect(gave.item).not.toHaveProperty('onlyFor');
    expect(gave.item).not.toHaveProperty('hidden');
    expect(Buffer.from(gave.files![item.image.file], 'base64').equals(imageData)).toBe(true);
    expect(Buffer.from(gave.files![item.thumb], 'base64').equals(thumbData)).toBe(true);
    expect((await ok<Content>('GET', '/api/content')).dolls[0].items.some((i) => i.id === item.id)).toBe(false);
    // 背景
    const bg = (await ok<{ dolls: { backgrounds: { id: string; name: string; file: string }[] }[] }>('GET', '/api/content')).dolls[0].backgrounds.find((b) => b.name === 'すなはま')!;
    // みんなのひろば の背景（v0.92.0）: スタジオの背景を、1024 までの WebP にして置く。ひろば用の絵は 地平線 0.5、ふつうの背景は 0.75
    expect((await post('/api/cloud/plaza/stage', { id: bg.id, plaza: true })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ op: 'plazaStageSet', horizon: 0.48 });
    const staged = /^data:image\/webp;base64,(.+)$/.exec(sent.at(-1)!.picture!)!;
    const stagedMeta = await sharp(Buffer.from(staged[1], 'base64')).metadata();
    expect(stagedMeta.format).toBe('webp');
    expect(Math.max(stagedMeta.width!, stagedMeta.height!)).toBeLessThanOrEqual(1024);
    expect((await post('/api/cloud/plaza/stage', { id: bg.id })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ op: 'plazaStageSet', horizon: 0.75 });
    expect((await post('/api/cloud/plaza/stage', { id: null })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'plazaStageSet', picture: null });
    expect((await post('/api/cloud/plaza/stage', { id: 'ない' })).status).toBe(404);
    expect((await post('/api/cloud/plaza/stage', {})).status).toBe(400);
    expect((await post('/api/cloud/give', { kind: 'background', id: bg.id, toCode: 'EFGH6789' })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ op: 'give', dollId, item: { name: 'すなはま', category: '__background', image: { file: bg.file } } });
    expect(sent.at(-1)!.item!.image.canvasW).toBeGreaterThan(0);
    expect((await ok<Content>('GET', '/api/content')).dolls[0].backgrounds.some((b) => b.name === 'すなはま')).toBe(false);
    expect((await post('/api/cloud/give', { kind: 'item', id: 'ない', toCode: 'EFGH6789' })).status).toBe(404);
    expect((await post('/api/cloud/give', { kind: 'item', id: 'x', toCode: ' ' })).status).toBe(400);
    // move
    expect((await post('/api/cloud/move', { code: 'ABCD2345', id: 'my:1', toCode: 'EFGH6789' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'move', userCode: 'ABCD2345', id: 'my:1', toCode: 'EFGH6789' });
    expect((await post('/api/cloud/move', { code: 'ABCD2345', id: 'my:1' })).status).toBe(400);
    // ひろば（v0.89.0）: 一覧・消す（その利用者を、出せなくする）・もどす
    const plaza = await giver.handle({ method: 'GET', path: '/api/cloud/plaza', query: new URLSearchParams(), host: 'localhost:5173', body: Buffer.alloc(0) });
    expect([plaza.status, JSON.parse(String(plaza.body))]).toEqual([200, { posts: [{ userCode: 'ABCD2345', dollId: 'd', createdAt: 5, picture: 'data:image/webp;base64,AAAA' }] }]);
    expect(sent.at(-1)).toEqual({ op: 'plaza' });
    // 続き（before = 前の回の、最後の投稿の時刻）
    const next = (before: string) => giver.handle({ method: 'GET', path: '/api/cloud/plaza', query: new URLSearchParams({ before }), host: 'localhost:5173', body: Buffer.alloc(0) });
    expect((await next('1234')).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'plaza', before: 1234 });
    for (const bad of ['abc', '', '1e999']) expect((await next(bad)).status).toBe(400);
    expect((await post('/api/cloud/plaza/remove', { code: 'ABCD2345' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'plazaRemove', userCode: 'ABCD2345' });
    expect((await post('/api/cloud/plaza/unblock', { code: 'ABCD2345' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'plazaUnblock', userCode: 'ABCD2345' });
    for (const bad of [{}, { code: ' ' }, { code: 5 }]) {
      expect((await post('/api/cloud/plaza/remove', bad)).status).toBe(400);
      expect((await post('/api/cloud/plaza/unblock', bad)).status).toBe(400);
    }
    // フレンドひろば（v0.92.0）: 一覧・のぞく・消す、みんなのひろばの背景を読む
    const get = (route: string, query: Record<string, string> = {}) => giver.handle({ method: 'GET', path: route, query: new URLSearchParams(query), host: 'localhost:5173', body: Buffer.alloc(0) });
    const rooms = await get('/api/cloud/rooms');
    expect([rooms.status, JSON.parse(String(rooms.body))]).toEqual([200, { rooms: [{ code: 'ABCD2345', userCode: 'EFGH6789', createdAt: 1, lastAt: 2, background: true }], more: false }]);
    expect(sent.at(-1)).toEqual({ op: 'rooms' });
    expect((await get('/api/cloud/rooms', { before: '77' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'rooms', before: 77 });
    expect((await get('/api/cloud/rooms', { before: 'x' })).status).toBe(400);
    expect((await get('/api/cloud/rooms/look', { code: 'ABCD2345' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'roomLook', code: 'ABCD2345' });
    expect((await get('/api/cloud/rooms/look', { code: ' ' })).status).toBe(400);
    expect((await post('/api/cloud/rooms/remove', { code: 'ABCD2345' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'roomRemove', code: 'ABCD2345' });
    expect((await post('/api/cloud/rooms/remove', {})).status).toBe(400);
    // つうほう（v0.96.0）: 一覧（続きは before）・済み
    const reports = await get('/api/cloud/reports');
    expect([reports.status, JSON.parse(String(reports.body))]).toEqual([200, { reports: [], more: false }]);
    expect(sent.at(-1)).toEqual({ op: 'reports' });
    expect((await get('/api/cloud/reports', { before: '88' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'reports', before: 88 });
    expect((await get('/api/cloud/reports', { before: 'x' })).status).toBe(400);
    expect((await post('/api/cloud/reports/done', { id: 'r1' })).status).toBe(200);
    expect(sent.at(-1)).toEqual({ op: 'reportDone', id: 'r1' });
    for (const bad of [{}, { id: '' }, { id: 5 }]) expect((await post('/api/cloud/reports/done', bad)).status).toBe(400);
    const stage = await get('/api/cloud/plaza/stage');
    expect([stage.status, JSON.parse(String(stage.body))]).toEqual([200, { stage: { at: 3, horizon: 0.5 }, picture: 'data:image/webp;base64,AAAA' }]);
    expect(sent.at(-1)).toEqual({ op: 'plazaStage' });
  }, 30_000);
  it('シルエットから作った服は、余白つきのキャンバスで処理され、ドールのキャンバスより上に描いた分も残る', async () => {
    const silhouette = (await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer;
    const meta = await sharp(silhouette).metadata();
    const w = meta.width!;
    // 型紙の上端から 3% の所（ドールのキャンバスより上の余白）に、頭の上の大きな帽子を描く
    const hat = await sharp({ create: { width: Math.round(w * 0.2), height: Math.round(w * 0.09), channels: 3, background: '#c81e28' } }).png().toBuffer();
    const generated = await sharp(silhouette).composite([{ input: hat, left: Math.round(w * 0.4), top: Math.round(w * 0.03) }]).png().toBuffer();
    const r = await ok<{ png: string; warnings: unknown[] }>('POST', `/api/process?doll=${dollId}`, generated);
    expect(r.warnings).toEqual([]);
    const cut = await sharp(Buffer.from(r.png, 'base64')).metadata();
    expect([cut.width, cut.height]).toEqual([1228, 1228]);
    const item = await ok<{ image: { canvasW: number; canvasH: number; box: { y: number; h: number } } }>('POST', '/api/items', { dollId, category: 'ぼうし', name: 'おおきなぼうし', png: r.png });
    expect([item.image.canvasW, item.image.canvasH]).toEqual([1228, 1228]);
    // 帽子の上端は、ドールのキャンバスの上端（作業用キャンバスの 102px 目）より上
    expect(item.image.box.y).toBeLessThan(102 - 40);
    expect(item.image.box.y).toBeGreaterThan(20);
  }, 30_000);
  it('切り抜き済みの画像（シルエットなし）は、ドールのキャンバスのまま', async () => {
    const cutout = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 200, height: 200, channels: 4, background: '#c81e28' } }).png().toBuffer(), left: 400, top: 300 }])
      .png()
      .toBuffer();
    const r = await ok<{ png: string }>('POST', `/api/process?doll=${dollId}`, cutout);
    const cut = await sharp(Buffer.from(r.png, 'base64')).metadata();
    expect([cut.width, cut.height]).toEqual([1024, 1024]);
    const item = await ok<{ image: { canvasW: number; box: { x: number; y: number } } }>('POST', '/api/items', { dollId, category: 'トップス', name: 'きりぬきずみ', png: r.png });
    expect(item.image.canvasW).toBe(1024);
    expect([item.image.box.x, item.image.box.y]).toEqual([400, 300]);
  }, 30_000);
  it('処理の結果に AI の体の形が付き、隠す所を添えて保存すると一覧に hide が入る。置き換えで外せる', async () => {
    const generated = await fakeImage.generate({ prompt: '', images: [(await call('GET', `/api/silhouette?doll=${dollId}`)).body as Buffer] });
    const r = await ok<{ png: string; shape: string | null }>('POST', `/api/process?doll=${dollId}`, generated);
    expect(r.shape).toBeTruthy();
    const shape = await sharp(Buffer.from(r.shape!, 'base64')).metadata();
    expect([shape.width, shape.height]).toEqual([1228, 1228]); // 余白つきの作業用キャンバス（1024 + 102 × 2）
    // ドールのキャンバスの右下の 40px 四方を隠す（作業用キャンバスでは 102px ずれる）
    const mask = await sharp({ create: { width: 1228, height: 1228, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: await sharp({ create: { width: 40, height: 40, channels: 4, background: '#ffffff' } }).png().toBuffer(), left: 900 + 102, top: 950 + 102 }])
      .png()
      .toBuffer();
    const item = await ok<{ id: string; hide?: { file: string; box: { x: number; y: number; w: number; h: number } } }>('POST', '/api/items', { dollId, category: 'くつ', name: 'かくす', png: r.png, hide: mask.toString('base64') });
    expect(item.hide?.box).toEqual({ x: 900, y: 950, w: 40, h: 40 });
    const replaced = await ok<{ hide?: unknown }>('POST', '/api/items', { dollId, category: 'くつ', name: 'かくす', png: r.png, replaceId: item.id });
    expect(replaced.hide).toBeUndefined();
    const small = (await sharp({ create: { width: 8, height: 8, channels: 4, background: '#ffffff' } }).png().toBuffer()).toString('base64');
    expect((await call('POST', '/api/items', { dollId, category: 'くつ', name: 'だめ', png: r.png, hide: small })).status).toBe(400);
    await ok('DELETE', `/api/items?id=${encodeURIComponent(item.id)}`);
  }, 30_000);
  it('壊れた画像・不正な名前・無いドールは、何も書かずにエラー', async () => {
    expect((await call('POST', `/api/process?doll=${dollId}`, Buffer.from('x'))).status).toBe(400);
    expect((await call('POST', '/api/process?doll=いない', Buffer.from('x'))).status).toBe(404);
    expect((await call('POST', `/api/process?doll=${dollId}&dx=abc`, Buffer.from('x'))).status).toBe(400);
    const red = (await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#ff0000' } }).png().toBuffer()).toString('base64');
    expect((await call('POST', '/api/items', { dollId, category: 'トップス', name: '../x', png: red })).status).toBe(400);
    expect((await call('POST', '/api/items', { dollId, category: 'トップス', name: 'a', png: 'AAAA' })).status).toBe(400);
    expect((await ok<{ dolls: { items: unknown[] }[] }>('GET', '/api/content')).dolls[0].items).toEqual([]);
  });
  it('カテゴリと背景', async () => {
    await ok('PUT', '/api/categories', { dollId, category: { label: 'かばん', layer: 12, menuOrder: 11, overlap: true, movable: false } });
    await ok('POST', '/api/categories/order', { dollId, order: [{ id: 'かばん', layer: 3, menuOrder: 0 }] });
    // 同じ名前の「新しいカテゴリ」は、既存の設定を上書きせずに断る
    expect((await call('PUT', '/api/categories', { dollId, category: { label: 'ドレス', layer: 11, menuOrder: 11, overlap: false, movable: false } })).status).toBe(409);
    // 一部の項目だけを変えられる
    await ok('PATCH', '/api/categories', { dollId, id: 'ドレス', change: { overlap: true } });
    const dress = (await ok<{ dolls: { categories: { id: string; layer: number; overlap: boolean }[] }[] }>('GET', '/api/content')).dolls[0].categories.find((c) => c.id === 'ドレス');
    expect(dress).toMatchObject({ layer: 4, overlap: true });
    expect((await call('PUT', '/api/categories', { dollId, category: { label: 'x', layer: 'a', menuOrder: 0, overlap: false, movable: false } })).status).toBe(400);
    await ok('DELETE', `/api/categories?doll=${dollId}&id=かばん`);
    const bg = await ok<{ id: string }>('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    expect(bg.id).toBe('bg/そら');
    await ok('DELETE', `/api/backgrounds?id=${encodeURIComponent(bg.id)}`);
  });
});

describe('テーマからの自動生成', () => {
  const plan = () => ok<{ items: { category: string; name: string; description: string; colors: string[] }[]; maxImages: number }>('POST', '/api/plan', { dollId, theme: 'うみ', count: 5 });
  type JobView = { done: boolean; candidates: { status: string; attempts: number; notes: string[]; hasImage: boolean; item: { name: string } }[] };

  it('キーが無ければ 503 で、理由を返す', async () => {
    makeApi({ text: null, image: fakeImage });
    expect(await errorOf(call('POST', '/api/plan', { dollId, theme: 'うみ', count: 3 }))).toMatchObject({ status: 503, error: expect.stringMatching(/ANTHROPIC_API_KEY/) });
    makeApi({ text: fakeText, image: null });
    expect((await errorOf(call('POST', '/api/plan', { dollId, theme: 'うみ', count: 3 }))).error).toMatch(/GEMINI_API_KEY/);
  });
  it('企画: 無いカテゴリの品目は除かれ、最大枚数の見積もりが付く', async () => {
    const p = await plan();
    expect(p.items.map((i) => i.name)).toEqual(['あかいシャツ', 'みどりのシャツ']);
    expect(p.maxImages).toBe(4);
    expect((await call('POST', '/api/plan', { dollId, theme: ' ', count: 3 })).status).toBe(400);
    expect((await call('POST', '/api/plan', { dollId, theme: 'x', count: 6 })).status).toBe(400); // 1 回の上限 10 枚 ÷ 2 回 = 5 点まで
  });
  it('企画: 既にある素材の一覧は渡さず、キャラクター名などを書かないよう指示し、選んだ絵柄を渡す', async () => {
    await ok('POST', '/api/items', { dollId, category: 'トップス', name: 'もとからあるふく', png: (await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#c81e28' } }).png().toBuffer()).toString('base64') });
    await ok('POST', '/api/plan', { dollId, theme: 'うみ', count: 1, styleId: 'pastel' });
    const prompt = textCalls[0].prompt;
    expect(prompt).not.toMatch(/もとからあるふく/);
    expect(prompt).toMatch(/Never mention the name of any real or fictional character/);
    expect(prompt).toMatch(/pastel colours/);
  });
  it('生成: 選んだ絵柄を画像 AI に渡す。くつは本物の脚の拡大図 1 枚に描かせ、候補に「隠す所」が付く', async () => {
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', {
      dollId,
      styleId: 'real',
      items: [
        { category: 'トップス', name: 'a', description: 'A red shirt.', colors: ['#c81e28'] },
        { category: 'くつ', name: 'b', description: 'Red shoes.', colors: ['#c81e28'] },
        { category: 'アクセサリー', name: 'c', description: 'A red bag.', colors: ['#c81e28'] },
      ],
    });
    await api.waitForJob(id);
    const shirt = imageCalls.find((c) => c.prompt.includes('red shirt'))!;
    const shoes = imageCalls.find((c) => c.prompt.includes('Red shoes'))!;
    expect(shirt.prompt).toMatch(/Semi-realistic/);
    expect(shirt.images).toHaveLength(1);
    expect(shirt.prompt).toMatch(/silhouette/);
    expect(shoes.images).toHaveLength(1);
    expect(shoes.prompt).toMatch(/lower legs and bare feet/);
    // アクセサリーは、もとの絵なしで、その物だけを描かせる（ドールに合わせない）
    const bag = imageCalls.find((c) => c.prompt.includes('red bag'))!;
    expect(bag.images).toHaveLength(0);
    expect(bag.prompt).toMatch(/on its own/);
    expect(bag.prompt).toMatch(/Semi-realistic/);
    expect(shoes.prompt).toMatch(/Semi-realistic/);
    const job = await ok<{ candidates: { hasImage: boolean; hasHide: boolean }[] }>('GET', `/api/jobs?id=${id}`);
    expect(job.candidates.map((c) => c.hasHide)).toEqual([false, true, false]);
    expect(job.candidates.map((c) => c.hasImage)).toEqual([true, true, true]);
    expect((await call('GET', `/api/jobs/image?id=${id}&index=1&kind=hide`)).type).toBe('image/png');
    expect((await call('GET', `/api/jobs/image?id=${id}&index=0&kind=hide`)).status).toBe(404);
    // 採用するとき、隠す所を添えて保存すると、一覧の品目に hide が付く（足もとにある）
    const img = async (kind: string) => ((await call('GET', `/api/jobs/image?id=${id}&index=1&kind=${kind}`)).body as Buffer).toString('base64');
    await ok('POST', '/api/items', { dollId, category: 'くつ', name: 'b', png: await img('png'), hide: await img('hide') });
    const saved = (await ok<{ dolls: { items: { hide?: { box: { y: number; h: number } } }[] }[] }>('GET', '/api/content')).dolls[0].items[0];
    expect(saved.hide).toBeDefined();
    expect(saved.hide!.box.y).toBeGreaterThan(800);
  }, 60_000);
  it('生成: 高解像度の元画像（studio/masters/）があれば、拡大図はそこから作る（同じ大きさの図になり、候補ができる）', async () => {
    const content = await ok<{ dolls: { image: { file: string; box: { w: number; h: number } } }[] }>('GET', '/api/content');
    const { file, box } = content.dolls[0].image;
    const masters = path.join(dir, 'content', 'studio', 'masters');
    await fs.mkdir(masters, { recursive: true });
    await sharp(path.join(dir, 'content', file)).resize(box.w * 2, box.h * 2, { fit: 'fill' }).webp({ lossless: true }).toFile(path.join(masters, `${path.basename(file, path.extname(file))}.webp`));
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'くつ', name: 'b', description: 'Red shoes.', colors: ['#c81e28'] }] });
    await api.waitForJob(id);
    const meta = await sharp(imageCalls[0].images[0]).metadata();
    expect([meta.width, meta.height]).toEqual([1024, 1024]);
    const job = await ok<{ candidates: { status: string; hasImage: boolean; hasHide: boolean }[] }>('GET', `/api/jobs?id=${id}`);
    expect(job.candidates[0]).toMatchObject({ hasImage: true, hasHide: true });
    expect(job.candidates[0].status).not.toBe('failed');
  }, 60_000);
  it('画像 AI に内容の決まりで断られたら、説明文を書き直して 1 回だけやり直す', async () => {
    let calls = 0;
    makeApi({
      text: fakeText,
      image: {
        async generate(input) {
          calls++;
          if (calls === 1) throw new AiError('Gemini API が内容の決まりにより断りました', 422, false, true);
          return fakeImage.generate(input);
        },
      },
    });
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'An Elsa dress.', colors: ['#c81e28'] }] });
    await api.waitForJob(id);
    const c = (await ok<JobView & { candidates: { item: { description: string } }[] }>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(calls).toBe(2);
    expect(c).toMatchObject({ status: 'passed', attempts: 2, hasImage: true });
    expect(c.item.description).toBe('A plain blue dress with ribbons.');
    expect(c.notes[0]).toMatch(/書き直しました.*An Elsa dress/);
    expect(imageCalls[0].prompt).toMatch(/plain blue dress/);
  }, 60_000);
  it('生成: 作り直すときのコメントは、画像 AI への頼みの文に入り、候補の説明文にも残る', async () => {
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A red shirt.', colors: ['#c81e28'], comment: 'そでを みじかく' }] });
    await api.waitForJob(id);
    const c = (await ok<JobView & { candidates: { item: { description: string } }[] }>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(imageCalls[0].prompt).toMatch(/A red shirt\.[\s\S]*そでを みじかく/);
    expect(c.item.description).toMatch(/そでを みじかく$/);
    expect((await call('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A red shirt.', colors: [], comment: 5 }] })).status).toBe(400);
  }, 60_000);
  it('生成: 候補ができ、合格し、採用するまで一覧には入らない', async () => {
    const p = await plan();
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: p.items });
    await api.waitForJob(id);
    const job = await ok<JobView>('GET', `/api/jobs?id=${id}`);
    expect(job.done).toBe(true);
    expect(job.candidates.map((c) => c.status)).toEqual(['passed', 'passed']);
    expect(job.candidates.every((c) => c.attempts === 1 && c.hasImage)).toBe(true);
    expect(await budget.usedToday()).toBe(2);
    // シルエット画像を添えて呼んでいる。緑の服のときは緑のシルエットを避けている
    expect(imageCalls).toHaveLength(2);
    const green = imageCalls.find((c) => c.prompt.includes('green shirt'))!;
    expect(green.prompt).not.toMatch(/silhouette of a doll on a flat pure white/);
    expect(green.prompt).not.toMatch(/flat pure bright green \(#00FF00\) silhouette/);
    expect((await ok<{ dolls: { items: unknown[] }[] }>('GET', '/api/content')).dolls[0].items).toEqual([]);
    // 採用 = 候補の画像を、ふつうの保存 API に渡す
    const image = await call('GET', `/api/jobs/image?id=${id}&index=0`);
    expect(image.type).toBe('image/png');
    await ok('POST', '/api/items', { dollId, category: 'トップス', name: 'あかいシャツ', png: (image.body as Buffer).toString('base64') });
    expect((await ok<{ dolls: { items: unknown[] }[] }>('GET', '/api/content')).dolls[0].items).toHaveLength(1);
    expect((await call('GET', `/api/jobs/image?id=${id}&index=9`)).status).toBe(404);
  }, 60_000);
  describe('うしろがみのカテゴリ', () => {
    const backHairItem = { category: 'うしろがみ', name: 'あかいうしろがみ', description: 'Long red back hair.', colors: ['#c81e28'] };
    const addBackHairCategory = () => ok('PUT', '/api/categories', { dollId, category: { label: 'うしろがみ', layer: -1, menuOrder: 12, overlap: false, movable: false } });

    it('自動では作らない（髪型と一緒にできる）: 画像を使わず、理由を残して失敗にする', async () => {
      await addBackHairCategory();
      const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [backHairItem] });
      await api.waitForJob(id);
      const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
      expect(c).toMatchObject({ status: 'failed', hasImage: false });
      expect(c.notes.join('')).toMatch(/髪型と一緒に作られます/);
      expect(imageCalls).toHaveLength(0);
      expect(await budget.usedToday()).toBe(0);
    }, 60_000);

    it('手持ちの絵を、うしろがみのカテゴリに保存することはできる（前髪・後ろ髪には分けない）', async () => {
      await addBackHairCategory();
      const png = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: await sharp({ create: { width: 300, height: 500, channels: 4, background: { r: 200, g: 30, b: 40, alpha: 1 } } }).png().toBuffer(), left: 362, top: 60 }])
        .png()
        .toBuffer();
      const saved = await ok<{ back?: unknown; category: string }>('POST', '/api/items', { dollId, category: 'うしろがみ', name: 'あかいうしろがみ', png: png.toString('base64') });
      expect(saved.category).toBe('うしろがみ');
      expect(saved.back).toBeUndefined();
    }, 60_000);
  });

  it('検品で不合格なら、直し方の指示を添えて 1 回だけ作り直し、合格すれば「合格」になる（作り直したことは注記に残る）', async () => {
    verdicts = [{ ok: false, reason: 'ティアラが頭より大きすぎます', fix: 'Draw the tiara much smaller, about as wide as the head.' }];
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [(await plan()).items[0]] });
    await api.waitForJob(id);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(c).toMatchObject({ status: 'passed', attempts: 2, hasImage: true });
    expect(c.notes).toHaveLength(1);
    expect(c.notes[0]).toMatch(/自動で作り直しました.*ティアラが頭より大きすぎます/);
    // 画像生成 AI には、検品が書いた英語の指示が伝わる
    expect(imageCalls).toHaveLength(2);
    expect(imageCalls[0].prompt).not.toMatch(/previous attempt/);
    expect(imageCalls[1].prompt).toMatch(/previous attempt[\s\S]*Draw the tiara much smaller, about as wide as the head\./);
    // 検品には、位置と大きさを見るように頼んでいる
    const inspect = textCalls.filter((t) => /quality inspector/.test(t.system));
    expect(inspect).toHaveLength(2);
    expect(inspect[0].prompt).toMatch(/misplaced/);
    expect(inspect[0].prompt).toMatch(/size is unnatural/);
  }, 60_000);
  it('検品で不合格なら、理由を添えて 1 回だけ作り直し、それでも不合格なら「注意あり」で残す', async () => {
    verdicts = [{ ok: false, reason: 'そでが欠けています' }, { ok: false, reason: 'まだ欠けています' }];
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [(await plan()).items[0]] });
    await api.waitForJob(id);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(c).toMatchObject({ status: 'flagged', attempts: 2, hasImage: true });
    expect(c.notes).toHaveLength(2);
    expect(c.notes[0]).toMatch(/自動で作り直しました/);
    expect(c.notes[1]).toBe('まだ欠けています');
    expect(imageCalls[1].prompt).toMatch(/そでが欠けています/);
    expect(await budget.usedToday()).toBe(2);
  }, 60_000);
  it('作り直しのあいだは「作成中」になり、作り直しが何も残さなければ前の回の画像を残す', async () => {
    verdicts = [{ ok: false, reason: 'そでが欠けています' }];
    const statuses: string[] = [];
    let calls = 0;
    let jobId = '';
    makeApi({
      text: fakeText,
      image: {
        async generate(input) {
          calls++;
          if (calls === 2) {
            statuses.push((await ok<JobView>('GET', `/api/jobs?id=${jobId}`)).candidates[0].status);
            return sharp({ create: { width: 600, height: 600, channels: 3, background: '#ffffff' } }).png().toBuffer(); // 何も描かれていない
          }
          return fakeImage.generate(input);
        },
      },
    });
    jobId = (await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A red shirt.', colors: ['#c81e28'] }] })).id;
    await api.waitForJob(jobId);
    expect(statuses).toEqual(['working']);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${jobId}`)).candidates[0];
    expect(c).toMatchObject({ status: 'flagged', attempts: 2, hasImage: true });
    expect(c.notes[0]).toBe('そでが欠けています');
    expect(c.notes[1]).toMatch(/作り直しは採用しませんでした/);
    const kept = (await call('GET', `/api/jobs/image?id=${jobId}&index=0`)).body as Buffer;
    expect((await sharp(kept).stats()).channels[3].max).toBe(255); // 1 回目の服が残っている
  }, 60_000);
  it('見た目の検品ができなかったら、画像は残し、作り直さない（もう 1 枚ぶん使わない）', async () => {
    makeApi({ text: { json: async <T,>(input: { prompt: string; schema: Record<string, unknown> }) => {
      if ('ok' in ((input.schema.properties ?? {}) as object)) throw new AiError('Claude API がこの依頼を受け付けませんでした', 422);
      return fakeText.json<T>(input as Parameters<TextAi['json']>[0]);
    } }, image: fakeImage });
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A red shirt.', colors: ['#c81e28'] }] });
    await api.waitForJob(id);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(c).toMatchObject({ status: 'flagged', attempts: 1, hasImage: true });
    expect(c.notes[0]).toMatch(/検品ができませんでした/);
    expect(await budget.usedToday()).toBe(1);
  }, 60_000);
  it('既定は 2 回まで（作り直し 1 回）', async () => {
    makeApi(undefined, undefined, null);
    expect((await ok<{ budget: { maxAttempts: number } }>('GET', '/api/status')).budget.maxAttempts).toBe(2);
  });
  it('1 回までにすると作り直さない: 検品で不合格でも 1 枚だけで「注意あり」になる。断られたときの書き直しは 1 回だけ行う', async () => {
    makeApi(undefined, undefined, 1);
    verdicts = [{ ok: false, reason: 'そでが欠けています' }];
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A red shirt.', colors: ['#c81e28'] }] });
    await api.waitForJob(id);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(c).toMatchObject({ status: 'flagged', attempts: 1, hasImage: true, notes: ['そでが欠けています'] });
    expect(imageCalls).toHaveLength(1);

    let calls = 0;
    makeApi({ text: fakeText, image: { generate: async (input) => (++calls === 1 ? Promise.reject(new AiError('断りました', 422, false, true)) : fakeImage.generate(input)) } }, undefined, 1);
    const second = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'b', description: 'An Elsa dress.', colors: ['#c81e28'] }] });
    await api.waitForJob(second.id);
    expect((await ok<JobView>('GET', `/api/jobs?id=${second.id}`)).candidates[0]).toMatchObject({ status: 'passed', attempts: 2 });
    expect(calls).toBe(2);
  }, 60_000);
  it('画像生成が失敗したら、候補は「失敗」になり、理由が残る', async () => {
    makeApi({ text: fakeText, image: { generate: async () => { throw new AiError('Gemini API のキーが正しくありません', 500); } } });
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A shirt.', colors: [] }] });
    await api.waitForJob(id);
    const c = (await ok<JobView>('GET', `/api/jobs?id=${id}`)).candidates[0];
    expect(c).toMatchObject({ status: 'failed', attempts: 1, hasImage: false });
    expect(c.notes[0]).toMatch(/キー/);
  });
  it('上限: 1 回の実行の上限を超える品目数は、始める前に 429', async () => {
    const items = (await plan()).items;
    makeApi(undefined, { perDay: 20, perRun: 3 });
    expect(await errorOf(call('POST', '/api/jobs', { dollId, items }))).toMatchObject({ status: 429, error: expect.stringMatching(/最大 3 枚/) });
    expect(imageCalls).toHaveLength(0);
  });
  it('上限: 今日の上限を超えたら、それ以上は作らない', async () => {
    const item = (await plan()).items[0];
    makeApi(undefined, { perDay: 4, perRun: 4 });
    const first = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [item, { ...item, name: 'べつ' }] });
    await api.waitForJob(first.id);
    expect(await budget.usedToday()).toBe(2);
    await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [item] }).then((j) => api.waitForJob(j.id));
    expect(await errorOf(call('POST', '/api/jobs', { dollId, items: [item] }))).toMatchObject({ status: 429, error: expect.stringMatching(/今日の上限/) });
    expect(imageCalls).toHaveLength(3);
  }, 60_000);
  it('背景: 案を作って生成し、採用すると背景に入る', async () => {
    const { id } = await ok<{ id: string }>('POST', '/api/background-jobs', { theme: 'うみ', count: 2 });
    await api.waitForJob(id);
    const job = await ok<JobView & { kind: string }>('GET', `/api/jobs?id=${id}`);
    expect(job.kind).toBe('backgrounds');
    expect(job.candidates.map((c) => [c.item.name, c.status])).toEqual([['うみべ', 'passed'], ['おしろ', 'passed']]);
    const image = (await call('GET', `/api/jobs/image?id=${id}&index=0`)).body as Buffer;
    expect((await sharp(image).metadata()).width).toBe(1024);
    const bg = await ok<{ id: string }>('POST', '/api/backgrounds?name=うみべ', image);
    expect(bg.id).toBe('bg/うみべ');
    expect((await call('POST', '/api/background-jobs', { theme: 'x', count: 11 })).status).toBe(400);
    // ひろば用（v0.92.0）: 地面を広く、地平線を まん中に、と頼む。ふつうの背景には、付けない
    expect(textCalls.some((t) => /plaza where many small dolls/.test(t.system + t.prompt))).toBe(false);
    expect(imageCalls.some((c) => /far edge of the walkable ground .* about 45% of the way down from the top/.test(c.prompt))).toBe(false);
    const wide = await ok<{ id: string }>('POST', '/api/background-jobs', { theme: 'こうえん', count: 1, plaza: true });
    await api.waitForJob(wide.id);
    expect(textCalls.some((t) => /plaza where many small dolls/.test(t.system + t.prompt))).toBe(true);
    expect(imageCalls.at(-1)!.prompt).toMatch(/far edge of the walkable ground .* about 45% of the way down from the top/);
  });
});

describe('公開', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' }).toString();

  it('git の作業フォルダでなければ 409。保存した内容は残る', async () => {
    const r = await errorOf(call('POST', '/api/publish', {}));
    expect(r.status).toBe(409);
    expect(r.error).toMatch(/残っています/);
    expect((await ok<{ dolls: unknown[] }>('GET', '/api/content')).dolls).toHaveLength(1);
  });
  it('commit して push する。不要な画像は先に消す', async () => {
    const content = path.join(dir, 'content');
    const remote = path.join(dir, 'remote.git');
    execFileSync('git', ['init', '--bare', '-q', remote]);
    git(content, 'init', '-q', '-b', 'main');
    git(content, 'config', 'user.name', 't');
    git(content, 'config', 'user.email', 't@example.com');
    git(content, 'remote', 'add', 'origin', remote);
    git(content, 'add', '-A');
    git(content, 'commit', '-q', '-m', 'first');
    git(content, 'push', '-q', '-u', 'origin', 'main');
    await ok('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    expect((await ok<{ git: { isRepo: boolean; changedFiles: number } }>('GET', '/api/status')).git).toMatchObject({ isRepo: true, changedFiles: 3 });
    const r = await ok<{ log: string }>('POST', '/api/publish', { message: 'そらを追加' });
    expect(r.log).toMatch(/そらを追加/);
    expect(git(remote, 'log', '--oneline', 'main').trim().split('\n')).toHaveLength(2);
    expect((await ok<{ git: { changedFiles: number } }>('GET', '/api/status')).git.changedFiles).toBe(0);
  });
  it('push 先が無ければ 502。変更は commit されて残り、もう一度押せる', async () => {
    const content = path.join(dir, 'content');
    git(content, 'init', '-q', '-b', 'main');
    git(content, 'config', 'user.name', 't');
    git(content, 'config', 'user.email', 't@example.com');
    const r = await errorOf(call('POST', '/api/publish', {}));
    expect(r.status).toBe(502);
    expect(r.error).toMatch(/もう一度/);
    expect((await ok<{ dolls: unknown[] }>('GET', '/api/content')).dolls).toHaveLength(1);
    expect((await errorOf(call('POST', '/api/publish', {}))).status).toBe(502);
  });
});

describe('公開されている素材の取り込み', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' }).toString();
  // 素材フォルダを git にして公開先を作り、別の場所（ほかの PC やクラウド）から、ドールを 1 体足して公開する
  async function publishFromElsewhere(): Promise<void> {
    const content = path.join(dir, 'content');
    const remote = path.join(dir, 'remote.git');
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remote]);
    git(content, 'init', '-q', '-b', 'main');
    git(content, 'config', 'user.name', 't');
    git(content, 'config', 'user.email', 't@example.com');
    git(content, 'remote', 'add', 'origin', remote);
    git(content, 'add', '-A');
    git(content, 'commit', '-q', '-m', 'first');
    git(content, 'push', '-q', '-u', 'origin', 'main');
    const other = path.join(dir, 'other');
    execFileSync('git', ['clone', '-q', remote, other]);
    const elsewhere = new StudioApi({ contentDir: other, ai: { text: null, image: null }, budget });
    await elsewhere.store.addDoll({ name: 'あたらしいドール', data: await dollPng() });
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'ドールを追加');
    git(other, 'push', '-q');
  }
  type Sync = { state: string; updated: boolean; behind: number; message: string };
  const dollNames = async () => (await ok<{ dolls: { name: string }[] }>('GET', '/api/content')).dolls.map((d) => d.name);

  it('ほかの場所から公開されたドールが、取り込むと一覧に出る', async () => {
    await publishFromElsewhere();
    expect(await dollNames()).toEqual(['テスト']);
    const r = await ok<Sync>('POST', '/api/sync', {});
    expect(r).toMatchObject({ state: 'updated', updated: true, behind: 0 });
    expect(r.message).toMatch(/1 件/);
    expect(await dollNames()).toEqual(['テスト', 'あたらしいドール']);
    // もう一度は、何もしない
    expect(await ok<Sync>('POST', '/api/sync', {})).toMatchObject({ state: 'latest', updated: false, behind: 0 });
  });

  it('未公開の変更があっても、それを残したまま取り込む（作者の PC: 服を消したあと、クラウドからドールが公開された）', async () => {
    // 公開する前に、服を 2 点入れておく
    const png = async (color: string) => (await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await sharp({ create: { width: 200, height: 100, channels: 4, background: color } }).png().toBuffer(), left: 400, top: 300 }]).png().toBuffer()).toString('base64');
    const keep = await ok<{ id: string }>('POST', '/api/items', { dollId, category: 'トップス', name: 'のこす', png: await png('#ff0000') });
    const gone = await ok<{ id: string }>('POST', '/api/items', { dollId, category: 'トップス', name: 'けす', png: await png('#0000ff') });
    await publishFromElsewhere();
    // 手元の未公開の変更: 服を 1 点消す、背景を 1 枚足す、型紙を保存する
    await ok('DELETE', `/api/items?id=${encodeURIComponent(gone.id)}`);
    await ok('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    const template = await ok<{ parts: Record<string, unknown>; regions: Record<string, unknown> }>('GET', `/api/template?doll=${encodeURIComponent(dollId)}`);
    await ok('PUT', '/api/template', { dollId, template });

    const r = await ok<Sync>('POST', '/api/sync', {});
    expect(r).toMatchObject({ state: 'updated', updated: true, behind: 0 });
    expect(r.message).toMatch(/1 件/);
    expect(r.message).toMatch(/未公開の変更/);
    // 公開されたドールが入り、手元の変更（消した服・足した背景・型紙）は残っている
    const content = await ok<{ dolls: { name: string; items: { id: string }[] }[]; backgrounds: { name: string }[] }>('GET', '/api/content');
    expect(content.dolls.map((d) => d.name)).toEqual(['テスト', 'あたらしいドール']);
    expect(content.dolls[0].items.map((i) => i.id)).toEqual([keep.id]);
    expect(content.backgrounds.map((b) => b.name)).toEqual(['そら']);
    expect(await api.store.readStudioData<Record<string, unknown>>('templates', {})).toHaveProperty(dollId);
    // 未公開の変更として残っていて、そのまま公開できる
    const status = await ok<{ git: { behind: number; changedFiles: number } }>('GET', '/api/status');
    expect(status.git.behind).toBe(0);
    expect(status.git.changedFiles).toBeGreaterThan(0);
    await ok('POST', '/api/publish', { message: 'まとめて公開' });
    expect(git(path.join(dir, 'remote.git'), 'log', '--oneline', 'main').trim().split('\n')).toHaveLength(3);
    const published = JSON.parse(git(path.join(dir, 'remote.git'), 'show', 'main:manifest.json')) as { dolls: { name: string; items: unknown[] }[] };
    expect(published.dolls.map((d) => [d.name, d.items.length])).toEqual([['テスト', 1], ['あたらしいドール', 0]]);
    // 取り込む前の一覧は、控えとして残してある
    const backups = await fs.readdir(path.join(dir, 'content', '.git', 'studio-backup'));
    expect(backups).toHaveLength(1);
  }, 60_000);

  it('取り込みが同時に 2 回呼ばれても、1 回だけ行う（画面を開いたときの処理は、開発用の設定で 2 回走る）', async () => {
    await publishFromElsewhere();
    await ok('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    const [a, b] = await Promise.all([ok<Sync>('POST', '/api/sync', {}), ok<Sync>('POST', '/api/sync', {})]);
    expect(a).toMatchObject({ state: 'updated', behind: 0 });
    expect(b).toEqual(a);
    expect(await dollNames()).toEqual(['テスト', 'あたらしいドール']);
    expect(await fs.readdir(path.join(dir, 'content', '.git', 'studio-backup'))).toHaveLength(1);
    // 終わったあとは、また新しく確かめる
    expect(await ok<Sync>('POST', '/api/sync', {})).toMatchObject({ state: 'latest' });
  }, 60_000);

  it('公開のときも、先に取り込む（公開先のほうが新しくても、公開が失敗しない）', async () => {
    await publishFromElsewhere();
    await ok('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    const r = await ok<{ log: string }>('POST', '/api/publish', {});
    expect(r.log).toMatch(/取り込みました/);
    const published = JSON.parse(git(path.join(dir, 'remote.git'), 'show', 'main:manifest.json')) as { dolls: { name: string }[]; backgrounds: { name: string }[] };
    expect(published.dolls.map((d) => d.name)).toEqual(['テスト', 'あたらしいドール']);
    expect(published.backgrounds.map((b) => b.name)).toEqual(['そら']);
  }, 60_000);

  it('手元にだけある記録（push できなかった公開）があるときは、取り込まずに知らせる。手元は変えない', async () => {
    await publishFromElsewhere();
    const content = path.join(dir, 'content');
    await ok('POST', '/api/backgrounds?name=そら', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#aaccff' } }).png().toBuffer());
    git(content, 'add', '-A');
    git(content, 'commit', '-q', '-m', 'push していない公開');
    await ok('POST', '/api/backgrounds?name=うみ', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#2060c0' } }).png().toBuffer());
    const before = await fs.readFile(path.join(content, 'manifest.json'), 'utf8');
    const r = await ok<Sync>('POST', '/api/sync', {});
    expect(r).toMatchObject({ state: 'blocked', updated: false, behind: 1 });
    expect(await fs.readFile(path.join(content, 'manifest.json'), 'utf8')).toBe(before);
    expect(await dollNames()).toEqual(['テスト']);
    expect((await ok<{ git: { behind: number } }>('GET', '/api/status')).git.behind).toBe(1);
  }, 60_000);

  it('git の作業フォルダでない・公開先が無いときは、何もしない（エラーにしない）', async () => {
    expect(await ok<Sync>('POST', '/api/sync', {})).toMatchObject({ state: 'no-repo', updated: false, behind: 0 });
    const content = path.join(dir, 'content');
    git(content, 'init', '-q', '-b', 'main');
    expect(['latest', 'offline']).toContain((await ok<Sync>('POST', '/api/sync', {})).state);
    expect((await ok<{ git: { behind: number } }>('GET', '/api/status')).git.behind).toBe(0);
  });
});


describe('セット', () => {
  type SetPlan = { items: { category: string; name: string; colors: string[] }[]; set: { id: string; name: string }; missing: string[]; maxImages: number };
  const planSet = (categories: string[]) => ok<SetPlan>('POST', '/api/plan', { dollId, theme: 'うみ', set: true, categories });
  const png = async () => (await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#c81e28' } }).png().toBuffer()).toString('base64');
  const dollNow = async () => (await ok<{ dolls: { sets?: { id: string; name: string }[]; items: { id: string; name: string; set?: string }[] }[] }>('GET', '/api/content')).dolls[0];

  it('企画: 頼んだカテゴリごとに 1 点（頼んだ順）。返ってこなかったカテゴリは missing。セットの名前と新しい ID が付く', async () => {
    const p = await planSet(['トップス', 'アクセサリー', 'くつ']);
    expect(p.items.map((i) => `${i.category}:${i.name}`)).toEqual(['トップス:あおいシャツ', 'アクセサリー:かいがら']);
    expect(p.missing).toEqual(['くつ']);
    expect(p.set).toEqual({ id: `${dollId}/セット/うみのセット`, name: 'うみのセット' });
    expect(p.maxImages).toBe(4);
    // 崩れた色の並び（1 つの文字列に 3 色）からも、色を取り出す
    expect(p.items[1].colors).toEqual(['#48d1cc', '#f5f5f0', '#1e3f66']);
    // 企画には、頼んだカテゴリと「そろえた 1 組」の指示が入る
    const prompt = textCalls.at(-1)!.prompt;
    expect(prompt).toMatch(/exactly one item for each/i);
    expect(prompt).toMatch(/- トップス/);
    expect(prompt).toMatch(/Never mention the name of any real or fictional character/);
  });
  it('企画: うしろがみのカテゴリは頼めない。カテゴリが違えば、同じ名前の服があってもよい。セットの名前が無ければ、テーマから付ける', async () => {
    await ok('PUT', '/api/categories', { dollId, category: { label: 'うしろがみ', layer: -1, menuOrder: 20, overlap: false, movable: false } });
    const custom: TextAi = {
      async json<T>(input: { prompt: string }): Promise<T> {
        textCalls.push({ system: '', prompt: input.prompt });
        return {
          name: '  ',
          items: [
            { category: 'トップス', name: 'おそろい', description: 'A shirt.', colors: [] },
            { category: 'アクセサリー', name: 'おそろい', description: 'A ribbon.', colors: [] },
            { category: 'うしろがみ', name: 'うしろ', description: 'Hair.', colors: [] },
          ],
        } as T;
      },
    };
    makeApi({ text: custom, image: fakeImage });
    const p = await ok<SetPlan>('POST', '/api/plan', { dollId, theme: 'うみ/そら', set: true, categories: ['トップス', 'アクセサリー', 'うしろがみ'] });
    expect(p.items.map((i) => `${i.category}:${i.name}`)).toEqual(['トップス:おそろい', 'アクセサリー:おそろい']);
    expect(p.missing).toEqual([]);
    expect(textCalls.at(-1)!.prompt).not.toMatch(/- うしろがみ/);
    expect(p.set.name).toBe('うみそらのセット');
  });
  it('企画: 長すぎるセットの名前は切り、切った所の空白は残さない', async () => {
    const custom: TextAi = {
      async json<T>(): Promise<T> {
        return {
          name: `${'あ'.repeat(23)} いうえお`,
          items: [
            { category: 'トップス', name: 'a', description: 'A shirt.', colors: [] },
            { category: 'アクセサリー', name: 'b', description: 'A ribbon.', colors: [] },
          ],
        } as T;
      },
    };
    makeApi({ text: custom, image: fakeImage });
    const p = await ok<SetPlan>('POST', '/api/plan', { dollId, theme: 'うみ', set: true, categories: ['トップス', 'アクセサリー'] });
    expect(p.set.name).toBe('あ'.repeat(23));
  });
  it('企画: カテゴリは 2 個以上で、1 回の上限に収まる数まで。無いカテゴリは数えない', async () => {
    expect((await call('POST', '/api/plan', { dollId, theme: 'うみ', set: true, categories: ['トップス'] })).status).toBe(400);
    expect((await call('POST', '/api/plan', { dollId, theme: 'うみ', set: true, categories: ['トップス', 'ない'] })).status).toBe(400);
    expect((await call('POST', '/api/plan', { dollId, theme: 'うみ', set: true })).status).toBe(400);
    // 1 回の上限 10 枚 ÷ 2 回 = 5 点まで
    const many = ['トップス', 'アクセサリー', 'くつ', 'ボトムス', 'ぼうし', 'ソックス'];
    expect((await errorOf(call('POST', '/api/plan', { dollId, theme: 'うみ', set: true, categories: many }))).error).toMatch(/5/);
  });
  it('同じ名前のセットがもうあれば、ID に -2 が付く', async () => {
    const first = await planSet(['トップス', 'アクセサリー']);
    await ok('POST', '/api/items', { dollId, category: 'トップス', name: 'あおいシャツ', png: await png(), set: first.set });
    expect((await planSet(['トップス', 'アクセサリー'])).set.id).toBe(`${dollId}/セット/うみのセット-2`);
  });
  it('生成: セットを渡すと、進み具合と一緒に返る。形が違えば 400', async () => {
    const p = await planSet(['トップス', 'アクセサリー']);
    const { id } = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: p.items.map((i) => ({ ...i, description: 'A thing.' })), set: p.set });
    expect((await ok<{ set?: object }>('GET', `/api/jobs?id=${id}`)).set).toEqual(p.set);
    await api.waitForJob(id);
    expect((await call('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A thing.', colors: [] }], set: { id: '', name: 'x' } })).status).toBe(400);
    // セット無しの生成には、set が付かない
    const plain = await ok<{ id: string }>('POST', '/api/jobs', { dollId, items: [{ category: 'トップス', name: 'a', description: 'A thing.', colors: [] }] });
    expect(await ok<object>('GET', `/api/jobs?id=${plain.id}`)).not.toHaveProperty('set');
    await api.waitForJob(plain.id);
  }, 60_000);
  it('保存: セットを付けて保存すると一覧に入り、外す・名前を変える・最後の 1 点を消すとセットも消える', async () => {
    const set = { id: `${dollId}/セット/うみ`, name: 'うみ' };
    const a = await ok<{ id: string; set?: string }>('POST', '/api/items', { dollId, category: 'トップス', name: 'シャツ', png: await png(), set });
    const b = await ok<{ id: string; set?: string }>('POST', '/api/items', { dollId, category: 'アクセサリー', name: 'かいがら', png: await png(), set });
    expect(a.set).toBe(set.id);
    expect((await dollNow()).sets).toEqual([set]);
    expect(await ok<{ name: string }>('PATCH', '/api/sets', { dollId, id: set.id, name: 'なつのうみ' })).toEqual({ id: set.id, name: 'なつのうみ' });
    expect((await call('PATCH', '/api/sets', { dollId, id: 'ない', name: 'x' })).status).toBe(404);
    expect(await ok<object>('PATCH', '/api/items', { id: a.id, set: null })).not.toHaveProperty('set');
    expect((await dollNow()).sets).toEqual([{ id: set.id, name: 'なつのうみ' }]);
    await ok('DELETE', `/api/items?id=${encodeURIComponent(b.id)}`);
    expect(await dollNow()).not.toHaveProperty('sets');
    // 形の違うセットは 400
    expect((await call('POST', '/api/items', { dollId, category: 'トップス', name: 'x', png: await png(), set: { id: 'a/../b', name: 'x' } })).status).toBe(400);
  });
});
