/**
 * v0.78.0 の、本物の AI での通し（作者の了承: 6 枚まで）。generateCandidate を、そのまま通す。
 *   NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-12-09-spread-arms-spike/real.mts <mecha|gown|slim> [回数の上限]
 *   NODE_USE_ENV_PROXY=1 npx tsx …/real.mts remake        … ピンクの結果を元の絵にして、開いた型紙 + 元の絵で 1 枚（リメイクを対象に入れられるかの試し）
 * 画像の数は real/count.txt に数える（6 を超えたら、描かない）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createGemini, createGeminiText, GEMINI_IMAGE_MODEL, GEMINI_TEXT_MODEL } from '../../../../tools/studio/ai.ts';
import type { ImageAi, TextAi } from '../../../../tools/studio/ai.ts';
import { BASE_NOTE, generateCandidate, itemPrompt } from '../../../../tools/studio/generate.ts';
import type { Candidate } from '../../../../tools/studio/generate.ts';
import { dollTemplateFromImage, padTemplate, processGenerated, workPad } from '../../../../tools/studio/processGenerated.ts';
import { renderPreview, renderSilhouette } from '../../../../tools/studio/silhouette.ts';
import { SPREAD_NOTE, foldSleeves, spreadArms } from '../../../../tools/studio/spreadArms.ts';
import type { ManifestDoll } from '../../../../src/content/manifest.ts';
import { estimateBodyParts } from '../../../../src/pipeline/bodyParts.ts';
import { chooseKeyColors } from '../../../../src/pipeline/keyColors.ts';
import type { Rgb } from '../../../../src/pipeline/keyColors.ts';
import { findStyle } from '../../../../src/studio/stylePresets.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'real');
const ROOT = path.resolve(HERE, '../../../..');
const LIMIT = 6;
const DOLL_IMAGE = { file: 'doll-anime.webp', canvasW: 1024, canvasH: 1024, box: { x: 282, y: 27, w: 462, h: 978 } };
const ITEMS: Record<string, { description: string; colors: string[] }> = {
  mecha: {
    description:
      'A futuristic armoured battle dress in white and royal blue with glowing cyan lines: a fitted armoured bodice with a high collar, large shoulder armour, long armoured sleeves that cover the arms down to the wrists with big forearm guards, and a very wide, floor-length bell-shaped skirt made of layered armour plates.',
    colors: ['#ffffff', '#3f55c4', '#38d6d6'],
  },
  gown: {
    description: 'A pink princess ball gown with long sleeves: a fitted bodice with a ribbon bow at the chest, long puffy sleeves gathered at the wrists with lace cuffs, and a very wide, floor-length puffy skirt with layers of frills.',
    colors: ['#ff8fb8', '#ffffff', '#ffd1e3'],
  },
  slim: {
    description: 'A navy blue knit dress with long fitted sleeves down to the wrists, a white round collar and a straight, slim knee-length skirt.',
    colors: ['#1f2f6b', '#ffffff'],
  },
};

const countFile = path.join(OUT, 'count.txt');
const used = () => (existsSync(countFile) ? Number(readFileSync(countFile, 'utf8')) : 0);
const spend = async () => {
  if (used() >= LIMIT) throw new Error(`画像は ${LIMIT} 枚まで`);
  writeFileSync(countFile, String(used() + 1));
};

async function main() {
  const [name, max = '2'] = process.argv.slice(2);
  mkdirSync(OUT, { recursive: true });
  const base = await dollTemplateFromImage(readFileSync(path.join(ROOT, 'tools/studio/fixtures', DOLL_IMAGE.file)), DOLL_IMAGE);
  const doll = padTemplate(base, workPad(base.canvasW));
  const parts = estimateBodyParts(doll.mask, doll.canvasW, doll.canvasH)!;
  const realImage = createGemini(process.env.GEMINI_API_KEY ?? 'dummy', GEMINI_IMAGE_MODEL);
  const realText = createGeminiText(process.env.GEMINI_API_KEY ?? 'dummy', GEMINI_TEXT_MODEL);
  const log: unknown[] = [];
  let n = 0;
  const image: ImageAi = {
    async generate(input) {
      const raw = await realImage.generate(input);
      n++;
      writeFileSync(path.join(OUT, `${name}-raw-${n}.png`), raw);
      log.push({ image: n, spread: input.prompt.includes(SPREAD_NOTE), feedback: input.prompt.split('fix these problems:\n')[1] ?? null });
      return raw;
    },
  };
  const text: TextAi = {
    async json<T>(input: Parameters<TextAi['json']>[0]) {
      const answer = await realText.json<T>(input);
      log.push({ text: input.prompt.slice(0, 60), answer });
      return answer;
    },
  };
  if (name === 'remake' || name === 'wide') {
    // リメイクの試し: generateCandidate は、リメイクでは開いた型紙を使わないので、同じ部品を手で つなぐ
    const item = ITEMS.gown;
    // wide = 腕を、もっと開いた型紙（max = 度）で、ピンクのドレス。元の絵は無い
    const remake = name === 'remake';
    const picture = remake ? await sharp(readFileSync(path.join(OUT, 'gown.png'))).flatten({ background: '#ffffff' }).png().toBuffer() : null;
    const spread = remake ? spreadArms(doll, parts)! : spreadArms(doll, parts, Number(max))!;
    log.push({ deg: spread.deg });
    const keys = chooseKeyColors(item.colors.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb));
    const silhouette = await renderSilhouette(spread.template, keys.silhouette, keys.background, undefined, parts.torso.x + parts.torso.w / 2);
    const description = remake ? `${item.description}\nRequested changes:\n- Make the dress sky blue instead of pink.` : item.description;
    const prompt = `${itemPrompt({ category: 'ドレス', name: 'remake', description, colors: item.colors }, 'ドレス', remake ? '' : findStyle('anime').prompt, keys.silhouette, keys.background, null, false, true)}\n${SPREAD_NOTE}${remake ? `\n${BASE_NOTE}` : ''}`;
    await spend();
    const raw = await image.generate({ prompt, images: picture ? [silhouette, picture] : [silhouette] });
    const result = await processGenerated(raw, spread.template, { silhouetteColor: keys.silhouette, parts: Object.values(spread.parts) });
    const folded = foldSleeves(result.rgba, doll, parts, spread);
    log.push({ problem: folded.problem, warnings: result.warnings.map((w) => w.code), score: result.alignment.score });
    writeFileSync(path.join(OUT, `${name}-worn.png`), await renderPreview(doll, [folded.rgba]));
    writeFileSync(path.join(OUT, `${name}-worn-unfolded.png`), await renderPreview(doll, [result.rgba]));
  } else {
    const item = ITEMS[name];
    const manifestDoll = { id: 'd', name: 'd', image: DOLL_IMAGE, categories: [{ id: 'ドレス', label: 'ドレス', layer: 1, menuOrder: 0, overlap: false, movable: false }], items: [], backgrounds: [] } as ManifestDoll;
    const candidate: Candidate = { item: { category: 'ドレス', name, description: item.description, colors: item.colors }, status: 'waiting', attempts: 0, warnings: [], notes: [] };
    await generateCandidate({ text, image, budget: { spend }, doll: manifestDoll, template: doll, data: { parts, regions: {} }, style: findStyle('anime').prompt, maxAttempts: Number(max), freeArms: true, spreadArms: true }, candidate);
    log.push({ status: candidate.status, attempts: candidate.attempts, notes: candidate.notes, warnings: candidate.warnings.map((w) => w.code) });
    if (candidate.png) {
      writeFileSync(path.join(OUT, `${name}.png`), candidate.png);
      const { data } = await sharp(candidate.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      writeFileSync(path.join(OUT, `${name}-worn.png`), await renderPreview(doll, [new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)]));
    }
  }
  writeFileSync(path.join(OUT, `${name}-log.json`), JSON.stringify(log, null, 1));
  console.log(JSON.stringify(log, null, 1));
  console.log('画像の数（合計）:', used());
}
main().catch((e) => { console.error(e); process.exit(1); });
