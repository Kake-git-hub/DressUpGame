/**
 * 「つくる」のメインカラー（v0.67.0）: テーマの下の色のボタン。選ぶと、企画（文章の AI）に「この色を主役に」と足す。
 * アプリ（ボタン）とサーバー（企画への行）の両方が、ここを見る。選ばなければ、頼みの文は、いままでと 1 字も同じ。
 */
export interface MainColor {
  id: string;
  label: string; // ボタンと伝票の呼び名
  en: string; // 企画への頼みに書く色の名前
  css: string; // ボタンの色（CSS の background に書ける値）
  lines?: string[]; // 企画への頼みの行が、ほかの色と違うとき（にじいろ）
}

export const RAINBOW_COLOR = 'rainbow';

export const MAIN_COLORS: MainColor[] = [
  { id: 'pink', label: 'ピンク', en: 'pink', css: '#ff8fb8' },
  { id: 'red', label: 'あか', en: 'red', css: '#e53935' },
  { id: 'orange', label: 'オレンジ', en: 'orange', css: '#ff9800' },
  { id: 'yellow', label: 'きいろ', en: 'yellow', css: '#ffd93b' },
  { id: 'green', label: 'みどり', en: 'green', css: '#4caf50' },
  { id: 'lightblue', label: 'みずいろ', en: 'light blue', css: '#7fd3f7' },
  { id: 'blue', label: 'あお', en: 'blue', css: '#2f6fe0' },
  { id: 'purple', label: 'むらさき', en: 'purple', css: '#9c5fd6' },
  { id: 'brown', label: 'ちゃいろ', en: 'brown', css: '#8d5a3b' },
  { id: 'white', label: 'しろ', en: 'white', css: '#ffffff' },
  { id: 'black', label: 'くろ', en: 'black', css: '#2b2b2b' },
  // にじいろ（v0.78.0）: 1 色ではなく、虹の色を全部。RAINBOW_COLOR_API より古いサーバーは、この id を知らない（おまかせになる）ので、アプリは出さない
  {
    id: RAINBOW_COLOR,
    label: 'にじいろ',
    en: 'rainbow',
    css: 'conic-gradient(#ff5a5a, #ff9f43, #ffd93b, #5fd068, #4aa8ff, #9c5fd6, #ff7fc0, #ff5a5a)',
    lines: [
      'Main colour (chosen by the customer): rainbow.',
      'Make every item rainbow-coloured: clearly multicoloured, with red, orange, yellow, green, blue and purple all visible together (as stripes, a gradient or colour blocks), so that each item reads as rainbow at a glance, and say "rainbow-coloured" explicitly in every description. Do not let a single colour dominate. This overrides any colour hint below; the theme still decides everything else.',
    ],
  },
];

// 知らない id・文字でないものは、無し（おまかせ）
export const findMainColor = (id: unknown): MainColor | null => (typeof id === 'string' ? (MAIN_COLORS.find((c) => c.id === id) ?? null) : null);

// 企画への頼みの最後に足す行（themeWidth の行より前に置く）
export const mainColorLines = (color: MainColor): string[] => color.lines ?? [
  `Main colour (chosen by the customer): ${color.en}.`,
  `Make ${color.en} the dominant colour of every item, so that each item reads as ${color.en} at a glance, and name ${color.en} explicitly in every description. Other colours may appear only as small accents. This overrides any colour hint below; the theme still decides everything else.`,
];
