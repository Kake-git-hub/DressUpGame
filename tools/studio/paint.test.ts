// @vitest-environment node
/**
 * ペイントソフトでの手直し（.ora の読み書き・書き出し・読み直し・保存済みの服への反映）のテスト
 * ソフトは起動しない（開き方を偽物にして、ファイルを直接書き換える）
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioApi } from './api.ts';
import { Budget } from './budget.ts';
import { layerOnCanvas, readOra, writeOra, zipRead, zipWrite } from './ora.ts';
import { BACK_LAYER, DOLL_LAYER, ITEM_LAYER, PaintSessions, SOURCE_LAYER, findKrita } from './paint.ts';

const W = 120;
const H = 200;
const blank = { create: { width: W, height: H, channels: 4 as const, background: { r: 0, g: 0, b: 0, alpha: 0 } } };
// (x, y) に w × h の四角を 1 つ描いた、キャンバスの大きさの PNG
const rectPng = (x: number, y: number, w: number, h: number, color: string) =>
  sharp(blank)
    .composite([{ input: { create: { width: w, height: h, channels: 4, background: color } }, left: x, top: y }])
    .png()
    .toBuffer();
const alphaAt = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * 4 + 3];
};

let dir: string;
let opened: string[];
const opener = async (file: string) => {
  opened.push(file);
  return 'にせのソフト';
};
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paint-'));
  opened = [];
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('ZIP と OpenRaster', () => {
  it('書いた ZIP を読める。先頭は無圧縮の mimetype', async () => {
    const zip = zipWrite([
      { name: 'mimetype', data: Buffer.from('image/openraster'), store: true },
      { name: 'あ/b.txt', data: Buffer.from('こんにちは'.repeat(100)) },
    ]);
    expect(zip.subarray(30, 38).toString()).toBe('mimetype');
    expect(zip.subarray(38, 54).toString()).toBe('image/openraster');
    const files = zipRead(zip);
    expect(files.get('あ/b.txt')!.toString()).toBe('こんにちは'.repeat(100));
    expect(() => zipRead(Buffer.from('zip ではない'))).toThrow();
  });

  it('レイヤーの名前・見える見えない・順番が、書いて読んで同じ', async () => {
    const ora = await writeOra(W, H, [
      { name: '服 <"&>', png: await rectPng(10, 10, 20, 20, '#ff0000') },
      { name: 'ドール', png: await rectPng(0, 0, W, H, '#00ff00'), visible: false },
    ]);
    const read = readOra(ora);
    expect([read.width, read.height]).toEqual([W, H]);
    expect(read.layers.map((l) => [l.name, l.visible])).toEqual([['服 <"&>', true], ['ドール', false]]);
    expect(zipRead(ora).has('mergedimage.png')).toBe(true);
  });

  it('切りつめて保存されたレイヤー（x・y つき。キャンバスからはみ出す分も）を、キャンバスに置ける', async () => {
    const small = await sharp({ create: { width: 30, height: 30, channels: 4, background: '#0000ff' } }).png().toBuffer();
    const placed = await layerOnCanvas({ name: '服', png: small, x: 100, y: -10 }, W, H);
    expect((await sharp(placed).metadata()).width).toBe(W);
    expect(await alphaAt(placed, 110, 5)).toBe(255);
    expect(await alphaAt(placed, 99, 5)).toBe(0);
    expect(await alphaAt(placed, 110, 25)).toBe(0);
    // 全部がキャンバスの外
    expect(await alphaAt(await layerOnCanvas({ name: '服', png: small, x: 500, y: 0 }, W, H), 110, 5)).toBe(0);
  });
});

describe('書き出しと読み直し', () => {
  const input = async () => ({ name: 'あか/い:シャツ', item: await rectPng(40, 50, 40, 60, '#c81e28'), doll: await rectPng(30, 10, 60, 180, '#f0c8a8'), source: await rectPng(0, 0, W, H, '#00ff00') });

  it('ora: 服・ドール・元の画像のレイヤーで書き出して、ソフトで開く。変わるまでは version が同じ', async () => {
    const paint = new PaintSessions(dir, opener);
    const session = await paint.open({ ...(await input()), format: 'ora' });
    expect(session.app).toBe('にせのソフト');
    expect(opened).toEqual([session.file]);
    expect(path.basename(session.file)).toBe('あかいシャツ.ora'); // ファイル名に使えない字は除く
    const ora = readOra(await fs.readFile(session.file));
    expect(ora.layers.map((l) => [l.name, l.visible])).toEqual([[ITEM_LAYER, true], [DOLL_LAYER, true], [SOURCE_LAYER, false]]);
    expect(await paint.version(session.id)).toBe(session.version);
    // 直す前に読めば、書き出した服そのもの
    expect(await alphaAt(await paint.image(session.id), 60, 80)).toBe(255);
  });

  it('ora: ソフトが上書きしたファイルから、服のレイヤーだけを読む（切りつめ・グループ・複製にも耐える）', async () => {
    const paint = new PaintSessions(dir, opener);
    const session = await paint.open({ ...(await input()), format: 'ora' });
    // Krita の保存のまね: 服は中身のある所だけに切りつめて x・y を書き、グループに入れ、名前に (1) が付いた複製もある
    const cropped = await sharp({ create: { width: 20, height: 30, channels: 4, background: '#c81e28' } }).png().toBuffer();
    const copy = await sharp({ create: { width: 10, height: 10, channels: 4, background: '#c81e28' } }).png().toBuffer();
    const xml = `<?xml version='1.0' encoding='UTF-8'?>
<image w="${W}" h="${H}"><stack>
 <stack name="グループ"><layer name="${ITEM_LAYER} (1)" src="data/copy.png" x="5" y="5" visibility="visible"/>
 <layer name='${ITEM_LAYER}' src='data/item.png' x='50' y='60' visibility='visible'/></stack>
 <layer name="${DOLL_LAYER}" src="data/doll.png" x="0" y="0"/>
</stack></image>`;
    await new Promise((r) => setTimeout(r, 20));
    await fs.writeFile(
      session.file,
      zipWrite([
        { name: 'mimetype', data: Buffer.from('image/openraster'), store: true },
        { name: 'stack.xml', data: Buffer.from(xml) },
        { name: 'data/item.png', data: cropped },
        { name: 'data/copy.png', data: copy },
        { name: 'data/doll.png', data: (await input()).doll },
      ]),
    );
    expect(await paint.version(session.id)).not.toBe(session.version);
    const image = await paint.image(session.id);
    expect((await sharp(image).metadata()).height).toBe(H);
    expect(await alphaAt(image, 60, 80)).toBe(255); // 切りつめた服
    expect(await alphaAt(image, 45, 80)).toBe(0); // 消した所
    expect(await alphaAt(image, 8, 8)).toBe(255); // 複製の分も重ねる
    expect(await alphaAt(image, 35, 150)).toBe(0); // ドールは入らない
  });

  it('ora: 服のレイヤーが無い・大きさが違う・壊れている、は理由を返す', async () => {
    const paint = new PaintSessions(dir, opener);
    const session = await paint.open({ ...(await input()), format: 'ora' });
    await fs.writeFile(session.file, await writeOra(W, H, [{ name: '結合', png: (await input()).item }]));
    await expect(paint.image(session.id)).rejects.toThrow(/レイヤーが見つかりません/);
    await fs.writeFile(session.file, await writeOra(W + 10, H, [{ name: ITEM_LAYER, png: (await input()).item }]));
    await expect(paint.image(session.id)).rejects.toThrow(/大きさが変わっています/);
    await fs.writeFile(session.file, 'こわれた');
    await expect(paint.image(session.id)).rejects.toThrow(/読めませんでした/);
    await fs.rm(session.file);
    await expect(paint.version(session.id)).rejects.toThrow(/無くなっています/);
    await expect(paint.version('ない')).rejects.toThrow(/見つかりません/);
  });

  it('png: 服だけの PNG と、見本のドールを書き出す。上書きされた PNG を読む', async () => {
    const paint = new PaintSessions(dir, opener);
    const session = await paint.open({ ...(await input()), format: 'png' });
    expect(path.basename(session.file)).toBe('あかいシャツ.png');
    expect((await fs.readdir(path.dirname(session.file))).sort()).toEqual(['あかいシャツ.png', '見本-ドール.png', '見本-元の画像.png'].sort());
    await fs.writeFile(session.file, await rectPng(0, 0, 10, 10, '#000000'));
    expect(await alphaAt(await paint.image(session.id), 5, 5)).toBe(255);
    await fs.writeFile(session.file, await sharp({ create: { width: 50, height: 50, channels: 4, background: '#000000' } }).png().toBuffer());
    await expect(paint.image(session.id)).rejects.toThrow(/大きさが変わっています/);
  });

  it('ソフトを起動できなくても、ファイルは書き出して、その場所を返す', async () => {
    const paint = new PaintSessions(dir, async () => {
      throw new Error('ENOENT');
    });
    const session = await paint.open({ ...(await input()), format: 'ora' });
    expect(session.app).toBeNull();
    expect(session.note).toContain('起動できませんでした');
    expect((await fs.stat(session.file)).size).toBeGreaterThan(100);
  });

  it('大きさの違う絵は断る', async () => {
    const paint = new PaintSessions(dir, opener);
    const bad = await sharp({ create: { width: 50, height: 50, channels: 4, background: '#000000' } }).png().toBuffer();
    await expect(paint.open({ ...(await input()), doll: bad, format: 'ora' })).rejects.toThrow(/大きさが違います/);
  });
});

describe('Krita を探す', () => {
  it('Linux: PATH にあれば、それ。無ければ null', async () => {
    await fs.writeFile(path.join(dir, 'krita'), '');
    expect(findKrita({ PATH: `/nowhere${path.delimiter}${dir}` }, 'linux')).toEqual({ command: path.join(dir, 'krita'), args: [] });
    expect(findKrita({ PATH: '/nowhere' }, 'linux')).toBeNull();
  });
  it('Windows: Program Files の Krita (x64)', async () => {
    const exe = path.join(dir, 'Krita (x64)', 'bin', 'krita.exe');
    await fs.mkdir(path.dirname(exe), { recursive: true });
    await fs.writeFile(exe, '');
    expect(findKrita({ ProgramFiles: dir }, 'win32')).toEqual({ command: exe, args: [] });
    expect(findKrita({ ProgramFiles: path.join(dir, 'none') }, 'win32')).toBeNull();
  });
});

describe('API', () => {
  let api: StudioApi;
  let dollId: string;
  const call = async (method: string, target: string, body?: unknown) => {
    const url = new URL(target, 'http://localhost');
    return api.handle({ method, path: url.pathname, query: url.searchParams, host: 'localhost:5173', body: Buffer.isBuffer(body) ? body : Buffer.from(body === undefined ? '' : JSON.stringify(body)) });
  };
  const ok = async <T>(method: string, target: string, body?: unknown): Promise<T> => {
    const r = await call(method, target, body);
    expect(r.status, String(r.body)).toBe(200);
    return (r.type.startsWith('application/json') ? JSON.parse(String(r.body)) : r.body) as T;
  };
  const CW = 1024; // ドールのキャンバス（追加のときに、この大きさにそろう）
  const CH = 1024;
  const canvas = { create: { width: CW, height: CH, channels: 4 as const, background: { r: 0, g: 0, b: 0, alpha: 0 } } };
  const box = (x: number, y: number, w: number, h: number, color: string) =>
    sharp(canvas)
      .composite([{ input: { create: { width: w, height: h, channels: 4, background: color } }, left: x, top: y }])
      .png()
      .toBuffer();
  interface Saved {
    id: string;
    name: string;
    thumb: string;
    image: { file: string; box: { x: number; y: number; w: number; h: number } };
    back?: { box: { x: number; y: number; w: number; h: number } };
    hide?: unknown;
  }

  beforeEach(async () => {
    api = new StudioApi({ contentDir: path.join(dir, 'content'), ai: { text: null, image: null }, budget: new Budget(path.join(dir, 'usage.json'), { perDay: 5, perRun: 5 }), paint: { dir: path.join(dir, 'paint'), open: opener } });
    await api.store.init();
    // ドール: キャンバスいっぱいの人型のかわりに、まん中の縦長の四角
    dollId = (await ok<{ doll: { id: string } }>('POST', '/api/dolls?name=テスト', await box(100, 20, 100, 560, '#f0c8a8'))).doll.id;
  });

  it('候補: 書き出す → 上書きされたら version が変わり、image で服を読める', async () => {
    const png = (b: Buffer) => b.toString('base64');
    const session = await ok<{ id: string; file: string; version: string; app: string }>('POST', '/api/paint/open', { name: 'シャツ', format: 'ora', item: png(await box(100, 150, 100, 120, '#c81e28')), doll: png(await box(100, 20, 100, 560, '#f0c8a8')) });
    expect(session.app).toBe('にせのソフト');
    expect((await ok<{ version: string }>('GET', `/api/paint?id=${session.id}`)).version).toBe(session.version);
    await new Promise((r) => setTimeout(r, 20));
    await fs.writeFile(session.file, await writeOra(CW, CH, [{ name: ITEM_LAYER, png: await box(100, 200, 100, 70, '#c81e28') }]));
    expect((await ok<{ version: string }>('GET', `/api/paint?id=${session.id}`)).version).not.toBe(session.version);
    const image = await ok<Buffer>('GET', `/api/paint/image?id=${session.id}`);
    expect(await alphaAt(image, 150, 160)).toBe(0);
    expect(await alphaAt(image, 150, 230)).toBe(255);
    await ok('POST', '/api/paint/reopen', { id: session.id });
    expect(opened).toEqual([session.file, session.file]);
    // 形の違う頼みは断る
    expect((await call('POST', '/api/paint/open', { name: 'x', format: 'psd', item: png(await box(0, 0, 10, 10, '#000000')), doll: png(await box(0, 0, 10, 10, '#000000')) })).status).toBe(400);
    expect((await call('GET', '/api/paint/image?id=ない')).status).toBe(404);
  });

  it('保存済みの服: 書き出して、直した絵を入れる。ID・名前・隠す所はそのまま', async () => {
    const hide = await box(100, 500, 100, 80, '#ffffff');
    const saved = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'あかいシャツ', png: (await box(100, 150, 100, 120, '#c81e28')).toString('base64'), hide: hide.toString('base64') });
    expect(saved.image.box).toEqual({ x: 100, y: 150, w: 100, h: 120 });
    const session = await ok<{ id: string; file: string }>('POST', '/api/paint/open-item', { id: saved.id, format: 'ora' });
    const ora = readOra(await fs.readFile(session.file));
    expect(ora.layers.map((l) => l.name)).toEqual([ITEM_LAYER, DOLL_LAYER]);
    // 書き出した服は、キャンバスの元の位置にある
    expect(await alphaAt(await layerOnCanvas(ora.layers[0], CW, CH), 150, 160)).toBe(255);
    expect(await alphaAt(await layerOnCanvas(ora.layers[0], CW, CH), 150, 140)).toBe(0);
    // 上の 50px を消して、上書き
    await fs.writeFile(session.file, await writeOra(CW, CH, [{ name: ITEM_LAYER, png: await box(100, 200, 100, 70, '#c81e28') }, ora.layers[1]]));
    const after = await ok<Saved>('POST', '/api/paint/apply-item', { id: session.id });
    expect(after.id).toBe(saved.id);
    expect(after.name).toBe('あかいシャツ');
    expect(after.image.box).toEqual({ x: 100, y: 200, w: 100, h: 70 });
    expect(after.image.file).not.toBe(saved.image.file);
    expect(after.thumb).not.toBe(saved.thumb);
    expect(after.hide).toEqual(saved.hide);
    const manifest = await ok<{ dolls: { items: Saved[] }[] }>('GET', '/api/content');
    expect(manifest.dolls[0].items).toHaveLength(1);
    expect(manifest.dolls[0].items[0].image.box.y).toBe(200);
    // 全部消して保存したら、入れない
    await fs.writeFile(session.file, await writeOra(CW, CH, [{ name: ITEM_LAYER, png: await sharp(canvas).png().toBuffer() }]));
    const empty = await call('POST', '/api/paint/apply-item', { id: session.id });
    expect(empty.status).toBe(400);
    expect(String(empty.body)).toContain('全部透明');
  });

  it('保存済みの髪（前と後ろ）: 2 枚のレイヤーで書き出して、どちらも入れ直す', async () => {
    const saved = await ok<Saved>('POST', '/api/items', { dollId, category: 'トップス', name: 'かみ', png: (await box(100, 20, 100, 60, '#553311')).toString('base64') });
    // 後ろに描く分を、じかに足す（髪を分ける作りは、別のテストで確かめている）
    await api.store.addItem(dollId, {
      category: 'トップス',
      name: 'かみ',
      replaceId: saved.id,
      width: CW,
      height: CH,
      rgba: new Uint8ClampedArray(await sharp(await box(100, 20, 100, 60, '#553311')).raw().toBuffer()),
      back: new Uint8ClampedArray(await sharp(await box(80, 20, 140, 300, '#553311')).raw().toBuffer()),
    });
    const session = await ok<{ id: string; file: string }>('POST', '/api/paint/open-item', { id: saved.id, format: 'ora' });
    const ora = readOra(await fs.readFile(session.file));
    expect(ora.layers.map((l) => l.name)).toEqual([ITEM_LAYER, DOLL_LAYER, BACK_LAYER]);
    // PNG 1 枚では開けない
    expect((await call('POST', '/api/paint/open-item', { id: saved.id, format: 'png' })).status).toBe(400);
    await fs.writeFile(session.file, await writeOra(CW, CH, [{ name: ITEM_LAYER, png: await box(100, 20, 100, 40, '#553311') }, ora.layers[1], { name: BACK_LAYER, png: await box(80, 20, 140, 200, '#553311') }]));
    const after = await ok<Saved>('POST', '/api/paint/apply-item', { id: session.id });
    expect(after.image.box).toEqual({ x: 100, y: 20, w: 100, h: 40 });
    expect(after.back!.box).toEqual({ x: 80, y: 20, w: 140, h: 200 });
  });
});
