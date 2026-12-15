/**
 * 配信する素材の一覧ファイル（manifest.json）の型と検証
 * アプリ（読む側）と移行スクリプト（書く側）の両方が使う
 */
import type { Box } from '../pipeline/alpha';

export type { Box };

// file は一覧ファイルからの相対パス
export interface ManifestImage {
  file: string;
  canvasW: number; // 切り抜く前の元キャンバスの大きさ
  canvasH: number;
  box: Box; // 元キャンバス内での位置と大きさ
}

export interface ManifestCategory {
  id: string;
  label: string;
  layer: number; // 重ね順（小さいほど下）
  menuOrder: number; // メニューの並び順
  overlap: boolean; // 同カテゴリの重ね着を許すか
  movable: boolean; // 自由配置
}

export interface ManifestItem {
  id: string;
  name: string;
  category: string; // ManifestCategory.id
  image: ManifestImage;
  thumb: string;
  plaza?: true; // ひろば専用の背景（利用者が ひろば用に作った絵。v0.93.0）。ゲームの「はいけい」には出さない
  // カテゴリの値と違うときだけ持つ（同じカテゴリでも重ね順が違う服がある）
  layer?: number;
  overlap?: boolean;
  // 着ているあいだ、ドールのこの部分を隠す（手袋・くつの下から指先などがはみ出さないように）。
  // 白で不透明な所が隠す所。位置はドールのキャンバス上
  hide?: ManifestImage;
  // hide が、ドールのその部分（頭・手の先・足の先）を丸ごと入れ替えるもの（v0.70.1）: 服を動かしても、隠したままにする。
  // 利用者がクローゼットでカテゴリを変えたときに、サーバーが付ける。無ければ、いままでどおり（動かすと、隠さない）
  hideWhole?: boolean;
  // ひじから先の無い型紙で描いた服（v0.72.0。そでの短いドレス・スカート）: 腕・手の形に欠けていない。
  // あそぶ画面で、手を服の前に出す（服を、腕の形に消して描く）か、後ろにするかを選べる
  armsFree?: boolean;
  // ドールの下（後ろ）に描く分。髪の「後ろ髪」など。image のほうはドールの上に描く（前髪）
  back?: ManifestImage;
  // うしろがみ（back）のサムネイル。無ければ back の絵そのものを使う
  backThumb?: string;
  // ドールのすぐ上、ほかの服の下に描く分。くつの中に見える足の肌など。色スライダーはかけない
  under?: ManifestImage;
  // セット（同じテーマの服の集まり）の ID。ManifestDoll.sets にあるもの。
  // 1 つのセットなら文字列、いくつものセットに入っていれば ID の並び（読み書きは itemSetIds / setItemSets で）
  set?: string | string[];
  hidden?: true; // ゲームに出さない（スタジオには出る。無ければ出す）
  // この利用者コードの人にだけ出す（限定公開）。あれば hidden も付ける（この項目を知らない前の版のアプリには、出さないため）
  onlyFor?: string[];
}

// 利用者コードの書き方をそろえる（src/cloud/backend.ts の normalizeUserCode と同じ）
export const normalizeCode = (code: string): string => code.trim().toUpperCase().replace(/[\s-]/g, '');
// 一覧ファイルの onlyFor を読む（文字列の並び。そろえて、重なりと空を除く）。形が違えば、だれにも限定しない（空）
export function readOnlyFor(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((x): x is string => typeof x === 'string').map(normalizeCode).filter(Boolean))];
}
// ゲームで、この人（viewer = 利用者コード。分からなければ null）に出すか。
// 限定公開（onlyFor）は、その人にだけ。ほかは、hidden でなければ出す
export function visibleTo(entry: { hidden?: true; onlyFor?: string[] }, viewer: string | null): boolean {
  if (entry.onlyFor && entry.onlyFor.length > 0) return viewer !== null && entry.onlyFor.includes(normalizeCode(viewer));
  return !entry.hidden;
}

// 服が入っているセットの ID（無ければ空）
export const itemSetIds = (item: { set?: string | string[] }): string[] => (item.set === undefined ? [] : typeof item.set === 'string' ? [item.set] : item.set);

// 服が入るセットを決める（同じ ID は 1 つに。0 個なら項目ごと消し、1 個なら文字列で書く。前の版のアプリでも読めるように）
export function setItemSets(item: { set?: string | string[] }, ids: string[]): void {
  const unique = [...new Set(ids)];
  if (unique.length === 0) delete item.set;
  else item.set = unique.length === 1 ? unique[0] : unique;
}

// セット: 同じテーマで一度に作った、ふつうの服の集まり。印だけで、絵は持たない（パーツは 1 点ずつ着られ、消せる）
export interface ManifestSet {
  id: string;
  name: string;
  // セットを着たときの重なりの順番（服の ID → 値。大きいほど手前）。無い服は、服の重ね順（無ければカテゴリの重ね順）。
  // セットごとの値なので、同じ服がほかのセットに入っていても、1 点だけで着ても、連動しない
  layers?: { [itemId: string]: number };
}

export interface ManifestBackground {
  id: string;
  name: string;
  file: string;
  thumb: string;
  hidden?: true; // ゲームに出さない（スタジオには出る。無ければ出す）
  onlyFor?: string[]; // この利用者コードの人にだけ出す（服と同じ）
}

export interface ManifestDoll {
  id: string;
  name: string;
  image: ManifestImage;
  categories: ManifestCategory[];
  items: ManifestItem[];
  backgrounds: ManifestBackground[]; // このドール専用の背景
  sets?: ManifestSet[]; // このドールのセット（無ければ項目ごと無い）
  hidden?: true; // ゲームに出さない（スタジオには出る。無ければ出す）
  // メニューでの「セット」の位置（カテゴリの menuOrder と同じ数え方。同じ数ならセットが先）。無ければ先頭
  setsOrder?: number;
}

export interface Manifest {
  version: 1;
  dolls: ManifestDoll[];
  backgrounds: ManifestBackground[]; // 全ドール共通の背景
}

type Rec = Record<string, unknown>;

function fail(path: string, expected: string): never {
  throw new Error(`manifest: ${path} は ${expected} である必要があります`);
}
function rec(v: unknown, path: string): Rec {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'オブジェクト');
  return v as Rec;
}
function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, '配列');
  return v;
}
function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(path, '空でない文字列');
  return v;
}
function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, '数値');
  return v;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, '真偽値');
  return v;
}
function unique(ids: string[], path: string): void {
  if (new Set(ids).size !== ids.length) fail(path, '重複のない id');
}

function image(v: unknown, path: string): ManifestImage {
  const o = rec(v, path);
  const b = rec(o.box, `${path}.box`);
  const canvasW = num(o.canvasW, `${path}.canvasW`);
  const canvasH = num(o.canvasH, `${path}.canvasH`);
  const box = {
    x: num(b.x, `${path}.box.x`),
    y: num(b.y, `${path}.box.y`),
    w: num(b.w, `${path}.box.w`),
    h: num(b.h, `${path}.box.h`),
  };
  if (canvasW <= 0 || canvasH <= 0) fail(path, '正の大きさのキャンバス');
  if (box.x < 0 || box.y < 0 || box.w <= 0 || box.h <= 0 || box.x + box.w > canvasW || box.y + box.h > canvasH) {
    fail(`${path}.box`, 'キャンバスに収まる矩形');
  }
  return { file: str(o.file, `${path}.file`), canvasW, canvasH, box };
}

function background(v: unknown, path: string): ManifestBackground {
  const o = rec(v, path);
  return {
    id: str(o.id, `${path}.id`),
    name: str(o.name, `${path}.name`),
    file: str(o.file, `${path}.file`),
    thumb: str(o.thumb, `${path}.thumb`),
    ...(o.hidden === true ? { hidden: true as const } : {}),
    ...(readOnlyFor(o.onlyFor).length > 0 ? { onlyFor: readOnlyFor(o.onlyFor) } : {}),
  };
}

function doll(v: unknown, path: string): ManifestDoll {
  const o = rec(v, path);
  const categories = arr(o.categories, `${path}.categories`).map((c, i): ManifestCategory => {
    const p = `${path}.categories[${i}]`;
    const r = rec(c, p);
    return {
      id: str(r.id, `${p}.id`),
      label: str(r.label, `${p}.label`),
      layer: num(r.layer, `${p}.layer`),
      menuOrder: num(r.menuOrder, `${p}.menuOrder`),
      overlap: bool(r.overlap, `${p}.overlap`),
      movable: bool(r.movable, `${p}.movable`),
    };
  });
  unique(categories.map((c) => c.id), `${path}.categories`);
  const categoryIds = new Set(categories.map((c) => c.id));
  // セット（省略できる）
  const sets =
    o.sets === undefined
      ? []
      : arr(o.sets, `${path}.sets`).map((v, i): ManifestSet => {
          const r = rec(v, `${path}.sets[${i}]`);
          const set: ManifestSet = { id: str(r.id, `${path}.sets[${i}].id`), name: str(r.name, `${path}.sets[${i}].name`) };
          // 重なりの順番。数でない値は捨てる（一覧ごと読めなくはしない）
          if (typeof r.layers === 'object' && r.layers !== null && !Array.isArray(r.layers)) {
            const layers = Object.fromEntries(Object.entries(r.layers).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)));
            if (Object.keys(layers).length > 0) set.layers = layers as { [itemId: string]: number };
          }
          return set;
        });
  unique(sets.map((x) => x.id), `${path}.sets`);
  const setIds = new Set(sets.map((x) => x.id));
  const items = arr(o.items, `${path}.items`).map((it, i): ManifestItem => {
    const p = `${path}.items[${i}]`;
    const r = rec(it, p);
    const category = str(r.category, `${p}.category`);
    if (!categoryIds.has(category)) fail(`${p}.category`, 'categories にある id');
    const item: ManifestItem = {
      id: str(r.id, `${p}.id`),
      name: str(r.name, `${p}.name`),
      category,
      image: image(r.image, `${p}.image`),
      thumb: str(r.thumb, `${p}.thumb`),
    };
    if (r.layer !== undefined) item.layer = num(r.layer, `${p}.layer`);
    if (r.overlap !== undefined) item.overlap = bool(r.overlap, `${p}.overlap`);
    if (r.hide !== undefined) item.hide = image(r.hide, `${p}.hide`);
    if (r.hideWhole === true && item.hide) item.hideWhole = true;
    if (r.armsFree === true) item.armsFree = true;
    if (r.back !== undefined) item.back = image(r.back, `${p}.back`);
    if (r.backThumb !== undefined) item.backThumb = str(r.backThumb, `${p}.backThumb`);
    if (r.under !== undefined) item.under = image(r.under, `${p}.under`);
    if (r.hidden === true) item.hidden = true;
    if (readOnlyFor(r.onlyFor).length > 0) item.onlyFor = readOnlyFor(r.onlyFor);
    // セットの印（文字列か、文字列の並び）。一覧に無いセットを指していたら（形が違っていても）、その印を捨てる（服はそのまま使える）
    const marks = typeof r.set === 'string' ? [r.set] : Array.isArray(r.set) ? r.set.filter((x): x is string => typeof x === 'string') : [];
    setItemSets(item, marks.filter((x) => setIds.has(x)));
    return item;
  });
  unique(items.map((i) => i.id), `${path}.items`);
  // セットの重なりの順番は、そのセットに入っている服の分だけ残す
  for (const set of sets) {
    if (!set.layers) continue;
    for (const id of Object.keys(set.layers)) if (!items.some((i) => i.id === id && itemSetIds(i).includes(set.id))) delete set.layers[id];
    if (Object.keys(set.layers).length === 0) delete set.layers;
  }
  const backgrounds = arr(o.backgrounds, `${path}.backgrounds`).map((b, i) => background(b, `${path}.backgrounds[${i}]`));
  unique(backgrounds.map((b) => b.id), `${path}.backgrounds`);
  return {
    id: str(o.id, `${path}.id`),
    name: str(o.name, `${path}.name`),
    image: image(o.image, `${path}.image`),
    categories,
    items,
    backgrounds,
    ...(sets.length > 0 ? { sets } : {}),
    ...(o.hidden === true ? { hidden: true as const } : {}),
    ...(o.setsOrder !== undefined ? { setsOrder: num(o.setsOrder, `${path}.setsOrder`) } : {}),
  };
}

// 形が違えば Error を投げる。余分なキーは捨てる
export function parseManifest(value: unknown): Manifest {
  const o = rec(value, 'manifest');
  if (o.version !== 1) fail('version', '1');
  const dolls = arr(o.dolls, 'dolls').map((d, i) => doll(d, `dolls[${i}]`));
  unique(dolls.map((d) => d.id), 'dolls');
  const backgrounds = arr(o.backgrounds, 'backgrounds').map((b, i) => background(b, `backgrounds[${i}]`));
  unique(backgrounds.map((b) => b.id), 'backgrounds');
  return { version: 1, dolls, backgrounds };
}

/**
 * ゲームで、この人（viewer = 利用者コード。分からなければ null）に出るドール。
 * 服が 1 点も無いドール（スタジオで作りかけ・服を全部ゲームに出さない）と、非表示にしたドールは、遊ぶ側には出さない。
 * 出せるドールが 1 体も無くなるときは、服のあるドールを（それも無ければ全部を）そのまま出す。
 * ここに無いドールの服・背景は、クローゼットで「いまは つかえない ドール」になる（スタジオから利用者へ渡すときも、これで確かめる）
 */
export function shownDolls(manifest: Manifest, viewer: string | null): ManifestDoll[] {
  const hasItems = (d: ManifestDoll) => d.items.some((i) => visibleTo(i, viewer));
  const playable = (d: ManifestDoll) => hasItems(d) && !d.hidden;
  if (manifest.dolls.some(playable)) return manifest.dolls.filter(playable);
  return manifest.dolls.some(hasItems) ? manifest.dolls.filter(hasItems) : manifest.dolls;
}
