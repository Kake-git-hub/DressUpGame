/**
 * 試しの道具（捨てる前提）: アルバムの写真（in/<名前>.png、1 枚 = 1 人）を何枚か画像の AI に渡して、集合写真を 1 枚作る。
 * **本物の画像生成を使う（作者の費用）。作者が了承した枚数の中でだけ走らせる。**
 *   リポジトリの上で: NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-11-29-group-spike/group.mts <出す名前> <名前,名前,…> [inspect]
 * 頼みの文と点検は、製品と同じ tools/cloud/group.ts。できた絵は out/<出す名前>.png、並べた絵は out/sheet-<出す名前>.jpg（左がもとの絵）。
 * inspect を付けると、できた絵を点検の AI にも見せる（文の AI 1 回）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createGemini, createGeminiText, GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../../../../tools/studio/ai.ts';
import { GROUP_ASPECT, groupPrompt, inspectGroup } from '../../../../tools/cloud/group.ts';

const HERE = import.meta.dirname;
const OUT = path.join(HERE, 'out');
const [name, list, mode] = process.argv.slice(2);
if (!name || !list) throw new Error('出す名前と、入力の名前を渡す');
const looks = list.split(',');
mkdirSync(OUT, { recursive: true });
// サーバーと同じ: 白の上に重ねて、長い辺 1024 以下の PNG
const inputs = await Promise.all(looks.map((look) => sharp(path.join(HERE, 'in', `${look}.png`)).flatten({ background: '#ffffff' }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()));
const file = path.join(OUT, `${name}.png`);
const recordPath = path.join(OUT, 'record.json');
const record: Record<string, unknown>[] = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')).record : [];
if (!existsSync(file)) {
  const t = Date.now();
  try {
    writeFileSync(file, await createGemini('dummy', GEMINI_IMAGE_MODEL, fetch, '1K').generate({ prompt: groupPrompt(inputs.length), images: inputs, aspect: GROUP_ASPECT }));
    record.push({ name, looks, ok: true, seconds: Math.round((Date.now() - t) / 1000) });
  } catch (error) {
    record.push({ name, looks, ok: false, error: (error as Error).message, seconds: Math.round((Date.now() - t) / 1000) });
  }
  console.log(JSON.stringify(record.at(-1)));
  writeFileSync(recordPath, JSON.stringify({ record }, null, 2));
}
if (existsSync(file)) {
  const made = await sharp(file).png().toBuffer();
  const meta = await sharp(made).metadata();
  console.log('size', meta.width, meta.height);
  if (mode === 'inspect') {
    const verdict = await inspectGroup(createGeminiText('dummy', GEMINI_TEXT_MODEL), inputs, made);
    console.log('inspect', JSON.stringify(verdict));
    record.push({ name, inspect: verdict });
    writeFileSync(recordPath, JSON.stringify({ record }, null, 2));
  }
  const H = 480;
  const tiles = await Promise.all(inputs.map((input) => sharp(input).resize(240, 240, { fit: 'contain', background: '#ffffff' }).toBuffer()));
  const big = await sharp(made).resize({ height: H }).toBuffer();
  const bigW = (await sharp(big).metadata()).width!;
  const cols = Math.ceil(tiles.length / 2);
  await sharp({ create: { width: 240 * cols + bigW, height: H, channels: 3, background: '#ffffff' } })
    .composite([...tiles.map((input, i) => ({ input, left: 240 * Math.floor(i / 2), top: 240 * (i % 2) })), { input: big, left: 240 * cols, top: 0 }])
    .jpeg({ quality: 86 })
    .toFile(path.join(OUT, `sheet-${name}.jpg`));
}
