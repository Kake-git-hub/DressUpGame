/**
 * 試しの道具（捨てる前提）: 着せた絵を、ポーズ写真・集合写真で「別の画風」に描き直せるかを見る。
 * **本物の画像生成を使う（作者の費用）。作者が了承した枚数（5 枚）の中でだけ走らせる。**
 *   リポジトリの上で: NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-12-04-style-spike/style.mts <出す名前> <画風> <名前[,名前…]>
 * 入力は、ポーズの試しの in/（2026-11-28-pose-spike/in）。名前が 1 つならポーズ写真、2 つ以上なら集合写真。
 * 頼みの文は、製品の posePrompt / groupPrompt の「同じ画風で」の行だけを、画風の行に替えたもの。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createGemini, GEMINI_IMAGE_MODEL } from '../../../../tools/studio/ai.ts';

const STYLES: Record<string, string> = {
  watercolor: "a hand-painted children's picture-book illustration in transparent watercolour: soft uneven washes that bleed a little, visible paper texture, loose thin pencil lines instead of clean ink outlines, warm slightly muted colours",
  crayon: 'a drawing made with wax crayons and coloured pencils on rough paper: thick waxy uneven strokes that leave the paper showing through, wobbly hand-drawn outlines in coloured crayon, simple shapes, no gradients, no gloss',
  clay: 'a photograph of a handmade modelling-clay (plasticine) figure, like a stop-motion puppet: rounded chunky shapes, visible fingerprints and tool marks, hair and clothes sculpted from coloured clay, soft studio lighting with real shadows',
  papercut: 'a cut-paper collage: every shape cut from flat coloured paper with slightly rough scissor edges, layered with small drop shadows between the layers, visible paper grain, no outlines',
  pixel: 'retro 16-bit video-game pixel art: the whole picture built from large clearly visible square pixels on a coarse grid, a limited colour palette, hard stair-stepped edges, no anti-aliasing, no smooth gradients, chunky game-sprite proportions',
  felt: 'a photograph of handmade felt and embroidery craft: every shape cut from thick wool felt with visible fuzzy fibres, stitched on with visible embroidery thread, details in embroidery stitches, buttons and beads as decorations, soft real shadows, on a linen cloth background',
  retro: 'a 1970s Japanese shoujo manga colour illustration: delicate thin sepia pen lines, long narrow eyes with many star highlights and long lashes, slender elegant proportions, flat soft colours like faded printing ink on cream paper, flowers and sparkles drawn in pen',
};

const same = (style: string) =>
  `Art style: redraw everything (the character's face, body, hair and clothes, and the background) as ${style}. Do NOT keep the glossy digital anime look of the attached picture: the face, the eyes and the proportions are redesigned in the new style.`;
// 3 回目: 作者「目はどの画風でも点ではないのにして」
const EYES = 'Eyes: in every style, each eye is a fully drawn eye, never a plain dot, bead, button or simple oval: a clear eye shape with a coloured iris in the character\'s own eye colour, a pupil, a white highlight and an upper lash line, made with the materials of the new style. Open eyes on every character (no closed-eye smiles).';
const keep = 'It must still be recognisable as the same character: the same hairstyle and hair colour, the same eye colour, and the same outfit with its shapes, patterns, colours, accessories and shoes, translated into the new style.';

const posePrompt = (style: string) =>
  [
    'The attached picture shows a dress-up doll character in a stiff, neutral front-facing pose.',
    'Draw the SAME character as a lively illustration in a natural pose: twirling happily with one arm raised.',
    'A natural, expressive pose matters most. The character does NOT have to face the front. Hair, clothes and ribbons may move with the motion. The facial expression may change to fit the pose.',
    same(style),
    keep,
    EYES,
    'Do not add or remove any clothing or accessory. If the character holds an item in the picture, the character still has it.',
    'Background: plain, in the paper or material of the new style.',
    'Show the whole body. One character only. No text, no letters, no frame.',
    'The picture is for young children: cute, cheerful and modest.',
  ].join('\n');

// v2: 集合写真で顔がもとのアニメ調に戻るのを止める行（1 回目の試しの結果から）
const FACE_V2 = [
  'IMPORTANT, the faces: the attached pictures are only a reference for WHO the characters are (hair, eye colour, outfit). They are NOT a reference for how to draw. Do not copy, trace or paste the faces from the attached pictures. Draw every face from scratch the way an artist working only in the new style would: the eye shape, eye size, highlights, nose, mouth, cheeks, head shape and body proportions all follow the new style. Large glossy anime eyes with gradient irises are wrong unless the new style itself has them.',
  'Check before finishing: if any face still looks like modern digital anime, redraw that face in the new style.',
  'Lettering that is part of an outfit (for example a word printed on a shirt) stays on that outfit. Each accessory stays with its own character and is never copied onto another character\'s clothes.',
];
const strong = process.argv[5] === 'v2';
const groupPrompt = (count: number, style: string) =>
  [
    `The ${count} attached pictures each show one dress-up doll character in a stiff, neutral front-facing pose.`,
    `Draw ALL ${count} characters together in one group picture, like friends posing for a photo: standing close together, smiling, in relaxed natural poses.`,
    same(style).replace("the character's", "every character's").replace('attached picture', 'attached pictures'),
    keep.replace('the same character', 'each of the same characters') + ' Do NOT mix up or blend the characters: never swap hair, faces, clothes or accessories between them.',
    `Exactly ${count} characters, all in the one consistent new style, at a consistent scale, whole bodies inside the frame.`,
    'Background: a simple sunny park, in the new style.',
    'No text, no letters, no frame. The picture is for young children: cute, cheerful and modest.',
    ...(strong ? [...FACE_V2, EYES] : []),
  ].join('\n');

const HERE = import.meta.dirname;
const IN = path.join(HERE, '..', '2026-11-28-pose-spike', 'in');
const OUT = path.join(HERE, 'out');
const [name, styleId, list] = process.argv.slice(2);
const style = STYLES[styleId];
if (!name || !style || !list) throw new Error(`使い方: <出す名前> <${Object.keys(STYLES).join('|')}> <名前,…>`);
const looks = list.split(',');
mkdirSync(OUT, { recursive: true });
const inputs = await Promise.all(looks.map((look) => sharp(path.join(IN, `${look}.png`)).flatten({ background: '#ffffff' }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()));
const file = path.join(OUT, `${name}.png`);
if (existsSync(file)) throw new Error('もうある（作り直さない）');
const prompt = looks.length > 1 ? groupPrompt(looks.length, style) : posePrompt(style);
const t = Date.now();
const recordPath = path.join(OUT, 'record.json');
const record: unknown[] = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : [];
try {
  const made = await createGemini('dummy', GEMINI_IMAGE_MODEL, fetch, '1K').generate({ prompt, images: inputs, aspect: looks.length > 1 ? '4:3' : '3:4' });
  writeFileSync(file, made);
  record.push({ name, styleId, looks, ok: true, seconds: Math.round((Date.now() - t) / 1000) });
  const H = 640;
  const tiles = await Promise.all(inputs.map((input) => sharp(input).resize(213, 213, { fit: 'contain', background: '#ffffff' }).toBuffer()));
  const big = await sharp(made).resize({ height: H }).toBuffer();
  const bigW = (await sharp(big).metadata()).width!;
  await sharp({ create: { width: 213 + bigW, height: H, channels: 3, background: '#ffffff' } })
    .composite([...tiles.map((input, i) => ({ input, left: 0, top: 213 * i })), { input: big, left: 213, top: 0 }])
    .jpeg({ quality: 88 })
    .toFile(path.join(OUT, `sheet-${name}.jpg`));
} catch (error) {
  record.push({ name, styleId, looks, ok: false, error: (error as Error).message });
}
console.log(JSON.stringify(record.at(-1)));
writeFileSync(recordPath, JSON.stringify(record, null, 2));
