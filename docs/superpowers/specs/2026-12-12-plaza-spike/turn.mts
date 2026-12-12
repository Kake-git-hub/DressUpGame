/**
 * 試しの道具（捨てる前提）: ひろば（みんなのドールが歩く場所）の B 案。
 * 正面の着せ替えの絵から、斜め前・斜め後ろの立ち姿を、画像の AI に描かせる。
 * **本物の画像生成を使う（作者の費用）。作者が了承した枚数の中でだけ走らせる。**
 *   リポジトリの上で: NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-12-12-plaza-spike/turn.mts <上限の枚数> [着せ方]
 * もう有る絵は作り直さない。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createGemini, GEMINI_IMAGE_MODEL } from '../../../../tools/studio/ai.ts';

const HERE = import.meta.dirname;
const IN = path.join(HERE, '../2026-11-28-pose-spike/in');
const OUT = path.join(HERE, 'out');
const LIMIT = Number(process.argv[2]);
if (!Number.isInteger(LIMIT) || LIMIT < 1) throw new Error('上限の枚数を、最初に渡す');
const LOOK = process.argv[3] ?? 'idol';

const VIEWS: Record<string, string> = {
  front: 'in THREE-QUARTER FRONT view: the body and face are turned about 45 degrees toward the lower-left of the picture, so we see the front and one side of the character',
  back: 'in THREE-QUARTER BACK view: the character has turned away and is walking toward the upper-left of the picture, so we see the back of the head, the back of the outfit and one side; the face is NOT visible or only a sliver of cheek',
};
const prompt = (view: string) =>
  [
    'The attached picture shows a dress-up doll character in a stiff, neutral front-facing pose.',
    `Draw the SAME character as a small game avatar sprite for an isometric (2.5D) town-square game, ${view}.`,
    'The camera looks slightly down from above, as in classic isometric avatar games. The character stands upright in a relaxed standing pose, both feet on the ground, arms relaxed at the sides, as if paused in the middle of a stroll.',
    'It must still clearly be the same character: the same face design, eye color, hairstyle and hair color, the same body proportions, and the same outfit with its details, patterns, colors, accessories and shoes, in the same art style and line quality. Parts that are not visible in the attached picture (the back of the hair, the back of the outfit) should be drawn consistently with the design.',
    'Do not add or remove any clothing or accessory. If the character holds an item in the picture, she still has it.',
    'Plain pure white background. No floor, no shadow, no scenery. Show the whole body from head to shoes, centered, with a small margin. One character only. No text, no frame.',
    'The picture is for young children: cute, cheerful and modest.',
  ].join('\n');

const image = createGemini('dummy', GEMINI_IMAGE_MODEL, fetch, '1K');
const recordPath = path.join(OUT, 'record.json');
const record: Record<string, unknown>[] = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')).record : [];
const input = await sharp(path.join(IN, `${LOOK}.png`)).flatten({ background: '#ffffff' }).png().toBuffer();
let images = 0;
for (const [id, view] of Object.entries(VIEWS)) {
  const file = path.join(OUT, `${LOOK}-${id}.png`);
  if (existsSync(file)) continue;
  if (images >= LIMIT) break;
  images++;
  const t = Date.now();
  try {
    writeFileSync(file, await image.generate({ prompt: prompt(view), images: [input] }));
    record.push({ look: LOOK, view: id, ok: true, seconds: Math.round((Date.now() - t) / 1000) });
  } catch (error) {
    record.push({ look: LOOK, view: id, ok: false, error: (error as Error).message, seconds: Math.round((Date.now() - t) / 1000) });
  }
  console.log(JSON.stringify(record.at(-1)));
  writeFileSync(recordPath, JSON.stringify({ record }, null, 2));
}
console.log(JSON.stringify({ images }));
