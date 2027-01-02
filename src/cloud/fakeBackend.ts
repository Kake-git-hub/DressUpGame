/**
 * 偽物の裏側（開発とテスト用）
 *
 * 端末の中だけで動く。絵は、色の付いた四角。チケット・進み具合・自分の服の一覧は localStorage に置く。
 * 本物と同じく、できた品目は、その場で自分の服になる。品目ごとに「できあがる時刻」を持つので、
 * 読み込み直したとき、時刻を過ぎていた分は、できあがっている（「閉じていても、サーバーが進める」を確かめられる）。
 * `?studio=fake` で開いたときと、E2E で使う。本物（Firebase）と同じ形（StudioBackend）。
 */
import { isPlainFit, normalizeFit, sameFit } from '../engine/fit';
import type { ItemFit } from '../engine/fit';
import { browserAccountEnv, createAccount } from './account';
import { BACKGROUND_CATEGORY, BACKGROUND_LABEL, BackendError, isGroupItem, POSE_CATEGORY, HUE_MAX, HUE_MIN, GIFT_MAX, NAME_MAX, normalizeUserCode, OLD_SERVER_MESSAGE, SET_MAX, SET_MIN, THEME_MAX, ticketCost } from './backend';
import { createFakeAuthPort, fakeGoTo } from './fakeAuth';
import type { FakeWorld } from './fakeAuth';
import type { Provider } from './googleRedirect';
import type { AdoptAnswer, MyItem, MyItemInfo, SetRef, StudioBackend, StudioCandidate, StudioJob, StudioUser, TradeItem, TradeState } from './backend';
import { addMonthsJst } from './expiry';
import { NICK_MAX, CHAT_LOG_MAX, CHAT_MAX, MAIL_MAX, GAME_BG_HORIZON, PLAZA_BG_HORIZON, byOutfitOrder, normalizeOutfit, OUTFIT_FULL, OUTFIT_MAX, REMAKE_COMMENT_MAX, albumFull, ALBUM_MAX, ALBUM_STEP, ASIS_NAME, COLLAB_FILE, COLLAB_MAX_EACH, GROUP_FILE, GROUP_MAX, GROUP_MIN, GROUP_NAME, GROUP_THEME_TEXT_MAX, isGroupPoseId, isGroupThemeId, isPhotoLookId, isPoseId, POSE_NAMES, POSE_TEXT_MAX } from './wire';
import { RAINBOW_COLOR } from './mainColors';
import type { WireAdminInquiry, TalkStatus, WireNotices, CollabStatus, WireCollabStyle, GroupPoseId, GroupThemeId, PhotoLookId, PoseId, StatsKind, UserOutfit, ShareStatus, TradeRefusal, PayRefusal, WirePurchase, WireShop, WireStats, WireStatsJob, WireStatsUser, WireSub } from './wire';
import { t } from '../i18n/core';
import { lang } from '../i18n/lang';

export interface FakeOptions {
  tickets?: number; // 最初のチケット（保存されている利用者がいれば、そちらが優先）
  delayMs?: number; // 1 点ができるまでの時間
  planMs?: number; // 「作る」の返事が返るまでの時間（企画を作る時間のまね。注文の演出を確かめるため）
  failCategories?: string[]; // このカテゴリの品目は「できなかった」にする
  admin?: boolean;
  offline?: boolean; // つながっていないときの動き
  oldServer?: boolean; // サーバーが古い版のときの動き
  askNick?: boolean; // ログインしているのに、なまえを決めていない人の動き（ホームで聞く）。付けなければ、聞かない
  notices?: WireNotices; // はじめの「まだ見ていない」（新着の知らせ。E2E で、ホームの ● を確かめる）
  loginFail?: string; // ログインを、この auth/… の語で失敗させる（方法 2 では、access_denied が Google の「キャンセル」のまね）
  googleTaken?: boolean; // 「結び付ける」を、いつも「もう使われている」にする
  apple?: boolean; // Apple のログインの設定が済んだことにする（既定は まだ = ボタンを出さない）
  appleOther?: boolean; // Apple の画面で、いまのアカウントとは別の Apple の人で戻ったことにする（アカウントを消すとき）
  noLeave?: boolean; // アカウントを消すのを知らない、古い版（38）のサーバーのときの動き（「消す」を出さない）
  leaveResult?: 'sub' | 'paid' | 'admin'; // 「消す」を、このわけで断る
  gone?: boolean; // ほかの端末で消されたことにする（ログアウトするまで、gone で断る。片付けたあとは、新しい利用者）
  appleTaken?: boolean; // Apple を「結び付ける・つなぐ」のを、いつも「もう使われている」にする
  noAdopt?: boolean; // 合わせる（offerHandoff）が、サーバーが古い版のときの動き（old-server）
  adoptFail?: number; // adopt を、この回数だけ、つながらない（offline）で失敗させる（残りの数は、端末に覚える）
  stashed?: boolean; // false なら、「もう使われている」と断られたときの証明が、返らなかったことにする
  silentFail?: boolean; // 画面なしの行き来（prompt=none）を、Google が interaction_required で断ったことにする
  noShare?: boolean; // くばる が、サーバーが古い版のときの動き
  noCollab?: boolean; // コラボ が、サーバーが古い版のときの動き
  noCollabSecret?: boolean; // コラボの お題を ひみつに する が、サーバーが古い版のときの動き
  noCollabHide?: boolean; // コラボの写真を ひみつに する が、サーバーが古い版のときの動き
  noCollabCode?: boolean; // コラボのコード（数字 4 けた）だけ、サーバーが古い版のときの動き
  collabJoinMs?: number; // コラボの「にせの あいて」が、こちらがリンクを作ってから、参加するまで（無ければ、参加しない）
  noTrade?: boolean; // 交換が、サーバーが古い版のときの動き（old-server）
  noRemake?: boolean; // リメイクを知らない、古い版（20）のサーバーのときの動き（「リメイク」を出さない。頼むと old-server）
  noOutfits?: boolean; // じぶんのセットを知らない、古い版（20）のサーバーのときの動き（old-server）
  noCategory?: boolean; // カテゴリを変えるのが、サーバーが古い版のときの動き（old-server）
  noMoveDoll?: boolean; // べつのドールへ移すのが、サーバーが古い版のときの動き（old-server）
  noFit?: boolean; // はじめの位置が、サーバーが古い版のときの動き（old-server）
  noBackground?: boolean; // 背景を作れない、古い版のサーバーのときの動き（「はいけい」を出さない。作ろうとすると old-server）
  noAlbumMore?: boolean; // アルバムの枚数をふやせない、古い版のサーバーのときの動き（「＋5」を出さない）
  noAsIs?: boolean; // 「そのまま」をアルバムに入れられない、古い版のサーバーのときの動き（old-server。アプリは、端末に保存する）
  noGroup?: boolean; // 集合写真を作れない、古い版のサーバーのときの動き（作ろうとすると old-server）
  noMainColor?: boolean; // メインカラーを知らない、古い版（17）のサーバーのときの動き（選んで頼むと old-server）
  noRainbow?: boolean; // メインカラーの「にじいろ」を知らない、古い版（24）のサーバーのときの動き（ボタンを出さない。選んで頼むと old-server）
  noMultiColor?: boolean; // メインカラーを複数（v0.83.0）知らない、古い版（26）のサーバーのときの動き（1 つだけ選ばせる。複数で頼むと old-server）
  noOrigami?: boolean; // 絵柄「おりがみ」を知らない、古い版（21）のサーバーのときの動き（タイルを出さない）
  noPhotoLook?: boolean; // 写真の画風を知らない、古い版（15）のサーバーのときの動き（選んで頼むと old-server）
  noGroupStyle?: boolean; // 集合写真のポーズ・テーマを知らない、古い版（13）のサーバーのときの動き（選んで頼むと old-server）
  noPose?: boolean; // ポーズを作れない、古い版のサーバーのときの動き（ポーズの入り口を出さない。作ろうとすると old-server）
  // 交換の「にせの あいて」
  partner?: {
    claimAfterMs?: number; // こちらが始めてから、あいてが読んで服を出すまで（既定 1500）
    chooseMs?: number; // あいてが読んでから、服を出すまで（この間、始めた側は「あいてが えらんでいるよ」。既定 0）
    acceptAfterMs?: number; // あいてが服を出してから、「はい」を押すまで（既定 1000）
    refuse?: TradeRefusal; // こちらが FAKE を読んだとき、この語で断る
    cancelAfterMs?: number; // 交換が始まってから、あいてが「やめる」を押すまで
  };
  // 支払い（チケットを買う）
  shop?: { open?: boolean; packs?: string; plan?: string }; // お店の設定（既定は open: true、packs: '10:300,30:800'、plan: '25:500'。packs は「枚数:値段」をコンマでつなぐ。plan はサブスクで、「枚数:月額」。空なら売らない）
  sub?: WireSub['state']; // はじめから申し込んでいるサブスク（25 枚・月 500 円）の様子
  paySlowMs?: number; // slow のとき、払ってから足されるまでの時間（既定 40 秒）
  payResult?: 'paid' | 'cancel' | 'slow'; // にせの支払いページの、標準の結果（既定 paid）。slow = 払ったあと、チケットが足されるのが 40 秒あと。cancel = ページの標準のボタンが「やめる」
  welcome?: number; // 最初のログインで、ようこその枚数を知らせる（1 回だけ。この端末の利用者ごと）
  anonymous?: boolean; // ログインしていない扱い（買うのは pay:login で断る）
  fakeLots?: { count: number; daysLeft: number }[]; // 最初から持っている、買った分（あと何日で切れるか）。保存されている利用者がいれば、そちらが優先
  // 絵を作る（既定は、ブラウザのキャンバスで色の付いた四角。背景は、空と地面の絵）。テストでは差し替える
  image?: (color: string) => Promise<Blob>;
}

const KEY = 'dressup_fake_backend';
const ACCOUNT_KEY = 'dressup_fake_account'; // { google: boolean, apple: boolean } いまの利用者が、どこに結び付いているか
const GOOGLE_KEY = 'dressup_fake_google'; // ログアウトして置いてある、Google のアカウントの世界（State）
const APPLE_KEY = 'dressup_fake_apple'; // 同じく、Apple のアカウントの世界
const BOTH_KEY = 'dressup_fake_both'; // 置いてある Google の世界に、Apple もつないである
const HANDOFF_KEY = 'dressup_fake_handoff'; // { word, world } 引き継ぎの合い言葉と、そのときの匿名の世界の写し（State）
const ADOPT_FAIL_KEY = 'dressup_fake_adopt_fail'; // adopt を、あと何回、失敗させるか
const CANVAS = 1024;
const SIZE = { w: 240, h: 200 };
const COLORS = ['#e040a0', '#40a0e0', '#40c080', '#e0a040', '#8060e0', '#e06040'];

interface SavedItem {
  id: string;
  dollId: string;
  name: string;
  categoryId: string;
  index: number;
  set?: SetRef;
  plaza?: true; // ひろば専用の背景
  createdAt: number;
  hue: number;
  order: number;
  updatedAt: number;
  fit?: ItemFit;
  group?: number; // 集合写真（写っている人数）
  collab?: boolean; // コラボの写真（絵の名前が COLLAB_FILE）
}
// 交換 1 件。にせの あいては、時刻で動く（呼ばれたときに、過ぎた分を進める）
interface FakeTrade {
  id: string;
  code: string;
  me: 'a' | 'b';
  status: 'open' | 'claimed' | 'joined' | 'done' | 'cancelled';
  mine?: SavedItem; // 出した服の控え（入れ替わったあと、自分の服から消えても見せられるように）
  theirs: SavedItem; // にせの服
  startedAt: number;
  joinedAt: number; // 両方が服を出した時刻（まだなら Infinity）
  myAccepted: boolean;
  theirAccepted: boolean;
  reason?: 'cancel' | 'expired' | 'gone' | 'conflict' | 'replaced';
  receivedId?: string;
}
const FAKE_CODE = 'FAKE';
const FAKE_INDEX = 3;

// にせの支払い 1 件。status は、にせの支払いページが決める（open → paid / cancel）
interface FakePurchase {
  id: string;
  tickets: number;
  expiresAt: number; // 買ったチケットの期限（始めた時刻の 6 か月あと）
  status: 'open' | 'paid' | 'cancel';
  paidAt?: number;
  credited?: boolean; // チケットを足した
  announced?: boolean; // アプリに伝えた（shopAck）
  sub?: { price: number }; // サブスクの申し込み（にせものは、2 か月め以降は届かない）
}
const SLOW_MS = 40_000;
const DAY_MS = 24 * 3600 * 1000;
const PAY_PARAM = 'fake';

// 端末の保存にある利用者（ticketsWritten = 最後に書いた使える枚数）。手で tickets だけ書き換えても、差を配った分に反映する（サーバーの readWallet と同じ決まり）
type StoredUser = StudioUser & { ticketsWritten?: number };
function readWallet(user: Partial<StoredUser> & { tickets: number }): { free: number; lots: StudioUser['lots'] } {
  const lots = (user.lots ?? []).map((l) => ({ ...l }));
  if (user.free === undefined && user.lots === undefined && user.ticketsWritten === undefined) return { free: user.tickets, lots: [] };
  let free = user.free ?? 0;
  // tickets が有限の数でないときは、差を見ない（サーバーの readWallet と同じ）
  const d = user.ticketsWritten === undefined || !Number.isFinite(user.tickets) ? 0 : user.tickets - user.ticketsWritten;
  if (d > 0) free += d;
  else if (d < 0) {
    let need = -d;
    const fromFree = Math.min(free, need);
    free -= fromFree;
    need -= fromFree;
    for (const l of [...lots].sort((a, b) => a.expiresAt - b.expiresAt)) {
      if (need <= 0) break;
      if (l.expiresAt <= Date.now()) continue;
      const t = Math.min(l.left, need);
      l.left -= t;
      need -= t;
    }
  }
  return { free, lots };
}

// にせの裏側。StudioBackend のほかに、にせの支払いページが使う口を持つ
export interface FakeBackend extends StudioBackend {
  readonly payResult: 'paid' | 'cancel' | 'slow';
  // にせの支払いページが、支払いの結果を決める（paid = 払った、cancel = やめた）。すでに決まっていれば、何もしない
  fakePay(session: string, result: 'paid' | 'cancel'): void;
  // まだ見ていない もの を、テストから差し替える
  setNotices(notices: WireNotices): void;
}

// dueAt: 作成中の品目が、できあがる時刻
// pose: ポーズの仕事（頼まれたポーズ・じゆうにの文・送られた PNG の幅と高さ。E2E が、端末の保存から読む）
// group: 集合写真の仕事（選ばれた写真の ID）
type FakeJob = StudioJob & { plaza?: boolean; collab?: boolean; dueAt: number; pose?: { id: PoseId; text?: string; size: [number, number]; look?: PhotoLookId }; group?: { itemIds: string[]; pose?: GroupPoseId; poseText?: string; theme?: GroupThemeId; themeText?: string; look?: PhotoLookId } };
interface State {
  user: StoredUser;
  jobs: FakeJob[];
  items: SavedItem[];
  seen: string[]; // 結果を見た仕事
  counter: number;
  purchases?: FakePurchase[];
  sub?: WireSub | null; // サブスク。null = やめて、終わった
  welcomed?: boolean; // ようこその枚数を、もう知らせた
  outfits?: UserOutfit[]; // じぶんのセット
  sharesTaken?: string[]; // もらった「くばる」の印
  room?: { bg?: { at: number; horizon: number; color: string } }; // 自分の作った フレンドひろば（あいことばは、いつも FAKEMINE）
  roomDolls?: Record<string, string>; // ひろばに出した、自分のドールの絵（あいことば → data URL）
  roomBigs?: Record<string, string>; // その、大きい絵（v0.95.0）
  collab?: { code: string; itemIds: string[]; at: number; jobId?: string; style?: WireCollabStyle }; // 自分のコラボのリンク（1 本）。style = お題（作れなかったとき、さそい直すため）
  collabsJoined?: string[]; // 参加したコラボの印
}

// ひろばの、にせの ほかの子（色ちがいの、かんたんな人形の絵）
export const FAKE_MY_HEART = 'fake-mine';
export const FAKE_MY_PID = 'fake-me';
const FAKE_PLAZA_COLORS = ['#ff8fb8', '#7fb8ff'];
const FAKE_NICKS = ['みお', 'そら']; // にせの 2 体の なまえ
// scale = 絵の大きさの倍率（大きい絵は 3 倍）
const fakePlazaDoll = (color: string, scale = 1) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${120 * scale}" height="${300 * scale}" viewBox="0 0 120 300"><circle cx="60" cy="42" r="34" fill="#f6d2b8"/><path d="M26 42a34 34 0 0 1 68 0z" fill="#7a4a2a"/><path d="M36 82h48l22 120H14z" fill="${color}"/><rect x="42" y="202" width="12" height="80" fill="#f6d2b8"/><rect x="66" y="202" width="12" height="80" fill="#f6d2b8"/><rect x="38" y="280" width="20" height="14" rx="5" fill="#444"/><rect x="62" y="280" width="20" height="14" rx="5" fill="#444"/></svg>`,
  );

// にせの フレンドひろば: 自分のは FAKEMINE、ともだちのは FAKEROOM（いつもある。ひろば用の背景つき・ほかの子 2 体）。ほかの あいことば は、無い
const FAKE_MY_ROOM = 'FAKEMINE';
const FAKE_FRIEND_ROOM = 'FAKEROOM';
const withoutRoom = (dolls: Record<string, string> | undefined, code: string) => Object.fromEntries(Object.entries(dolls ?? {}).filter(([room]) => room !== code));
const fakeRoomCode = (typed: string) => typed.toUpperCase().replace(/[\s-]/g, '');
// にせの背景の絵（空と地面。horizon = 絵の高さに対する、地平線の位置）
const fakeStage = (color: string, horizon: number) =>
  'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="${color}"/><rect y="${Math.round(512 * horizon)}" width="512" height="${512 - Math.round(512 * horizon)}" fill="#9ad08a"/></svg>`);

async function defaultImage(color: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE.w;
  canvas.height = SIZE.h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, SIZE.w, SIZE.h);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('絵を作れませんでした'))), 'image/png'));
}

// にせの背景: 空（色のぼかし）と、地面
const BACKGROUND_SIDE = 512;
async function defaultBackground(color: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = BACKGROUND_SIDE;
  canvas.height = BACKGROUND_SIDE;
  const ctx = canvas.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, BACKGROUND_SIDE);
  sky.addColorStop(0, color);
  sky.addColorStop(0.75, '#ffffff');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, BACKGROUND_SIDE, BACKGROUND_SIDE);
  ctx.fillStyle = '#9ad08a';
  ctx.fillRect(0, BACKGROUND_SIDE * 0.75, BACKGROUND_SIDE, BACKGROUND_SIDE * 0.25);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('絵を作れませんでした'))), 'image/png'));
}

// にせのポーズの絵: 白い背景に、色のついた丸（頭）と、ななめの四角（体）
async function defaultPose(color: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = BACKGROUND_SIDE;
  canvas.height = BACKGROUND_SIDE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, BACKGROUND_SIDE, BACKGROUND_SIDE);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(BACKGROUND_SIDE / 2, BACKGROUND_SIDE * 0.25, BACKGROUND_SIDE * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(BACKGROUND_SIDE / 2, BACKGROUND_SIDE * 0.6);
  ctx.rotate(0.3);
  ctx.fillRect(-BACKGROUND_SIDE * 0.1, -BACKGROUND_SIDE * 0.25, BACKGROUND_SIDE * 0.2, BACKGROUND_SIDE * 0.5);
  ctx.restore();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('絵を作れませんでした'))), 'image/png'));
}

// にせの集合写真: 横長（4:3）の白い背景に、人数ぶんの、色のついた丸（頭）と四角（体）
const GROUP_COLORS = ['#e040a0', '#40a0e0', '#40c080', '#e0a040'];
async function defaultGroup(count: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < count; i++) {
    const x = (canvas.width * (i + 1)) / (count + 1);
    ctx.fillStyle = GROUP_COLORS[i % GROUP_COLORS.length];
    ctx.beginPath();
    ctx.arc(x, 140, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x - 40, 196, 80, 220);
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('絵を作れませんでした'))), 'image/png'));
}

// PNG の base64 から、幅と高さを読む（先頭 8 バイトの印と、IHDR）。PNG でなければ null
function pngSize(base64: string): [number, number] | null {
  try {
    const bytes = Uint8Array.from(atob(base64.slice(0, 48)), (c) => c.charCodeAt(0));
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length < 24 || signature.some((byte, i) => bytes[i] !== byte)) return null;
    const view = new DataView(bytes.buffer);
    return [view.getUint32(16), view.getUint32(20)];
  } catch {
    return null;
  }
}

// 進み具合は、ただのデータ（古い端末には structuredClone が無い）
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const colorOf = (index: number) => COLORS[index % COLORS.length];
// 品目ごとに、ドールのキャンバスの上の位置を少しずつ変える（重なって見えなくならないように）
// 本物は、そでの短いドレス・スカートを、ひじから先の無い型紙で描く（手を、前にも後ろにもできる）。偽物は、カテゴリか名前に「ドレス・スカート」のある服に、印を付ける
const ARMS_FREE = /ドレス|ワンピース|スカート/;
const boxOf = (index: number) => ({ x: (CANVAS - SIZE.w) / 2, y: 300 + ((index * 150) % 450), w: SIZE.w, h: SIZE.h });
const newWord = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const newCode = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
const publicJob = (job: FakeJob): StudioJob => {
  const { dueAt: _dueAt, ...rest } = clone(job);
  void _dueAt;
  return rest;
};


// 集合写真のポーズ・テーマを確かめる（文はサーバーの groupStyle と同じ）。おまかせは、そのまま覚える（偽物は絵を描かない）
function groupStyleOf(target: { pose?: unknown; poseText?: unknown; theme?: unknown; themeText?: unknown }): { pose?: GroupPoseId; poseText?: string; theme?: GroupThemeId; themeText?: string } {
  const pose = target.pose ?? 'friends';
  const theme = target.theme ?? 'first';
  if (!isGroupPoseId(pose) || !isGroupThemeId(theme)) throw new BackendError('refused', '作るものを選び直してください');
  const poseText = typeof target.poseText === 'string' ? target.poseText.trim() : '';
  const themeText = typeof target.themeText === 'string' ? target.themeText.trim() : '';
  if ((target.poseText !== undefined && typeof target.poseText !== 'string') || (target.themeText !== undefined && typeof target.themeText !== 'string')) throw new BackendError('refused', '呼び出しの形が正しくありません');
  if (pose === 'custom' && (poseText.length < 1 || poseText.length > POSE_TEXT_MAX)) throw new BackendError('refused', `ポーズは 1〜${POSE_TEXT_MAX} 文字で入力してください`);
  if (pose !== 'custom' && poseText !== '') throw new BackendError('refused', '呼び出しの形が正しくありません');
  if (theme === 'custom' && (themeText.length < 1 || themeText.length > GROUP_THEME_TEXT_MAX)) throw new BackendError('refused', `テーマは 1〜${GROUP_THEME_TEXT_MAX} 文字で入力してください`);
  if (theme !== 'custom' && themeText !== '') throw new BackendError('refused', '呼び出しの形が正しくありません');
  return { ...(target.pose !== undefined ? { pose } : {}), ...(pose === 'custom' ? { poseText } : {}), ...(target.theme !== undefined ? { theme } : {}), ...(theme === 'custom' ? { themeText } : {}) };
}

export function createFakeBackend(options: FakeOptions = {}): FakeBackend {
  const delay = options.delayMs ?? 1500;
  const planMs = options.planMs ?? 800;
  const makeImage = options.image ?? defaultImage;
  const makeBackground = options.image ?? defaultBackground;
  const makePose = options.image ?? defaultPose;
  const isBg = (saved: { categoryId: string }) => saved.categoryId === BACKGROUND_CATEGORY;
  const isPose = (saved: { categoryId: string }) => saved.categoryId === POSE_CATEGORY;
  // 絵を作る関数（品目の種類ごと）
  const imageMaker = (saved: { categoryId: string }) => (isBg(saved) ? makeBackground : isPose(saved) ? makePose : makeImage);
  const noBackground = () => options.noBackground === true || options.oldServer === true;
  const noPose = () => options.noPose === true || options.oldServer === true;
  const noGroup = () => options.noGroup === true || options.oldServer === true;
  const noGroupStyle = () => noGroup() || options.noGroupStyle === true;
  const noPhotoLook = () => noGroupStyle() || options.noPhotoLook === true;
  const noRemake = () => options.noRemake === true || options.oldServer === true;
  const noOutfits = () => options.noOutfits === true || options.oldServer === true;
  const noMainColor = () => noPhotoLook() || options.noMainColor === true;
  const noOrigami = () => noMainColor() || noRemake() || options.noOrigami === true;
  const noRainbow = () => noOrigami() || options.noRainbow === true;
  const noMultiColor = () => noRainbow() || options.noMultiColor === true;
  // 写真の画風（サーバーと同じ決まり）: 文字でなければ断る。知らない id・そのまま は、覚えない
  const lookOf = (look: unknown): { look?: PhotoLookId } => {
    if (look === undefined) return {};
    if (noPhotoLook()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
    if (typeof look !== 'string') throw new BackendError('refused', '呼び出しの形が正しくありません');
    return isPhotoLookId(look) && look !== 'same' ? { look } : {};
  };
  const noAlbumMore = () => options.noAlbumMore === true || options.oldServer === true;
  const noAsIs = () => options.noAsIs === true || options.oldServer === true;
  // アルバムの枚数（できた絵と、作っている途中のもの）。本物（studioCore.albumCount）と同じ数え方
  const albumCount = () => state.items.filter(isPose).length + state.jobs.filter((job) => !job.done).reduce((n, job) => n + job.candidates.filter((c) => isPose(c) && (c.status === 'waiting' || c.status === 'working')).length, 0);
  const albumRoom = () => {
    if (albumCount() >= state.user.albumMax) throw new BackendError('refused', albumFull(state.user.albumMax));
  };
  const fail = new Set(options.failCategories ?? []);
  const userListeners = new Set<(user: StudioUser) => void>();
  const welcomeListeners = new Set<(tickets: number) => void>();
  const jobListeners = new Map<string, Set<(job: StudioJob) => void>>();

  const parseState = (raw: string | null): State | null => {
    try {
      const saved = JSON.parse(raw ?? 'null') as State | null;
      if (saved && saved.user && Array.isArray(saved.jobs) && Array.isArray(saved.items)) {
        const { free, lots } = readWallet(saved.user);
        return { ...saved, user: { ...saved.user, free, lots, albumMax: typeof saved.user.albumMax === 'number' ? saved.user.albumMax : ALBUM_MAX }, seen: Array.isArray(saved.seen) ? saved.seen : [] };
      }
    } catch {
      // 読めなければ、最初から
    }
    return null;
  };
  const load = (): State => {
    const saved = parseState(localStorage.getItem(KEY));
    if (saved) return saved;
    const free = options.tickets ?? 5;
    const now = Date.now();
    const lots = (options.fakeLots ?? []).map((l) => ({ count: l.count, left: l.count, expiresAt: now + l.daysLeft * DAY_MS }));
    return { user: { userCode: newCode(), tickets: free + lots.reduce((n, l) => n + l.left, 0), ticketsWritten: free + lots.reduce((n, l) => n + l.left, 0), free, lots, admin: options.admin ?? false, albumMax: ALBUM_MAX }, jobs: [], items: [], seen: [], counter: 0 };
  };
  const claimMs = options.partner?.claimAfterMs ?? 1500;
  const acceptMs = options.partner?.acceptAfterMs ?? 1000;
  const chooseMs = options.partner?.chooseMs ?? 0;
  const trades = new Map<string, FakeTrade>();
  let state = load();
  let inquiries: WireAdminInquiry[] = []; // 届いた といあわせ（開いている間だけ）
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      // 保存できなくても動く
    }
  };

  const online = () => {
    if (options.offline) throw new BackendError('offline', 'インターネットに つながっていないよ');
  };
  const notifyUser = () => userListeners.forEach((l) => l({ ...state.user }));
  const jobOf = (id: string) => state.jobs.find((j) => j.id === id);
  const notifyJob = (id: string) => {
    const job = jobOf(id);
    if (job) jobListeners.get(id)?.forEach((l) => l(publicJob(job)));
  };
  // 財布: 期限が切れた・使い切った買った分を落とし、使える枚数を数え直す（サーバーの wallet.ts と同じ決まり）
  const refresh = () => {
    const lots = state.user.lots.filter((l) => l.left > 0 && l.expiresAt > Date.now()).sort((a, b) => a.expiresAt - b.expiresAt);
    const tickets = state.user.free + lots.reduce((n, l) => n + l.left, 0);
    if (tickets !== state.user.tickets || lots.length !== state.user.lots.length || state.user.ticketsWritten !== tickets) state = { ...state, user: { ...state.user, lots, tickets, ticketsWritten: tickets } };
  };
  const wallet = (free: number, lots: StudioUser['lots']) => {
    state = { ...state, user: { ...state.user, free, lots } };
    refresh();
    notifyUser();
  };
  // 使う: 期限の早い買った分から、足りなければ配った分から
  const spend = (cost: number) => {
    refresh();
    let need = cost;
    const lots = state.user.lots.map((l) => {
      const n = Math.min(l.left, need);
      need -= n;
      return { ...l, left: l.left - n };
    });
    wallet(state.user.free - need, lots);
  };
  // 配った分を足す（できなかった品目の分の戻しは、配った分に戻す。本物は、引いた買った分に戻す）
  const addFree = (n: number) => wallet(state.user.free + n, state.user.lots);

  // 時刻を過ぎた品目を仕上げて、次の品目に進む（過ぎた分が続いていれば、まとめて進む）。変わったら true
  const advance = (job: FakeJob, now: number): boolean => {
    let changed = false;
    while (!job.done) {
      const current = job.candidates.find((c) => c.status === 'working');
      if (!current || now < job.dueAt) break;
      changed = true;
      if (fail.has(current.categoryId) && job.mirror) {
        // コラボの、さそわれた側: チケットは使っていない
        current.status = 'failed';
        current.notes = ['コラボしゃしんを つくれませんでした'];
      } else if (fail.has(current.categoryId)) {
        current.status = 'failed';
        current.notes = ['絵を作れませんでした。チケットは戻しました'];
        job.tickets -= 1;
        if (!state.user.admin) addFree(1);
      } else {
        const id = `my:${job.id}-${current.index}-1`;
        current.status = 'kept';
        current.itemId = id;
        // ひろば用の背景は、できたとき、自分の ひろば の背景になる
        if (job.plaza && state.room) state.room = { bg: { at: now, horizon: PLAZA_BG_HORIZON, color: COLORS[state.counter % COLORS.length] } };
        state.items = [
          ...state.items,
          { id, dollId: job.dollId, name: current.name, categoryId: current.categoryId, index: current.index, ...(job.set ? { set: job.set } : {}), ...(job.group ? { group: job.group.itemIds.length } : {}), ...(job.collab ? { collab: true } : {}), ...(job.plaza ? { plaza: true as const } : {}), createdAt: job.dueAt, hue: 0, order: job.dueAt, updatedAt: job.dueAt },
        ];
      }
      const next = job.candidates.find((c) => c.status === 'waiting');
      if (next) {
        next.status = 'working';
        job.dueAt += delay;
      } else {
        job.done = true;
      }
    }
    return changed;
  };
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const schedule = (jobId: string) => {
    const job = jobOf(jobId);
    if (!job || job.done || timers.has(jobId)) return;
    timers.set(
      jobId,
      setTimeout(
        () => {
          timers.delete(jobId);
          const current = jobOf(jobId);
          if (!current) return;
          if (advance(current, Date.now())) {
            save();
            notifyJob(jobId);
          }
          schedule(jobId);
        },
        Math.max(0, job.dueAt - Date.now()),
      ),
    );
  };
  // 閉じていた間に過ぎた分を仕上げ、まだ途中の分は、続きから進める
  for (const job of state.jobs) advance(job, Date.now());
  save();
  for (const job of state.jobs) schedule(job.id);

  // ---- 利用者の入れ替え（ログイン）。いまの保存 = いまの利用者の世界 ----
  // いまの利用者が、どこのアカウントに結び付いているか（google・apple の順）
  const orderOf = (list: Provider[]) => (['google', 'apple'] as const).filter((p) => list.includes(p));
  let providers = ((): Provider[] => {
    try {
      const saved = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as { google?: unknown; apple?: unknown } | null;
      return orderOf([...(saved?.google === true ? (['google'] as const) : []), ...(saved?.apple === true ? (['apple'] as const) : [])]);
    } catch {
      return [];
    }
  })();
  const setProviders = (next: Provider[]) => {
    providers = orderOf(next);
    try {
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ google: providers.includes('google'), apple: providers.includes('apple') }));
    } catch {
      // 保存できなくても動く
    }
  };
  // ログアウトして置いてある世界の場所。両方つないだ世界は、google の場所に 1 つだけ置いて、印（BOTH_KEY）を付ける
  const parkedKey = (provider: Provider) => (provider === 'google' || localStorage.getItem(BOTH_KEY) !== null ? GOOGLE_KEY : APPLE_KEY);
  // 世界を入れ替える。メモリの state も、すぐ読み直す（ページの読み込み直しは、呼ぶ側がする）
  const adopt = (next: State) => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    state = next;
    for (const job of state.jobs) advance(job, Date.now());
    save();
    for (const job of state.jobs) schedule(job.id);
    notifyUser();
  };
  const readHandoff = (): { word: string; world: State } | null => {
    try {
      const saved = JSON.parse(localStorage.getItem(HANDOFF_KEY) ?? 'null') as { word?: unknown; world?: unknown } | null;
      const copy = parseState(JSON.stringify(saved?.world ?? null));
      if (saved && typeof saved.word === 'string' && copy) return { word: saved.word, world: copy };
    } catch {
      // 読めなければ、無いものとして扱う
    }
    return null;
  };
  const world: FakeWorld = {
    link(provider) {
      // 置いてある世界がある = そのアカウントは、もう使われている
      if (localStorage.getItem(parkedKey(provider)) !== null) throw { code: 'auth/credential-already-in-use' };
      setProviders([...providers, provider]);
    },
    signin(provider) {
      const key = parkedKey(provider);
      const parked = parseState(localStorage.getItem(key));
      const both = localStorage.getItem(BOTH_KEY) !== null;
      if (parked) {
        try {
          localStorage.removeItem(key);
          localStorage.removeItem(BOTH_KEY);
        } catch {
          // 消せなくても進む
        }
        adopt(parked);
      } else if (readHandoff()) {
        // 合い言葉の写しがあるのに、置いてある世界が無い = 空のアカウント。写しの世界は、adopt が持ってくる
        adopt({ user: { userCode: newCode(), tickets: 0, free: 0, lots: [], admin: false, albumMax: ALBUM_MAX, ticketsWritten: 0 }, jobs: [], items: [], seen: [], counter: 0 });
      }
      setProviders(parked && both ? ['google', 'apple'] : [provider]);
    },
    revoked: (code) => localStorage.setItem('dressup_fake_revoked', code),
    signOut() {
      if (options.gone) localStorage.setItem('dressup_fake_gone', '1'); // 片付けた
      // 消したあと・ゲストは、置いておく世界が無い
      if (providers.length > 0) try {
        localStorage.setItem(providers.includes('google') ? GOOGLE_KEY : APPLE_KEY, JSON.stringify(state));
        if (providers.length === 2) localStorage.setItem(BOTH_KEY, '1');
      } catch {
        // 置けなければ、ここで失敗にする（置かずに入れ替えると、世界が無くなる）
        throw { code: 'auth/network-request-failed' };
      }
      adopt({ user: { userCode: newCode(), tickets: 0, free: 0, lots: [], admin: false, albumMax: ALBUM_MAX, ticketsWritten: 0 }, jobs: [], items: [], seen: [], counter: 0 });
      setProviders([]);
    },
    providers: () => providers,
  };
  const account = createAccount(
    async () => createFakeAuthPort(world, { loginFail: options.loginFail, googleTaken: options.googleTaken, appleTaken: options.appleTaken, apple: options.apple, stashed: options.stashed }),
    browserAccountEnv((url) => fakeGoTo(url, window, { loginFail: options.loginFail, silentFail: options.silentFail, appleOther: options.appleOther })),
  );

  const toInfo = (saved: SavedItem): MyItemInfo => ({
    id: saved.id,
    dollId: saved.dollId,
    // 背景とポーズの絵は、キャンバス全体
    // 集合写真は、本物と同じく、絵の名前で見分ける（横長）
    item: saved.group
      ? { id: saved.id, name: saved.name, category: saved.categoryId, image: { file: saved.collab ? COLLAB_FILE : GROUP_FILE, canvasW: 640, canvasH: 480, box: { x: 0, y: 0, w: 640, h: 480 } }, thumb: 'thumb' }
      : { id: saved.id, name: saved.name, category: saved.categoryId, image: { file: 'image', canvasW: CANVAS, canvasH: CANVAS, box: isBg(saved) || isPose(saved) ? { x: 0, y: 0, w: CANVAS, h: CANVAS } : boxOf(saved.index) }, thumb: 'thumb', ...(saved.plaza ? { plaza: true as const } : {}), ...(ARMS_FREE.test(`${saved.categoryId} ${saved.name}`) ? { armsFree: true } : {}) },
    ...(saved.set ? { set: saved.set } : {}),
    createdAt: saved.createdAt,
    hue: saved.hue,
    order: saved.order,
    updatedAt: saved.updatedAt,
    notes: [],
    ...(saved.fit ? { fit: saved.fit } : {}),
  });
  const toMyItem = async (saved: SavedItem): Promise<MyItem> => {
    if (saved.group) {
      const picture = options.image ? await options.image(colorOf(saved.index)) : await defaultGroup(saved.group);
      return { ...toInfo(saved), files: { [saved.collab ? COLLAB_FILE : GROUP_FILE]: picture, thumb: picture }, owner: state.user.userCode };
    }
    const blob = await imageMaker(saved)(colorOf(saved.index));
    return { ...toInfo(saved), files: { image: blob, thumb: blob }, owner: state.user.userCode };
  };
  const itemOf = (id: string): SavedItem => {
    const saved = state.items.find((i) => i.id === id);
    if (!saved) throw new BackendError('refused', 'この服は見つかりません');
    return saved;
  };

  // ---- 交換 ----
  const tradeOld = () => {
    if (options.noTrade || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const tradeRefuse = (tradeRefusal: TradeRefusal, message: string) => new BackendError('refused', message, { tradeRefusal });
  const tradeOf = (id: string): FakeTrade => {
    const trade = trades.get(id);
    if (!trade) throw tradeRefuse('unknown', 'この交換は見つかりません');
    return trade;
  };
  const roomExists = (code: string) => code === FAKE_FRIEND_ROOM || (code === FAKE_MY_ROOM && !!state.room);
  // ハート（にせ）: 自分が出すと、少しあとに、にせの 1 体めが返してくれる
  const fakeHearts: { key: string; at: number; place: string; n?: number }[] = [];
  // ひろばの言葉（にせ。v0.96.0）: 覚えるのは、この裏側が生きている間だけ。FAKEROOM では、にせの 1 体め（pid fake-0）が返事をする
  const talk = {
    chat: [] as { id: string; pid: string; text: string; at: number; mine: boolean; place: string }[],
    mail: new Map<string, { text: string; at: number; mine: boolean }[]>(), // `${place}/${pid}`
    unread: new Map<string, number>(),
    muted: new Set<string>(),
    out: new Set<string>(), // `${place}/${pid}`
    hearts: new Map<string, number>(), // `${place}/${key}`
    chatOff: false, // 自分の ひろば（FAKEMINE）
    ids: 0,
    at: 0,
  };
  // 時刻は、呼ぶたびに必ず進める（同じミリ秒でも、順番が決まるように）
  const talkNow = () => (talk.at = Math.max(Date.now(), talk.at + 1));
  const fakePids = (place: string) => (place === FAKE_FRIEND_ROOM ? ['fake-0', 'fake-1'] : []).filter((pid) => !talk.out.has(`${place}/${pid}`));
  const talkGate = async (room: string, text: string, max: number): Promise<TalkStatus | { place: string; text: string }> => {
    if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
    if ((await account.prepare()).kind === 'guest') return 'guest';
    const place = fakeRoomCode(room);
    if (!roomExists(place)) return 'gone';
    if (!state.roomDolls?.[place]) return 'nodoll';
    if (place === FAKE_MY_ROOM && talk.chatOff) return 'off';
    const tidy = text.replace(/\s+/g, ' ').trim();
    if (tidy === '' || [...tidy].length > max) return 'refused';
    return { place, text: tidy };
  };
  const plazaOld = () => {
    if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const shareOld = () => {
    if (options.noShare || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const shareStatusOf = (code: string): ShareStatus => {
    const word = code.trim().toUpperCase();
    if (word === 'FAKEFULL') return 'full';
    if (word.startsWith('FAKE-GIFT-')) return 'self';
    if (word !== 'FAKEGIFT') return 'unknown';
    return (state.sharesTaken ?? []).includes(word) ? 'taken' : 'ok';
  };
  // ---- コラボ ----
  const collabOld = () => {
    if (options.noCollab || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  // コラボに出せる写真か（自分のポーズの写真で、集合写真・コラボでないものを 1〜2 枚）
  const collabPick = (ids: string[]): boolean =>
    Array.isArray(ids) && ids.length >= 1 && ids.length <= COLLAB_MAX_EACH && new Set(ids).size === ids.length && ids.every((id) => {
      const saved = state.items.find((i) => i.id === id);
      return !!saved && isPose(saved) && !saved.group;
    });
  // コラボの集合写真の仕事（mirror = さそわれた側。チケットは使わない）
  const collabJob = (count: number, mirror: boolean): FakeJob => {
    const id = `fake-${++state.counter}`;
    const now = Date.now();
    const job: FakeJob = {
      id,
      dollId: state.items.find(isPose)?.dollId ?? 'doll',
      done: false,
      candidates: [{ index: 0, name: GROUP_NAME, categoryId: POSE_CATEGORY, status: 'working', notes: [] }],
      tickets: mirror ? 0 : 1,
      createdAt: now,
      dueAt: now + delay,
      group: { itemIds: Array.from({ length: count }, (_, i) => `collab-${i}`) },
      collab: true,
      ...(mirror ? { mirror: true } : {}),
    };
    state.jobs = [job, ...state.jobs];
    return job;
  };
  // にせの あいて: こちらがリンクを作ってから collabJoinMs たったら、参加する（こちらのチケットを 1 枚引いて、仕事ができる）
  const advanceCollab = () => {
    const mine = state.collab;
    if (!mine || mine.jobId || options.collabJoinMs === undefined || Date.now() - mine.at < options.collabJoinMs) return;
    if (!state.user.admin && state.user.tickets < 1) return;
    const job = collabJob(mine.itemIds.length + 1, false);
    if (!state.user.admin) spend(1);
    state.collab = { ...mine, jobId: job.id };
    save();
    schedule(job.id);
  };
  // 数字 4 けたのコード（v0.90.0）: 1111 = FAKECOLLAB、2222 = FAKEUSED、3333 = FAKEGONE、4444 = FAKENOTICKET、5555 = FAKESECRET（お題は ひみつ）、6666 = FAKEHIDDEN（写真は ひみつ）、1234 = 自分のコード
  const FAKE_SHORTS: Record<string, string> = { '1111': 'FAKECOLLAB', '2222': 'FAKEUSED', '3333': 'FAKEGONE', '4444': 'FAKENOTICKET', '5555': 'FAKESECRET', '6666': 'FAKEHIDDEN', '1234': 'FAKEMINE' };
  const collabWord = (code: string): string => FAKE_SHORTS[code.trim()] ?? code.trim().toUpperCase();
  const collabStatusOf = (code: string): CollabStatus => {
    const word = collabWord(code);
    if (word === 'FAKEUSED' || (state.collabsJoined ?? []).includes(word)) return 'used';
    if (word === 'FAKEGONE') return 'gone';
    if (word === 'FAKEMINE') return 'self';
    return word === 'FAKECOLLAB' || word === 'FAKENOTICKET' || word === 'FAKESECRET' || word === 'FAKEHIDDEN' ? 'ok' : 'unknown';
  };
  const partnerItem = (dollId: string, categoryId: string): SavedItem => {
    const id = `my:fake-trade-${++state.counter}`;
    return {
      id,
      dollId,
      name: categoryId === BACKGROUND_CATEGORY ? 'にせの はいけい' : 'にせの ふく',
      categoryId,
      index: FAKE_INDEX,
      createdAt: Date.now(),
      hue: 0,
      order: Date.now(),
      updatedAt: Date.now(),
    };
  };
  // あいての動き（読む・はい・やめる）と、2 人とも「はい」のときの入れ替えを、時刻まで進める
  const advanceTrade = (trade: FakeTrade) => {
    if (trade.status === 'done' || trade.status === 'cancelled') return;
    const now = Date.now();
    const cancelAfter = options.partner?.cancelAfterMs;
    if (cancelAfter !== undefined && now - trade.startedAt >= cancelAfter) {
      Object.assign(trade, { status: 'cancelled', reason: 'cancel' });
      return;
    }
    if (trade.status === 'open' && chooseMs > 0 && now >= trade.joinedAt - chooseMs && now < trade.joinedAt) trade.status = 'claimed';
    if ((trade.status === 'open' || (trade.status === 'claimed' && trade.me === 'a')) && now >= trade.joinedAt) trade.status = 'joined';
    if (trade.status === 'joined' && now >= trade.joinedAt + acceptMs) trade.theirAccepted = true;
    if (trade.status === 'joined' && trade.myAccepted && trade.theirAccepted && trade.mine) {
      // 入れ替え: こちらの服を外し、にせの服を、自分の服として足す
      state.items = [...state.items.filter((i) => i.id !== trade.mine!.id), { ...trade.theirs, createdAt: now, order: now, updatedAt: now }];
      trade.status = 'done';
      trade.receivedId = trade.theirs.id;
      save();
    }
  };
  const tradeItem = async (saved: SavedItem): Promise<TradeItem> => ({
    id: saved.id,
    dollId: saved.dollId,
    name: saved.name,
    categoryId: saved.categoryId,
    hue: saved.hue,
    thumb: await imageMaker(saved)(colorOf(saved.index)),
  });
  const tradeView = async (trade: FakeTrade): Promise<TradeState> => {
    advanceTrade(trade);
    const showTheirs = trade.me === 'b' || (trade.status !== 'open' && trade.status !== 'claimed'); // 始めた側は、あいてが読むまで、あいての服が見えない
    return {
      id: trade.id,
      status: trade.status,
      me: trade.me,
      ...(trade.mine ? { mine: await tradeItem(trade.mine) } : {}),
      ...(showTheirs ? { theirs: await tradeItem(trade.theirs) } : {}),
      myAccepted: trade.myAccepted,
      theirAccepted: trade.theirAccepted,
      ...(trade.reason ? { reason: trade.reason } : {}),
      ...(trade.receivedId ? { receivedId: trade.receivedId } : {}),
    };
  };

  // ---- 支払い ----
  const readPacks = (text: string) =>
    text
      .split(',')
      .map((part) => /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(part))
      .flatMap((m) => (m ? [{ id: `${m[1]}-${m[2]}`, tickets: Number(m[1]), price: Number(m[2]) }] : []));
  const packs = readPacks(options.shop?.packs ?? '10:300,30:800');
  const plan = readPacks(options.shop?.plan ?? '25:500').at(0);
  const shopOpen = () => ((options.shop?.open ?? true) || state.user.admin) && (packs.length > 0 || plan !== undefined);
  // いまのサブスク（やめて、日が過ぎたら、無い）
  const currentSub = (): WireSub | null => {
    if (state.sub === undefined && options.sub) state.sub = { tickets: 25, price: 500, state: options.sub, nextAt: addMonthsJst(Date.now(), 1) };
    if (state.sub?.state === 'ending' && state.sub.nextAt <= Date.now()) state.sub = null;
    return state.sub ?? null;
  };
  const payOld = () => {
    if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const payRefuse = (payRefusal: PayRefusal, message: string) => new BackendError('refused', message, { payRefusal });
  const purchaseOf = (id: string): FakePurchase => {
    const found = (state.purchases ?? []).find((p) => p.id === id);
    if (!found) throw payRefuse('other', 'この支払いは、あなたのものではありません');
    return found;
  };
  // 払い終わった支払いのチケットを、足す（slow は、払って 40 秒あと）。足した枚数を返す
  const credit = (purchase: FakePurchase): number => {
    if (purchase.status !== 'paid' || purchase.credited || Date.now() < (purchase.paidAt ?? 0) + (options.payResult === 'slow' ? (options.paySlowMs ?? SLOW_MS) : 0)) return 0;
    purchase.credited = true;
    if (purchase.sub) state.sub = { tickets: purchase.tickets, price: purchase.sub.price, state: 'active', nextAt: addMonthsJst(purchase.paidAt ?? Date.now(), 1) };
    wallet(state.user.free, [...state.user.lots, { count: purchase.tickets, left: purchase.tickets, expiresAt: purchase.expiresAt }]);
    save();
    return purchase.tickets;
  };

  // 支払いを始める（sub = サブスクの申し込み）。同じアプリの、にせの支払いページへ。いまのページの query は残す
  const openPay = (tickets: number, sub?: FakePurchase['sub']) => {
    const now = Date.now();
    const id = `fake-pay-${++state.counter}`;
    state.purchases = [...(state.purchases ?? []), { id, tickets, expiresAt: addMonthsJst(now, 6), status: 'open', ...(sub ? { sub } : {}) }];
    save();
    const query = new URLSearchParams(window.location.search);
    query.set('pay', PAY_PARAM);
    query.set('session', id);
    return { session: id, url: `?${query.toString()}`, expiresAt: now + 30 * 60 * 1000 };
  };

  const copyNotices = (n: WireNotices): WireNotices => ({ ...n, rooms: [...n.rooms], chats: [...n.chats] });
  // pid → なまえ（にせの子と、自分）
  const nickOf = (pid: string): { name?: string } => {
    const name = pid === FAKE_MY_PID ? state.user.nick : FAKE_NICKS[Number(pid.replace('fake-', ''))];
    return name ? { name } : {};
  };
  // ひろば を作った子の なまえ（FAKEROOM は、にせの 1 体め）
  const hostOf = (code: string): { host?: string } => {
    const { name } = nickOf(code === FAKE_MY_ROOM ? FAKE_MY_PID : 'fake-0');
    return name ? { host: name } : {};
  };
  let noticeNow = copyNotices(options.notices ?? { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] });
  const pushDevices = new Set<string>();
  const backend: FakeBackend = {
    account,
    setNotices(notices) {
      noticeNow = copyNotices(notices);
    },
    async notices() {
      return copyNotices(noticeNow);
    },
    async pushOn(deviceId) {
      pushDevices.add(deviceId);
      return 'enabled';
    },
    async pushOff(deviceId) {
      pushDevices.delete(deviceId);
    },
    async pushTest(deviceId) {
      return { status: pushDevices.has(deviceId) ? 'sent' : 'none' };
    },
    async pushState(deviceId) {
      return pushDevices.has(deviceId);
    },
    payResult: options.payResult ?? 'paid',
    async signIn() {
      online();
      if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (options.gone && localStorage.getItem('dressup_fake_gone') === null) {
        throw new BackendError('gone', 'このアカウントは、消しました');
      }
      refresh();
      // ようこその枚数（ログインしている利用者に、1 回だけ）
      if (options.welcome && options.welcome > 0 && options.anonymous !== true && !state.welcomed) {
        state = { ...state, welcomed: true };
        addFree(options.welcome);
        save();
        welcomeListeners.forEach((l) => l(options.welcome!));
      }
      // なまえ: ログインしていて、まだ決めていなければ、空（askNick のときだけ）
      if (options.askNick && providers.length > 0 && state.user.nick === undefined) {
        state = { ...state, user: { ...state.user, nick: '' } };
        notifyUser();
      }
      return { ...state.user };
    },
    canLeave: async () => {
      if (options.oldServer || options.noLeave) return false;
      await backend.signIn(); // 本物も、サーバーの版を聞くために signIn を呼ぶ
      return true;
    },
    async leaveLook() {
      online();
      const photos = state.items.filter(isPose).length;
      const now = Date.now();
      const bought = (state.user.lots ?? []).filter((lot) => lot.expiresAt > now).reduce((n, lot) => n + lot.left, 0);
      const sub = currentSub();
      return { items: state.items.length - photos, photos, tickets: state.user.tickets, bought, ...(state.room ? { room: FAKE_MY_ROOM } : {}), ...(sub ? { sub: true as const } : {}), ...(state.user.admin ? { admin: true as const } : {}) };
    },
    async leave() {
      online();
      if (options.leaveResult) return { status: options.leaveResult };
      adopt({ user: { userCode: newCode(), tickets: 0, free: 0, lots: [], admin: false, albumMax: ALBUM_MAX, ticketsWritten: 0 }, jobs: [], items: [], seen: [], counter: 0 });
      setProviders([]);
      return { status: 'done' as const };
    },
    async sendInquiry(input) {
      online();
      if (options.oldServer) throw new BackendError('unknown', 'その操作はできません');
      if (input.mail && !input.mail.includes('@')) return 'mail';
      inquiries = [{ id: `inquiry-${Date.now()}`, at: Date.now(), byCode: state.user.userCode, text: input.text, ...(input.mail ? { mail: input.mail } : {}), account: { kind: 'unknown' } }, ...inquiries];
      return 'ok';
    },
    async setNick(nick) {
      online();
      if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if ((await account.prepare()).kind === 'guest') return 'guest';
      const text = nick.trim();
      if (text === '' || [...text].length > NICK_MAX) return 'refused';
      state = { ...state, user: { ...state.user, nick: text } };
      save();
      notifyUser();
      return 'ok';
    },
    onUser(listener) {
      userListeners.add(listener);
      return () => userListeners.delete(listener);
    },
    async startJob({ dollId, theme, target, picture, poseText, color }) {
      online();
      refresh();
      if (color !== undefined && (noMainColor() || (color === RAINBOW_COLOR && noRainbow()) || (color.includes(',') && noMultiColor()))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // ポーズ: テーマは見ない。文はサーバー（studioCore.startPoseJob）と同じ
      let pose: FakeJob['pose'];
      if (target.kind === 'pose') {
        if (noPose()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        if (!isPoseId(target.poseId)) throw new BackendError('refused', '作るものを選び直してください');
        const custom = target.poseId === 'custom';
        const said = (poseText ?? '').trim();
        if (custom && (said.length < 1 || said.length > POSE_TEXT_MAX)) throw new BackendError('refused', `ポーズは 1〜${POSE_TEXT_MAX} 文字で入力してください`);
        if (!custom && poseText !== undefined && poseText !== '') throw new BackendError('refused', '呼び出しの形が正しくありません');
        const size = picture ? pngSize(picture) : null;
        if (!size) throw new BackendError('refused', '絵を読み取れませんでした。もう一度ためしてください');
        const look = lookOf(target.look);
        albumRoom();
        pose = { id: target.poseId, ...(custom ? { text: said } : {}), size, ...look };
      }
      // 集合写真: 自分のポーズの絵（集合写真でないもの）を 2〜4 枚。文はサーバー（studioCore.startGroupJob）と同じ
      let group: FakeJob['group'];
      if (target.kind === 'group') {
        if (noGroup()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        const ids = target.itemIds;
        if (picture !== undefined || (poseText !== undefined && poseText !== '')) throw new BackendError('refused', '呼び出しの形が正しくありません');
        if (new Set(ids).size !== ids.length) throw new BackendError('refused', 'しゃしんを えらびなおしてください');
        if (ids.length < GROUP_MIN || ids.length > GROUP_MAX) throw new BackendError('refused', `しゃしんは ${GROUP_MIN}〜${GROUP_MAX} まい えらんでください`);
        for (const id of ids) {
          const saved = state.items.find((i) => i.id === id);
          if (!saved || !isPose(saved) || isGroupItem(toInfo(saved))) throw new BackendError('refused', 'しゃしんを えらびなおしてください');
        }
        // ポーズ・テーマ（サーバーの groupStyle と同じ決まり）
        const styled = target.pose !== undefined || target.theme !== undefined || target.poseText !== undefined || target.themeText !== undefined;
        if (styled && noGroupStyle()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        const style = groupStyleOf(target);
        const look = lookOf(target.look);
        albumRoom();
        group = { itemIds: [...ids], ...style, ...look };
      }
      // リメイク: 自分の服（背景・写真でない）を、同じカテゴリ・同じ名前で、もう 1 点。文はサーバー（studioCore.startRemakeJob）と同じ
      let remade: SavedItem | undefined;
      if (target.kind === 'remake') {
        if (noRemake()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        if (target.comment.replace(/\s+/g, ' ').trim().length > REMAKE_COMMENT_MAX) throw new BackendError('refused', `コメントは ${REMAKE_COMMENT_MAX} 文字までで入力してください`);
        remade = state.items.find((i) => i.id === target.itemId);
        if (!remade) throw new BackendError('refused', 'この服は見つかりません');
        if (isBg(remade) || isPose(remade)) throw new BackendError('refused', 'この絵は、リメイクできません');
      }
      const text = remade ? remade.name : group ? GROUP_NAME : pose ? POSE_NAMES[pose.id] : theme.trim();
      if (!pose && !group && (!text || text.length > THEME_MAX)) throw new BackendError('refused', `テーマは 1〜${THEME_MAX} 文字で入力してください`);
      if (target.kind === 'set' && (target.categoryIds.length < SET_MIN || target.categoryIds.length > SET_MAX)) {
        throw new BackendError('refused', `セットに入れるものは ${SET_MIN}〜${SET_MAX} 個にしてください`);
      }
      // 古い版のサーバーは、背景を知らない
      if (target.kind === 'background' && noBackground()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // ひろば用の背景は、作った ひろば があるときだけ
      const plazaBg = target.kind === 'background' && target.plaza === true;
      if (plazaBg && options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (plazaBg && !state.room) throw new BackendError('refused', 'さきに、ひろばを つくってください');
      const cost = ticketCost(target);
      if (!state.user.admin && state.user.tickets < cost) throw new BackendError('no-tickets', `チケットが足りません（のこり ${state.user.tickets} 枚、必要 ${cost} 枚）`);
      // 企画を作る時間のまね（この間は、まだ引いていない）
      if (planMs > 0) await new Promise((resolve) => setTimeout(resolve, planMs));
      if (!state.user.admin && state.user.tickets < cost) throw new BackendError('no-tickets', `チケットが足りません（のこり ${state.user.tickets} 枚、必要 ${cost} 枚）`);
      const id = `fake-${++state.counter}`;
      const categories = target.kind === 'set' ? target.categoryIds : [target.kind === 'background' ? BACKGROUND_CATEGORY : target.kind === 'pose' || target.kind === 'group' ? POSE_CATEGORY : target.kind === 'remake' ? remade!.categoryId : target.categoryId];
      // ポーズの品目の名前は、ポーズの呼び名そのまま
      const nameOf = (categoryId: string) => (pose || group || remade ? text : lang() === 'en' ? `${text} ${t(categoryId === BACKGROUND_CATEGORY ? BACKGROUND_LABEL : categoryId)}` : `${text}の${categoryId === BACKGROUND_CATEGORY ? BACKGROUND_LABEL : categoryId}`).slice(0, NAME_MAX);
      const candidates = categories.map((categoryId, index): StudioCandidate => ({ index, name: nameOf(categoryId), categoryId, status: index === 0 ? 'working' : 'waiting', notes: [] }));
      const now = Date.now();
      const job: FakeJob = {
        id,
        // 集合写真は、1 枚めの写真のドール（本物と同じ）
        dollId: remade ? remade.dollId : group ? (state.items.find((i) => i.id === group.itemIds[0])?.dollId ?? dollId) : dollId,
        ...(target.kind === 'set' ? { set: { id: `my:set-${id}`, name: `${text}のセット`.slice(0, NAME_MAX) } } : {}),
        done: false,
        candidates,
        tickets: cost,
        createdAt: now,
        dueAt: now + delay,
        ...(pose ? { pose } : {}),
        ...(group ? { group } : {}),
        ...(plazaBg ? { plaza: true } : {}),
      };
      state.jobs = [job, ...state.jobs];
      if (!state.user.admin) spend(cost);
      save();
      schedule(id);
      return { jobId: id, cost };
    },
    async canMakeBackground() {
      online();
      return !noBackground();
    },
    async canPose() {
      online();
      return !noPose();
    },
    async canSavePhoto() {
      online();
      return !noAsIs();
    },
    async savePhoto({ dollId, picture }) {
      online();
      if (noAsIs()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (!pngSize(picture)) throw new BackendError('refused', '絵を読み取れませんでした。もう一度ためしてください');
      albumRoom();
      const now = Date.now();
      const saved: SavedItem = { id: `my:photo-${++state.counter}`, dollId, name: ASIS_NAME, categoryId: POSE_CATEGORY, index: state.counter, createdAt: now, hue: 0, order: now, updatedAt: now };
      state.items = [...state.items, saved];
      save();
      return toInfo(saved);
    },
    async canAlbumMore() {
      online();
      return !noAlbumMore();
    },
    async addAlbumRoom() {
      online();
      if (noAlbumMore()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      refresh();
      if (!state.user.admin && state.user.tickets < 1) throw new BackendError('no-tickets', `チケットが足りません（のこり ${state.user.tickets} 枚、必要 1 枚）`);
      state = { ...state, user: { ...state.user, albumMax: state.user.albumMax + ALBUM_STEP } };
      if (state.user.admin) notifyUser();
      else spend(1);
      save();
      return { ...state.user };
    },
    async canGroup() {
      online();
      return !noGroup();
    },
    async canGroupStyle() {
      online();
      return !noGroupStyle();
    },
    async canPhotoLook() {
      online();
      return !noPhotoLook();
    },
    async canMainColor() {
      online();
      return !noMainColor();
    },
    async canOrigamiStyle() {
      online();
      return !noOrigami();
    },
    async canRainbowColor() {
      online();
      return !noRainbow();
    },
    async canMultiColor() {
      online();
      return !noMultiColor();
    },
    watchJob(jobId, listener) {
      const set = jobListeners.get(jobId) ?? new Set();
      set.add(listener);
      jobListeners.set(jobId, set);
      const job = jobOf(jobId);
      if (job) listener(publicJob(job));
      return () => set.delete(listener);
    },
    async openJobs() {
      online();
      return state.jobs.filter((job) => !state.seen.includes(job.id)).map(publicJob);
    },
    async ackJob(jobId) {
      online();
      const job = jobOf(jobId);
      if (!job || !job.done || state.seen.includes(jobId)) return;
      state.seen = [...state.seen, jobId];
      save();
    },
    async listMyItems() {
      online();
      return state.items.map(toInfo);
    },
    async fetchMyItem(id) {
      online();
      return toMyItem(itemOf(id));
    },
    async updateMyItem(id, change) {
      online();
      const saved = itemOf(id);
      const name = typeof change.name === 'string' ? change.name.trim().slice(0, NAME_MAX).trim() || saved.name : saved.name;
      if (change.dollId !== undefined && !options.noMoveDoll && !options.oldServer && (isBg(saved) || isPose(saved))) throw new BackendError('refused', 'この えは、ほかの ドールへ うつせません');
      // 背景とポーズの絵には、色・はじめの位置を付けない（本物と同じく、頼まれても変えずに返す。名前は変えられる）
      if (isBg(saved) || isPose(saved)) {
        if (name !== saved.name) {
          Object.assign(saved, { name, updatedAt: Date.now() });
          save();
        }
        return toInfo(saved);
      }
      // カテゴリ: 移して、セットの印を外し、先頭に並べる（偽物の服には、隠す所が無い。本物は、移した先に合わせて付け外しする）
      if (change.category !== undefined) {
        if (options.noCategory || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        if (!change.category || change.category === BACKGROUND_CATEGORY || change.category === POSE_CATEGORY) throw new BackendError('refused', 'その しゅるいは、ありません');
        if (change.category !== saved.categoryId) {
          const now = Date.now();
          Object.assign(saved, { categoryId: change.category, order: now, updatedAt: now });
          delete saved.set;
          save();
        }
      }
      // ドール: 移して、セットの印を外し、先頭に並べる（偽物は、ドール・カテゴリがあるかを確かめない。隠す所も無い）
      if (change.dollId !== undefined) {
        if (options.noMoveDoll || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        if (!change.dollId) throw new BackendError('refused', 'その ドールは、いまは つかえません');
        if (change.dollId !== saved.dollId) {
          const now = Date.now();
          Object.assign(saved, { dollId: change.dollId, order: now, updatedAt: now });
          delete saved.set;
          save();
        }
      }
      const hue = typeof change.hue === 'number' && Number.isFinite(change.hue) ? Math.max(HUE_MIN, Math.min(HUE_MAX, Math.round(change.hue))) : saved.hue;
      let fit = saved.fit;
      if (change.fit !== undefined) {
        if (options.noFit || options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
        const next = change.fit === null ? null : normalizeFit(change.fit);
        if (next === undefined) throw new BackendError('refused', '呼び出しの形が正しくありません');
        fit = next && !isPlainFit(next) ? next : undefined;
      }
      if (name !== saved.name || hue !== saved.hue || !sameFit(fit, saved.fit)) {
        Object.assign(saved, { name, hue, updatedAt: Date.now() });
        if (fit) saved.fit = fit;
        else delete saved.fit;
        save();
      }
      return toInfo(saved);
    },
    async canFit() {
      online();
      return !(options.noFit || options.oldServer);
    },
    async canChangeCategory() {
      online();
      return !(options.noCategory || options.oldServer);
    },
    async canMoveDoll() {
      online();
      return !(options.noMoveDoll || options.oldServer);
    },
    async canRemake() {
      online();
      return !noRemake();
    },
    async canOutfits() {
      online();
      return !noOutfits();
    },
    async listOutfits() {
      online();
      if (noOutfits()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return [...(state.outfits ?? [])].sort(byOutfitOrder);
    },
    async saveOutfit(value) {
      online();
      if (noOutfits()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const outfit = normalizeOutfit(value);
      if (!outfit) throw new BackendError('refused', '呼び出しの形が正しくありません');
      const current = state.outfits ?? [];
      const rest = current.filter((o) => o.id !== outfit.id);
      if (rest.length === current.length && current.length >= OUTFIT_MAX) throw new BackendError('refused', OUTFIT_FULL);
      state.outfits = [...rest, { ...outfit, updatedAt: Date.now() }];
      save();
      return [...state.outfits].sort(byOutfitOrder);
    },
    async deleteOutfit(id) {
      online();
      if (noOutfits()) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      state.outfits = (state.outfits ?? []).filter((o) => o.id !== id);
      save();
      return [...state.outfits].sort(byOutfitOrder);
    },
    async orderMyItems(ids) {
      online();
      if (ids.length === 0 || new Set(ids).size !== ids.length) throw new BackendError('refused', '並び順を読み取れませんでした');
      const targets = ids.map(itemOf);
      const now = Date.now();
      targets.forEach((saved, i) => Object.assign(saved, { order: now - i, updatedAt: now }));
      save();
      return targets.map(toInfo);
    },
    async deleteMyItem(id) {
      online();
      state.items = state.items.filter((i) => i.id !== id);
      save();
    },
    async offerHandoff() {
      online();
      if (options.noAdopt) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 使っていない合い言葉があれば、同じものを返す（写しは、いまの世界に取り替える）
      const word = readHandoff()?.word ?? newWord();
      try {
        localStorage.setItem(HANDOFF_KEY, JSON.stringify({ word, world: state }));
      } catch {
        throw new BackendError('unknown', '合い言葉を置けませんでした');
      }
      return word;
    },
    async adopt(word): Promise<AdoptAnswer> {
      online();
      if (providers.length === 0) return { status: 'wait', tickets: 0, items: 0 };
      const handoff = readHandoff();
      if (!handoff || handoff.word !== word) return { status: 'unknown', tickets: 0, items: 0 };
      // つながらない失敗のまね（残りの数は、読み込み直しても続く）
      const left = Number(localStorage.getItem(ADOPT_FAIL_KEY) ?? options.adoptFail ?? 0);
      if (left > 0) {
        try {
          localStorage.setItem(ADOPT_FAIL_KEY, String(left - 1));
        } catch {
          // 数が置けなくても、この 1 回は失敗にする
        }
        throw new BackendError('offline', 'インターネットに つながっていないよ');
      }
      const have = new Set(state.items.map((i) => i.id));
      const added = handoff.world.items.filter((i) => !have.has(i.id));
      const tickets = handoff.world.user.tickets;
      // アルバムをふやした分も、一緒に移る（本物の moveTickets と同じ）
      state = { ...state, items: [...state.items, ...added], user: { ...state.user, albumMax: state.user.albumMax + Math.max(0, (handoff.world.user.albumMax ?? ALBUM_MAX) - ALBUM_MAX) } };
      try {
        localStorage.removeItem(HANDOFF_KEY);
      } catch {
        // 消せなくても進む
      }
      addFree(tickets);
      save();
      return { status: 'done', tickets, items: added.length };
    },
    async canTrade() {
      online();
      return !(options.noTrade || options.oldServer);
    },
    async tradeOpen(itemId) {
      online();
      tradeOld();
      const mine = { ...itemOf(itemId) };
      if (isPose(mine)) throw tradeRefuse('not-movable', 'この絵は、こうかんに だせません');
      const now = Date.now();
      const id = `fake-trade-${++state.counter}`;
      const code = newCode();
      trades.set(id, {
        id,
        code,
        me: 'a',
        status: 'open',
        mine,
        theirs: partnerItem(mine.dollId, mine.categoryId),
        startedAt: now,
        joinedAt: now + claimMs + chooseMs,
        myAccepted: false,
        theirAccepted: false,
      });
      return { tradeId: id, code };
    },
    async tradeCode(tradeId) {
      online();
      tradeOld();
      return tradeOf(tradeId).code;
    },
    async tradeClaim(code) {
      online();
      tradeOld();
      if (code.trim().toUpperCase() !== FAKE_CODE) throw tradeRefuse('unknown', 'この合い言葉の交換は見つかりません');
      if (options.partner?.refuse) throw tradeRefuse(options.partner.refuse, 'この交換には入れません');
      const id = `fake-trade-${++state.counter}`;
      // あいての服は、こちらが服を出すまで、ドールが決まらない（出したとき、こちらと同じにする）
      trades.set(id, {
        id,
        code: FAKE_CODE,
        me: 'b',
        status: 'claimed',
        theirs: partnerItem(state.items[0]?.dollId ?? 'doll', 'トップス'),
        startedAt: Date.now(),
        joinedAt: Infinity,
        myAccepted: false,
        theirAccepted: false,
      });
      return { tradeId: id };
    },
    async tradeJoin(tradeId, itemId) {
      online();
      tradeOld();
      const trade = tradeOf(tradeId);
      advanceTrade(trade);
      if (trade.status !== 'claimed') throw tradeRefuse('busy', 'この交換には、もう服を出せません');
      const mine = { ...itemOf(itemId) };
      if (isPose(mine)) throw tradeRefuse('not-movable', 'この絵は、こうかんに だせません');
      Object.assign(trade, { status: 'joined', mine, joinedAt: Date.now() });
      trade.theirs.dollId = mine.dollId;
      trade.theirs.categoryId = mine.categoryId;
      if (isBg(mine)) trade.theirs.name = 'にせの はいけい';
    },
    async trade(tradeId) {
      online();
      tradeOld();
      return tradeView(tradeOf(tradeId));
    },
    async tradeAccept(tradeId) {
      online();
      tradeOld();
      const trade = tradeOf(tradeId);
      advanceTrade(trade);
      if (trade.status === 'joined') trade.myAccepted = true;
      else if (trade.status !== 'done') throw tradeRefuse('busy', 'まだ「はい」を押せません');
      advanceTrade(trade);
      return tradeView(trade);
    },
    async tradeCancel(tradeId) {
      online();
      tradeOld();
      const trade = tradeOf(tradeId);
      advanceTrade(trade);
      if (trade.status !== 'done' && trade.status !== 'cancelled') Object.assign(trade, { status: 'cancelled', reason: 'cancel' });
    },
    // ひろば: FAKEROOM には、いつも にせの 2 体。自分のドールは、端末に覚える
    async plazaPost(input) {
      online();
      plazaOld();
      if ((await account.prepare()).kind === 'guest') return 'guest';
      const code = fakeRoomCode(input.room);
      if (!roomExists(code)) return 'gone';
      state.roomDolls = { ...state.roomDolls, [code]: input.picture };
      state.roomBigs = input.big !== undefined ? { ...state.roomBigs, [code]: input.big } : withoutRoom(state.roomBigs, code);
      save();
      return 'ok';
    },
    async plazaLeave(room) {
      online();
      plazaOld();
      state.roomDolls = withoutRoom(state.roomDolls, fakeRoomCode(room));
      state.roomBigs = withoutRoom(state.roomBigs, fakeRoomCode(room));
      save();
    },
    async plazaView(room) {
      online();
      plazaOld();
      const code = fakeRoomCode(room);
      const heartsOf = (key: string) => {
        const n = talk.hearts.get(`${code}/${key}`);
        return n ? { hearts: n } : {};
      };
      const fakes = () =>
        FAKE_PLAZA_COLORS
          .map((color, i) => ({ picture: fakePlazaDoll(color), mine: false, key: `fake-${i}`, big: true as const, pid: `fake-${i}`, name: FAKE_NICKS[i], ...heartsOf(`fake-${i}`) }))
          .filter((doll) => !talk.out.has(`${code}/${doll.key}`));
      if (!roomExists(code)) return { status: 'gone', owner: false, stage: null, dolls: [] };
      // 開いた = コメントを見た（本物の裏側と同じ。v0.101.0）
      noticeNow = { ...noticeNow, chats: noticeNow.chats.filter((c) => c !== code) };
      const mine = state.roomDolls?.[code];
      const others = code === FAKE_FRIEND_ROOM ? fakes() : [];
      const bg = code === FAKE_MY_ROOM ? state.room?.bg : { at: 1, horizon: PLAZA_BG_HORIZON };
      return { status: 'ok', owner: code === FAKE_MY_ROOM, ...hostOf(code), stage: bg ? { at: bg.at, horizon: bg.horizon } : null, dolls: mine ? [{ picture: mine, mine: true, key: FAKE_MY_HEART, ...(state.roomBigs?.[code] ? { big: true as const } : {}), pid: FAKE_MY_PID, ...nickOf(FAKE_MY_PID) }, ...others] : others, now: talkNow(), ...(mine ? { talk: true } : {}), ...(code === FAKE_MY_ROOM && talk.chatOff ? { chatOff: true } : {}) };
    },
    // にせの子は、いつも大きい絵がある（3 倍の大きさ）。自分のは、付けて出したときだけ
    async plazaBig(key, room) {
      online();
      if (options.oldServer) return null;
      if (key === FAKE_MY_HEART) return state.roomBigs?.[fakeRoomCode(room)] ?? null;
      const color = FAKE_PLAZA_COLORS[Number(key.replace('fake-', ''))];
      return color ? fakePlazaDoll(color, 3) : null;
    },
    async canHeart() {
      online();
      return !options.oldServer;
    },
    async plazaPulse(input) {
      online();
      const at = Date.now();
      if (options.oldServer || input.bye) return { now: at, hearts: [] };
      const place = fakeRoomCode(input.room);
      const out = !!state.roomDolls?.[place];
      // ドールに贈る（自分のドールには贈れない）
      if (input.heartTo !== undefined && out && input.heartTo !== FAKE_MY_HEART) {
        const n = (talk.hearts.get(`${place}/${input.heartTo}`) ?? 0) + 1;
        talk.hearts.set(`${place}/${input.heartTo}`, n);
        fakeHearts.push({ key: input.heartTo, at, place, n });
      }
      if (input.heart && out) {
        fakeHearts.push({ key: FAKE_MY_HEART, at, place });
        // にせの子がいる ひろば では、1 体めが、少しあとに返す
        if (place === FAKE_FRIEND_ROOM) fakeHearts.push({ key: 'fake-0', at: at + 1, place });
      }
      const since = input.since ?? at - 4000;
      const hearts = fakeHearts.filter((h) => h.place === place && h.at > since).map(({ key, at: when, n }) => ({ key, at: when, ...(n !== undefined ? { n } : {}) }));
      if (input.chatSince === undefined || !out) return { now: at, hearts };
      const since2 = input.chatSince;
      noticeNow = { ...noticeNow, chats: noticeNow.chats.filter((c) => c !== place) }; // 聞いた = 見た
      const chat = talk.chat.filter((l) => l.place === place && l.at > since2 && !talk.muted.has(l.pid)).map(({ id, pid, text, at: when, mine }) => ({ id, pid, text, at: when, mine, ...nickOf(pid) }));
      const mail = [...talk.unread].filter(([key]) => key.startsWith(`${place}/`)).reduce((sum, [, n]) => sum + n, 0);
      const off = place === FAKE_MY_ROOM && talk.chatOff;
      const chatAt = talk.chat.filter((l) => l.place === place).reduce((max, l) => Math.max(max, l.at), 0);
      return { now: Math.max(at, talk.at), hearts, chat: off ? [] : chat, mail, chatAt, ...(off ? { chatOff: true } : {}) };
    },
    async canChat() {
      online();
      return !options.oldServer;
    },
    async chatSend(room, text) {
      online();
      const ok = await talkGate(room, text, CHAT_MAX);
      if (typeof ok === 'string') return ok;
      talk.chat.push({ id: `c${++talk.ids}`, pid: FAKE_MY_PID, text: ok.text, at: talkNow(), mine: true, place: ok.place });
      // にせの 1 体めが、返事をする
      if (fakePids(ok.place).includes('fake-0')) talk.chat.push({ id: `c${++talk.ids}`, pid: 'fake-0', text: 'こんにちは！', at: talkNow(), mine: false, place: ok.place });
      return 'ok';
    },
    async chatLog(room) {
      online();
      plazaOld();
      const place = fakeRoomCode(room);
      if (!state.roomDolls?.[place]) return [];
      return talk.chat.filter((l) => l.place === place && !talk.muted.has(l.pid)).slice(-CHAT_LOG_MAX).map(({ id, pid, text, at, mine }) => ({ id, pid, text, at, mine, ...nickOf(pid) }));
    },
    async chatRemove(room, id) {
      online();
      plazaOld();
      if (fakeRoomCode(room) !== FAKE_MY_ROOM) return;
      const i = talk.chat.findIndex((l) => l.id === id);
      if (i >= 0) talk.chat.splice(i, 1);
    },
    async mailSend(room, to, text) {
      online();
      const ok = await talkGate(room, text, MAIL_MAX);
      if (typeof ok === 'string') return ok;
      if (to === FAKE_MY_PID) return 'refused';
      if (!fakePids(ok.place).includes(to)) return 'away';
      const key = `${ok.place}/${to}`;
      const lines = talk.mail.get(key) ?? [];
      lines.push({ text: ok.text, at: talkNow(), mine: true });
      // にせの子が、返事をする（うけとらない にした子の返事は、届かない）
      if (!talk.muted.has(to)) {
        lines.push({ text: 'おてがみ ありがとう！', at: talkNow(), mine: false });
        talk.unread.set(key, (talk.unread.get(key) ?? 0) + 1);
      }
      talk.mail.set(key, lines);
      return 'ok';
    },
    async mailList(room) {
      online();
      plazaOld();
      const place = fakeRoomCode(room);
      return [...talk.mail]
        .filter(([key]) => key.startsWith(`${place}/`))
        .map(([key, lines]) => ({ pid: key.slice(place.length + 1), last: lines[lines.length - 1], unread: talk.unread.get(key) ?? 0, here: fakePids(place).includes(key.slice(place.length + 1)), ...nickOf(key.slice(place.length + 1)) }))
        .sort((a, b) => b.last.at - a.last.at);
    },
    async mailRead(room, withPid) {
      online();
      plazaOld();
      const place = fakeRoomCode(room);
      talk.unread.delete(`${place}/${withPid}`);
      return { lines: (talk.mail.get(`${place}/${withPid}`) ?? []).map((l) => ({ ...l })), here: fakePids(place).includes(withPid) };
    },
    async plazaMute(_room, pid) {
      online();
      plazaOld();
      talk.muted.add(pid);
    },
    async plazaReport() {
      online();
      plazaOld();
      return 'ok';
    },
    canReportPicture: async () => !options.oldServer,
    async reportItem() {
      online();
      return 'ok';
    },
    async roomChat(on) {
      online();
      plazaOld();
      talk.chatOff = !on;
    },
    async roomOut(pid) {
      online();
      plazaOld();
      talk.out.add(`${FAKE_MY_ROOM}/${pid}`);
    },
    async plazaStage(room) {
      online();
      if (options.oldServer) return null;
      const code = fakeRoomCode(room);
      if (code === FAKE_FRIEND_ROOM) return fakeStage('#bfe6ff', PLAZA_BG_HORIZON);
      const bg = code === FAKE_MY_ROOM ? state.room?.bg : undefined;
      return bg ? fakeStage(bg.color, bg.horizon) : null;
    },
    // フレンドひろば: 自分の ひろば は、端末に覚える
    async canRoom() {
      online();
      return !options.oldServer;
    },
    async roomOpen() {
      online();
      plazaOld();
      if ((await account.prepare()).kind === 'guest') return { status: 'guest' };
      if (!state.room) {
        state.room = {};
        save();
      }
      return { status: 'ok', code: FAKE_MY_ROOM };
    },
    async roomMine() {
      online();
      plazaOld();
      return { code: state.room ? FAKE_MY_ROOM : null, background: !!state.room?.bg };
    },
    async roomClose() {
      online();
      plazaOld();
      delete state.room;
      state.roomDolls = withoutRoom(state.roomDolls, FAKE_MY_ROOM);
      state.roomBigs = withoutRoom(state.roomBigs, FAKE_MY_ROOM);
      save();
    },
    async roomBackground(itemId) {
      online();
      plazaOld();
      if (!state.room) return 'gone';
      if (itemId === null) state.room = {};
      else {
        const item = state.items.find((i) => i.id === itemId && i.categoryId === BACKGROUND_CATEGORY);
        if (!item) return 'refused';
        state.room = { bg: { at: Date.now(), horizon: item.plaza ? PLAZA_BG_HORIZON : GAME_BG_HORIZON, color: COLORS[item.index % COLORS.length] } };
      }
      save();
      return 'ok';
    },
    // くばる: 印 FAKEGIFT は、にせの服が 1 点もらえる（1 回だけ）。FAKEFULL は、いっぱい。ほかは、知らない印
    async canShare() {
      online();
      return !(options.noShare || options.oldServer);
    },
    async shareOpen(itemId) {
      online();
      shareOld();
      const mine = itemOf(itemId);
      if (isPose(mine)) return { status: 'not-movable' };
      return { status: 'ok', code: `FAKE-GIFT-${mine.id.replace(/[^A-Za-z0-9]/g, '')}`, left: 10 };
    },
    async shareView(code) {
      online();
      shareOld();
      const status = shareStatusOf(code);
      return status === 'ok' || status === 'taken' || status === 'full' ? { status, item: await tradeItem({ ...partnerItem(state.items[0]?.dollId ?? 'doll', 'トップス'), name: 'もらった ふく' }) } : { status };
    },
    async shareTake(code) {
      online();
      shareOld();
      const status = shareStatusOf(code);
      if (status !== 'ok') return { status };
      const now = Date.now();
      const item = { ...partnerItem(state.items[0]?.dollId ?? 'doll', 'トップス'), name: 'もらった ふく', createdAt: now, order: now, updatedAt: now };
      state.items = [...state.items, item];
      state.sharesTaken = [...(state.sharesTaken ?? []), code.trim().toUpperCase()];
      save();
      return { status: 'ok', itemId: item.id };
    },
    // コラボ: さそう側は、印 FAKEMINE のリンクができる（collabJoinMs を決めると、にせの あいてが参加する）。
    // さそわれた側は、印 FAKECOLLAB = にせのさそい（1 回だけ）、FAKENOTICKET = あいてのチケットが足りない、FAKEUSED = もう使われた、FAKEGONE = もうできない
    async canCollab() {
      online();
      return !(options.noCollab || options.oldServer);
    },
    async canCollabCode() {
      online();
      return !(options.noCollab || options.noCollabCode || options.oldServer);
    },
    async canCollabSecret() {
      online();
      return !(options.noCollab || options.noCollabSecret || options.oldServer);
    },
    async canCollabHide() {
      online();
      return !(options.noCollab || options.noCollabSecret || options.noCollabHide || options.oldServer);
    },
    async collabOpen(input) {
      online();
      collabOld();
      groupStyleOf(input);
      if (!collabPick(input.itemIds)) return { status: 'pick' };
      if (!state.user.admin && state.user.tickets < 1) return { status: 'no-tickets' };
      state.collab = { code: 'FAKEMINE', itemIds: [...input.itemIds], at: Date.now(), style: { pose: input.pose ?? 'friends', ...(input.pose === 'custom' && input.poseText ? { poseText: input.poseText } : {}), ...(input.look && input.look !== 'same' ? { look: input.look } : {}), ...(input.secret ? { secret: true as const } : {}), ...(input.hidePhotos ? { hidePhotos: true as const } : {}) } };
      save();
      return { status: 'ok', code: 'FAKEMINE', short: '1234' };
    },
    async collabMine() {
      online();
      collabOld();
      advanceCollab();
      const mine = state.collab;
      if (!mine) return null;
      if (!mine.jobId) return { status: 'open', code: mine.code, short: '1234', itemIds: [...mine.itemIds] };
      const job = state.jobs.find((j) => j.id === mine.jobId);
      if (job?.done && !job.candidates.some((c) => c.status === 'kept')) return { status: 'failed', code: mine.code, itemIds: [...mine.itemIds], style: mine.style ?? { pose: 'friends' } };
      return state.seen.includes(mine.jobId) ? null : { status: 'joined', jobId: mine.jobId, name: FAKE_NICKS[0] };
    },
    async collabCancel(code) {
      online();
      collabOld();
      const failed = state.collab?.jobId ? state.jobs.find((j) => j.id === state.collab?.jobId) : undefined;
      if (state.collab && state.collab.code === code && (!state.collab.jobId || (failed?.done && !failed.candidates.some((c) => c.status === 'kept')))) {
        delete state.collab;
        save();
      }
    },
    async collabView(code) {
      online();
      collabOld();
      const status = collabStatusOf(code);
      return status === 'ok' ? { status, code: collabWord(code), ...(collabWord(code) === 'FAKEHIDDEN' ? { photos: [], hidePhotos: true as const } : { photos: [await makePose(colorOf(3))] }), ...(collabWord(code) === 'FAKESECRET' ? { secret: true as const } : { style: { pose: 'peace' as const, look: 'crayon' as const } }), name: FAKE_NICKS[0] } : { status };
    },
    async collabJoin(code, itemIds) {
      online();
      collabOld();
      const status = collabStatusOf(code);
      if (status !== 'ok') return { status };
      if (!collabPick(itemIds)) return { status: 'pick' };
      if (albumCount() >= state.user.albumMax) return { status: 'full-mine' };
      if (collabWord(code) === 'FAKENOTICKET') return { status: 'no-tickets' };
      const job = collabJob(itemIds.length + 1, true);
      state.collabsJoined = [...(state.collabsJoined ?? []), collabWord(code)];
      save();
      schedule(job.id);
      return { status: 'ok', jobId: job.id };
    },
    async canPay() {
      online();
      return !options.oldServer;
    },
    async shop(): Promise<WireShop> {
      online();
      payOld();
      const open = shopOpen();
      const announce = (state.purchases ?? [])
        .filter((p) => {
          credit(p);
          return p.credited && !p.announced;
        })
        .map((p) => ({ session: p.id, tickets: p.tickets }));
      const sub = currentSub();
      return { open, packs: open ? packs : [], announce, ...(open && plan ? { plan } : {}), ...(sub ? { sub: { ...sub } } : {}) };
    },
    async checkout(packId) {
      online();
      payOld();
      if (options.anonymous) throw payRefuse('login', 'ログインすると、チケットを買えます');
      if (!shopOpen()) throw payRefuse('closed', 'いまは、チケットを買えません');
      const pack = packs.find((p) => p.id === packId);
      if (!pack) throw payRefuse('pack', 'このパックは、いまは買えません');
      return openPay(pack.tickets);
    },
    async subscribe(planId) {
      online();
      payOld();
      if (options.anonymous) throw payRefuse('login', 'ログインすると、チケットを買えます');
      if (!shopOpen()) throw payRefuse('closed', 'いまは、チケットを買えません');
      if (plan?.id !== planId) throw payRefuse('pack', 'このパックは、いまは買えません');
      if (currentSub()) throw payRefuse('subscribed', 'もう、サブスクに申し込んでいます');
      return openPay(plan.tickets, { price: plan.price });
    },
    async cancelSub() {
      online();
      payOld();
      const sub = currentSub();
      if (sub) state.sub = sub.state === 'late' ? null : { ...sub, state: 'ending' };
      save();
      return state.sub ? { ...state.sub } : null;
    },
    async purchase(session): Promise<WirePurchase> {
      online();
      payOld();
      const found = purchaseOf(session);
      const added = credit(found);
      return { status: found.status === 'open' ? 'open' : found.status === 'cancel' ? 'expired' : found.credited ? 'paid' : 'open', added, tickets: found.tickets };
    },
    async shopAck(session) {
      online();
      payOld();
      const found = purchaseOf(session);
      if (!found.announced) {
        found.announced = true;
        save();
      }
    },
    onWelcome(listener) {
      welcomeListeners.add(listener);
      return () => welcomeListeners.delete(listener);
    },
    fakePay(session, result) {
      const found = (state.purchases ?? []).find((p) => p.id === session);
      if (!found || found.status !== 'open') return;
      Object.assign(found, result === 'paid' ? { status: 'paid', paidAt: Date.now() } : { status: 'cancel' });
      save();
    },
    async giveTickets(userCode, count) {
      online();
      if (!state.user.admin) throw new BackendError('refused', 'チケットを配れるのは、管理者だけです');
      if (!Number.isInteger(count) || count < 1 || count > GIFT_MAX) throw new BackendError('refused', `配る枚数は 1〜${GIFT_MAX} 枚にしてください`);
      const code = normalizeUserCode(userCode);
      // 偽物の世界には、この端末の利用者しかいない（自分のコードにだけ配れる）
      if (code !== state.user.userCode) throw new BackendError('refused', `利用者コード「${code}」の人が見つかりません`);
      // 配った分（無料・期限なし）として足す
      addFree(count);
      save();
      return { userCode: code, tickets: state.user.tickets };
    },
    async adminStats() {
      online();
      if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (!state.user.admin) throw new BackendError('refused', 'ぶんせきを見られるのは、管理者だけです');
      if (providers.length === 0) throw new BackendError('refused', 'ぶんせきは、ログインした 管理者の端末だけで 見られます');
      return fakeStats(state, Date.now());
    },
    async adminInquiries(before) {
      online();
      if (options.oldServer) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (!state.user.admin || providers.length === 0) throw new BackendError('refused', 'といあわせ を読めるのは、ログインした 管理者の端末だけです');
      return { inquiries: inquiries.filter((q) => before === undefined || q.at < before), more: false };
    },
    async adminInquiryDone(id) {
      online();
      inquiries = inquiries.filter((q) => q.id !== id);
    },
  };
  return backend;
}

// ── ぶんせきの偽物: この端末の利用者（本当の数）と、見本の利用者 3 人（決まった数）──
const statsDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const statsKind = (job: StudioJob): StatsKind => ((job as FakeJob).group ? 'group' : job.candidates.some((c) => c.categoryId === POSE_CATEGORY) ? 'pose' : job.candidates.some((c) => c.categoryId === BACKGROUND_CATEGORY) ? 'background' : job.set ? 'set' : 'clothes');
const noKinds = (): Record<StatsKind, number> => ({ clothes: 0, set: 0, face: 0, background: 0, pose: 0, group: 0, hunt: 0 });
function fakeStats(state: State, now: number): WireStats {
  const today = statsDay(now);
  const me: WireStatsUser = {
    userCode: state.user.userCode,
    account: { kind: 'google', email: 'you@example.com', name: 'あなた' },
    admin: true,
    createdAt: now - 30 * DAY_MS,
    lastAt: state.jobs.reduce<number | null>((m, j) => Math.max(m ?? 0, j.createdAt), null),
    tickets: state.user.tickets,
    free: state.user.free,
    bought: state.user.tickets - state.user.free,
    jobs: state.jobs.length,
    parts: state.jobs.reduce((n, j) => n + j.candidates.length, 0),
    kept: state.jobs.reduce((n, j) => n + j.candidates.filter((c) => c.status === 'kept').length, 0),
    failed: state.jobs.reduce((n, j) => n + j.candidates.filter((c) => c.status === 'failed').length, 0),
    ticketsUsed: 0,
    images: state.jobs.reduce((n, j) => n + j.candidates.filter((c) => c.status !== 'waiting').length, 0),
    imagesToday: state.jobs.filter((j) => statsDay(j.createdAt) === today).reduce((n, j) => n + j.candidates.filter((c) => c.status !== 'waiting').length, 0),
    kinds: noKinds(),
    purchases: 0,
    paid: 0,
  };
  for (const j of state.jobs) me.kinds[statsKind(j)] += 1;
  const sample = (i: number, over: Partial<WireStatsUser>): WireStatsUser => ({ ...me, userCode: `SAMPLE${i}AB`, account: { kind: 'google', email: `sample${i}@example.com` }, admin: false, createdAt: now - (10 + i) * DAY_MS, lastAt: now - i * 3_600_000, kinds: noKinds(), purchases: 0, paid: 0, ...over });
  const users = [
    me,
    sample(1, { tickets: 4, free: 1, bought: 3, jobs: 12, parts: 15, kept: 13, failed: 2, ticketsUsed: 13, images: 21, imagesToday: 4, kinds: { clothes: 8, set: 1, face: 0, background: 2, pose: 1, group: 1, hunt: 0 }, purchases: 1, paid: 300 }),
    sample(2, { tickets: 0, free: 0, bought: 0, jobs: 5, parts: 5, kept: 4, failed: 1, ticketsUsed: 4, images: 7, imagesToday: 0, kinds: { clothes: 3, set: 0, face: 1, background: 0, pose: 1, group: 0, hunt: 0 } }),
    sample(3, { account: { kind: 'anonymous' }, tickets: 3, free: 3, bought: 0, jobs: 0, parts: 0, kept: 0, failed: 0, ticketsUsed: 0, images: 0, imagesToday: 0, lastAt: null }),
  ].sort((a, b) => b.images - a.images || b.jobs - a.jobs);
  const days = Array.from({ length: 14 }, (_, k) => {
    const day = statsDay(now - (13 - k) * DAY_MS);
    const mine = state.jobs.filter((j) => statsDay(j.createdAt) === day);
    const extra = [0, 1, 0, 2, 3, 1, 0, 4, 2, 1, 5, 3, 2, 4][k];
    return { day, jobs: mine.length + extra, images: mine.length + extra * 2, users: (mine.length > 0 ? 1 : 0) + (extra > 0 ? 1 : 0) };
  });
  const recent: WireStatsJob[] = state.jobs
    .map((j) => ({ userCode: me.userCode, createdAt: j.createdAt, kind: statsKind(j), theme: j.set?.name ?? j.candidates[0]?.name ?? '', parts: j.candidates.length, kept: j.candidates.filter((c) => c.status === 'kept').length, failed: j.candidates.filter((c) => c.status === 'failed').length, done: j.done, tickets: 0, free: true }))
    .concat([{ userCode: 'SAMPLE1AB', createdAt: now - 3_600_000, kind: 'clothes', theme: 'うみ', parts: 1, kept: 1, failed: 0, done: true, tickets: 1, free: false }])
    .sort((a, b) => b.createdAt - a.createdAt);
  const sum = (pick: (u: WireStatsUser) => number) => users.reduce((n, u) => n + pick(u), 0);
  return {
    at: now,
    today,
    limits: { perDay: 100, perUserDay: 30 },
    totals: {
      users: users.length,
      google: users.filter((u) => u.account.kind === 'google').length,
      anonymous: users.filter((u) => u.account.kind === 'anonymous').length,
      moved: 0,
      activeUsers: users.filter((u) => u.jobs > 0).length,
      tickets: sum((u) => u.tickets),
      free: sum((u) => u.free),
      bought: sum((u) => u.bought),
      jobs: sum((u) => u.jobs),
      jobsToday: days.at(-1)!.jobs,
      parts: sum((u) => u.parts),
      kept: sum((u) => u.kept),
      failed: sum((u) => u.failed),
      ticketsUsed: sum((u) => u.ticketsUsed),
      images: sum((u) => u.images),
      imagesToday: days.at(-1)!.images,
      imagesWeek: days.slice(-7).reduce((n, d) => n + d.images, 0),
      purchases: sum((u) => u.purchases),
      paid: sum((u) => u.paid),
      open: state.jobs.filter((j) => !j.done).length,
    },
    days,
    users,
    recent,
    truncated: false,
    // できなかった記録の見本（決まった値）
    failures: [
      {
        id: 'sample-0-1',
        at: now - 3_600_000,
        userCode: state.user.userCode,
        jobId: 'sample',
        kind: 'pose',
        stage: 'make',
        name: 'おまかせ',
        categoryId: POSE_CATEGORY,
        theme: '',
        styleId: '',
        pose: { id: 'random', variant: 7 },
        error: 'ふくの いろが かわっています',
        calls: [
          { step: 'draw', prompt: 'Draw the SAME character as a lively illustration in a natural pose: …', images: 1, ok: true },
          { step: 'text', prompt: 'Two images are attached. …', images: 2, ok: true, reply: '{"ok":false,"reason":"ふくの いろが かわっています","fix":"Keep the outfit colours."}' },
        ],
      },
    ],
    // 見本の数（決まった値）
    ai: {
      from: statsDay(now - 2 * DAY_MS),
      pieces: { clothes: 10, set: 0, face: 0, background: 0, pose: 4, group: 2, hunt: 0 },
      rows: [
        { kind: 'clothes', step: 'plan', calls: 20, failed: 0, input: 9000, output: 3000, image: 0, thought: 6000, usd: 0.0405 },
        { kind: 'clothes', step: 'draw', calls: 13, failed: 1, input: 15600, output: 13440, image: 13440, thought: 3600, usd: 0.4536 },
        { kind: 'clothes', step: 'check', calls: 12, failed: 0, input: 18000, output: 1200, image: 0, thought: 4800, usd: 0.036 },
        { kind: 'pose', step: 'draw', calls: 6, failed: 2, input: 6400, output: 4480, image: 4480, thought: 1200, usd: 0.153 },
        { kind: 'pose', step: 'check', calls: 4, failed: 0, input: 9600, output: 400, image: 0, thought: 1600, usd: 0.0147 },
        { kind: 'group', step: 'draw', calls: 3, failed: 0, input: 12000, output: 3360, image: 3360, thought: 900, usd: 0.1256 },
        { kind: 'group', step: 'check', calls: 3, failed: 0, input: 13500, output: 300, image: 0, thought: 1200, usd: 0.0158 },
      ],
      usd: 0.8392,
      days: [
        { day: statsDay(now - 2 * DAY_MS), calls: 25, images: 9, usd: 0.3312 },
        { day: statsDay(now - DAY_MS), calls: 22, images: 8, usd: 0.298 },
        { day: statsDay(now), calls: 14, images: 5, usd: 0.21 },
      ],
    },
  };
}
