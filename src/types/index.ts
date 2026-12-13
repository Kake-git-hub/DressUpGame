/**
 * 着せ替えゲームの型定義
 * Types for the dress-up game
 */
import type { ItemFit } from '../engine/fit';

import type { Box } from '../pipeline/alpha';

export type { Box };

// 位置を表す型
export interface Position {
  x: number;
  y: number;
}

// 関節ポイントの定義（将来のVtuber連携用）
export interface JointPoint {
  id: string;
  name: string;
  position: Position; // ドール画像内の相対位置（0-1の割合）
  parentId?: string; // 親関節のID（階層構造用）
}

// 関節データ（Vtuber連携用ボーン構造）
export interface JointData {
  // 頭部
  head: JointPoint;
  // 首
  neck: JointPoint;
  // 肩
  leftShoulder: JointPoint;
  rightShoulder: JointPoint;
  // 肘
  leftElbow: JointPoint;
  rightElbow: JointPoint;
  // 手首
  leftWrist: JointPoint;
  rightWrist: JointPoint;
  // 腰
  hip: JointPoint;
  // 膝
  leftKnee: JointPoint;
  rightKnee: JointPoint;
  // 足首
  leftAnkle: JointPoint;
  rightAnkle: JointPoint;
}

// ドールサイズ情報（自動スケーリング用）
export interface DollDimensions {
  width: number;
  height: number;
  // アンカーポイント（スケーリングの基準点）
  anchorPoints: {
    headTop: Position; // 頭頂
    neckCenter: Position; // 首の中心
    torsoCenter: Position; // 胴体中心
    hipCenter: Position; // 腰中心
    footBottom: Position; // 足底
  };
}

// 服アイテムの種類（動的に拡張可能なstring型）
export type ClothingType = string;

// カテゴリー表示情報
export interface CategoryInfo {
  type: ClothingType;
  label: string;
  emoji: string;
}

// デフォルトカテゴリの定義（フォルダ名からのマッピング用）
export const DEFAULT_CATEGORY_MAP: Record<string, { label: string; emoji: string; zIndex: number; position: { x: number; y: number }; anchorType: string; movable?: boolean }> = {
  'top': { label: 'トップス', emoji: '👚', zIndex: 20, position: { x: 0, y: -30 }, anchorType: 'torso' },
  'bottom': { label: 'ボトムス', emoji: '👖', zIndex: 10, position: { x: 0, y: 30 }, anchorType: 'hip' },
  'dress': { label: 'ワンピース', emoji: '👗', zIndex: 15, position: { x: 0, y: 0 }, anchorType: 'torso' },
  'shoes': { label: 'くつ', emoji: '👟', zIndex: 5, position: { x: 0, y: 135 }, anchorType: 'feet' },
  'accessory': { label: 'アクセサリー', emoji: '🎀', zIndex: 30, position: { x: 0, y: -125 }, anchorType: 'head', movable: true },
  'hat': { label: 'ぼうし', emoji: '🎩', zIndex: 32, position: { x: 0, y: -140 }, anchorType: 'head' },
  'socks': { label: 'くつした', emoji: '🧦', zIndex: 4, position: { x: 0, y: 100 }, anchorType: 'feet' },
  'bag': { label: 'かばん', emoji: '👜', zIndex: 35, position: { x: 60, y: 0 }, anchorType: 'torso', movable: true },
  'underwear_top': { label: 'したぎ(うえ)', emoji: '🩱', zIndex: 0, position: { x: 0, y: -30 }, anchorType: 'torso' },
  'underwear_bottom': { label: 'したぎ(した)', emoji: '🩲', zIndex: 1, position: { x: 0, y: 30 }, anchorType: 'hip' },
  'face': { label: '顔パーツ', emoji: '😊', zIndex: 40, position: { x: 0, y: -80 }, anchorType: 'head', movable: true },
};

// ========== ファイル名パース関数 ==========

// フォルダ名から番号とラベルを抽出
// フォーマット1: 「レイヤー順_カテゴリ並び順_ラベル」（例: "01_02_ドレス" → layerOrder: 1, categoryOrder: 2, label: "ドレス"）
// フォーマット2: 「番号_ラベル」（例: "1_くつした" → layerOrder: 1, categoryOrder: undefined, label: "くつした"）
// _movable/_overlapサフィックスは除去
export function parseFolderName(folderName: string): { 
  order: number | undefined; 
  categoryOrder: number | undefined;
  label: string 
} {
  // _movable / _overlap サフィックスを除去
  const withoutSuffix = folderName.replace(/_movable/gi, '').replace(/_overlap/gi, '');
  
  // 新フォーマット: 「レイヤー順_カテゴリ並び順_ラベル」（例: "01_02_ドレス"）
  const newMatch = withoutSuffix.match(/^(\d+)_(\d+)_(.+)$/);
  if (newMatch) {
    return {
      order: parseInt(newMatch[1], 10),
      categoryOrder: parseInt(newMatch[2], 10),
      label: newMatch[3],
    };
  }
  
  // 旧フォーマット: 「番号_ラベル」（例: "1_くつした"）
  const oldMatch = withoutSuffix.match(/^(\d+)_(.+)$/);
  if (oldMatch) {
    return {
      order: parseInt(oldMatch[1], 10),
      categoryOrder: undefined,
      label: oldMatch[2],
    };
  }
  
  // 番号なしの場合
  return {
    order: undefined,
    categoryOrder: undefined,
    label: withoutSuffix,
  };
}

// 新形式ファイル名からメタデータを抽出
// フォーマット: 「レイヤー順_カテゴリ並び順_カテゴリ名_{overlap}アイテム名{_ID}」
// IDはオプション（英数字のみの場合はID、日本語を含む場合はアイテム名の一部）
// 例: "12_10_アクセサリー_overlap紺色プリーツスカート_171346"
// 例: "4_2_ドレス_アナドレス" (IDなし)
// 例: "05_03_トップス_白いTシャツ_abc123"
export interface ParsedClothingFileName {
  layerOrder: number;
  categoryOrder: number;
  categoryName: string;
  itemName: string;
  allowOverlap: boolean;
  uniqueId: string;
}

export function parseClothingFileName(fileName: string): ParsedClothingFileName | null {
  // 拡張子を除去
  const nameWithoutExt = fileName.replace(/\.[^.]+$/, '');
  
  // _サムネ サフィックスを除去
  const baseName = nameWithoutExt.replace(/(_サムネ|_thumb|_thumbnail)$/i, '');
  
  // フォーマット: レイヤー順_カテゴリ並び順_カテゴリ名_{overlap}アイテム名{_ID}
  // IDは英数字のみで構成される場合のみID扱い
  
  // まずIDあり形式をチェック（末尾が _英数字 の場合）
  const matchWithId = baseName.match(/^(\d+)_(\d+)_([^_]+)_(overlap)?(.+)_([a-zA-Z0-9]+)$/);
  if (matchWithId) {
    return {
      layerOrder: parseInt(matchWithId[1], 10),
      categoryOrder: parseInt(matchWithId[2], 10),
      categoryName: matchWithId[3],
      allowOverlap: !!matchWithId[4],
      itemName: matchWithId[5],
      uniqueId: matchWithId[6],
    };
  }
  
  // IDなし形式（アイテム名で終わる場合）
  const matchWithoutId = baseName.match(/^(\d+)_(\d+)_([^_]+)_(overlap)?(.+)$/);
  if (matchWithoutId) {
    return {
      layerOrder: parseInt(matchWithoutId[1], 10),
      categoryOrder: parseInt(matchWithoutId[2], 10),
      categoryName: matchWithoutId[3],
      allowOverlap: !!matchWithoutId[4],
      itemName: matchWithoutId[5],
      uniqueId: baseName, // ファイル名全体をユニークIDとして使用
    };
  }
  
  return null;
}

// フォルダ名からカテゴリ情報を取得（なければデフォルト作成）
// フォルダ名に _movable が含まれる場合は自由配置可能
// 番号プレフィックス（例: "1_"）も除去してラベルを取得
export function getCategoryInfo(folderName: string): CategoryInfo {
  // parseFolderNameを使って番号とラベルを分離
  const parsed = parseFolderName(folderName);
  const baseName = parsed.label.toLowerCase();
  
  const mapping = DEFAULT_CATEGORY_MAP[baseName];
  if (mapping) {
    return { type: baseName, label: mapping.label, emoji: mapping.emoji };
  }
  // 未知のカテゴリはパース後のラベルをそのまま使用
  return { type: baseName, label: parsed.label, emoji: '📁' };
}

// フォルダ名から movable フラグを判定
export function isMovableCategory(folderName: string): boolean {
  const lower = folderName.toLowerCase();
  // _movable サフィックスがある場合
  if (lower.includes('_movable')) return true;
  // デフォルトで movable なカテゴリ
  const baseName = lower.replace(/_movable/gi, '').replace(/_overlap/gi, '');
  return DEFAULT_CATEGORY_MAP[baseName]?.movable ?? false;
}

// フォルダ名から overlap（重複可能）フラグを判定
export function isOverlapCategory(folderName: string): boolean {
  return folderName.toLowerCase().includes('_overlap');
}

// レガシー互換: 静的カテゴリリスト
export const CLOTHING_CATEGORIES: CategoryInfo[] = [
  { type: 'top', label: 'トップス', emoji: '👚' },
  { type: 'bottom', label: 'ボトムス', emoji: '👖' },
  { type: 'dress', label: 'ワンピース', emoji: '👗' },
  { type: 'shoes', label: 'くつ', emoji: '👟' },
  { type: 'accessory', label: 'アクセサリー', emoji: '🎀' },
];

// 服アイテムの定義
export interface ClothingItemData {
  id: string;
  name: string;
  type: ClothingType;
  imageUrl: string;
  thumbnailUrl?: string; // サムネイル画像URL（オプション）
  position: Position; // ドール上での配置位置（基準サイズ200x300時）
  baseZIndex: number; // 基本重ね順（タイプごとのベース値）
  tags?: string[]; // 検索/フィルタ用タグ
  author?: string; // 作者名
  createdAt?: string; // 作成日
  isCustom?: boolean; // カスタムアイテムかどうか
  dollId?: string; // 紐付けられたドールID（プリセット取り込み時に設定）
  // 自動スケーリング用のアンカー情報
  anchorType?: 'head' | 'neck' | 'torso' | 'hip' | 'feet'; // どの部位に合わせるか
  // 自由配置可能フラグ（フォルダ名に_movableがあると有効）
  movable?: boolean;
  // 自由配置時のオフセット（装着後に移動した分）
  offsetX?: number;
  offsetY?: number;
  // レイヤー順（フォルダ名の先頭番号から取得、小さい方が下）
  layerOrder?: number;
  // カテゴリ並び順（フォルダ名の2番目の番号から取得、メニュー表示順）
  categoryOrder?: number;
  // 重複装備可能フラグ（フォルダ名に_overlapがあると有効）
  allowOverlap?: boolean;
  // 切り抜く前の元キャンバスの大きさと、その中での画像の位置
  canvasW: number;
  canvasH: number;
  box: Box;
  // 着ているあいだ隠すドールの部分（白い不透明な所）。位置はドールのキャンバス上
  // whole = ドールのその部分を、丸ごと入れ替える（服を動かしても、隠したまま）
  hide?: { url: string; box: Box; whole?: boolean };
  // ドールのすぐ上、ほかの服の下に描く分（くつの中に見える足の肌など）。服と同じように動き、色は変えない
  under?: { url: string; canvasW: number; canvasH: number; box: Box };
  // ひじから先の無い型紙で描いた服（そでの短いドレス・スカート）。手を、服の前にも後ろにもできる（engine/hides.ts）
  armsFree?: boolean;
  // 対になる「うしろがみ」の ID（前髪だけが持つ）。着せると、対のうしろがみも一緒に付く
  backItemId?: string;
  // 対になる前髪の ID（うしろがみだけが持つ）。メニューには出さず、位置・大きさ・向き・色は前髪とそろえる
  frontItemId?: string;
  // 入っているセット（同じテーマの服の集まり）。メニューの「セット」で、同じセットの服をまとめて着せる。
  // 1 点がいくつものセットに入っていてもよい。order: メニューでのセットの順番（小さいほど先。無いセットは、あとに服の順で並ぶ）
  // layer: そのセットを着たときだけの重なりの順番（無ければ、ふつうの重ね順）
  sets?: { id: string; name: string; order?: number; layer?: number }[];
  // セットとして着せたときの重なりの順番（layerOrder より優先。1 点で着せ直すと消える）
  setLayer?: number;
  // 自分の服（アプリのスタジオで作った・届けてもらった服。その端末の利用者にだけ出る）
  mine?: boolean;
  // 色（色スライダーの角度。-180〜180）。着る前の服では、既定の色（クローゼットで決めた色）。着たあとは、調整画面で変えた色
  colorHue?: number;
  // 既定の色。調整画面の「リセット」は、ここへ戻す（無ければ 0 = もとの色）
  defaultHue?: number;
  // はじめの位置（自分の服。クローゼットで決める。位置はドールの絵の px）。着せると、ここから始まる。「リセット」もここへ戻す
  defaultFit?: ItemFit;
  // 拡大・回転の軸（元キャンバスの中心からの px）。無ければ服そのものの中心。うしろがみは、前髪の中心を軸にする
  pivot?: Position;
}

// 装備中のアイテム（動的zIndex付き）
export interface EquippedItem extends ClothingItemData {
  equipOrder: number; // 着せた順番
  // 自由配置時のオフセット（装着後に移動した分）
  currentOffsetX?: number;
  currentOffsetY?: number;
  // 調整値（位置調整機能で変更した分）
  adjustOffsetX?: number;
  adjustOffsetY?: number;
  adjustScale?: number;    // 1.0が等倍
  adjustRotation?: number; // 回転（度）
  layerAdjust?: number;    // レイヤー調整値（一時的な前後変更）
  handsBack?: number;      // 1 = 手を、この服の後ろにする（armsFree の服だけ。無ければ、手が前）
  // 色（colorHue）は ClothingItemData のもの（着たあとは、調整画面で変えた色）
}

// 背景画像の定義
export interface BackgroundData {
  id: string;
  name: string;
  imageUrl: string; // 背景画像URL
  thumbnailUrl?: string; // サムネイル画像URL（オプション）
  tags?: string[];
  author?: string;
  createdAt?: string;
  isCustom?: boolean;
  plazaOnly?: boolean; // ひろば専用（利用者が ひろば用に作った背景。ゲームの「はいけい」には出さない。v0.93.0）
  dollId?: string; // 紐付けられたドールID（プリセット取り込み時に設定）
}

// ドールの定義（関節情報付き）
export interface DollData {
  id: string;
  name: string;
  setsOrder?: number; // メニューでの「セット」の位置（無ければ先頭）
  bodyImageUrl: string; // 体の画像URL
  faceImageUrl?: string; // 顔の画像URL（オプション）
  skinTone?: string; // 肌の色
  defaultUnderwear?: {
    top?: string; // デフォルト下着（上）のID
    bottom?: string; // デフォルト下着（下）のID
  };
  tags?: string[];
  author?: string;
  createdAt?: string;
  isCustom?: boolean;
  // 画像サイズ情報（自動スケーリング用）
  dimensions?: DollDimensions;
  // 関節データ（Vtuber連携用）
  joints?: JointData;
  // 切り抜く前の元キャンバスの大きさと、その中での画像の位置
  canvasW: number;
  canvasH: number;
  box: Box;
}

// 着せ替え状態
export interface DressUpState {
  equippedItems: EquippedItem[];
  availableItems: ClothingItemData[];
  equipCounter: number; // 着せた順番のカウンター
}

// ドラッグ状態
export interface DragState {
  isDragging: boolean;
  item: ClothingItemData | null;
  startPosition: Position | null;
  currentPosition: Position | null;
}

// ドールの設定（レガシー互換）
export interface DollConfig {
  width: number;
  height: number;
  imageUrl: string;
  // 切り抜く前の元キャンバスの大きさと、その中での画像の位置
  canvasW?: number;
  canvasH?: number;
  box?: Box;
  // 着ている服が隠すドールの部分（ドールのキャンバス上）
  hides?: { url: string; box: Box }[];
}

// インポート用のアイテムデータ形式
export interface ImportItemData {
  id: string;
  name: string;
  type: ClothingType;
  imageFile: string; // ファイル名
  position: Position;
  baseZIndex: number;
  tags?: string[];
  author?: string;
  createdAt?: string;
}

// インポート用のドールデータ形式
export interface ImportDollData {
  id: string;
  name: string;
  bodyImageFile: string;
  faceImageFile?: string;
  skinTone?: string;
  defaultUnderwear?: {
    top?: string;
    bottom?: string;
  };
  tags?: string[];
  author?: string;
  createdAt?: string;
}

// インポートファイルの形式
export interface ImportItemsFile {
  version: string;
  items: ImportItemData[];
}

export interface ImportDollsFile {
  version: string;
  dolls: ImportDollData[];
}

// ゲームデータ全体
export interface GameData {
  dolls: DollData[];
  items: ClothingItemData[];
  selectedDollId: string | null;
}

// ========== プリセット関連の型 ==========

// ドール専用プリセット（ドールと専用服をセットで管理）
export interface DollPreset {
  id: string;                     // プリセットID（フォルダ名: doll-chibi等）
  name: string;                   // 表示名
  doll: DollData;                 // ドールデータ
  clothingItems: ClothingItemData[];  // このドール専用の服
  categories: CategoryInfo[];     // 使用可能なカテゴリ（フォルダから動的に検出）
}

// ドールの位置・サイズ調整用
export interface DollTransform {
  x: number;        // X位置（%）
  y: number;        // Y位置（%）
  scale: number;    // スケール（1.0 = 100%）
}

// ドールのデフォルト初期位置（全体で統一）
export const DEFAULT_DOLL_TRANSFORM: DollTransform = {
  x: 50,     // 背景中央
  y: 50,     // 背景中央
  scale: 1.0,
};

// ゲーム状態
export interface GameState {
  phase: 'doll-select' | 'background-select' | 'dress-up' | 'complete';
  selectedPresetId: string | null;
  selectedBackgroundId: string | null;
  dollTransform: DollTransform;
}
