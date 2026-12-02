/**
 * さがしものの絵を、本物の AI で 1 枚ためす（手で走らせる。画像生成は作者の費用: 1 回 = 画像 1〜2 枚）
 *
 *   GEMINI_API_KEY=... npx tsx tools/cloud/huntTry.ts <出力フォルダ> <テーマ> [絵柄の id]
 *
 * 出力: <絵柄>.png（絵）、<絵柄>-boxes.png（お題の四角を描いた絵）、<絵柄>.json（名前・くじ・お題）
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createGemini, createGeminiText, GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../studio/ai.ts';
import type { ImageAi } from '../studio/ai.ts';
import { generateHunt } from './hunt.ts';
import { drawHuntLots, HUNT_STYLES } from './huntLots.ts';

const [out, theme, styleId] = process.argv.slice(2);
if (!out || !theme) throw new Error('使い方: huntTry.ts <出力フォルダ> <テーマ> [絵柄の id]');
const key = process.env.GEMINI_API_KEY ?? '';
const lots = drawHuntLots(Math.random);
if (styleId) {
  if (!HUNT_STYLES.some((s) => s.id === styleId)) throw new Error(`絵柄は ${HUNT_STYLES.map((s) => s.id).join(' / ')}`);
  lots.style = styleId;
}
let images = 0;
let asks = 0;
const raw = createGemini(key, GEMINI_IMAGE_MODEL, fetch, '1K');
const image: ImageAi = { generate: async (input) => sharp(await raw.generate(input)).png().toBuffer() };
const rawText = createGeminiText(key, GEMINI_TEXT_MODEL);
const text = { json: <T>(input: Parameters<typeof rawText.json>[0]) => (asks++, rawText.json<T>(input)) };
await fs.mkdir(out, { recursive: true });
try {
  const made = await generateHunt({ text, image, budget: { spend: async () => void images++ } }, { theme, lots });
  const { width = 0, height = 0 } = await sharp(made.png).metadata();
  const rects = made.targets
    .flatMap((t, i) => t.boxes.map((b) => `<rect x="${(b.x * width) / 1000}" y="${(b.y * height) / 1000}" width="${(b.w * width) / 1000}" height="${(b.h * height) / 1000}" fill="none" stroke="red" stroke-width="4"/><text x="${(b.x * width) / 1000 + 6}" y="${(b.y * height) / 1000 + 22}" font-size="22" font-weight="bold" fill="red" stroke="white" stroke-width="0.8">${i + 1}</text>`))
    .join('');
  await fs.writeFile(path.join(out, `${lots.style}.png`), made.png);
  await fs.writeFile(path.join(out, `${lots.style}-boxes.png`), await sharp(made.png).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${rects}</svg>`) }]).png().toBuffer());
  await fs.writeFile(path.join(out, `${lots.style}.json`), JSON.stringify({ theme, lots, name: made.name, targets: made.targets, images, asks }, null, 2));
  console.log(`できた: ${made.name}（絵柄 ${lots.style}・画像 ${images} 枚・文 ${asks} 回）`);
  made.targets.forEach((t, i) => console.log(`  ${i + 1}. ${t.title} × ${t.boxes.length}`));
} catch (error) {
  console.log(`できなかった: ${(error as Error).message}（絵柄 ${lots.style}・画像 ${images} 枚・文 ${asks} 回）`);
  console.log(JSON.stringify(lots));
}
