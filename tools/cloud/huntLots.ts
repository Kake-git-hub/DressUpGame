/**
 * さがしものの絵のくじ（絵が、毎回ちがうように）
 *
 * 絵柄・見え方・場面のひねり・色合い・まぎれこむ物を、サーバーがくじで決めて、絵の頼みの文に足す。
 * AI は使わない。乱数は、呼ぶ側が渡す（テストで差し替える）。くじの結果（id）は、仕事に書いておく（調べもの用）。
 */
import type { HuntLots } from './store.ts';

export interface HuntLot {
  id: string;
  name: string; // 日本語の名前（調べもの用）
  prompt: string; // 絵の頼みに足す文（英語）
}

// 絵柄
export const HUNT_STYLES: HuntLot[] = [
  { id: 'watercolor', name: '水彩の絵本', prompt: 'soft watercolor picture-book illustration with gentle ink outlines and visible paper texture' },
  { id: 'crayon', name: 'クレヨン', prompt: 'thick wax crayon and oil pastel drawing with waxy, childlike strokes' },
  { id: 'papercut', name: '切り絵', prompt: 'layered cut-paper collage, flat coloured paper shapes with small soft shadows' },
  { id: 'flat', name: 'フラットな図案', prompt: 'clean flat vector illustration with simple geometric shapes and bold solid colours' },
  { id: 'clay', name: 'ねんど細工', prompt: 'handmade modelling-clay diorama, rounded plasticine figures photographed with soft light' },
  { id: 'pencil', name: '色えんぴつ', prompt: 'detailed coloured-pencil drawing with fine hatching on cream paper' },
  { id: 'gouache', name: 'むかしの絵本', prompt: 'mid-century retro picture-book gouache painting with slightly misregistered print colours' },
  { id: 'pen', name: '細いペンと淡い色', prompt: 'intricate fine-line pen drawing filled with light pastel washes, in the manner of a busy seek-and-find book' },
  { id: 'anime', name: 'アニメの背景ふう', prompt: 'bright, cheerful hand-painted animation background art with cute simple characters' },
  { id: 'pixel', name: 'ドット絵', prompt: 'crisp, colourful 16-bit pixel art with chunky, clearly readable sprites' },
];

// 見え方
export const HUNT_VIEWS: HuntLot[] = [
  { id: 'front', name: 'まっすぐ前から', prompt: 'a straight-on, eye-level view of the whole scene' },
  { id: 'above', name: 'ななめ上から', prompt: "a bird's-eye view looking down at an angle, like an isometric map" },
  { id: 'cutaway', name: '断面図', prompt: 'a cutaway cross-section that shows many rooms or compartments at once' },
  { id: 'wide', name: 'ぐるっと広い景色', prompt: 'a wide panoramic view with things in the foreground, the middle distance and far away' },
];

// 場面のひねり
export const HUNT_TWISTS: HuntLot[] = [
  { id: 'morning', name: '朝', prompt: 'early morning, everyone is just waking up' },
  { id: 'sunset', name: '夕やけ', prompt: 'sunset, with a warm orange sky' },
  { id: 'night', name: '夜', prompt: 'night-time, lit by lanterns, the moon and stars (still bright and easy to see)' },
  { id: 'snow', name: '雪の日', prompt: 'a snowy winter day' },
  { id: 'rain', name: '雨あがり', prompt: 'just after rain, with puddles and a rainbow' },
  { id: 'festival', name: 'おまつりの日', prompt: 'a festival day, with flags, stalls and decorations everywhere' },
  { id: 'birthday', name: 'たんじょうび', prompt: 'a birthday party is going on' },
  { id: 'cleaning', name: '大そうじの日', prompt: 'a big clean-up day: everyone is tidying and things are scattered about' },
  { id: 'picnic', name: 'ピクニック', prompt: 'everyone is having a picnic' },
  { id: 'windy', name: '風のつよい日', prompt: 'a very windy day, with things blowing about' },
  { id: 'sports', name: 'うんどうかい', prompt: 'a sports day, with races and games going on' },
  { id: 'spring', name: '花ざかり', prompt: 'spring, with flowers in bloom everywhere' },
];

// 色合い
export const HUNT_PALETTES: HuntLot[] = [
  { id: 'pastel', name: 'パステル', prompt: 'a soft pastel palette' },
  { id: 'vivid', name: 'あざやか', prompt: 'a vivid, saturated rainbow palette' },
  { id: 'warm', name: 'あたたかい色', prompt: 'a warm palette of reds, oranges and yellows with small cool accents' },
  { id: 'cool', name: 'すずしい色', prompt: 'a cool palette of blues, teals and purples with small warm accents' },
  { id: 'retro', name: 'レトロ', prompt: 'a limited retro palette of mustard, teal, brick red and cream' },
];

// まぎれこむ物（テーマと関係のない物。1 つしか無いので、お題になりやすい）
const EXTRAS: [string, string][] = [
  ['umbrella', 'a red umbrella'], ['boot', 'a yellow rain boot'], ['kettle', 'a kettle'], ['robot', 'a small toy robot'], ['cactus', 'a potted cactus'], ['guitar', 'a guitar'],
  ['teapot', 'a teapot'], ['clock', 'an alarm clock'], ['kite', 'a kite'], ['balloon', 'a single blue balloon'], ['ladder', 'a ladder'], ['bucket', 'a bucket'],
  ['broom', 'a broom'], ['key', 'a big golden key'], ['crown', 'a crown'], ['drum', 'a drum'], ['trumpet', 'a trumpet'], ['glasses', 'a pair of glasses'],
  ['scarf', 'a striped scarf'], ['mitten', 'a mitten'], ['tophat', 'a top hat'], ['bowtie', 'a bow tie'], ['candle', 'a candle'], ['lantern', 'a lantern'],
  ['telescope', 'a telescope'], ['magnifier', 'a magnifying glass'], ['compass', 'a compass'], ['map', 'a folded treasure map'], ['book', 'an open book'], ['pencil', 'a giant pencil'],
  ['paintbrush', 'a paintbrush'], ['scissors', 'a pair of scissors'], ['spoon', 'a wooden spoon'], ['fryingpan', 'a frying pan with a fried egg'], ['donut', 'a donut'], ['icecream', 'an ice-cream cone'],
  ['watermelon', 'a slice of watermelon'], ['banana', 'a banana'], ['carrot', 'a carrot'], ['mushroom', 'a red mushroom'], ['acorn', 'an acorn'], ['snail', 'a snail'],
  ['ladybug', 'a ladybird'], ['frog', 'a small green frog'], ['duck', 'a rubber duck'], ['teddy', 'a teddy bear'], ['yoyo', 'a yo-yo'], ['dice', 'a pair of dice'],
  ['bell', 'a bell'], ['whistle', 'a whistle'], ['envelope', 'an envelope'], ['present', 'a gift box with a ribbon'], ['sock', 'a single striped sock'], ['toothbrush', 'a toothbrush'],
  ['snowman', 'a tiny snowman'], ['windmill', 'a toy windmill'], ['anchor', 'an anchor'], ['rocket', 'a toy rocket'], ['bicycle', 'a bicycle'], ['skateboard', 'a skateboard'],
];
export const HUNT_EXTRAS: { id: string; prompt: string }[] = EXTRAS.map(([id, prompt]) => ({ id, prompt }));
// 1 枚にまぎれこむ物の数
export const HUNT_EXTRA_COUNT = 4;

// おまかせのテーマ
export const HUNT_THEMES: string[] = [
  'under the sea', 'a zoo', 'a land made of sweets and cakes', 'outer space with planets and friendly aliens', 'a land of dinosaurs', 'a fairy-tale castle', 'a busy town full of vehicles', 'a summer festival',
  'a farm', 'a jungle', 'a toy shop', 'a bakery', 'a supermarket', 'a playground in a park', 'a beach', 'a campsite in the forest',
  'a pirate island', 'a circus', 'an amusement park', 'a train station', 'an airport', 'a harbour', 'a construction site', 'a fire station',
  'a school classroom', 'a library', 'a kitchen', "a child's messy bedroom", 'a garden full of insects', 'a vegetable field', 'the North Pole with penguins and polar bears', 'a desert oasis',
  'a ninja village', 'a robot factory', "a wizard's workshop", 'a town of cats', 'an aquarium', 'a snowy ski resort', 'a flower shop', 'a secret underground burrow of forest animals',
];

// 0 以上 n 未満の番号（乱数が 1 を返しても、範囲の外に出ない）
const indexOf = (random: () => number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(random() * n)));
const pick = <T>(random: () => number, list: T[]): T => list[indexOf(random, list.length)];

/**
 * くじを引く。recentStyles（最近の絵の絵柄）は引かない（全部が最近なら、全部から引く）。
 * まぎれこむ物は、重ならない HUNT_EXTRA_COUNT 個
 */
export function drawHuntLots(random: () => number, recentStyles: string[] = []): HuntLots {
  const fresh = HUNT_STYLES.filter((s) => !recentStyles.includes(s.id));
  const style = pick(random, fresh.length > 0 ? fresh : HUNT_STYLES).id;
  const rest = HUNT_EXTRAS.map((e) => e.id);
  const extras: string[] = [];
  while (extras.length < HUNT_EXTRA_COUNT && rest.length > 0) extras.push(...rest.splice(indexOf(random, rest.length), 1));
  return { style, view: pick(random, HUNT_VIEWS).id, twist: pick(random, HUNT_TWISTS).id, palette: pick(random, HUNT_PALETTES).id, extras };
}

export const pickHuntTheme = (random: () => number): string => pick(random, HUNT_THEMES);

// 絵の頼みに足す行（英語）。知らない id の行は、出さない
export function huntLotLines(lots: HuntLots): string[] {
  const promptOf = (table: { id: string; prompt: string }[], id: unknown) => table.find((row) => row.id === id)?.prompt;
  const style = promptOf(HUNT_STYLES, lots.style);
  const view = promptOf(HUNT_VIEWS, lots.view);
  const twist = promptOf(HUNT_TWISTS, lots.twist);
  const palette = promptOf(HUNT_PALETTES, lots.palette);
  const extras = (Array.isArray(lots.extras) ? lots.extras : []).map((id) => promptOf(HUNT_EXTRAS, id)).filter((p): p is string => !!p);
  return [
    ...(style ? [`Art style: ${style}.`] : []),
    ...(view ? [`Viewpoint: ${view}.`] : []),
    ...(twist ? [`Setting: ${twist}.`] : []),
    ...(palette ? [`Colours: ${palette}.`] : []),
    ...(extras.length > 0 ? [`Somewhere in the scene, also draw exactly one of each of these out-of-place things, small but clearly visible: ${extras.join(', ')}.`] : []),
  ];
}
