/**
 * 写真の画風（v0.64.0）: ポーズ写真・集合写真を、えらんだ画風で描き直すための文
 *
 * 作者: 「集合写真が、ほぼ同じ よくある AI 画風になるのが嫌」「ポーズや集合写真でドール自体の画風が変わればいい」
 *       「おまかせでなく えらべるように」「目はどの画風でも点ではないのにして」。
 * 文は、本物の AI での試し（docs/superpowers/specs/2026-12-04-style-spike/）で確かめたもの。
 * same（そのまま）と、無し（古いアプリ）は、ここの文を 1 行も使わない（いままでの写真）。
 */
import { isPhotoLookId } from '../../src/cloud/wire.ts';
import type { PhotoLookId } from '../../src/cloud/wire.ts';

export type Restyle = Exclude<PhotoLookId, 'same'>;

// 知らない id・形のちがうものは、そのまま（断らない）
export const cleanLook = (value: unknown): PhotoLookId => (isPhotoLookId(value) ? value : 'same');
// 描き直す画風か
export const restyled = (look?: PhotoLookId): look is Restyle => look !== undefined && look !== 'same';

// 画風の説明（英語）。目の描き方は書かない（EYES の行が決める。点の目・ビーズの目にしない）
export const LOOK_PROMPTS: Record<Restyle, string> = {
  watercolor: "a hand-painted children's picture-book illustration in transparent watercolour: soft uneven washes that bleed a little, visible paper texture, loose thin pencil lines instead of clean ink outlines, warm slightly muted colours",
  crayon: 'a drawing made with wax crayons and coloured pencils on rough paper: thick waxy uneven strokes that leave the paper showing through, wobbly hand-drawn outlines in coloured crayon, simple shapes, no gradients, no gloss',
  clay: 'a photograph of a handmade modelling-clay (plasticine) figure, like a stop-motion puppet: rounded chunky shapes, visible fingerprints and tool marks, hair and clothes sculpted from coloured clay, soft studio lighting with real shadows',
  papercut: 'a cut-paper collage: every shape cut from flat coloured paper with slightly rough scissor edges, layered with small drop shadows between the layers, visible paper grain, no outlines',
  retro: 'a 1970s Japanese shoujo manga colour illustration: delicate thin sepia pen lines, star highlights in the eyes and fine pen-drawn lashes, slender elegant proportions, flat soft colours like faded printing ink on cream paper, flowers and sparkles drawn in pen',
  pixel: 'retro 16-bit video-game pixel art: the whole picture built from large clearly visible square pixels on a coarse grid, a limited colour palette, hard stair-stepped edges, no anti-aliasing, no smooth gradients, chunky game-sprite proportions',
  felt: 'a photograph of handmade felt and embroidery craft: every shape cut from thick wool felt with visible fuzzy fibres, stitched on with visible embroidery thread, details in embroidery stitches, small buttons and sequins as decorations on the clothes, soft real shadows',
};

// 目は、どの画風でも点にしない（作者が決めた）
const EYES =
  "Eyes: in every style, each eye is a fully drawn eye, never a plain dot, bead, button or simple oval: a clear eye shape with a coloured iris in the character's own eye colour, a pupil, a white highlight and an upper lash line, made with the materials of the new style. Keep the eyes open so that they can be seen, unless the pose asks for a wink or closed eyes.";

// 頼みの文に足す行。many = 集合写真（もとの絵が何枚もある）
export function lookLines(look: Restyle, many: boolean): string[] {
  const who = many ? "every character's" : "the character's";
  const pictures = many ? 'attached pictures' : 'attached picture';
  return [
    `Art style: redraw everything (${who} face, body, hair and clothes, and the background) as ${LOOK_PROMPTS[look]}. Do NOT keep the glossy digital anime rendering of the ${pictures}.`,
    `${many ? 'Each character' : 'The character'} must still be recognisable: the same hairstyle and hair colour, the same eye colour, and the same outfit with its shapes, patterns, colours, accessories and shoes, translated into the new style.`,
    // 作者: 「目の形の描き方は、ドールの顔を なるべく そのまま つかう」「画風ではなく形の話」「ウインクなどは許容」
    `IMPORTANT, the faces: Keep the SHAPE of each face as it is in the ${pictures}: the shape of the eyes (their outline, their size on the face, their tilt, the lashes), the eyebrows, the nose and the mouth design stay the character's own. Only HOW it is drawn changes: the lines, the colouring, the shading, the highlights and the materials are those of the new style, never the smooth glossy digital anime rendering of the ${pictures}. Do not paste or trace the original pixels: redraw the same face shapes with the new style's tools.`,
    'The expression may change with the pose (a smile, a wink, eyes closed in laughter); the eye shape itself stays the same.',
    'Check before finishing: if a face is still rendered like modern digital anime (smooth gradients, glossy highlights, clean digital lines), redraw it with the new style\'s materials, keeping its shapes.',
    EYES,
    `Lettering that is part of an outfit (for example a word printed on a shirt) stays on that outfit: it is the only exception to the rule against text.${many ? " Each accessory stays with its own character and is never copied onto another character's clothes." : ''}`,
  ];
}

// 検品に足す落とし方（描き直す画風のときだけ）
export const LOOK_INSPECT_LINES: string[] = [
  '- a character\'s face has a clearly different shape of the eyes from the original (for example round eyes became narrow, or large eyes became tiny); a different expression, a wink or eyes closed in a smile is acceptable;',
  '- a face was not redrawn: it still has the glossy modern digital anime look of the original while the rest of the picture is in the new art style;',
  '- a character has eyes that are only plain dots, beads, buttons or empty ovals (each open eye needs a visible coloured iris and a pupil; an eye closed in a smile or a wink is acceptable);',
];
