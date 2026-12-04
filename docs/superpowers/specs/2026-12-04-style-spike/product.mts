/**
 * 試しの道具: 製品の頼みの文（tools/cloud の posePrompt / groupPrompt）そのままで、画風つきの写真を 1 枚作り、製品の検品（文の AI）にも見せる。
 * **本物の画像生成を使う（作者の費用）。1 回 = 画像 1 枚（検品で落ちても、作り直さない）。**
 *   リポジトリの上で: NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-12-04-style-spike/product.mts <出す名前> <look> <名前[,名前…]>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createGemini, createGeminiText, GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../../../../tools/studio/ai.ts';
import { GROUP_ASPECT, groupPrompt, inspectGroup } from '../../../../tools/cloud/group.ts';
import { inspectPose, POSE_PROMPTS, posePrompt } from '../../../../tools/cloud/pose.ts';
import { cleanLook } from '../../../../tools/cloud/photoLook.ts';

const HERE = import.meta.dirname;
const IN = path.join(HERE, '..', '2026-11-28-pose-spike', 'in');
const OUT = path.join(HERE, 'out');
const [name, lookId, list] = process.argv.slice(2);
const look = cleanLook(lookId);
if (!name || look === 'same' || !list) throw new Error('使い方: <出す名前> <look> <名前,…>');
const looks = list.split(',');
mkdirSync(OUT, { recursive: true });
const inputs = await Promise.all(looks.map((l) => sharp(path.join(IN, `${l}.png`)).flatten({ background: '#ffffff' }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()));
const file = path.join(OUT, `${name}.png`);
if (existsSync(file)) throw new Error('もうある（作り直さない）');
const many = looks.length > 1;
const prompt = many ? groupPrompt(looks.length, null, { look }) : posePrompt(POSE_PROMPTS.peace, null, false, look);
const made = await sharp(await createGemini('dummy', GEMINI_IMAGE_MODEL, fetch, '1K').generate({ prompt, images: inputs, ...(many ? { aspect: GROUP_ASPECT } : {}) })).png().toBuffer();
writeFileSync(file, made);
const text = createGeminiText('dummy', GEMINI_TEXT_MODEL);
const verdict = await (many ? inspectGroup(text, inputs, made, look) : inspectPose(text, inputs[0], made, look)).catch((e) => ({ ok: null, reason: String(e), fix: '' }));
console.log(name, JSON.stringify(verdict));
const recordPath = path.join(OUT, 'record-product.json');
const record: unknown[] = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : [];
record.push({ name, look, looks, verdict });
writeFileSync(recordPath, JSON.stringify(record, null, 2));
const tiles = await Promise.all(inputs.map((input) => sharp(input).resize(213, 213, { fit: 'contain', background: '#ffffff' }).toBuffer()));
const big = await sharp(made).resize({ height: 640 }).toBuffer();
const bigW = (await sharp(big).metadata()).width!;
await sharp({ create: { width: 213 + bigW, height: 640, channels: 3, background: '#ffffff' } })
  .composite([...tiles.map((input, i) => ({ input, left: 0, top: 213 * i })), { input: big, left: 213, top: 0 }])
  .jpeg({ quality: 88 })
  .toFile(path.join(OUT, `sheet-${name}.jpg`));
