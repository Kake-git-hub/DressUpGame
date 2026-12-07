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

// v0.74.0: watercolor は「えのぐ」（絵の具で塗った絵）、papercut は「おりがみ」（折り紙の貼り絵）に差し替えた。id は、前のまま（前のアプリも送る）
// v0.75.1: pixel・felt を粗くした（作者: 「写真のドット絵、フェルトも荒くして」。つくるの絵柄 stylePresets.ts と同じ言い方）
// 画風の説明（英語）。目の描き方は書かない（EYES の行が決める。点の目・ビーズの目にしない）
export const LOOK_PROMPTS: Record<Restyle, string> = {
  watercolor: 'a picture painted by hand with thick poster paint (gouache) and a wide flat brush on thick white drawing paper, bold and loose like a painting from a school art class, not a neat marker or manga illustration: every shape (the skin, each lock of hair, each piece of clothing) is filled with a few broad brush strokes that can be seen one by one, the paint thick and opaque in some places and dry and scratchy in others so that the white paper shows through, colours mixing a little where wet strokes touch, uneven edges made by the brush; there are NO outlines at all (no ink, pen or pencil lines: an edge is only the place where one colour of paint meets another), matte, no gloss, no smooth digital gradients',
  crayon: 'a drawing made with wax crayons and coloured pencils on rough paper: thick waxy uneven strokes that leave the paper showing through, wobbly hand-drawn outlines in coloured crayon, simple shapes, no gradients, no gloss',
  clay: 'a photograph of a handmade modelling-clay (plasticine) figure, like a stop-motion puppet: rounded chunky shapes, visible fingerprints and tool marks, hair and clothes sculpted from coloured clay, soft studio lighting with real shadows',
  papercut: 'a Japanese origami-paper collage (hari-e), photographed from straight above: everything in the picture is built from pieces of origami paper that are folded and cut into simple shapes and pasted flat on top of each other, with crisp visible fold creases and sharp folded corners, some corners turned over to show the white back of the paper, solid bright origami colours with a few pieces of patterned chiyogami paper, a small soft shadow under each pasted piece, no drawn outlines, no gradients, no gloss',
  retro: 'a 1970s Japanese shoujo manga colour illustration: delicate thin sepia pen lines, star highlights in the eyes and fine pen-drawn lashes, slender elegant proportions, flat soft colours like faded printing ink on cream paper, flowers and sparkles drawn in pen',
  pixel: 'very low-resolution retro 8-bit video-game pixel art, like tiny game sprites only about 48 pixels tall that have been enlarged many times: the whole picture is built from big square blocks that can be counted easily, all blocks the same size on one coarse grid, at most 16 flat colours, dark outlines one block wide, shading with only one darker block colour, hard stair-stepped edges, chunky game-sprite proportions, no small pixels, no fine detail, no anti-aliasing, no smooth gradients, no dithering',
  felt: 'a photograph of a simple chunky handmade felt craft, like plain felt mascot toys, seen from a little distance: every shape is one of only a few large pieces cut from thick felt, with thick soft raised edges, joined by big chunky blanket stitches of thick contrasting yarn that are easy to see at a glance, decorated with a few large felt shapes and big buttons on the clothes, soft real shadows under each piece; coarse and low in detail, with no fine embroidery, no tiny patterns, no thin lines and no close-up of single fibres',
};

// 顔も、服と同じ材料で作る（形は保つ）。形を保つ文だけだと、集合写真で、顔の塗りまで もとのアニメに戻った（試しの 6 回目・きりえ）
export const FACE_MATERIALS: Record<Restyle, string> = {
  watercolor: 'the skin is painted with a few broad brush strokes of pale skin-coloured paint with no line around it, the cheeks are a dab of pink paint, and each eye is painted with a small brush and no pen lines (a white shape, an iris in dabs of coloured paint, a dark pupil, a tiny touch of white paint as the highlight, the lashes one thick brush stroke)',
  crayon: 'the skin is coloured with waxy crayon strokes that leave paper showing, and each eye is drawn by hand with crayon and coloured pencil (outline, coloured iris, pupil, a white highlight)',
  clay: 'the head is a sculpted clay ball, and each eye is built from flat pieces of clay pressed onto it (a white shape, a coloured iris disc, a dark pupil, a tiny white highlight, thin clay lashes), with a sculpted clay mouth',
  papercut: 'the face is one flat piece of skin-coloured origami paper, and each eye is built from small cut pieces of origami paper pasted on it (a white shape, a coloured iris piece, a dark pupil piece, a tiny white highlight piece, dark paper lashes), with a cut-paper mouth and round paper cheeks: no drawn lines, no gradients, no gloss',
  retro: 'the face is drawn with fine sepia pen lines and coloured with flat faded ink, the eyes inked by hand with fine hatching and star highlights',
  pixel: 'the face and the eyes are built from the same big square blocks as everything else, each eye a small group of blocks (outline, iris colour, pupil, one white highlight block)',
  // v0.75.1: 画風の説明の「made by a child」も、1 回断られた（外したら通った。テストで、戻らないようにしてある）
  // 「skin … sewn on」の言い回しは、内容の決まりで 2 回断られた（試しの 7 回目）。アップリケ・ししゅうの言葉にする
  felt: 'the face is one large piece of peach-coloured felt, and each eye is a big simple felt applique (a white shape, a coloured iris, a dark pupil) with one white yarn stitch as the highlight; the lashes, eyebrows and mouth are a few thick yarn stitches',
};

// 目は、どの画風でも点にしない（作者が決めた）
const EYES =
  "Eyes: in every style, each eye is a fully drawn eye, never a plain dot, bead, button or simple oval: a clear eye shape with a coloured iris in the character's own eye colour, a pupil, a white highlight and an upper lash line, made with the materials of the new style. Keep the eyes open so that they can be seen, unless the pose asks for a wink or closed eyes.";

// おりがみ（id は papercut）は、顔を折り紙にしない（v0.74.0。作者: 「顔は折り紙でなくていい むしろ」）。
// きりえ のころから、集合写真で顔だけアニメの塗りが残り、文を足しても直らなかった（試しの 6・7 回目）。顔は、もとの絵のまま紙に描いてあるものとして貼る
export const keepsFace = (look: Restyle): boolean => look === 'papercut';

// 頼みの文に足す行。many = 集合写真（もとの絵が何枚もある）
export function lookLines(look: Restyle, many: boolean): string[] {
  const who = many ? "every character's" : "the character's";
  const pictures = many ? 'attached pictures' : 'attached picture';
  const lettering = `Lettering that is part of an outfit (for example a word printed on a shirt) stays on that outfit: it is the only exception to the rule against text.${many ? " Each accessory stays with its own character and is never copied onto another character's clothes. An item held in a hand (a wand, a pompom, a bag) stays in that hand: it is never printed or drawn on anyone's clothes." : ''}`;
  if (keepsFace(look))
    return [
      `Art style: redraw everything except the faces (${who} body, hair and clothes, and the background) as ${LOOK_PROMPTS[look]}. Do NOT keep the glossy digital anime rendering of the ${pictures} for the hair, the clothes or the body.`,
      `${many ? 'Each character' : 'The character'} must still be recognisable: the same hairstyle and hair colour, the same eye colour, and the same outfit with its shapes, patterns, colours, accessories and shoes, translated into the new style.`,
      `The faces are the one exception: a face is NOT built from folded or cut paper. Each face is one flat piece of skin-coloured paper pasted into the collage, with the character's own face drawn on it as in the ${pictures}: the same eyes with their colour and highlights, the same eyebrows, nose and mouth design. The expression may change with the pose (a smile, a wink). Keep the eyes open so that they can be seen, unless the pose asks for a wink or closed eyes.`,
      lettering,
    ];
  return [
    `Art style: redraw everything (${who} face, body, hair and clothes, and the background) as ${LOOK_PROMPTS[look]}. Do NOT keep the glossy digital anime rendering of the ${pictures}.`,
    `${many ? 'Each character' : 'The character'} must still be recognisable: the same hairstyle and hair colour, the same eye colour, and the same outfit with its shapes, patterns, colours, accessories and shoes, translated into the new style.`,
    // 作者: 「目の形の描き方は、ドールの顔を なるべく そのまま つかう」「画風ではなく形の話」「ウインクなどは許容」
    `IMPORTANT, the faces: Keep the SHAPE of each face as it is in the ${pictures}: the shape of the eyes (their outline, their size on the face, their tilt, the lashes), the eyebrows, the nose and the mouth design stay the character's own. Only HOW it is drawn changes: the lines, the colouring, the shading, the highlights and the materials are those of the new style, never the smooth glossy digital anime rendering of the ${pictures}. Do not paste or trace the original pixels: redraw the same face shapes with the new style's tools.`,
    `The faces are made of the same material as the clothes: ${FACE_MATERIALS[look]}. A face coloured with smooth digital gradients next to clothes in the new style is wrong.`,
    'The expression may change with the pose (a smile, a wink); the eye shape itself stays the same.',
    'Check before finishing: if a face is still rendered like modern digital anime (smooth gradients, glossy highlights, clean digital lines), redraw it with the new style\'s materials, keeping its shapes.',
    EYES,
    lettering,
  ];
}

// 検品に足す落とし方（描き直す画風のときだけ）。顔を描き直さない画風（おりがみ）は、「顔が描き直されていない」で落とさない
export const LOOK_INSPECT_LINES: string[] = [
  '- a character\'s face has a clearly different shape of the eyes from the original (for example round eyes became narrow, or large eyes became tiny); a different expression, a wink or eyes closed in a smile is acceptable;',
  '- a face was not redrawn. Compare each face with the clothes in the new picture: reject if the clothes are clearly made in the new art style (paper, clay, felt, crayon, pixels, watercolour) but a face still has smooth digital anime colouring, with gradient irises, glossy highlights and clean digital outlines like the original;',
  '- a character has eyes that are only plain dots, beads, buttons or empty ovals (each open eye needs a visible coloured iris and a pupil; an eye closed in a smile or a wink is acceptable);',
];
export const lookInspectLines = (look: Restyle): string[] => (keepsFace(look) ? [LOOK_INSPECT_LINES[0], LOOK_INSPECT_LINES[2]] : LOOK_INSPECT_LINES);
