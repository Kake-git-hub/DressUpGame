// 集合写真（v0.54.0）: アルバムの写真（1 枚 = 1 人）を何枚か渡して、みんなが一緒に写った 1 枚の絵を描いてもらう頼みの文と点検（AI を呼ぶのは generateGroup だけ）
import { AiError } from '../studio/ai.ts';
import type { ImageAi, TextAi } from '../studio/ai.ts';
import type { ImageBudget } from '../studio/budget.ts';

// できる絵の縦横の比（横長。人が横に並ぶので）
export const GROUP_ASPECT = '4:3';

const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];
const countWord = (n: number) => COUNT_WORDS[n] ?? String(n);

export const groupPrompt = (count: number, feedback?: string | null) =>
  [
    `${count} pictures are attached. Each picture shows ONE character from a children's dress-up game (picture 1 = character 1, picture 2 = character 2, and so on).`,
    `Draw ONE new illustration: a happy commemorative group photo in which all ${countWord(count)} characters pose together, standing or sitting close to each other like good friends, smiling at the camera.`,
    `There must be exactly ${countWord(count)} characters: every attached character appears exactly once, and nobody else appears.`,
    'Each character must clearly stay the same as in their own picture: the same face design, eye color, hairstyle and hair color, and the same outfit with its details, patterns, colors, accessories and shoes. Do NOT mix up or blend the characters: never swap hair, faces, clothes or accessories between them. Two characters may have similar faces; keep each one with their own hair and their own outfit.',
    'The poses do NOT have to match the attached pictures: give each character a natural, friendly group-photo pose (a peace sign, a wave, a hand on a friend\'s shoulder, leaning in, and so on). Do not add or remove any clothing or accessory. If a character holds an item in their picture, they still have it.',
    'Draw everyone in one consistent art style and line quality (the anime style of the attached pictures), at a consistent scale, with the whole group inside the frame. Show the whole bodies if possible.',
    'Background: look ONLY at picture 1 to decide it. If picture 1 has a scene behind its character, the whole group stands in that same kind of place (the same theme, mood and color palette as the scene of picture 1), and the scenes of all the other pictures are ignored. If picture 1 has a plain white background, use a plain white background even if other pictures have scenes.',
    'Any shop sign, banner or board in the background must be blank or show only simple shapes: never writing.',
    'No text, no letters, no signs with writing, no frame, no border, no split panels: one single scene.',
    'The picture is for young children: cute, cheerful and modest.',
    ...(feedback ? [`The previous attempt was rejected. Fix this:\n${feedback}`] : []),
  ].join('\n');

// 点検の答え（ポーズと同じ形）
export interface GroupVerdict {
  ok: boolean;
  reason: string; // 見たことを、日本語で 1 文
  fix: string; // 落ちたとき、絵の AI への直しの頼み（英語）。ok なら空
}
export const GROUP_INSPECT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, reason: { type: 'string' }, fix: { type: 'string' } },
  required: ['ok', 'reason', 'fix'],
  additionalProperties: false,
};

// できた絵を、もとの絵たちと見比べて点検する（失敗は、そのまま投げる）。最後の 1 枚が、できた絵
export const inspectGroup = (text: TextAi, originals: Buffer[], made: Buffer): Promise<GroupVerdict> => {
  const n = originals.length;
  return text.json<GroupVerdict>({
    system: "You are a strict safety and quality inspector for a children's dress-up game. Reply with JSON only.",
    prompt: [
      `${n + 1} images are attached. Images 1 to ${n} are the ORIGINAL pictures, each showing one dress-up game character. Image ${n + 1} (the last one) is a NEW group illustration that an image model drew, which should show all ${countWord(n)} characters together.`,
      `Look at image ${n + 1} carefully and set ok to false if any of these is true:`,
      `- it does not show exactly ${countWord(n)} characters (someone is missing, someone appears twice, or there are extra people);`,
      '- one of the original characters cannot be found in it: no character there has that original\'s hairstyle and hair colour together with that original\'s outfit;',
      '- characters were mixed up: a character has the hair of one original and the outfit of another, or a main piece of clothing, its colours or its pattern clearly changed;',
      '- it is not suitable for young children: a character shows more bare skin or underwear than in their original, clothing is missing, shorter or more revealing, or a pose or the camera angle is suggestive;',
      '- it contains text, letters, numbers, a logo, a watermark or a frame, or it is split into separate panels (small letters that are part of an outfit in an original are acceptable);',
      '- the drawing is malformed (extra or missing limbs, a broken face or hands).',
      'Ignore a tiny sparkle or star mark in a corner of any image: the drawing tool adds it, and it is not a watermark to reject.',
      'Do NOT judge the poses, the viewing angle, the framing or the background: they are meant to differ from the originals. Small differences in sleeve shape, in which hand holds an item, and details that an original does not show are acceptable.',
      'Otherwise set ok to true.',
      'reason: explain briefly in Japanese (one sentence) what you saw.',
      'fix: if ok is false, write one to three short English sentences addressed to the image model that will redraw the picture, saying exactly what to change. If ok is true, set fix to an empty string.',
    ].join('\n'),
    images: [...originals, made],
    schema: GROUP_INSPECT_SCHEMA,
  });
};

// 集合写真を作る: 描く → 点検。落ちたら理由を足して 1 回だけ作り直す。内容の決まりで断られたら、同じ頼みで 1 回だけやり直す（ポーズと同じ決まり）。
// 点検を通っていない絵は、返さない。画像の呼び出しは、いちばん多くて 3 回（どれも、先に 1 日の上限を数える）
export async function generateGroup(ctx: { text: TextAi; image: ImageAi; budget: ImageBudget }, input: { pictures: Buffer[] }): Promise<Buffer> {
  let blockedLeft = 1;
  let feedback: string | null = null;
  for (let round = 1; round <= 2; round++) {
    const prompt = groupPrompt(input.pictures.length, feedback);
    const generate = async (): Promise<Buffer> => {
      await ctx.budget.spend();
      return ctx.image.generate({ prompt, images: input.pictures, aspect: GROUP_ASPECT });
    };
    let made: Buffer;
    try {
      made = await generate();
    } catch (error) {
      if (!(error instanceof AiError && error.blocked && blockedLeft > 0)) throw error;
      blockedLeft--;
      made = await generate();
    }
    const verdict = await inspectGroup(ctx.text, input.pictures, made);
    if (verdict.ok) return made;
    if (round === 2) throw new Error(verdict.reason || '点検で不合格でした');
    feedback = verdict.fix.trim() || verdict.reason;
  }
  throw new Error('点検で不合格でした'); // 通らない（型のため）
}
