/**
 * アプリとサーバーの関数のあいだを行き来するデータの形（どちらも、ここを見る）
 *
 * アプリは、関数 `studio` に { op: '…', … } を渡して呼ぶ（中身は tools/cloud/api.ts）。
 * 絵は、base64 の文字列で受け取る（置き場のパスや、AI への指示は、アプリには渡らない）。
 */
import type { ItemFit } from '../engine/fit';
import type { ManifestItem } from '../content/manifest';
import type { SetRef, StudioUser } from './backend';

// サーバーの版（op: 'signIn' の返事の api）。
//   2 = 生成を、サーバーの列で進める（アプリが「進める」を呼ばなくてよい）
//   3 = 引き継ぎ（op: 'offer'・'adopt'。2 台めの端末のチケットと服を、アカウントに合わせる）
//   4 = 交換（op: 'tradeOpen' など。2 台で、服を 1 点ずつ入れ替える）
//   5 = チケットを配る（op: 'giveTickets'。管理者だけ）
//   6 = 支払い（op: 'shop'・'checkout'・'purchase'・'shopAck'。チケットを買う）と、ようこそのチケット
//   7 = 自分の服の「はじめの位置」（op: 'updateItem' の fit、服の fit）
//   8 = テーマの細かさで、生成の幅を変える（サーバーの中だけの変更。アプリは、8 を要らない。載っている版を見分けるための数）
//   9 = 背景を作る（op: 'startJob' の target { kind: 'background' }。できた背景は、カテゴリが BACKGROUND_CATEGORY の「自分の服」として届く）
//   10 = ポーズ（op: 'startJob' の target { kind: 'pose', poseId } と picture。できた絵は、カテゴリが POSE_CATEGORY の「自分の服」として届く）
//   11 = ぶんせき（op: 'adminStats'。管理者が Google でログインしているときだけ。利用者ごとの頼んだ回数・画像の呼び出し・チケット）
//   12 = 集合写真（op: 'startJob' の target { kind: 'group', itemIds }。アルバムの写真 2〜4 枚から、みんなが写った 1 枚。できた絵は、ポーズと同じ POSE_CATEGORY で届き、絵の名前が GROUP_FILE）
//   13 = 「そのまま」の写真をアルバムへ（op: 'savePhoto'。AI を使わず、チケットも引かない）と、アルバムの上限（ALBUM_MAX 枚。そのまま・ポーズ・集合写真を合わせて）
//   14 = 集合写真のポーズとテーマ（target { kind: 'group', itemIds, pose?, poseText?, theme?, themeText? }。どちらも無ければ、13 までと同じ絵）
//   15 = さがしものの絵（op: 'startJob' の target { kind: 'hunt' } と theme。さがしものゲーム（別のアプリ）が頼む。できた絵は、カテゴリが HUNT_CATEGORY の品目で、
//        お題（hunt.targets）が付く。op: 'huntItems' と { op: 'jobs', hunt: true } でだけ届き、きせかえのアプリには見せない）
//   17 = できなかった記録（サーバーの中で、できなかった品目の頼みの文と理由をためる。ぶんせき（adminStats）の failures に出す。アプリは、17 を要らない）
//   18 = 「つくる」のメインカラー（op: 'startJob' の color。mainColors.ts の id。無ければ・知らない id なら、17 までと同じ）
//   19 = アルバムの枚数をふやす（op: 'albumMore'。チケット 1 枚で ALBUM_STEP 枚。利用者の albumMax）
//   20 = 自分の服のカテゴリを変える（op: 'updateItem' の category。移した先に合わせて、サーバーが、隠す所（服の hide）を付け外しする）
//   21 = リメイク（op: 'startJob' の target { kind: 'remake', itemId, comment }。自分の服を、もとの絵とコメントで作り直して、新しい 1 点にする）と、
//        じぶんのセット（op: 'outfits'・'outfitSave'・'outfitDelete'。着ている服と位置を、利用者ごとに覚える）
//   22 = 「つくる」の絵柄「おりがみ」（styleId: 'origami'。21 までのサーバーは、知らない絵柄をアニメで描くので、アプリは出さない）。フェルト・ドットえ の文も粗くした
//   23 = 自分の服を、べつのドールへ移す（updateItem の dollId。v0.76.0）
//   24 = くばる（op: 'shareOpen'・'shareView'・'shareTake'。服のコピーを、リンクで配る。v0.77.0）
//   25 = 「つくる」のメインカラーの「にじいろ」（color: 'rainbow'。24 までのサーバーは、知らない色を おまかせ にするので、アプリは出さない。v0.78.0）
//   26 = コラボ（op: 'collabOpen'・'collabMine'・'collabCancel'・'collabView'・'collabJoin'。べつの利用者 2 人の写真で、集合写真を 1 枚。チケットは、さそった人だけ。v0.80.0）
//   27 = 「つくる」のメインカラーを複数（color に、id をカンマでつなぐ。3 つまで。26 までのサーバーは、知らない色 = おまかせ にするので、アプリは 1 つだけ選ばせる。v0.83.0）
//   28 = ひろば（op: 'plazaPost'・'plazaLeave'・'plazaView'。着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める。v0.89.0）
//   29 = コラボのコード（collabOpen・collabMine の返事に short = 数字 4 けた。collabView は、4 けたでも見られ、長い印・お題（style）を返し、large: true で もとの絵を返す。v0.90.0）
//   30 = フレンドひろば（op: 'roomOpen'・'roomMine'・'roomClose'・'roomBackground'・'plazaStage'。plazaPost・plazaLeave・plazaView に room。背景の仕事に plaza の印。v0.92.0）
//   31 = ひろばのハート（op: 'plazaPulse'。押すと、自分のドールからハートが出て、同じ ひろば を見ている人にも出る。plazaView のドールに key。v0.94.0）
//   33 = ひろばの言葉（op: 'chatSend'・'chatLog'・'chatRemove'・'mailSend'・'mailList'・'mailRead'・'plazaMute'・'plazaReport'・'roomChat'・'roomOut'。plazaPulse に heartTo・chatSince、plazaView のドールに pid・hearts。フレンドひろば だけ。v0.96.0）
//   32 = ひろばの大きい絵（op: 'plazaBig'。plazaPost に big、plazaView のドールに big の印。ドールを押したときだけ、大きい絵を 1 枚取る。v0.95.0）
//   34 = 新着の知らせ（op: 'pushOn'・'pushOff'・'pushState'・'notices'。v0.97.0）
//   35 = サブスク（op: 'subscribe'・'subCancel'。shop の返事に plan・sub。毎月チケットが届く。v0.100.0）
//   36 = なまえ（op: 'setNick'。ログインした人が決める。利用者の nick。ひろば のドール・言葉・ひろば の作った子、コラボ の相手に、名前が付く。v0.103.0）
//   37 = コラボの お題を ひみつに（collabOpen に secret。collabView は、お題（style）の代わりに secret を返す。v0.106.0）
//   38 = コラボの写真を ひみつに（collabOpen に hidePhotos。collabView は、写真（photos）を空にして hidePhotos を返す。v0.107.0）
//   39 = アカウントを消す（op: 'leaveLook'・'leave'。消した人の呼び出しは、理由 gone で断る。v0.110.0）
//   40 = 絵の通報（op: 'plazaReport' の doll・pid、'itemReport'。v0.111.0）
//   41 = といあわせ・ようぼう（op: 'inquiry'。v0.112.0）
//   42 = 管理者が、アプリの中で といあわせ を読む（op: 'adminInquiries'・'adminInquiryDone'。v0.113.0）
export const SERVER_API = 42;
// といあわせ・ようぼう の字数と返事。mail = メールアドレスの形がちがう、limit = 1 日の上限（ログインしていない人だけ）
export const INQUIRY_API = 41;
export const ADMIN_INQUIRY_API = 42;
export const INQUIRY_MAX = 500;
// 管理者に見せる 1 件。mail = 本人が書いたアドレス、account.email = ログインのアドレス（記録には残さず、読むときに引く）
export interface WireAdminInquiry {
  id: string;
  at: number;
  byCode: string;
  text: string;
  mail?: string;
  version?: string;
  device?: string;
  account: { kind: string; email?: string };
}
export interface WireAdminInquiries {
  inquiries: WireAdminInquiry[];
  more: boolean;
}
export interface WireInquiry {
  status: 'ok' | 'limit' | 'mail' | 'refused';
}
// 絵の通報が使える版
export const REPORT_API = 40;
// 通報の返事。limit = 1 日の上限、refused = その相手・絵が無い
export interface WireReport {
  status: 'ok' | 'limit' | 'refused';
}
// アカウントを消す（v0.110.0）が使える版
export const LEAVE_API = 39;
// 消える物の数。bought = tickets のうち、買った分。room = 自分が作った ひろば の あいことば。sub = サブスクが続いている。admin = 管理者（消せない）
export interface WireLeaveLook {
  items: number;
  photos: number;
  tickets: number;
  bought: number;
  room?: string;
  sub?: true;
  admin?: true;
}
// done = 消えた、working = 印は付いた（残りは、見回りが消す）、admin = 管理者は消せない、
// sub = サブスク・支払いを止められない（何も消していない）、paid = 支払いが届いた（何も消していない。数を見せ直す）
export interface WireLeave {
  status: 'done' | 'working' | 'admin' | 'sub' | 'paid';
}
// なまえ（op: 'setNick'）が使える版と、字数
export const NICK_API = 36;
export const NICK_MAX = 10;
// 新着の知らせ（op: 'pushOn'・'pushOff'・'pushState'・'notices'）が使える版
export const NOTICE_API = 34;
// まだ見ていない もの（rooms = 入っている フレンドひろば の あいことば。chats = そのうち、まだ見ていない コメント か、ドール・背景の変わったこと（v0.103.0）のある ひろば。v0.101.0 から。古いサーバーは返さない）
export interface WireNotices {
  mail: boolean;
  hearts: boolean;
  collab: boolean;
  arrivals: boolean;
  rooms: string[];
  chats: string[];
  hosts?: Record<string, string>; // rooms・chats の ひろば を作った子の なまえ（決めている分だけ。v0.103.1）
}
// ためしに送った結果（op: 'pushTest'。v0.103.2）
export interface WirePushTest {
  status: 'sent' | 'none' | 'failed';
  error?: string;
}
// ひろばの言葉（チャット・おてがみ・ドールへのハート）が使える版
export const CHAT_API = 33;
export const CHAT_MAX = 60; // チャット 1 件の字数
export const MAIL_MAX = 100; // おてがみ 1 通の字数
export const CHAT_LOG_MAX = 50; // 一覧に出す数
// ひろばのハート（v0.94.0）に要るサーバーの版
export const HEART_API = 31;
// ひろばの大きい絵（op: 'plazaBig'）が使える版
export const BIG_API = 32;
// フレンドひろば（v0.92.0）に要るサーバーの版。あいことばの長さ。地平線（歩く場所の上の端）が、絵・画面の上から どれだけの所か
export const ROOM_API = 30;
export const ROOM_CODE_LENGTH = 8;
export const PLAZA_HORIZON = 0.46; // 背景なし（画面の高さに対して）
export const PLAZA_BG_HORIZON = 0.48; // ひろば用に作った絵（絵の高さに対して。v0.99.5 で 0.58 から。床の奥の端は、絵の まん中か、少し上）
export const GAME_BG_HORIZON = 0.75; // ふつうの「はいけい」（絵の高さに対して）
// コラボのコード（数字 4 けた。リンクの代わり）・参加の画面のお題と大きい写真（v0.90.0）に要るサーバーの版
export const COLLAB_CODE_API = 29;
// コラボの お題を、あいてに見せない（secret。v0.106.0）が使える版
export const COLLAB_SECRET_API = 37;
// コラボの写真（キャラ）を、あいてに見せない（hidePhotos。v0.107.0）が使える版
export const COLLAB_HIDE_API = 38;
// ひろば（v0.89.0）: ほかの子の数・絵の高さ・絵の大きさ（バイト）の上限
export const PLAZA_OTHERS_MAX = 20;
export const PLAZA_SPRITE_HEIGHT = 384;
export const PLAZA_SPRITE_WIDTH = 768; // 絵の幅の上限（すその広いドレスでも、高さの 2 倍まで）
export const PLAZA_SPRITE_BYTES = 200_000;
// 大きい絵（v0.95.0。ドールを押したときだけ、1 枚ずつ取る）の上限
export const PLAZA_BIG_HEIGHT = 1024;
export const PLAZA_BIG_WIDTH = 2048;
export const PLAZA_BIG_BYTES = 700_000;
// メインカラーを複数（v0.83.0）に要るサーバーの版
export const MULTI_COLOR_API = 27;
// コラボ（v0.80.0）に要るサーバーの版。1 人が出せる写真の数。コラボの絵の名前（集合写真は GROUP_FILE。どちらも、次の集合写真・コラボには選べない）
export const COLLAB_API = 26;
export const COLLAB_MAX_EACH = 2;
export const COLLAB_FILE = 'files/collab.webp';
// メインカラーの「にじいろ」（v0.78.0）に要るサーバーの版
export const RAINBOW_COLOR_API = 25;
// くばる（v0.77.0）に要るサーバーの版
export const SHARE_API = 24;
// 絵柄「おりがみ」（v0.73.0）に要るサーバーの版
export const ORIGAMI_STYLE_API = 22;
// リメイク（v0.71.0）に要るサーバーの版。コメントの長さの上限（tools/studio/generate.ts の MAX_COMMENT と同じ）
export const REMAKE_API = 21;
export const REMAKE_COMMENT_MAX = 300;
// じぶんのセット（v0.71.0）に要るサーバーの版
export const OUTFIT_API = 21;
// じぶんのセット 1 個: 着ている服（服の ID・着た順・位置・大きさ・向き・重なり・色。位置は、ドールの絵の px）と、名前。
// entries は、端末の「着ている服の保存」（services/outfitStorage.ts の SavedOutfitEntry）と同じ形
export interface OutfitEntry {
  id: string;
  equipOrder: number;
  adjustOffsetX?: number;
  adjustOffsetY?: number;
  adjustScale?: number;
  adjustRotation?: number;
  layerAdjust?: number;
  handsBack?: number;
  colorHue?: number;
  setLayer?: number;
}
export interface UserOutfit {
  id: string; // 端末が付ける（`uset:` で始まる）。同じ ID で送ると、上書き
  dollId: string;
  name: string;
  entries: OutfitEntry[];
  updatedAt: number; // サーバーが最後に書いた時刻（端末で作って、まだ送れていないものは、端末の時刻）
}
export const OUTFIT_MAX = 50; // 1 人のセットの数
export const OUTFIT_ENTRIES_MAX = 40; // 1 個のセットの服の数
export const OUTFIT_NAME_MAX = 20;
export const OUTFIT_ID_PREFIX = 'uset:';
export const OUTFIT_FULL = `セットが いっぱいだよ（${OUTFIT_MAX} こ）。いらない セットを けしてから、ためしてね`;
const OUTFIT_NUMBERS = ['adjustOffsetX', 'adjustOffsetY', 'adjustScale', 'adjustRotation', 'layerAdjust', 'handsBack', 'colorHue', 'setLayer'] as const;
// 送られてきた（保存してあった）セットの形を確かめて、知っている項目だけにする。形が違えば null
export function normalizeOutfit(value: unknown): Omit<UserOutfit, 'updatedAt'> | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id.startsWith(OUTFIT_ID_PREFIX) || v.id.length > 80) return null;
  if (typeof v.dollId !== 'string' || v.dollId.length === 0 || v.dollId.length > 200) return null;
  if (typeof v.name !== 'string') return null;
  const name = v.name.trim();
  if (name.length === 0 || name.length > OUTFIT_NAME_MAX) return null;
  if (!Array.isArray(v.entries) || v.entries.length === 0 || v.entries.length > OUTFIT_ENTRIES_MAX) return null;
  const entries: OutfitEntry[] = [];
  for (const raw of v.entries) {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 300) return null;
    if (typeof r.equipOrder !== 'number' || !Number.isFinite(r.equipOrder)) return null;
    const entry: OutfitEntry = { id: r.id, equipOrder: r.equipOrder };
    for (const key of OUTFIT_NUMBERS) {
      const n = r[key];
      if (typeof n === 'number' && Number.isFinite(n)) entry[key] = n;
    }
    entries.push(entry);
  }
  return { id: v.id, dollId: v.dollId, name, entries };
}
// 新しい順（同じなら ID）
export const byOutfitOrder = (a: UserOutfit, b: UserOutfit): number => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
// アプリが要る、いちばん古いサーバーの版（これより古いと、「サーバーが古い版です」で、作れない）
export const MIN_API = 2;
// 引き継ぎに要るサーバーの版（これより古いサーバーでは、合わせることだけが、できない）
export const ADOPT_API = 3;
// 交換に要るサーバーの版
export const TRADE_API = 4;
// チケットを配るのに要るサーバーの版
export const GIFT_API = 5;
// 支払い（チケットを買う）に要るサーバーの版
export const PAY_API = 6;
// はじめの位置（クローゼットで決める）に要るサーバーの版
export const FIT_API = 7;
// 背景を作るのに要るサーバーの版（これより古いサーバーでは、「はいけい」のタイルを出さない）
export const BG_API = 9;
// 背景の印: 仕事の品目（categoryId）と、できた背景（item.category）は、このカテゴリ ID を持つ。ドールのカテゴリには無い ID
export const BACKGROUND_CATEGORY = '__background';

// さがしものの絵（v0.63.0。頼むのは、さがしものゲーム）に要るサーバーの版
export const HUNT_API = 15;
// さがしものの絵の印: 仕事の品目（categoryId）と、できた絵（item.category）は、このカテゴリ ID を持つ
export const HUNT_CATEGORY = '__hunt';
// 1 人が持てる、さがしものの絵の数
export const HUNT_MAX = 30;
// 1 枚の絵のお題の数
export const HUNT_TARGETS = 10;
export const HUNT_FILE = 'files/hunt.webp';
export const HUNT_THUMB = 'files/hunt-thumb.webp';
// お題の場所（絵の左上が 0,0、右下が 1000,1000）
export interface HuntBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
// お題 1 つ（題は、ひらがな・カタカナ。boxes = 当てはまる所の全部。1〜3 個）
export interface HuntTarget {
  title: string;
  boxes: HuntBox[];
}

// ポーズ（v0.51.0）に要るサーバーの版
export const POSE_API = 10;
// ぶんせき（v0.53.0）に要るサーバーの版
export const STATS_API = 11;
// ポーズの印: 仕事の品目（categoryId）と、できた絵（item.category）は、このカテゴリ ID を持つ
export const POSE_CATEGORY = '__pose';
// 「じゆうに」の文の上限（数え方はテーマと同じ .length）
export const POSE_TEXT_MAX = 60;
// 送る絵・AI に渡す絵の、長い辺
export const POSE_PICTURE_SIDE = 1024;
export const POSE_PRESETS = ['peace', 'wave', 'jump', 'twirl', 'sit', 'heart', 'dance', 'walk'] as const;
export type PosePreset = (typeof POSE_PRESETS)[number];
export type PoseId = PosePreset | 'random' | 'custom';
// 配列の includes で決める（in や添字で引くと、toString・__proto__ を通してしまう）
export const isPoseId = (value: unknown): value is PoseId => value === 'random' || value === 'custom' || (POSE_PRESETS as readonly unknown[]).includes(value);
// 仕事の品目の名前・できた絵の名前・タイルの名前
export const POSE_NAMES: Record<PoseId, string> = {
  peace: 'ピース',
  wave: 'てをふる',
  jump: 'ジャンプ',
  twirl: 'くるっと',
  sit: 'すわる',
  heart: 'ハート',
  dance: 'おどる',
  walk: 'あるく',
  random: 'おまかせ',
  custom: 'じゆうに',
};

// 集合写真（v0.54.0）に要るサーバーの版
export const GROUP_API = 12;
// 集合写真に選べる写真の数（1 枚 = 1 人）
export const GROUP_MIN = 2;
export const GROUP_MAX = 4;
// 集合写真の印: できた絵は、ポーズの絵と同じカテゴリ（POSE_CATEGORY）で、絵の名前（item.image.file）がこれ。集合写真は、次の集合写真には選べない
export const GROUP_FILE = 'files/group.webp';
// 仕事の品目の名前・できた絵の名前
export const GROUP_NAME = 'しゅうごうしゃしん';

// 集合写真のポーズとテーマ（v0.58.0）に要るサーバーの版。これより古いサーバーには、選ぶ札を出さない（いままでどおりの集合写真）
export const GROUP_STYLE_API = 14;
// 集合写真のポーズ。friends（なかよく）が、いままでの集合写真。random = サーバーがほかの 6 つから選ぶ。custom = 文（POSE_TEXT_MAX まで）
export const GROUP_POSE_PRESETS = ['friends', 'peace', 'jump', 'shoulder', 'heart', 'dance', 'cheer'] as const;
export type GroupPosePreset = (typeof GROUP_POSE_PRESETS)[number];
export type GroupPoseId = GroupPosePreset | 'random' | 'custom';
export const isGroupPoseId = (value: unknown): value is GroupPoseId => value === 'random' || value === 'custom' || (GROUP_POSE_PRESETS as readonly unknown[]).includes(value);
export const GROUP_POSE_NAMES: Record<GroupPoseId, string> = {
  friends: 'なかよく',
  peace: 'みんなで ピース',
  jump: 'みんなで ジャンプ',
  shoulder: 'かたを くむ',
  heart: 'ハート',
  dance: 'ダンス',
  cheer: 'ばんざい',
  random: 'おまかせ',
  custom: 'じゆうに',
};
// 集合写真のテーマ（ばしょ・ようす）。first（1 まいめの ばしょ）が、いままでの集合写真。custom = 文（GROUP_THEME_TEXT_MAX まで）
export const GROUP_THEME_PRESETS = ['first', 'park', 'beach', 'castle', 'party', 'snow', 'flowers', 'space', 'stage'] as const;
export type GroupThemePreset = (typeof GROUP_THEME_PRESETS)[number];
export type GroupThemeId = GroupThemePreset | 'custom';
export const isGroupThemeId = (value: unknown): value is GroupThemeId => value === 'custom' || (GROUP_THEME_PRESETS as readonly unknown[]).includes(value);
export const GROUP_THEME_NAMES: Record<GroupThemeId, string> = {
  first: '1まいめの ばしょ',
  park: 'こうえん',
  beach: 'うみ',
  castle: 'おしろ',
  party: 'パーティー',
  snow: 'ゆきの ひ',
  flowers: 'おはなばたけ',
  space: 'うちゅう',
  stage: 'ステージ',
  custom: 'じゆうに',
};
export const GROUP_THEME_TEXT_MAX = 60;

// 「そのまま」の写真をアルバムに入れる（v0.56.0）のに要るサーバーの版
export const ASIS_API = 13;
// アルバムの上限（そのまま・ポーズ・集合写真を合わせた枚数。作っている途中のものも数える）
export const ALBUM_MAX = 20;
// 「そのまま」の写真の名前
export const ASIS_NAME = 'そのまま';
// 上限のときの文（サーバーも偽物も、この文で断る）
export const albumFull = (max: number): string => `アルバムが いっぱいだよ（${max} まい）。しゃしんを けしてから、ためしてね`;
export const ALBUM_FULL = albumFull(ALBUM_MAX);
// アルバムの枚数をふやす（v0.69.0）のに要るサーバーの版。チケット 1 枚で、上限が ALBUM_STEP 枚ふえる（ふやした分は、ずっと残る）
export const ALBUM_MORE_API = 19;
// 自分の服のカテゴリを変える（v0.70.0）のに要るサーバーの版（これより古いサーバーでは、「しゅるい」の欄を出さない）
export const CATEGORY_API = 20;
// 自分の服を、べつのドールへ移す（v0.76.0）のに要るサーバーの版（これより古いサーバーでは、「ドール」の欄を出さない）
export const MOVE_DOLL_API = 23;
export const ALBUM_STEP = 5;
// ふやした回数（extra）から、その人の上限。数がおかしければ、ふやしていないものとして読む
export const albumMaxOf = (extra: unknown): number => ALBUM_MAX + ALBUM_STEP * albumExtraOf(extra);
export const albumExtraOf = (extra: unknown): number => (typeof extra === 'number' && Number.isInteger(extra) && extra > 0 ? extra : 0);

// 古いサーバーの返事には、free・lots が無い（remoteBackend が、全部を配った分として補う）
// albumMax も、19 より古いサーバーの返事には無い（ALBUM_MAX と読む）
export type WireUser = Omit<StudioUser, 'free' | 'lots' | 'albumMax'> & Partial<Pick<StudioUser, 'free' | 'lots' | 'albumMax'>>;

export interface WireCandidate {
  index: number;
  name: string;
  categoryId: string;
  // waiting = 順番待ち、working = 作成中、kept = 自分の服になった（itemId）、failed = できなかった（チケットは戻る）
  status: 'waiting' | 'working' | 'kept' | 'failed';
  notes: string[];
  itemId?: string;
}

export interface WireJob {
  id: string;
  dollId: string;
  set?: SetRef;
  done: boolean;
  tickets: number;
  createdAt: number;
  mirror?: true; // コラボの、さそわれた人の側の仕事（チケットは使っていない。できなくても、戻る分は無い）
  candidates: WireCandidate[];
}

// 自分の服（絵は含まない。絵は、op: 'itemFiles' で取る）
export interface WireItem {
  id: string;
  dollId: string;
  item: ManifestItem;
  set?: SetRef;
  createdAt: number;
  hue: number; // 既定の色（色スライダーの角度。-180〜180）
  order: number; // 並び順（大きいほど先）
  updatedAt: number; // 名前・色・並び順を最後に変えた時刻
  notes: string[]; // 検品で気づいたこと
  fit?: ItemFit; // はじめの位置（無ければ、もとの位置。版 7 から）
  hunt?: { targets: HuntTarget[] }; // さがしものの絵のお題（版 15 から。op: 'huntItems' の品目だけ）
}

// 絵の名前（item の中の file・thumb など）→ base64
export type WireFiles = Record<string, string>;

// 交換を断るときの理由。CloudError('refused') の message の先頭に `trade:{理由}` を付けて渡す
export type TradeRefusal = 'unknown' | 'expired' | 'self' | 'busy' | 'not-movable' | 'limit';

// 交換に出している服（絵は、サムネイルだけ）
export interface WireTradeItem {
  id: string;
  dollId: string;
  name: string;
  categoryId: string;
  hue: number;
  thumb: string; // base64
  thumbType: string; // 例: image/webp
}

// くばる（v0.77.0）: リンクの様子。ok = もらえる、unknown = 知らない印、self = 自分のリンク、taken = もう もらった、full = 人数がいっぱい、gone = 元の服が無い
export type ShareStatus = 'ok' | 'unknown' | 'self' | 'taken' | 'full' | 'gone';
// リンクを作った返事。left = あと何人に配れるか
export interface WireShareOpen {
  status: 'ok' | 'not-movable' | 'limit';
  code?: string;
  left?: number;
}
// リンクの中身（もらう前に見せる。配った人のことは、入れない）
export interface WireShareView {
  status: ShareStatus;
  item?: WireTradeItem;
}
// もらった返事。itemId = 自分のクローゼットに入った服
export interface WireShareTake {
  status: ShareStatus | 'limit';
  itemId?: string;
}

// コラボ（v0.80.0）: リンクの様子。ok = 参加できる・できた、unknown = 知らない印、self = 自分のリンク、used = もう使われた、gone = 取り消し・期限切れ・もとの写真が無い、
// no-tickets = さそった人のチケットが足りない、full-mine / full-theirs = 自分の / 相手のアルバムがいっぱい、pick = 写真を選び直す、limit = 1 日の上限
export type CollabStatus = 'ok' | 'unknown' | 'self' | 'used' | 'gone' | 'no-tickets' | 'full-mine' | 'full-theirs' | 'pick' | 'limit';
export interface WireCollabOpen {
  status: 'ok' | 'pick' | 'no-tickets' | 'limit' | 'busy'; // busy = 空いているコードが見つからない（v0.90.0）
  code?: string;
  short?: string; // 相手に伝えるコード（数字 4 けた。v0.90.0）
}
// 自分のリンク: open = まだ使われていない、joined = 使われた（jobId = 自分の仕事。その結果を見るまで）。無ければ null
// failed = 使われたが、コラボの写真を作れなかった（v0.96.9）。同じ写真・お題で、さそい直せるように、出した写真と お題を返す（さそい直す・とりけす・期限まで）
// name（v0.103.0）= あいての なまえ（決めていなければ、無い）
export type WireCollabMine = { status: 'open'; code: string; short?: string; itemIds: string[] } | { status: 'joined'; jobId: string; name?: string } | { status: 'failed'; code: string; itemIds: string[]; style: WireCollabStyle } | null;
// さそった人が決めた お題（v0.90.0）。pose = ポーズ（決めていなければ friends）、poseText = じゆうに の文、look = 絵のふんいき（そのまま なら無い）
export interface WireCollabStyle {
  pose: GroupPoseId;
  poseText?: string;
  look?: PhotoLookId;
  secret?: true; // あいてに見せない（v0.106.0。さそった人にだけ返す = さそい直すため）
  hidePhotos?: true; // 写真（キャラ）を あいてに見せない（v0.107.0。同じく、さそった人にだけ返す）
}
// リンクの中身（さそった人の写真と、お題。さそった人のことは、入れない）。code = 長い印（4 けたのコードで聞かれたときも、参加は、これで頼む）
export interface WireCollabView {
  status: CollabStatus;
  code?: string;
  photos?: { thumb: string; thumbType: string }[]; // base64。頼みに large: true があれば、サムネイルではなく、もとの絵
  style?: WireCollabStyle; // secret なら、無い
  secret?: true; // さそった人が、お題を ひみつ にした（v0.106.0）
  hidePhotos?: true; // さそった人が、写真を ひみつ にした（photos は空。v0.107.0）
  name?: string; // さそった人の なまえ（v0.103.0）
}
// 参加した返事。jobId = 自分の側の「写しの仕事」
export interface WireCollabJoin {
  status: CollabStatus;
  jobId?: string;
}

export interface WireTrade {
  id: string;
  status: 'open' | 'claimed' | 'joined' | 'done' | 'cancelled';
  me: 'a' | 'b';
  mine?: WireTradeItem;
  theirs?: WireTradeItem; // 相手の服は、読み取ったあと（claimed 以降）から
  myAccepted: boolean;
  theirAccepted: boolean;
  reason?: 'cancel' | 'expired' | 'gone' | 'conflict' | 'replaced';
  receivedId?: string; // done のとき、もらった服の ID
}

// 支払いを断るときの理由。CloudError('refused') の message の先頭に `pay:{理由}` を付けて渡す
// subscribed = もうサブスクに申し込んでいる
export type PayRefusal = 'login' | 'closed' | 'pack' | 'limit' | 'other' | 'subscribed';

export interface WireShop {
  open: boolean; // 売る設定 on か管理者（で、パックがあり、支払いの口がある）
  packs: { id: string; tickets: number; price: number }[];
  announce: { session: string; tickets: number }[]; // まだアプリに伝えていない、足された支払い
  plan?: { id: string; tickets: number; price: number }; // 申し込めるサブスク（毎月 tickets 枚・税込 price 円）。無ければ、売っていない
  sub?: WireSub; // いま申し込んでいるサブスク（売るのを止めたあとも、続いている人には届く）
}
// いま申し込んでいるサブスク。active = 続いている、ending = nextAt の日で終わる、late = 支払いができていない
export interface WireSub {
  tickets: number;
  price: number;
  state: 'active' | 'ending' | 'late';
  nextAt: number; // 次の支払いの日（ending なら、終わる日）
}
export interface WirePurchase {
  status: 'open' | 'paid' | 'expired';
  added: number; // この呼び出しで足した枚数
  tickets: number; // 買った枚数
}

// ── ぶんせき（管理者だけ。op: 'adminStats'）──
// 日付は、1 日の画像の上限と同じ数え方（UTC の日付）
export type StatsKind = 'clothes' | 'set' | 'face' | 'background' | 'pose' | 'group' | 'hunt';
export interface WireStatsAccount {
  // google = Google でログイン（Apple もつないだ人も）、apple = Apple だけでログイン、anonymous = 匿名（ログインしていない）、other = ほかの方法、unknown = 調べられなかった
  kind: 'google' | 'apple' | 'anonymous' | 'other' | 'unknown';
  email?: string;
  name?: string;
}
export interface WireStatsUser {
  userCode: string;
  account: WireStatsAccount;
  admin: boolean;
  createdAt: number;
  lastAt: number | null; // 最後に頼んだ時刻
  movedTo?: string; // ほかのアカウントへ合わせた（移った先の利用者コード）
  tickets: number; // いま使える枚数
  free: number; // そのうち、配った分（無料）
  bought: number; // そのうち、買った分（期限内）
  jobs: number; // 頼んだ回数
  parts: number; // 頼んだ品目の数（セットは品目ごと）
  kept: number; // できた品目
  failed: number; // できなかった品目（チケットは戻した）
  ticketsUsed: number; // 使ったチケット（戻した分を引いたあと）
  images: number; // 画像の AI の呼び出し（やり直しも数える）
  imagesToday: number;
  kinds: Record<StatsKind, number>; // 頼んだ回数の内訳
  purchases: number; // 支払いが済んだ回数
  paid: number; // 払った金額（円）
}
export interface WireStatsJob {
  userCode: string;
  createdAt: number;
  kind: StatsKind;
  theme: string;
  parts: number;
  kept: number;
  failed: number;
  done: boolean;
  tickets: number;
  free: boolean; // 管理者が頼んだ（チケットを引いていない）
}
export interface WireStatsDay {
  day: string; // YYYY-MM-DD（UTC）
  jobs: number;
  images: number;
  users: number; // その日に頼んだ人の数
}
// AI の使用量（トークン）。step: plan = 企画の文の AI、draw = 絵の AI、check = 点検（と、断られた説明文の書き直し）の文の AI
export type WireStatsAiStep = 'plan' | 'draw' | 'check';
export interface WireStatsAiRow {
  kind: StatsKind;
  step: WireStatsAiStep;
  calls: number; // 呼び出し（失敗も数える）
  failed: number; // 返答が無かった・断られた・エラー
  input: number; // 入力のトークン
  output: number; // 出力のトークン（考えた分は入れない）
  image: number; // 出力のうち、絵の分
  thought: number; // 考えた分のトークン
  usd: number; // 料金のめやす（USD）
}
// AI の使用量の、日ごとの合計（請求の日ごとのグラフと見比べる用）
export interface WireStatsAiDay {
  day: string; // YYYY-MM-DD（UTC）
  calls: number; // 呼び出し（文も絵も。失敗も数える）
  images: number; // そのうち、絵の AI の呼び出し
  usd: number; // 料金のめやす（USD）
}
export interface WireStatsAi {
  from: string | null; // 数え始めた日（まだ 1 回も数えていなければ null）
  pieces: Record<StatsKind, number>; // 取りかかった点数（1 点あたりを出すための分母）
  rows: WireStatsAiRow[]; // 数のある 種類 × 段階 だけ
  usd: number; // 料金のめやすの合計（USD）
  days?: WireStatsAiDay[]; // 呼び出しのあった日だけ・古い順（古いサーバーの返事には無い）
}
// できなかった品目の記録（調べもの用。管理者だけ）。calls = その品目で AI を呼んだ順（頼みの文と、返事・失敗の理由）
export interface WireFailureCall {
  step: 'draw' | 'text'; // draw = 絵を描く AI、text = 文の AI（企画・点検・書き直し）
  prompt: string; // 頼みの文（長いものは、切ってある）
  images: number; // 一緒に渡した絵の枚数
  ok: boolean;
  blocked?: boolean; // 内容の決まりで断られた
  error?: string; // 失敗の理由
  reply?: string; // 文の AI の返事（JSON。点検なら、落とした理由が入っている）
}
export interface WireFailure {
  id: string;
  at: number;
  userCode: string;
  jobId: string;
  kind: StatsKind;
  // start = 頼んだときに断った（v0.82.0。仕事は無い = jobId は空。理由の前に [refused] などの印）、plan = 企画を作れなかった、make = 絵を作れなかった（点検で落ちた・断られた・保存できなかった）
  stage: 'start' | 'plan' | 'make';
  name: string; // 品目の名前（ポーズは「おまかせ」など）
  categoryId: string;
  theme: string;
  styleId: string;
  // ポーズ・集合写真の頼み（おまかせは variant = くじの番号）
  pose?: { id: string; variant?: number; text?: string; look?: string };
  group?: { count: number; pose?: { id: string; variant?: number; text?: string }; theme?: { id: string; text?: string }; look?: string };
  description?: string; // 企画の説明文（服・背景）
  error: string; // 「作れませんでした」のくわしい理由（利用者には、案内の文だけを出す。v0.105.0）
  calls: WireFailureCall[];
}
export interface WireStats {
  at: number;
  today: string;
  limits: { perDay: number; perUserDay: number | null };
  totals: {
    users: number;
    google: number;
    apple?: number; // 古いサーバーは返さない
    anonymous: number;
    moved: number;
    activeUsers: number; // 1 回でも頼んだ人
    tickets: number; // みんなの、いま使えるチケット
    free: number;
    bought: number;
    jobs: number;
    jobsToday: number;
    parts: number;
    kept: number;
    failed: number;
    ticketsUsed: number;
    images: number;
    imagesToday: number;
    imagesWeek: number;
    purchases: number;
    paid: number;
    open: number; // まだ終わっていない仕事
  };
  days: WireStatsDay[]; // 古い順。今日まで 14 日
  users: WireStatsUser[]; // 画像の呼び出しの多い順
  recent: WireStatsJob[]; // 新しい順、100 件まで
  truncated: boolean; // 数が多すぎて、全部は読めなかった
  ai?: WireStatsAi; // AI の使用量（これを数える前のサーバーには、無い）
  failures?: WireFailure[]; // できなかった品目の記録（新しい順。v0.66.0 より前のサーバーには無い）
}

// 写真の画風（v0.64.0）に要るサーバーの版。これより古いサーバーには、画風のタイルを出さない・look を送らない
export const PHOTO_LOOK_API = 16;
// メインカラー（v0.67.0）に要るサーバーの版。これより古いサーバーには、色のボタンを出さない・color を送らない
export const MAIN_COLOR_API = 18;
// ポーズ写真・集合写真の画風。same（そのまま）が、いままでの写真。ほかは、ドールも服も背景も、その画風で描き直す。おまかせ（くじ）は無い（作者が決めた）
export const PHOTO_LOOKS = ['same', 'watercolor', 'crayon', 'clay', 'papercut', 'retro', 'pixel', 'felt'] as const;
export type PhotoLookId = (typeof PHOTO_LOOKS)[number];
// 配列の includes で決める（in や添字で引くと、toString・__proto__ を通してしまう）
export const isPhotoLookId = (value: unknown): value is PhotoLookId => (PHOTO_LOOKS as readonly unknown[]).includes(value);
export const DEFAULT_PHOTO_LOOK: PhotoLookId = 'same';
export const PHOTO_LOOK_NAMES: Record<PhotoLookId, string> = {
  same: 'そのまま',
  watercolor: 'えのぐ', // v0.74.0: 前は「すいさい」。絵の具で塗った絵（id は、前のまま）
  crayon: 'クレヨン',
  clay: 'ねんど',
  papercut: 'おりがみ', // v0.74.0: 前は「きりえ」。折り紙の貼り絵に差し替えた（id は、前のまま）
  retro: 'マンガ',
  pixel: 'ドットえ',
  felt: 'フェルト',
};

// ── ひろば（v0.89.0）──
// refused = 止められている・絵が受け取れない（どちらかは、返さない）
// gone = その ひろば は、もう無い（v0.92.0）
export type PlazaPostStatus = 'ok' | 'guest' | 'limit' | 'refused' | 'gone';
export interface WirePlazaPost {
  status: PlazaPostStatus;
}
// picture = data URL（image/webp か image/png）。だれの絵かは、返さない（mine = 呼んだ人の絵）
// key = そのドールの、ハートの あて先（だれの絵かは、分からない。古いサーバーは、付けない）
export interface WirePlazaDoll {
  picture: string;
  key?: string;
  big?: true; // 大きい絵がある（op: 'plazaBig' に key を渡して取る）
  mine?: true;
  pid?: string; // フレンドひろば での、その人の印（おてがみ の あて先。出し直しても変わらない。v0.96.0）
  hearts?: number; // もらったハートの数（v0.96.0）
  name?: string; // その人の なまえ（決めていなければ、無い。v0.103.0）
}
// 自分の絵があれば、先頭
// status（フレンドひろば だけ）: gone = その あいことば の ひろば は無い ／ limit = 無い あいことば を、打ちすぎた。
// owner = 呼んだ人が作った ひろば。stage = 背景がある（at = 変えた時刻。絵は plazaStage で取る。horizon = 絵の高さに対する、地平線の位置）
export interface WireStage {
  at: number;
  horizon: number;
}
export interface WirePlazaView {
  status?: 'gone' | 'limit';
  dolls: WirePlazaDoll[];
  owner?: true;
  host?: string; // 作った人の なまえ（v0.103.0）
  stage?: WireStage;
  // v0.96.0: now = サーバーの時刻。talk = 呼んだ人は、言葉を読める・送れる。chatOff = 作った人が おはなし を切った。out = 呼んだ人は、この ひろば から出された
  now?: number;
  talk?: true;
  box?: true; // ドールは無いが、前の おてがみ がある（読む・しらせる だけ できる）
  chatOff?: true;
  out?: true;
}
// ひろばのハート（v0.94.0）: now = サーバーの時刻。hearts = さいきん ハートを出したドール（key = plazaView の key。at = 出した時刻）
export interface WirePlazaPulse {
  now: number;
  hearts: { key: string; at: number; n?: number }[]; // n = そのドールが もらった数（v0.96.0）
  // v0.96.0（chatSince を付けて聞いた、言葉を読める人にだけ）: chat = 新しい言葉。mail = 読んでいない おてがみ の数
  chat?: WireChatLine[];
  mail?: number;
  chatAt?: number; // 次に聞くときの chatSince（言葉の記録が、ここまで進んだ）
  chatOff?: true;
  news?: true; // 開いてから、ほかの子のドールか、背景が変わった（読み直してもらう。v0.103.0）
}
// ひろばの言葉（v0.96.0）。断りかた: guest = ログインが要る ／ nodoll = ドールを出していない ／ off = おはなし が切ってある ／ limit = 1 日の上限 ／ fast = 続けて送りすぎ ／ same = 同じ言葉の くり返し
// refused = 出された・形がおかしい ／ gone = ひろば が無い ／ wait = 返事を待つ（おてがみ）／ away = 相手が いない（おてがみ）
export type TalkStatus = 'ok' | 'guest' | 'nodoll' | 'off' | 'limit' | 'fast' | 'same' | 'refused' | 'gone' | 'wait' | 'away';
export interface WireTalk {
  status: TalkStatus;
}
// pid = 言った人の印（plazaView のドールの pid）
export interface WireChatLine {
  id: string;
  pid: string;
  text: string;
  at: number;
  mine?: true;
  name?: string; // 言った人の なまえ（v0.103.0）
}
// おてがみ の相手 1 人。here = いま、その ひろば にドールを出している（送れる）
export interface WireMailThread {
  pid: string;
  last: { text: string; at: number; mine: boolean };
  unread: number;
  here: boolean;
  name?: string; // 相手の なまえ（v0.103.0）
}
export interface WireMailLine {
  text: string;
  at: number;
  mine: boolean;
}
// 背景の絵（data URL。無ければ、付かない）
export interface WirePlazaStage {
  picture?: string;
}
// フレンドひろば（v0.92.0）。code = あいことば
export type RoomOpenStatus = 'ok' | 'guest' | 'refused' | 'limit';
export interface WireRoomOpen {
  status: RoomOpenStatus;
  code?: string;
}
export interface WireRoomMine {
  code?: string;
  background: boolean;
}
export interface WireRoomBackground {
  status: 'ok' | 'gone' | 'refused';
}
