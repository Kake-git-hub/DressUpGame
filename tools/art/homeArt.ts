/**
 * ホーム画面の大きなボタン（あそぶ・つくる・クローゼット・アルバム・ひろば・チケット・ログイン・ともだちにおしえる）の絵を作る道具（コマンド。v0.78.0）
 *
 *   絵を作る:          npx tsx tools/art/homeArt.ts <play|create|closet|album|plaza|tickets|login|share> <出力フォルダ> <絵柄の見本の画像>
 *   処理だけやり直す:  npx tsx tools/art/homeArt.ts cut <もとの絵（raw）> <出力の WebP>
 *
 * 絵は、ボタンいっぱいに敷く（背景つき・切り抜かない）。ボタンの形は端末で変わるので、主役をまんなかに置き、まわりは切れてもよい絵にする。
 * 出力: <種類>-raw-<時刻>.png（もとの絵。4:3）と <種類>-<時刻>.webp（幅 640px）。
 * 生成には GEMINI_API_KEY が要る（クラウド環境では NODE_USE_ENV_PROXY=1 と仮のキー）。1 回の実行で 1 枚。
 * 絵柄の見本は、演出の絵と同じもの（docs/superpowers/specs/2026-11-23-shop-art/style-reference.png）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { createAiFromEnv } from '../studio/ai.ts';

const WIDTH = 640;
// どの絵にも付ける決まり（演出の絵と同じ）
const RULES = [
  'Original design only: do not depict or name any existing character, franchise, brand or logo.',
  'No text, letters, numbers, signs or watermarks anywhere in the image.',
  'Friendly, gentle and suitable for young children.',
].join(' ');
const BUTTON = (colour: string) =>
  [
    'This picture is a big button on the home screen of a dress-up game for young children who cannot read yet, so its meaning must be obvious at a glance, even when shown small.',
    'Draw it in the SAME art style as the reference image (same clean line weight, flat anime colouring, soft pastel palette).',
    `Composition: ONE large, simple main subject in the centre, filling about 60% of the picture, with bold clear shapes. The background fills the whole picture edge to edge with a soft ${colour} tone and a few small sparkles — no border, no frame, no rounded corners, no vignette. Keep everything important away from the edges, because the edges may be cropped.`,
  ].join(' ');

export const PROMPTS: Record<'play' | 'create' | 'closet' | 'album' | 'plaza' | 'tickets' | 'login' | 'share', string> = {
  play: `${BUTTON('pink')} Subject ("play dress-up"): the same girl as in the reference image, shown from the waist up, smiling with joy and holding up a cute dress on a hanger in one hand and a sun hat in the other, as if choosing what to wear. ${RULES}`,
  create: `${BUTTON('lavender purple')} Subject ("make new clothes"): a cute pastel sewing machine sewing a small colourful dress, with a pair of scissors, a spool of thread and a magic wand with a star beside it, and sparkles rising from the dress. No people. ${RULES}`,
  closet: `${BUTTON('mint green')} Subject ("my closet"): a cute wooden wardrobe with both doors wide open, showing a row of colourful children's clothes (dresses, a shirt, a skirt) on hangers inside and a pair of shoes at the bottom. No people. ${RULES}`,
  album: `${BUTTON('warm orange')} Subject ("photo album"): an open photo album book seen slightly from above, with several small instant photos tucked in its pages (each photo is only a soft blurry pastel shape — no recognisable person), and a cute classic camera sitting next to it. No people. ${RULES}`,
  // v0.112.0: ひろば・チケット・ログイン・ともだちにおしえる（小さく出すので、主役はひとつ・大きく）
  plaza: `${BUTTON('sky blue')} Subject ("town square where dolls meet"): one big cute round stone water fountain with sparkling water on fresh green grass, with two or three flowers. Very simple, readable at thumbnail size. No people. ${RULES}`,
  tickets: `${BUTTON('warm cream yellow')} Subject ("tickets"): two large overlapping pastel admission tickets with notched edges, each decorated only with one big star or heart. Very simple, readable at thumbnail size. No people. ${RULES}`,
  login: `${BUTTON('light green')} Subject ("my account / sign in"): one big cute golden key with a heart-shaped handle and a small ribbon, in front of a round badge with a simple person silhouette (head and shoulders, no face). Very simple, readable at thumbnail size. ${RULES}`,
  share: `${BUTTON('rose pink')} Subject ("tell a friend"): one big cute paper airplane carrying a small heart, flying with a soft curved dotted trail, next to an envelope sealed with a heart. Very simple, readable at thumbnail size. No people. ${RULES}`,
};

async function finish(raw: Buffer, out: string): Promise<void> {
  await sharp(raw).resize(WIDTH, null, { withoutEnlargement: true }).webp({ quality: 80 }).toFile(out);
  console.log(`できました: ${out}`);
}

async function generate(kind: keyof typeof PROMPTS, outDir: string, reference: string): Promise<void> {
  const { image } = createAiFromEnv();
  if (!image) throw new Error('GEMINI_API_KEY が設定されていません');
  await fs.mkdir(outDir, { recursive: true });
  const raw = await image.generate({ prompt: PROMPTS[kind], images: [await sharp(reference).png().toBuffer()], aspect: '4:3' });
  const stamp = Date.now().toString(36);
  const rawFile = path.join(outDir, `${kind}-raw-${stamp}.png`);
  await fs.writeFile(rawFile, raw);
  console.log(`もとの絵: ${rawFile}`);
  await finish(raw, path.join(outDir, `${kind}-${stamp}.webp`));
}

const [command, ...args] = process.argv.slice(2);
if (command === 'cut' && args.length === 2) await finish(await fs.readFile(args[0]), args[1]);
else if (command && command in PROMPTS && args.length === 2) await generate(command as keyof typeof PROMPTS, args[0], args[1]);
else {
  console.error('使い方: homeArt.ts <play|create|closet|album|plaza|tickets|login|share> <出力フォルダ> <絵柄の見本> ／ homeArt.ts cut <もとの絵> <出力の WebP>');
  process.exitCode = 1;
}
