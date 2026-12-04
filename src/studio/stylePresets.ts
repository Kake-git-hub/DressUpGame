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
  {
    id: 'picturebook',
    label: '絵本・水彩',
    prompt: "Children's picture-book illustration: soft watercolour textures, gentle pencil outlines, warm and slightly muted colours.",
  },
  {
    id: 'pop',
    label: 'ポップ',
    prompt: 'Flat pop illustration: simple bold shapes, flat bright colours, thick even outlines, minimal shading.',
  },
  // v0.64.0: 本物の AI での試し（docs/superpowers/specs/2026-12-04-style-spike/ の 4・5 回目）で、服・くつ・髪が はっきり変わった描き方
  { id: 'crayon', label: 'クレヨン', minApi: 16, prompt: 'Drawn with wax crayons and coloured pencils on rough paper: thick waxy uneven strokes that leave the paper showing through, wobbly hand-drawn coloured outlines, simple shapes, no gradients, no gloss.' },
  { id: 'felt', label: 'フェルト', minApi: 16, prompt: 'A photograph of handmade felt and embroidery craft: shapes cut from thick wool felt with visible fuzzy fibres, stitched with visible embroidery thread, details in embroidery stitches, small buttons and sequins, soft real shadows.' },
  { id: 'papercut', label: 'きりえ', minApi: 16, prompt: 'Cut-paper collage: every shape cut from flat coloured paper with slightly rough scissor edges, layered with small drop shadows between the layers, visible paper grain, no outlines.' },
  { id: 'clay', label: 'ねんど', minApi: 16, prompt: 'A photograph of handmade modelling clay (plasticine): rounded chunky shapes, visible fingerprints and tool marks, sculpted from coloured clay, soft studio lighting.' },
  { id: 'pixel', label: 'ドットえ', minApi: 16, prompt: 'Retro 16-bit video-game pixel art: large clearly visible square pixels on a coarse grid, limited colour palette, hard stair-stepped edges, no anti-aliasing, no smooth gradients.' },
];

// そのサーバーの版で選べる絵柄
export const stylesFor = (api: number): StylePreset[] => STYLE_PRESETS.filter((s) => (s.minApi ?? 0) <= api);

export const DEFAULT_STYLE_ID = 'anime';

export const findStyle = (id: string | null | undefined): StylePreset => STYLE_PRESETS.find((s) => s.id === id) ?? STYLE_PRESETS.find((s) => s.id === DEFAULT_STYLE_ID)!;
