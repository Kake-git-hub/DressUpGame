/**
 * 色スライダーの色変え（純粋関数）
 *
 * ふつうの絵は、色相を回す（hue.ts）。
 * 黒っぽい絵（黒髪など）は、色相を回しても色が変わらない（黒・灰・白には色相が無い）ので、
 * 黒い所に色を付ける: 暗さに応じて「こい色 → その色 → 白」の濃淡に置き換える。
 * 絵の中の、色のはっきりした所（ヘアピンなど）は、ふつうの絵と同じように色相だけを回す。
 *
 * 顔（かお）は、肌の色を変えない: 絵の中の肌の色（skinTone）を見つけて、肌の色に近い画素は元のまま残す。
 * 目・くち・仮面など、肌でない所だけ、色が変わる。
 */
import { applyHue, hueMatrix } from './hue';

type Pixels = Uint8ClampedArray | Uint8Array;

// 「暗くて色味のない画素」: 明るさ（0〜255）がこれ未満で、色の幅（最大 − 最小）がこれ未満
const DARK_LUMA = 77;
const DARK_CHROMA = 60;
// 不透明な画素のうち、この割合以上が暗くて色味のない画素なら「黒っぽい絵」
const DARK_SHARE = 0.5;

export function isDarkImage(rgba: Pixels): boolean {
  let opaque = 0;
  let dark = 0;
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3] < 128) continue;
    opaque++;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    if (0.299 * r + 0.587 * g + 0.114 * b < DARK_LUMA && Math.max(r, g, b) - Math.min(r, g, b) < DARK_CHROMA) dark++;
  }
  return opaque > 0 && dark >= opaque * DARK_SHARE;
}

// スライダー 0 度のすぐ先で付く色（茶色）。そこから、スライダーの角度だけ色相を回す
const BASE_HUE = 20;
// 黒い所に付ける色の、あざやかさと明るさ（HSL）
const TINT_SATURATION = 0.62;
const TINT_LIGHTNESS = 0.42;
// 0 度からこの角度までは、少しずつ色を付ける（スライダーを動かした瞬間に、色が飛ばないように）
const RAMP_DEGREES = 24;
// 地の黒の明るさ（0〜1）。これより暗い所（線）は、付ける色をさらに暗くする。明るい所（つや）は白へ向かう
const BODY_LUMA = 0.13;
const LINE_SHADE = 0.45;
// 色の幅（0〜1）がこの範囲より小さい画素は黒・灰・白として色を付け、大きい画素は色相だけを回す
const CHROMA_FROM = 0.14;
const CHROMA_TO = 0.32;

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

// 黒い所に付ける色（スライダーの角度ごと）
export function tintFor(degrees: number): [number, number, number] {
  return hslToRgb(BASE_HUE + degrees, TINT_SATURATION, TINT_LIGHTNESS);
}

// ---- 顔（かお）の肌 ----

export type Rgb = [number, number, number];
// 顔の絵の肌。color: 肌の色、blush: ほお の赤み（肌より赤い、明るい所）も肌として残すか
export interface Skin {
  color: Rgb;
  blush: boolean;
}

// 顔のカテゴリか（名前で見分ける）。顔は、色を変えても肌の色を残す
export const isFaceLabel = (label: string | undefined | null): boolean => !!label && /かお|顔|face|メイク|makeup/i.test(label);

const hsv = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const hue = d === 0 ? 0 : (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return { hue, saturation: max === 0 ? 0 : d / max };
};
const lumaOf = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

// 「肌らしい色」: 赤〜だいだいの色あいで、あざやかすぎず、暗すぎない（うすい肌〜こい肌）
const SKIN_HUE_FROM = 4;
const SKIN_HUE_TO = 42;
const SKIN_SATURATION_FROM = 0.08;
const SKIN_SATURATION_TO = 0.6;
const SKIN_MIN_LUMA = 60;
// 肌らしい画素が、不透明な画素のこの割合より少なければ、肌は無いとする（顔を全部おおう仮面など）
const SKIN_SHARE = 0.08;
// ドールの肌（hint）に近い色: 色あい・あざやかさ・明るさの差が、ここまで
const HINT_HUE = 14;
const HINT_SATURATION = 0.1;
const HINT_LUMA_FROM = 0.84;
const HINT_LUMA_TO = 1.18;
const HINT_SHARE = 0.004;
// 色を数えるときの区切り（1 色あたり 16 段）
const SKIN_BIN = 16;

const hueApart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * 顔の絵の、肌の色。肌らしい色の画素のうち、いちばん多い色（の平均）。肌が見つからなければ null。
 * hint: ドールの肌の色（engine/dollSkin.ts）。渡すと、それに近い色の中から選ぶ。
 * 顔の絵には、髪が付いているものがあり、絵だけを見ると、茶色や金色の髪を肌と取り違えるため。
 * hint に近い色が無い顔（ドールと肌の色が違う顔）は、絵だけを見て決める
 */
export function skinTone(rgba: Pixels, hint: Rgb | null = null): Skin | null {
  const color = (hint && modeColor(rgba, hint)) ?? modeColor(rgba, null);
  if (!color) return null;
  // ほお の赤みと、ピンクの髪は、色では見分けられない。広さで見分ける: 赤みが狭ければ ほお（残す）、広ければ髪（色を変える）
  const plain: Skin = { color, blush: false };
  const rosy: Skin = { color, blush: true };
  const asRosy = skinWeigher(rosy);
  const asPlain = skinWeigher(plain);
  let opaque = 0;
  let pink = 0;
  for (let p = 0; p + 3 < rgba.length; p += 4) {
    if (rgba[p + 3] < 128) continue;
    opaque++;
    if (asRosy(rgba[p], rgba[p + 1], rgba[p + 2]) - asPlain(rgba[p], rgba[p + 1], rgba[p + 2]) > 0.5) pink++;
  }
  return pink <= opaque * BLUSH_SHARE ? rosy : plain;
}

function modeColor(rgba: Pixels, hint: Rgb | null): Rgb | null {
  const h = hint ? hsv(hint[0], hint[1], hint[2]) : null;
  const hintLuma = hint ? Math.max(1, lumaOf(hint[0], hint[1], hint[2])) : 1;
  let opaque = 0;
  let like = 0;
  const bins = new Map<number, [number, number, number, number]>(); // r, g, b の合計と、数
  for (let p = 0; p + 3 < rgba.length; p += 4) {
    if (rgba[p + 3] < 128) continue;
    opaque++;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const luma = lumaOf(r, g, b);
    if (luma < SKIN_MIN_LUMA) continue;
    const { hue, saturation } = hsv(r, g, b);
    if (h) {
      const ratio = luma / hintLuma;
      if (hueApart(hue, h.hue) > HINT_HUE || Math.abs(saturation - h.saturation) > HINT_SATURATION || ratio < HINT_LUMA_FROM || ratio > HINT_LUMA_TO) continue;
    } else if (hue < SKIN_HUE_FROM || hue > SKIN_HUE_TO || saturation < SKIN_SATURATION_FROM || saturation > SKIN_SATURATION_TO) {
      continue;
    }
    like++;
    const key = (Math.floor(r / SKIN_BIN) * 16 + Math.floor(g / SKIN_BIN)) * 16 + Math.floor(b / SKIN_BIN);
    const bin = bins.get(key);
    if (bin) {
      bin[0] += r;
      bin[1] += g;
      bin[2] += b;
      bin[3]++;
    } else {
      bins.set(key, [r, g, b, 1]);
    }
  }
  if (opaque === 0 || like < opaque * (hint ? HINT_SHARE : SKIN_SHARE)) return null;
  let top: [number, number, number, number] | null = null;
  for (const bin of bins.values()) if (!top || bin[3] > top[3]) top = bin;
  return top ? [Math.round(top[0] / top[3]), Math.round(top[1] / top[3]), Math.round(top[2] / top[3])] : null;
}

// 肌の色あいから、この角度までは肌（色を変えない）。ここから SKIN_HUE_FADE までで、少しずつ色が変わるようになる
const SKIN_HUE_NEAR = 10;
const SKIN_HUE_FADE = 20;
// 肌より、これだけあざやかな所までは肌（ほお の赤み・影）。それより あざやかな所（くち・目・茶色や金色の髪）は、色が変わる
const SKIN_SATURATION_NEAR = 0.1;
const SKIN_SATURATION_FADE = 0.22;
// 肌の明るさの、この割合より暗い所（まゆ・目・線・こい色の髪）は、色が変わる
const SKIN_DARK_FADE = 0.55;
const SKIN_DARK_NEAR = 0.7;
// ほお の赤み: 肌より赤い側（色あいが、この角度まで）で、肌より少しあざやかな、明るい所
const BLUSH_HUE_NEAR = 28;
const BLUSH_HUE_FADE = 38;
const BLUSH_SATURATION_NEAR = 0.24;
const BLUSH_SATURATION_FADE = 0.36;
const BLUSH_DARK_FADE = 0.62;
const BLUSH_DARK_NEAR = 0.74;
// 赤みのある画素が、不透明な画素のこの割合までなら、ほお の赤み（これより広ければ、ピンクの髪など）
const BLUSH_SHARE = 0.12;

/**
 * その画素が肌である度合い（0 = 肌でない〜1 = 肌）。肌の影・ほお の赤み・明るい所も、肌に入れる。
 * 色味のほとんど無い画素（白・灰）は、色相を回しても変わらないので、どちらでもよい
 */
export function skinWeight(r: number, g: number, b: number, skin: Skin): number {
  return skinWeigher(skin)(r, g, b);
}

// 同じ肌で、たくさんの画素を見るとき用（肌の色あい・あざやかさ・明るさを、1 回だけ計算する）
export function skinWeigher(skin: Skin): (r: number, g: number, b: number) => number {
  const s = hsv(skin.color[0], skin.color[1], skin.color[2]);
  const skinLuma = Math.max(1, lumaOf(skin.color[0], skin.color[1], skin.color[2]));
  const fall = (value: number, near: number, fade: number) => 1 - smooth((value - near) / (fade - near));
  return (r, g, b) => {
    const a = hsv(r, g, b);
    const turn = ((a.hue - s.hue + 540) % 360) - 180; // 負 = 肌より赤い側
    const apart = Math.abs(turn);
    const more = a.saturation - s.saturation;
    const ratio = lumaOf(r, g, b) / skinLuma;
    const plain = fall(apart, SKIN_HUE_NEAR, SKIN_HUE_FADE) * fall(more, SKIN_SATURATION_NEAR, SKIN_SATURATION_FADE) * smooth((ratio - SKIN_DARK_FADE) / (SKIN_DARK_NEAR - SKIN_DARK_FADE));
    if (!skin.blush || turn >= 0 || plain >= 1) return plain;
    const rosy = fall(apart, BLUSH_HUE_NEAR, BLUSH_HUE_FADE) * fall(more, BLUSH_SATURATION_NEAR, BLUSH_SATURATION_FADE) * smooth((ratio - BLUSH_DARK_FADE) / (BLUSH_DARK_NEAR - BLUSH_DARK_FADE));
    return Math.max(plain, rosy);
  };
}

/**
 * source の RGBA を色変えして target に書く（同じ配列でもよい）。アルファは変えない。
 * dark: 黒っぽい絵か（isDarkImage）。false なら、色相を回すだけ（applyHue と同じ）
 * skin: 顔の絵の肌（skinTone）。渡すと、肌の色に近い画素は、元の色のまま残す
 */
export function recolor(source: Pixels, target: Uint8ClampedArray, degrees: number, dark: boolean, skin: Skin | null = null): void {
  if (degrees === 0 || (!dark && !skin)) {
    applyHue(source as Uint8ClampedArray, target, degrees);
    return;
  }
  const [a, b, c, d, e, f, g, h, i] = hueMatrix(degrees);
  const tint = tintFor(degrees);
  const strength = dark ? smooth(Math.abs(degrees) / RAMP_DEGREES) : 0;
  const skinOf = skin ? skinWeigher(skin) : null;
  for (let p = 0; p < source.length; p += 4) {
    const r = source[p];
    const gr = source[p + 1];
    const bl = source[p + 2];
    const alpha = source[p + 3];
    if (alpha === 0) {
      target[p] = r;
      target[p + 1] = gr;
      target[p + 2] = bl;
      target[p + 3] = 0;
      continue;
    }
    // 色相を回した色（色のはっきりした所は、これをそのまま使う）
    const turned = [a * r + b * gr + c * bl, d * r + e * gr + f * bl, g * r + h * gr + i * bl];
    const chroma = (Math.max(r, gr, bl) - Math.min(r, gr, bl)) / 255;
    const amount = strength * (1 - smooth((chroma - CHROMA_FROM) / (CHROMA_TO - CHROMA_FROM)));
    if (amount > 0) {
      const luma = (0.299 * r + 0.587 * gr + 0.114 * bl) / 255;
      for (let ch = 0; ch < 3; ch++) {
        const colored =
          luma <= BODY_LUMA
            ? tint[ch] * (LINE_SHADE + (1 - LINE_SHADE) * (luma / BODY_LUMA))
            : tint[ch] + (255 - tint[ch]) * ((luma - BODY_LUMA) / (1 - BODY_LUMA));
        turned[ch] += (colored - turned[ch]) * amount;
      }
    }
    if (skinOf) {
      // 肌は、元の色へ戻す
      const keep = skinOf(r, gr, bl);
      if (keep > 0) {
        turned[0] += (r - turned[0]) * keep;
        turned[1] += (gr - turned[1]) * keep;
        turned[2] += (bl - turned[2]) * keep;
      }
    }
    // Uint8ClampedArray が 0〜255 への丸めと切り詰めを行う
    target[p] = turned[0];
    target[p + 1] = turned[1];
    target[p + 2] = turned[2];
    target[p + 3] = alpha;
  }
}
