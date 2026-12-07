/**
 * 絵柄の選択肢（スタジオの画面と、自動生成のサーバーの両方で使う）
 * prompt は画像生成 AI に渡す英語の説明。
 */
export interface StylePreset {
  id: string;
  label: string;
  prompt: string;
  minApi?: number; // この絵柄を知っているサーバーの版（無ければ、どの版でも）。古いサーバーは、知らない ID をアニメにするので、アプリは出さない
}

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'anime',
    label: 'アニメ',
    prompt: 'Japanese anime illustration: clean, confident dark outlines, cel shading with soft shadows and small highlights, bright and clear colours.',
  },
  {
    id: 'manga',
    label: 'マンガ',
    prompt: 'Japanese manga illustration in full colour: expressive black ink line art with varied line weight, screentone-style dot shading and fine hatching for shadows, flat clean colours with crisp white highlights.',
  },
  {
    id: 'real',
    label: 'リアル',
    prompt: 'Semi-realistic digital painting: detailed fabric textures and folds, natural soft lighting and shading, thin or no outlines.',
  },
  {
    id: 'pastel',
    label: 'ゆめかわパステル',
    prompt: 'Dreamy kawaii style: soft pastel colours, gentle sparkles and glitter, rounded cute shapes, thin coloured outlines.',
  },
  // v0.74.0: 「絵本・水彩」を「えのぐ」に（作者: 「水彩 はひらがなで えのぐ にして絵の具で塗ったようにして」）。id は、前のまま
  {
    id: 'picturebook',
    label: 'えのぐ',
    prompt:
      'Painted by hand with thick poster paint (gouache) and a wide flat brush on thick white drawing paper, bold and loose like a painting from a school art class, not a neat illustration: every shape (each piece of clothing, each lock of hair) is filled with a few broad brush strokes that can be seen one by one, the paint thick and opaque in some places and dry and scratchy in others so that the white paper shows through, colours mixing a little where wet strokes touch, uneven edges made by the brush. There are NO outlines at all: no ink, pen or pencil lines; an edge is only the place where one colour of paint meets another. Matte, no gloss, no smooth digital gradients.',
  },
  {
    id: 'pop',
    label: 'ポップ',
    prompt: 'Flat pop illustration: simple bold shapes, flat bright colours, thick even outlines, minimal shading.',
  },
  // v0.64.0: 本物の AI での試し（docs/superpowers/specs/2026-12-04-style-spike/ の 4・5 回目）で、服・くつ・髪が はっきり変わった描き方
  { id: 'crayon', label: 'クレヨン', minApi: 16, prompt: 'Drawn with wax crayons and coloured pencils on rough paper: thick waxy uneven strokes that leave the paper showing through, wobbly hand-drawn coloured outlines, simple shapes, no gradients, no gloss.' },
  // v0.73.0: フェルト・ドットえ は、細かすぎて（毛の 1 本 1 本・小さいドット）絵柄の特徴が分かりにくかったので、粗く・大づかみに作らせる
  {
    id: 'felt',
    label: 'フェルト',
    minApi: 16,
    prompt:
      'A simple chunky handmade felt craft, like a felt mascot made by a child, seen from a little distance: only a few large pieces cut from thick felt, with thick soft raised edges, joined by big chunky blanket stitches of thick contrasting yarn that are easy to see at a glance, decorated with a few large felt shapes and big buttons, soft real shadows under each piece. Keep it coarse and low in detail: no fine embroidery, no tiny patterns, no thin lines, no close-up of single fibres.',
  },
  // v0.74.0: きりえ は無くして、おりがみ に差し替えた（作者）。前のアプリが送る 'papercut' は、findStyle が おりがみ に読み替える
  { id: 'clay', label: 'ねんど', minApi: 16, prompt: 'A photograph of handmade modelling clay (plasticine): rounded chunky shapes, visible fingerprints and tool marks, sculpted from coloured clay, soft studio lighting.' },
  {
    id: 'pixel',
    label: 'ドットえ',
    minApi: 16,
    prompt:
      'Very low-resolution retro 8-bit video-game pixel art, like a tiny game sprite only about 48 pixels tall that has been enlarged many times: every pixel is a big square block that can be counted easily, all blocks the same size on one coarse grid, at most 16 flat colours, a dark outline one block wide, shading with only one darker block colour, hard stair-stepped edges. No small pixels, no fine detail, no anti-aliasing, no smooth gradients, no dithering. Only the thing you are asked to draw is pixel art: a mannequin, a guide line or a plain background colour given in an attached picture stays exactly as it is, smooth and unchanged, and is never redrawn as pixels.',
  },
  // v0.73.0: 折り紙の貼り絵（作者: 「折り紙の貼り絵のような絵柄」）。サーバーの版 22 から
  {
    id: 'origami',
    label: 'おりがみ',
    minApi: 22,
    prompt:
      'A Japanese origami-paper collage (hari-e), photographed from straight above: everything is built from pieces of square origami paper that are folded and cut into simple geometric shapes (triangles, squares, diamonds, pleats) and pasted flat on top of each other, with crisp visible fold creases and sharp folded corners, some corners turned over to show the white back of the paper, solid bright origami colours with a few pieces of patterned chiyogami paper, a small soft shadow under each pasted piece. No drawn outlines, no gradients, no gloss, no paint.',
  },
];

// そのサーバーの版で選べる絵柄
export const stylesFor = (api: number): StylePreset[] => STYLE_PRESETS.filter((s) => (s.minApi ?? 0) <= api);

export const DEFAULT_STYLE_ID = 'anime';

// 無くした絵柄の id → 差し替えた絵柄の id（前のアプリ・覚えてある選択のため）
const RENAMED: Record<string, string> = { papercut: 'origami' };

export const findStyle = (id: string | null | undefined): StylePreset => {
  const wanted = typeof id === 'string' && Object.hasOwn(RENAMED, id) ? RENAMED[id] : id;
  return STYLE_PRESETS.find((s) => s.id === wanted) ?? STYLE_PRESETS.find((s) => s.id === DEFAULT_STYLE_ID)!;
};
