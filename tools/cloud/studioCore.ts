/**
 * アプリの中のスタジオの、サーバー側の本体
 *
 * 利用者・チケット・生成の進行・保存。置き場（CloudStore・CloudFiles）と AI は外から渡すので、
 * 本物（Firebase の関数）でも、テスト（メモリの中）でも、同じ中身が動く。
 * 絵を作る中身は、PC のスタジオと同じもの（tools/studio/generate.ts と、品目ごとの処理）を使う。
 */
import { nickOf } from './nick.ts';
import { plazaSweep, roomSweep, setRoomBackground } from './plaza.ts';
import { chatSweep } from './plazaChat.ts';
import { leaveSweep } from './leave.ts';
import { reportSweep } from './report.ts';
import { inquirySweep } from './inquiry.ts';
import sharp from 'sharp';
import type { Manifest, ManifestDoll, ManifestItem } from '../../src/content/manifest.ts';
import { isBackHairCategory } from '../../src/pipeline/hairSplit.ts';
import { isPlainFit, normalizeFit, sameFit } from '../../src/engine/fit.ts';
import type { ItemFit } from '../../src/engine/fit.ts';
import { findStyle } from '../../src/studio/stylePresets.ts';
import { findMainColors, joinMainColors, mainColorsLines } from '../../src/cloud/mainColors.ts';
import { encodeMask, MemoryWriter } from '../content/encode.ts';
import { swapHide, swapKind } from '../../src/pipeline/swapKind.ts';
import { encodeItemImages } from '../content/manifestEdit.ts';
import type { AiClients, ImageAi, TextAi } from '../studio/ai.ts';
import type { DollAssets } from '../studio/dollAssets.ts';
import { describeItem, generateBackground, generateCandidate, MAX_COMMENT, planBackgrounds, planItems, planSet, withComment } from '../studio/generate.ts';
import { axesFor, drawAlways, dollLines, drawHints, levelOf, measureTheme, MEASURE_TIMEOUT_MS, widthKind, widthLines } from '../studio/themeWidth.ts';
import type { BackgroundCandidate, Candidate, PlannedItem } from '../studio/generate.ts';
import { isFaceCategory } from '../studio/processFace.ts';
import { CloudError } from './store.ts';
import { readWallet, usable as usableCount } from './wallet.ts';
import type { PayDeps } from './payment.ts';
import { albumFull, albumMaxOf, COLLAB_FILE, COLLAB_MAX_EACH, ASIS_NAME, BACKGROUND_CATEGORY, GROUP_FILE, GROUP_MAX, GROUP_MIN, GROUP_NAME, GROUP_POSE_NAMES, GROUP_THEME_TEXT_MAX, isGroupPoseId, isGroupThemeId, isPoseId, POSE_CATEGORY, POSE_NAMES, POSE_PICTURE_SIDE, POSE_TEXT_MAX, PLAZA_BG_HORIZON } from '../../src/cloud/wire.ts';
import type { PhotoLookId, PoseId, UserOutfit } from '../../src/cloud/wire.ts';
import { byOutfitOrder, normalizeOutfit, OUTFIT_FULL, OUTFIT_MAX } from '../../src/cloud/wire.ts';
import { HUNT_CATEGORY, HUNT_FILE, HUNT_MAX, HUNT_THUMB } from '../../src/cloud/wire.ts';
import type { CollabStatus, HuntTarget, ShareStatus, WireCollabJoin, WireCollabMine, WireCollabOpen, WireCollabStyle, WireCollabView, WireShareOpen, WireShareTake, WireShareView } from '../../src/cloud/wire.ts';
import { cleanTheme, generateHunt, HUNT_NAME } from './hunt.ts';
import { drawHuntLots, pickHuntTheme } from './huntLots.ts';
import { AiTally, kindOf } from './aiUsage.ts';
import { failureError, recordAi } from './failureLog.ts';
import { alertOwner } from './ownerAlert.ts';
import type { OwnerAlert } from './ownerAlert.ts';
import type { CallLog } from './failureLog.ts';
import type { StatsKind } from '../../src/cloud/wire.ts';
import { customGroupPose, customGroupTheme, generateGroup, groupOmakaseLine, GROUP_POSE_PROMPTS, GROUP_THEME_PROMPTS, pickGroupVariant, recentGroupVariants } from './group.ts';
import type { GroupStyle } from './group.ts';
import { cleanLook, restyled } from './photoLook.ts';
import { cleanPoseText, generatePose, pickVariant, poseLine, recentVariants } from './pose.ts';
import type { WireStatsAccount, WireTrade, WireTradeItem, TradeRefusal } from '../../src/cloud/wire.ts';
import type { CandidateDoc, CloudFiles, CloudStore, CollabDoc, FailureDoc, ItemDoc, JobDoc, LayerKind, PushTargetDoc, SetRef, ShareDoc, TradeDoc, TradeEndReason } from './store.ts';
import { pushIfQuiet, unseenJob } from './notices.ts';

// 公開されている素材（一覧と、ドールの型）
export interface PublicContent {
  manifest(): Promise<Manifest>;
  assets: DollAssets;
}

// 知らせを送った結果: sent = 受け取ってもらえた数、gone = もう届かない宛先（端末の印）、error = 送れなかったわけ（さいしょの 1 つ）
export interface PushResult {
  sent: number;
  gone: string[];
  error?: string;
}
export interface CoreDeps {
  store: CloudStore;
  pay?: PayDeps; // 支払い（無ければ、売らない・ようこそ 0）
  files: CloudFiles;
  ai: AiClients;
  content: PublicContent;
  adminCodes: string[]; // 管理者の利用者コード
  limits: { perDay: number; perUserDay?: number; maxAttempts: number }; // 1 日の画像の上限（サーバー全体・利用者ごと）、1 品目あたりの生成回数
  now: () => number;
  newId: () => string;
  newWord: () => string; // 引き継ぎの合い言葉（使い捨て。本物は 32 バイトの乱数）
  // 仕事を、列に入れる（列が、生成を進める関数を呼ぶ）。delaySeconds: 何秒あとに呼ばれるか（既定 0）
  enqueue: (uid: string, jobId: string, delaySeconds?: number) => Promise<void>;
  maxTries?: number; // 1 つの品目に取りかかれる回数（既定 3。超えたら、打ち切って払い戻す）
  heartbeatMs?: number; // 作っている間、この間隔で「動いている」の合図を書く（既定 30 秒）
  runBudgetMs?: number; // 1 回の呼び出しで、新しい品目に取りかかるのは、始めてからこの時間まで（既定 8 分。関数の時間切れの前に、自分でやめる）
  random?: () => number; // テーマの幅のくじ（既定 Math.random。テストで差し替える）
  measureTimeoutMs?: number; // テーマを測るのを待つ上限（既定 8 秒）
  // ぶんせき: uid ごとの、ログインの方法とメールアドレス（本物は Firebase Authentication。無ければ「調べられなかった」）
  accounts?: (uids: string[]) => Promise<Map<string, WireStatsAccount>>;
  // アカウントを消す: ログイン（Firebase Authentication の利用者）を消す。もう無ければ、何もしない
  deleteLogin?: (uid: string) => Promise<void>;
  // 新着の知らせを、その人の宛先へ送る（本物は FCM。無ければ送らない）。返り値 = もう届かない宛先の deviceId。alert = 作者への連絡のわけ（ownerAlert.ts）
  push?: (uid: string, targets: PushTargetDoc[], alert?: OwnerAlert) => Promise<PushResult>;
}

export interface UserView {
  userCode: string;
  tickets: number; // 使える枚数（配った分と、期限内の買った分）
  free: number; // 配った分
  lots: { count: number; left: number; expiresAt: number }[]; // 買った分（期限内で、残りがあるものだけ。期限の早い順）
  admin: boolean;
  albumMax: number; // アルバムの上限（ALBUM_MAX + ふやした分）
  nick?: string; // なまえ（v0.103.0）。ログインした人にだけ付く（空 = まだ決めていない）
}
// background = そのドール用の背景を 1 枚（チケット 1 枚）／ pose = いまの姿を、ポーズの絵に 1 枚（チケット 1 枚）／ group = 自分のポーズの絵 2〜4 枚から、集合写真を 1 枚（チケット 1 枚）
export type Target = { kind: 'category'; categoryId: string } | { kind: 'remake'; itemId: string; comment: string } | { kind: 'set'; categoryIds: string[] } | { kind: 'background'; plaza?: true } | { kind: 'pose'; poseId: PoseId; look?: string } | { kind: 'hunt' } | { kind: 'group'; itemIds: string[]; pose?: string; poseText?: string; theme?: string; themeText?: string; look?: string };
// 自分の背景か（服と同じ置き場に、背景のカテゴリで入っている）
export const isBackground = (item: Pick<ItemDoc, 'item'>): boolean => item.item.category === BACKGROUND_CATEGORY;
// ポーズの絵か
export const isPose = (item: Pick<ItemDoc, 'item'>): boolean => item.item.category === POSE_CATEGORY;
// さがしものの絵か（さがしものゲームの品目。きせかえのアプリには見せない）
export const isHunt = (item: Pick<ItemDoc, 'item'>): boolean => item.item.category === HUNT_CATEGORY;
// さがしものの絵の仕事か
export const isHuntJob = (job: Pick<JobDoc, 'hunt'>): boolean => !!job.hunt;
// さがしものの絵の大きさ（長い辺）と、サムネイル。くじで、直前のこの枚数の絵柄を避ける
const HUNT_SIZE = 1600;
const HUNT_THUMB_SIZE = 256;
const HUNT_RECENT_STYLES = 3;
const HUNT_FULL = `さがしものの えが いっぱいです（${HUNT_MAX} まい）。いらない えを けしてから、もういちど ためしてください`;
// 背景の絵の大きさ（長い辺）と、サムネイル
const BACKGROUND_SIZE = 1024;
const BACKGROUND_THUMB = 192;
const POSE_THUMB = 256;
// 集合写真か（ポーズの絵のうち、絵の名前が集合写真の印のもの）
export const isGroup = (item: Pick<ItemDoc, 'item'>): boolean => isPose(item) && (item.item.image.file === GROUP_FILE || item.item.image.file === COLLAB_FILE);
// コラボの写真か（v0.80.0。集合写真のうち、べつの利用者と作ったもの。絵の名前で見分ける）
export const isCollab = (item: Pick<ItemDoc, 'item'>): boolean => isPose(item) && item.item.image.file === COLLAB_FILE;

export const THEME_MAX = 60;
export const SET_MIN = 2;
export const SET_MAX = 6;
const NAME_MAX = 20;
// 作成中のまま、これだけ進んでいない仕事は「止まっている」とみなして、呼び直しで続きを進める
export const STALE_MS = 150_000;
export const MAX_TRIES = 3;
// ほかの呼び出しが進めている最中に呼ばれたとき、これだけあとに、もう一度呼ばれるようにする
export const BUSY_RETRY_SECONDS = 60;
const GAVE_UP = '作れませんでした（何度か試しましたが、途中で止まりました）。チケットは戻しました';
// 列に入れられなかった、と分かっている仕事を、入れ直す間隔
export const REQUEUE_MS = 30_000;
// 列に入れてあるはずの仕事（列がこみあっていて、まだ呼ばれていないだけかもしれない）を、念のため入れ直すまでの時間。
// 短くすると、こみあっているときに、同じ仕事が列に積み上がって、かえって遅くなる
export const QUEUE_WAIT_MS = 300_000;
// 作ってから、これだけたっても終わらない仕事は、残りを打ち切って払い戻す
export const EXPIRE_MS = 24 * 3_600_000;
const EXPIRED = '時間内に作れませんでした。チケットは戻しました';
// 既定の色（色スライダーの角度）の範囲
export const HUE_MIN = -180;
export const HUE_MAX = 180;
const ORDER_MAX = 500;
const SWEEP_MAX = 200;
// アカウントが signIn したとき、残りを移す元の数（新しい順）
const DRAIN_ADOPTED = 5;

// 利用者コード: まぎらわしい文字（I・O・0・1）を除いた 8 文字
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 8 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
// 置き場のパスには、記号を使わない
export const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');
const jobPrefix = (uid: string, jobId: string, index: number) => `users/${uid}/jobs/${safe(jobId)}/${index}-`;
// 顔を似せる写真（仕事が終わったら消す）
const photoPath = (uid: string, jobId: string) => `users/${uid}/jobs/${safe(jobId)}/photo.png`;
// 写真の大きさの上限（受け取る大きさ・AI に渡す長い辺）
export const PHOTO_MAX_BYTES = 4_000_000;
const PHOTO_SIDE = 768;
// 写真を、向きを直し、小さくし、撮影の情報（位置など）を落とした PNG にする。画像でなければ CloudError
export async function normalizePhoto(data: Buffer, side: number = PHOTO_SIDE): Promise<Buffer> {
  if (data.length === 0 || data.length > PHOTO_MAX_BYTES) throw new CloudError('refused', '写真が大きすぎます。撮り直してください');
  try {
    return await sharp(data, { limitInputPixels: 50_000_000 }).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).png().toBuffer();
  } catch {
    throw new CloudError('refused', '写真を読み取れませんでした。撮り直してください');
  }
}
export const PHOTO_THEME = '写真の顔';
export const itemPrefix = (uid: string, itemId: string) => `users/${uid}/items/${safe(itemId)}/`;
const plainName = (value: string, fallback: string) => value.replace(/[\\/]/g, '').trim().slice(0, NAME_MAX).trim() || fallback.slice(0, NAME_MAX);
const undecided = (c: CandidateDoc) => c.status === 'waiting' || c.status === 'working' || c.status === 'done';

export async function signIn(deps: CoreDeps, uid: string): Promise<UserView> {
  const user = await deps.store.createUser(uid, makeCode, deps.now());
  // 財布は、利用者の文書から読む（チケットの数が壊れていれば 0 枚、期限切れは数えない）
  const now = deps.now();
  const wallet = readWallet(user, now);
  const lots = wallet.lots
    .filter((l) => l.expiresAt > now && l.left > 0)
    .sort((a, b) => a.expiresAt - b.expiresAt)
    .map((l) => ({ count: l.count, left: l.left, expiresAt: l.expiresAt }));
  return { userCode: user.userCode, tickets: usableCount(wallet, now), free: wallet.free, lots, admin: deps.adminCodes.includes(user.userCode), albumMax: albumMaxOf(user.albumExtra), ...(user.named ? { nick: user.nick ?? '' } : {}) };
}

async function dollOf(deps: CoreDeps, dollId: string): Promise<ManifestDoll> {
  const doll = (await deps.content.manifest()).dolls.find((d) => d.id === dollId);
  if (!doll) throw new CloudError('refused', 'このドールは、いまは使えません');
  return doll;
}

// 最近の服の説明を、いくつまで添えるか
const RECENT_MAX = 5;

// テーマを比べるための形（前後の空白・全角半角・大文字小文字・空白の数のちがいは、同じテーマと見る）
const sameTheme = (a: unknown, b: string): boolean => {
  const plain = (v: string) => v.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  return typeof a === 'string' && plain(a) === plain(b);
};

/**
 * その人が、同じテーマで最近作った服の説明（新しい順の jobs から、5 件まで）。企画に「これらとは違うものに」と添える。
 *  - 1 点: 同じドールの、同じカテゴリの品目（前のセットの中の品目も数える）
 *  - セット: 同じドールの、前のセットごとに「名前: 1 点めの説明」
 * 作っている途中・順番待ちの品目も入れる（同じテーマを続けて頼んだ子に、同じ服を 2 着作らないため）。できなかった品目は入れない。
 * ちがうテーマの服は、入れない（v0.96.8）: 企画の AI に渡る「前に作った物」は、ここだけ。
 * 前は、どのテーマの服も入れていたので、いまのテーマに関係のない、前のテーマの言葉が、頼みの文に入っていた
 * （作者: 「入れてないワード（たまに前に作ったワード）が明らかに紛れ込んでいる」）。
 */
export function recentDescriptions(jobs: JobDoc[], dollId: string, target: Target, theme: string): string[] {
  const usable = (c: CandidateDoc) => c.status !== 'failed' && typeof c.description === 'string' && c.description.trim() !== '';
  const found: string[] = [];
  for (const job of jobs) {
    if (found.length >= RECENT_MAX) break;
    if (job.dollId !== dollId || !Array.isArray(job.candidates) || !sameTheme(job.theme, theme)) continue;
    if (target.kind === 'set') {
      const first = job.set ? job.candidates.find(usable) : undefined;
      if (job.set && first) found.push(`${job.set.name}: ${first.description.trim()}`);
    } else if (target.kind === 'category') {
      for (const c of job.candidates) if (c.categoryId === target.categoryId && usable(c)) found.push(c.description.trim());
    }
  }
  return found.slice(0, RECENT_MAX);
}

/**
 * テーマの細かさに合わせて、企画に足す行を決める（themeWidth.ts）。
 * 細かいテーマは、そのとおりに。大きなテーマは、くじのヒントと「同じテーマで最近作った服とは違うものに」で、毎回ちがうデザインに。
 * 測れなかったら、何も足さない（いままでどおりに企画する）。ここでは、決して失敗しない。
 */
async function planWidth(deps: CoreDeps, text: TextAi, uid: string, doll: ManifestDoll, theme: string, target: Target, wanted: string[], colourFixed = false): Promise<{ extra: string[]; width: NonNullable<JobDoc['width']> }> {
  const labels = wanted.map((id) => doll.categories.find((c) => c.id === id)?.label ?? id);
  const random = deps.random ?? Math.random;
  // 必ず引く軸（ソックスの丈）。セットでは、その品目の分として引く。fixed = テーマが言っている軸
  const always = (fixed: string[]) =>
    target.kind === 'set' ? labels.flatMap((label) => drawAlways(axesFor(widthKind(label), doll.name), fixed, random, label)) : drawAlways(axesFor(widthKind(labels[0]), doll.name), fixed, random);
  // 測れなかったとき: ふつうのくじも最近の服も添えない。必ず引く軸だけは引く（テーマが言っていれば、テーマが勝つ、と書き添える）
  const fallback = () => {
    const hints = always([]);
    return { extra: [...(hints.length ? widthLines('normal', hints, []) : []), ...dollLines(doll.name)], width: { level: 'none' as const, hints: hints.map((h) => h.ja) } };
  };
  try {
    const axes = axesFor(target.kind === 'set' ? 'set' : widthKind(labels[0]), doll.name);
    const measure = await measureTheme(text, { theme, categoryLabels: labels, axes }, deps.measureTimeoutMs ?? MEASURE_TIMEOUT_MS);
    if (!measure) return fallback();
    const level = levelOf(measure.fixed, measure.topics);
    // セットの表には、必ず引く軸は無い（品目ごとなので）。品目の分を、あとから足す
    // メインカラーを選んでいたら、色のくじは引かない
    const hints = [...drawHints(level, colourFixed ? [...measure.fixed, 'colour'] : measure.fixed, axes, random), ...(target.kind === 'set' ? always(measure.fixed) : [])];
    // 最近の服を読めなくても、作れる
    const recent = level === 'tight' ? [] : recentDescriptions(await deps.store.listJobs(uid).catch(() => []), doll.id, target, theme);
    return { extra: [...widthLines(level, hints, recent), ...dollLines(doll.name)], width: { level, hints: hints.map((h) => h.ja) } };
  } catch {
    return fallback();
  }
}

/**
 * 生成を始める: 入力を確かめ、チケットを引いて、順番待ちの仕事を作る。企画と絵は、まだ作らない（runJob）。
 */
type StartInput = { dollId: string; theme: string; styleId: string; target: Target; photo?: Buffer | null; picture?: Buffer | null; poseText?: string; color?: string; lang?: 'en' };
export async function startJob(deps: CoreDeps, uid: string, input: StartInput): Promise<{ jobId: string; cost: number }> {
  try {
    return await startJobChecked(deps, uid, input);
  } catch (error) {
    // 断った頼みも、できなかった記録に残す（v0.82.0。調べもの用。書けなくても、同じ理由で断る）
    await deps.store.addFailure(startFailure(deps, uid, input, error)).catch(() => undefined);
    throw error;
  }
}
const START_NAMES: Record<string, string> = { group: GROUP_NAME, pose: 'しゃしん', hunt: 'さがしもの', remake: 'リメイク', set: 'セット', background: 'はいけい' };
// 断った頼みの記録（stage = start）。頼みの中身は、確かめる前のものなので、文字のものだけを、短くして控える
function startFailure(deps: CoreDeps, uid: string, input: StartInput, error: unknown): FailureDoc {
  const short = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
  const target = (typeof input.target === 'object' && input.target !== null ? input.target : {}) as Record<string, unknown>;
  const kind = short(target.kind, 20);
  const statsKind: StatsKind = kind === 'group' || kind === 'pose' || kind === 'hunt' || kind === 'set' || kind === 'background' ? kind : input.photo ? 'face' : 'clothes';
  const look = short(target.look, 40);
  const poseText = short(kind === 'pose' ? input.poseText : target.poseText, POSE_TEXT_MAX);
  return {
    id: `start-${deps.newId()}`,
    at: deps.now(),
    uid,
    jobId: '',
    kind: statsKind,
    stage: 'start',
    name: START_NAMES[kind] ?? short(target.categoryId, 100),
    categoryId: short(target.categoryId, 100),
    theme: short(input.theme, THEME_MAX),
    styleId: short(input.styleId, 40),
    ...(kind === 'pose' ? { pose: { id: short(target.poseId, 40), ...(poseText ? { text: poseText } : {}), ...(look ? { look } : {}) } } : {}),
    ...(kind === 'group'
      ? { group: { count: Array.isArray(target.itemIds) ? target.itemIds.length : 0, ...(short(target.pose, 40) ? { pose: { id: short(target.pose, 40), ...(poseText ? { text: poseText } : {}) } } : {}), ...(look ? { look } : {}) } }
      : {}),
    error: `[${error instanceof CloudError ? error.code : 'error'}] ${failureError(error)}`,
    calls: [],
  };
}
async function startJobChecked(deps: CoreDeps, uid: string, input: StartInput): Promise<{ jobId: string; cost: number }> {
  const user = await signIn(deps, uid);
  if (input.target?.kind === 'hunt') return startHuntJob(deps, uid, user, input);
  if (input.target?.kind === 'remake') return startRemakeJob(deps, uid, user, input.target);
  if (input.target?.kind === 'group') return startGroupJob(deps, uid, user, input as typeof input & { target: Extract<Target, { kind: 'group' }> });
  if (input.target?.kind === 'pose') return startPoseJob(deps, uid, user, input as typeof input & { target: { kind: 'pose'; poseId: PoseId; look?: string } });
  // ポーズの絵は、ポーズの頼みでしか使わない
  if (input.picture) throw new CloudError('refused', '呼び出しの形が正しくありません');
  const typed = typeof input.theme === 'string' ? input.theme.trim() : '';
  // 写真から顔を作るときは、テーマは無くてもよい
  const theme = typed || (input.photo ? PHOTO_THEME : '');
  if (!theme || theme.length > THEME_MAX) throw new CloudError('refused', `テーマは 1〜${THEME_MAX} 文字で入力してください`);
  const doll = await dollOf(deps, input.dollId);
  const target = input.target;
  // 背景は、カテゴリを選ばない（1 枚）
  const background = target?.kind === 'background';
  const wanted = target?.kind === 'set' ? target.categoryIds : target?.kind === 'category' ? [target.categoryId] : [];
  // 背景の印（__background）は、服のカテゴリとしては受け付けない（背景は target.kind === 'background' だけ）
  const usable = (id: unknown) => id !== BACKGROUND_CATEGORY && id !== POSE_CATEGORY && doll.categories.some((c) => c.id === id && !isBackHairCategory(c.label));
  if (!background && (!Array.isArray(wanted) || wanted.length === 0 || !wanted.every(usable) || new Set(wanted).size !== wanted.length)) throw new CloudError('refused', '作るものを選び直してください');
  if (target.kind === 'set' && (wanted.length < SET_MIN || wanted.length > SET_MAX)) throw new CloudError('refused', `セットに入れるものは ${SET_MIN}〜${SET_MAX} 個にしてください`);
  // 写真は、顔のカテゴリ 1 点を作るときだけ
  const faceLabel = target.kind === 'category' ? doll.categories.find((c) => c.id === target.categoryId)?.label : undefined;
  if (input.photo && !(faceLabel && isFaceCategory(faceLabel))) throw new CloudError('refused', '写真は、顔を作るときだけ使えます');
  const photo = input.photo ? await normalizePhoto(input.photo) : null;
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');

  // ひろば用の背景（v0.92.0）は、作った ひろば があるときだけ
  const plaza = target?.kind === 'background' && target.plaza === true;
  if (plaza && !(await deps.store.getUser(uid))?.room) throw new CloudError('refused', 'さきに、ひろばを つくってください');
  const need = background ? 1 : wanted.length;
  if (!user.admin && user.tickets < need) throw new CloudError('no-tickets', `チケットが足りません（のこり ${user.tickets} 枚、必要 ${need} 枚）`);

  // 企画（文章の AI）は、ここでは作らない（待たせないように、チケットを引いたあと、runJob が絵の前に作る）。
  // 品目は、頼まれたカテゴリごとに 1 点。名前は、企画ができるまで、カテゴリの名前
  const style = findStyle(input.styleId);
  // メインカラー: 知らない id は、無し（おまかせ）。写真に似せる顔には、付けない
  const color = photo ? [] : findMainColors(input.color);
  const jobId = deps.newId();
  const cost = need;
  const slots = background ? [{ id: BACKGROUND_CATEGORY, name: 'はいけい' }] : wanted.map((id) => ({ id, name: doll.categories.find((c) => c.id === id)?.label ?? id }));
  // 写真は、企画と、絵を作る呼び出し（runJob）で使うので、置き場に入れておく（仕事が終わったら消す）
  if (photo) await deps.files.put(photoPath(uid, jobId), photo, 'image/png');
  const now = deps.now();
  const job: JobDoc = {
    id: jobId,
    dollId: doll.id,
    theme,
    styleId: style.id,
    ...(target.kind === 'set' ? { set: { id: `my:set-${jobId}`, name: fallbackSetName(theme) } } : {}),
    done: false,
    tickets: cost,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    ...(user.admin ? { free: true } : {}),
    ...(photo ? { photo: photoPath(uid, jobId) } : {}),
    planning: true,
    ...(plaza ? { plaza: true as const } : {}),
    ...(color.length ? { color: joinMainColors(color.map((c) => c.id)) } : {}),
    ...(input.lang === 'en' ? { lang: 'en' as const } : {}),
    candidates: slots.map((slot, index): CandidateDoc => ({ index, name: slot.name, categoryId: slot.id, description: '', colors: [], status: 'waiting', notes: [] })),
  };
  await chargeAndQueue(deps, uid, user.admin, job, cost, photo ? photoPath(uid, jobId) : null);
  return { jobId, cost };
}

// チケットを引いて（管理者は台帳だけ）仕事を作り、列に入れる。作れなかったら、預かった絵（photoFile）を消す
async function chargeAndQueue(deps: CoreDeps, uid: string, admin: boolean, job: JobDoc, cost: number, photoFile: string | null): Promise<void> {
  const { id: jobId, createdAt: now } = job;
  try {
    if (admin) {
      // 管理者は引かない（台帳には残す）
      await deps.store.note(uid, -cost, `admin:job:${jobId}`, now);
      await deps.store.createJob(uid, job);
    } else {
      // チケットを引くことと、仕事を作ることは、1 つの取り引き（片方だけ、が起きない）
      await deps.store.chargeAndCreateJob(uid, job, cost, `job:${jobId}`, now);
    }
  } catch (error) {
    if (photoFile) await deps.files.removeAll(photoFile).catch(() => undefined);
    throw error;
  }
  // 列に入れる。入れられなくても、仕事はできている（進み具合を聞かれたとき・見回りが、入れ直す。入れられなかった印を付けて、早めに）
  await deps.enqueue(uid, jobId).catch(() => deps.store.updateJob(uid, jobId, (current) => (current.queueFailed ? null : { ...current, queueFailed: true })).catch(() => undefined));
}

// リメイク（v0.71.0）の仕事のテーマ（ぶんせきの一覧に出る）
export const REMAKE_THEME = 'リメイク';
// リメイクできる服か（自分の服で、背景・写真・さがしものでなく、ドールとカテゴリが、いまも使える）。できなければ、理由つきで断る
async function remakable(deps: CoreDeps, uid: string, itemId: string): Promise<{ item: ItemDoc; doll: ManifestDoll }> {
  const item = typeof itemId === 'string' ? await deps.store.getItem(uid, itemId) : null;
  if (!item) throw new CloudError('refused', 'この服は見つかりません');
  if (isBackground(item) || isPose(item) || isHunt(item)) throw new CloudError('refused', 'この絵は、リメイクできません');
  const doll = await dollOf(deps, item.dollId);
  const category = doll.categories.find((c) => c.id === item.item.category);
  if (!category || isBackHairCategory(category.label)) throw new CloudError('refused', 'この服は、リメイクできません');
  return { item, doll };
}

// リメイクを始める: 服とコメントを確かめ、チケットを 1 枚引いて、順番待ちの仕事を作る（もとの絵の説明は、runJob が絵の前に作る）
async function startRemakeJob(deps: CoreDeps, uid: string, user: UserView, target: { itemId: string; comment: string }): Promise<{ jobId: string; cost: number }> {
  const comment = typeof target.comment === 'string' ? target.comment.replace(/\s+/g, ' ').trim() : '';
  if (comment.length > MAX_COMMENT) throw new CloudError('refused', `コメントは ${MAX_COMMENT} 文字までで入力してください`);
  const { item, doll } = await remakable(deps, uid, target.itemId);
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');
  if (!user.admin && user.tickets < 1) throw new CloudError('no-tickets', `チケットが足りません（のこり ${user.tickets} 枚、必要 1 枚）`);
  const jobId = deps.newId();
  const now = deps.now();
  const job: JobDoc = {
    id: jobId,
    dollId: doll.id,
    theme: REMAKE_THEME,
    styleId: findStyle('').id,
    done: false,
    tickets: 1,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    ...(user.admin ? { free: true } : {}),
    planning: true,
    remake: { itemId: item.id, comment },
    candidates: [{ index: 0, name: item.item.name, categoryId: item.item.category, description: '', colors: [], status: 'waiting', notes: [] }],
  };
  await chargeAndQueue(deps, uid, user.admin, job, 1, null);
  return { jobId, cost: 1 };
}

// リメイクのもとの絵: 服の絵（髪は、うしろがみを下に重ねる）を、白い地の PNG にする（長い辺 768 まで）。服か絵が無ければ null
const REMAKE_SIDE = 768;
export async function remakePicture(deps: CoreDeps, uid: string, itemId: string): Promise<Buffer | null> {
  const item = await deps.store.getItem(uid, itemId);
  if (!item) return null;
  const load = async (image: ManifestItem['image'] | undefined) => {
    const path = image ? item.paths[image.file] : undefined;
    const data = path ? await deps.files.get(path) : null;
    return image && data ? { image, data } : null;
  };
  const front = await load(item.item.image);
  if (!front) return null;
  const layers = [await load(item.item.back), front].filter((l): l is NonNullable<typeof l> => l !== null);
  // 重ねた全体の箱（元キャンバスの上）
  const x0 = Math.min(...layers.map((l) => l.image.box.x));
  const y0 = Math.min(...layers.map((l) => l.image.box.y));
  const x1 = Math.max(...layers.map((l) => l.image.box.x + l.image.box.w));
  const y1 = Math.max(...layers.map((l) => l.image.box.y + l.image.box.h));
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.06);
  const width = Math.max(1, Math.round(x1 - x0) + pad * 2);
  const height = Math.max(1, Math.round(y1 - y0) + pad * 2);
  const parts = await Promise.all(
    layers.map(async (l) => ({
      input: await sharp(l.data).resize(Math.max(1, Math.round(l.image.box.w)), Math.max(1, Math.round(l.image.box.h)), { fit: 'fill' }).png().toBuffer(),
      left: Math.round(l.image.box.x - x0) + pad,
      top: Math.round(l.image.box.y - y0) + pad,
    })),
  );
  const flat = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).composite(parts).png().toBuffer();
  return sharp(flat).resize(REMAKE_SIDE, REMAKE_SIDE, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

// ポーズを始める: 絵とポーズを確かめ、チケットを 1 枚引いて、順番待ちの仕事を作る（企画の AI は呼ばない）。どこで断っても、引かない・預からない
async function startPoseJob(
  deps: CoreDeps,
  uid: string,
  user: UserView,
  input: { dollId: string; target: { kind: 'pose'; poseId: PoseId; look?: string }; photo?: Buffer | null; picture?: Buffer | null; poseText?: string },
): Promise<{ jobId: string; cost: number }> {
  const poseId = input.target.poseId;
  if (!isPoseId(poseId)) throw new CloudError('refused', '作るものを選び直してください');
  const custom = poseId === 'custom';
  const text = cleanPoseText(input.poseText);
  if (custom && (text.length < 1 || text.length > POSE_TEXT_MAX)) throw new CloudError('refused', `ポーズは 1〜${POSE_TEXT_MAX} 文字で入力してください`);
  if (!custom && input.poseText !== undefined && input.poseText !== '') throw new CloudError('refused', '呼び出しの形が正しくありません');
  if (input.photo) throw new CloudError('refused', '写真は、顔を作るときだけ使えます');
  if (!input.picture) throw new CloudError('refused', '絵を読み取れませんでした。もう一度ためしてください');
  const doll = await dollOf(deps, input.dollId);
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');
  await albumRoom(deps, uid);
  const need = 1;
  if (!user.admin && user.tickets < need) throw new CloudError('no-tickets', `チケットが足りません（のこり ${user.tickets} 枚、必要 ${need} 枚）`);
  const picture = await normalizePhoto(input.picture, POSE_PICTURE_SIDE).catch(() => {
    throw new CloudError('refused', '絵を読み取れませんでした。もう一度ためしてください');
  });
  // おまかせは、この人の最近のものと重ならない番号（仕事を読めなくても頼める）
  const variant = poseId === 'random' ? pickVariant(recentVariants(await deps.store.listJobs(uid).catch(() => [])), deps.random ?? Math.random) : 0;
  const jobId = deps.newId();
  const photoFile = photoPath(uid, jobId);
  await deps.files.put(photoFile, picture, 'image/png');
  const now = deps.now();
  const job: JobDoc = {
    id: jobId,
    dollId: doll.id,
    theme: '',
    styleId: '',
    done: false,
    tickets: need,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    ...(user.admin ? { free: true } : {}),
    photo: photoFile,
    pose: { id: poseId, variant, ...(custom ? { text } : {}), ...lookOf(input.target.look) },
    candidates: [{ index: 0, name: POSE_NAMES[poseId], categoryId: POSE_CATEGORY, description: '', colors: [], status: 'waiting', notes: [] }],
  };
  await chargeAndQueue(deps, uid, user.admin, job, need, photoFile);
  return { jobId, cost: need };
}

// さがしものの絵を始める: 上限とチケットを確かめ、くじを引き、チケットを 1 枚引いて、順番待ちの仕事を作る（AI は、まだ呼ばない）。ドールは使わない
async function startHuntJob(deps: CoreDeps, uid: string, user: UserView, input: { theme: string; photo?: Buffer | null; picture?: Buffer | null; poseText?: string }): Promise<{ jobId: string; cost: number }> {
  if (input.photo || input.picture || input.poseText !== undefined) throw new CloudError('refused', '呼び出しの形が正しくありません');
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');
  const jobs = await deps.store.listJobs(uid).catch(() => [] as JobDoc[]);
  const made = (await deps.store.listItems(uid)).filter(isHunt).length;
  const coming = jobs.filter((job) => !job.done && isHuntJob(job)).reduce((n, job) => n + job.candidates.filter(undecided).length, 0);
  if (made + coming >= HUNT_MAX) throw new CloudError('refused', HUNT_FULL);
  const need = 1;
  if (!user.admin && user.tickets < need) throw new CloudError('no-tickets', `チケットが足りません（のこり ${user.tickets} 枚、必要 ${need} 枚）`);
  const random = deps.random ?? Math.random;
  // 空なら、おまかせ
  const theme = cleanTheme(input.theme) || pickHuntTheme(random);
  // 絵柄は、この人の直前の絵と重ならないように（新しい順）
  const recent = jobs
    .filter(isHuntJob)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, HUNT_RECENT_STYLES)
    .map((job) => job.hunt!.lots.style);
  const lots = drawHuntLots(random, recent);
  const jobId = deps.newId();
  const now = deps.now();
  const job: JobDoc = {
    id: jobId,
    dollId: '',
    theme,
    styleId: '',
    done: false,
    tickets: need,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    ...(user.admin ? { free: true } : {}),
    hunt: { theme, lots },
    candidates: [{ index: 0, name: HUNT_NAME, categoryId: HUNT_CATEGORY, description: '', colors: [], status: 'waiting', notes: [] }],
  };
  await chargeAndQueue(deps, uid, user.admin, job, need, null);
  return { jobId, cost: need };
}

// アルバムの枚数: できた絵（そのまま・ポーズ・集合写真）と、作っている途中のもの。仕事を読めなくても、できた絵だけで数える
async function albumCount(deps: CoreDeps, uid: string): Promise<number> {
  const made = (await deps.store.listItems(uid)).filter(isPose).length;
  const jobs = await deps.store.listJobs(uid).catch(() => [] as JobDoc[]);
  const coming = jobs.filter((job) => !job.done).reduce((n, job) => n + job.candidates.filter((c) => c.categoryId === POSE_CATEGORY && undecided(c)).length, 0);
  return made + coming;
}
// アルバムがいっぱいなら、断る（チケットを引く前・絵を預かる前に呼ぶ）
async function albumRoom(deps: CoreDeps, uid: string): Promise<void> {
  const max = albumMaxOf((await deps.store.getUser(uid))?.albumExtra);
  if ((await albumCount(deps, uid)) >= max) throw new CloudError('refused', albumFull(max));
}

/**
 * アルバムの枚数をふやす（v0.69.0）: チケット 1 枚で、上限が ALBUM_STEP 枚ふえる（ずっと残る）。管理者は引かない（台帳には残す）。
 * have = アプリが見ている「ふやした回数」。もう進んでいれば（返事が届かず、もう一度呼ばれた）、引かずに、いまの様子を返す。
 */
export async function albumMore(deps: CoreDeps, uid: string, have: number): Promise<UserView> {
  const user = await signIn(deps, uid);
  const now = deps.now();
  const extra = await deps.store.chargeAlbum(uid, have, user.admin ? 0 : 1, `album:${have + 1}`, now);
  if (user.admin && extra === have + 1) await deps.store.note(uid, -1, `admin:album:${extra}`, now);
  return signIn(deps, uid);
}

/**
 * 「そのまま」の写真を、アルバムに入れる（v0.56.0）: 着せ替えの絵を、AI を使わずに、そのままポーズの絵として保存する。チケットは引かない。
 * 絵の守りは、ポーズの頼みと同じ（大きさの上限・向き・白の上に重ねる・長い辺 1024）。アルバムの上限（ALBUM_MAX）まで。
 */
export async function savePhoto(deps: CoreDeps, uid: string, input: { dollId: string; picture?: Buffer | null }): Promise<ItemDoc> {
  await signIn(deps, uid);
  if (!input.picture) throw new CloudError('refused', '絵を読み取れませんでした。もう一度ためしてください');
  const doll = await dollOf(deps, input.dollId);
  await albumRoom(deps, uid);
  const picture = await normalizePhoto(input.picture, POSE_PICTURE_SIDE).catch(() => {
    throw new CloudError('refused', '絵を読み取れませんでした。もう一度ためしてください');
  });
  const itemId = `my:photo-${deps.newId()}`;
  try {
    return await savePose(deps, uid, doll, itemId, { name: ASIS_NAME, png: picture });
  } catch (error) {
    // 書きかけを残さない
    await deleteItem(deps, uid, itemId, true).catch(() => undefined);
    throw error;
  }
}

// 集合写真のポーズ・テーマ（v0.58.0）を確かめる。無ければ（古いアプリ）、いままでの集合写真（pose・theme を付けない）。
// friends・first は、いままでと同じ絵なので、付けない。おまかせは、ここでくじを引いて（recent = 最近のおまかせの番号。新しい順。避ける）、番号で覚える
// 写真の画風（v0.64.0）: 知らない id・そのまま・無しは、付けない（いままでの写真）
const lookOf = (value: unknown): { look?: Exclude<PhotoLookId, 'same'> } => {
  const look = cleanLook(value);
  return restyled(look) ? { look } : {};
};
export function groupStyle(target: { pose?: string; poseText?: string; theme?: string; themeText?: string; look?: string }, random: () => number, recent: number[] = []): Pick<NonNullable<JobDoc['group']>, 'pose' | 'theme' | 'look'> {
  const poseId = target.pose ?? 'friends';
  const themeId = target.theme ?? 'first';
  if (!isGroupPoseId(poseId) || !isGroupThemeId(themeId)) throw new CloudError('refused', '作るものを選び直してください');
  const poseText = cleanPoseText(target.poseText);
  const themeText = cleanPoseText(target.themeText);
  if (poseId === 'custom' && (poseText.length < 1 || poseText.length > POSE_TEXT_MAX)) throw new CloudError('refused', `ポーズは 1〜${POSE_TEXT_MAX} 文字で入力してください`);
  if (poseId !== 'custom' && target.poseText !== undefined && target.poseText !== '') throw new CloudError('refused', '呼び出しの形が正しくありません');
  if (themeId === 'custom' && (themeText.length < 1 || themeText.length > GROUP_THEME_TEXT_MAX)) throw new CloudError('refused', `テーマは 1〜${GROUP_THEME_TEXT_MAX} 文字で入力してください`);
  if (themeId !== 'custom' && target.themeText !== undefined && target.themeText !== '') throw new CloudError('refused', '呼び出しの形が正しくありません');
  const pose = poseId === 'custom' ? { id: 'custom' as const, text: poseText } : poseId === 'random' ? { id: 'random' as const, variant: pickGroupVariant(recent, random) } : poseId === 'friends' ? null : { id: poseId };
  const theme = themeId === 'custom' ? { id: 'custom' as const, text: themeText } : themeId === 'first' ? null : { id: themeId };
  return { ...(pose ? { pose } : {}), ...(theme ? { theme } : {}), ...lookOf(target.look) };
}
// 覚えたポーズ・テーマを、絵の AI への頼みの文にする
export function groupStyleLines(group: NonNullable<JobDoc['group']>): GroupStyle {
  const { pose, theme, look } = group;
  return {
    ...(look ? { look } : {}),
    ...(pose?.id === 'custom' ? { free: true } : {}),
    ...(pose ? { pose: pose.id === 'custom' ? customGroupPose(pose.text ?? '') : pose.id === 'random' ? groupOmakaseLine(pose.variant ?? 0) : GROUP_POSE_PROMPTS[pose.id] } : {}),
    ...(theme && theme.id !== 'first' ? { scene: theme.id === 'custom' ? customGroupTheme(theme.text ?? '') : GROUP_THEME_PROMPTS[theme.id] } : {}),
  };
}
// 仕事の品目の名前（できた絵の名前）: ポーズを選んだら、その呼び名（おまかせ は「おまかせ」）。じゆうに・なかよく は、いままでどおり
export const groupName = (group: NonNullable<JobDoc['group']>): string => (group.pose && group.pose.id !== 'custom' ? GROUP_POSE_NAMES[group.pose.id] : GROUP_NAME);

// 集合写真を始める: 選ばれた写真（自分のポーズの絵。集合写真は選べない）を確かめ、チケットを 1 枚引いて、順番待ちの仕事を作る。
// 絵は預からない（作るときに、その写真を読む。それまでに消されていたら、できなかった = 払い戻し）。どこで断っても、引かない
const GROUP_PICK_AGAIN = 'しゃしんを えらびなおしてください';
async function startGroupJob(
  deps: CoreDeps,
  uid: string,
  user: UserView,
  input: { target: Extract<Target, { kind: 'group' }>; photo?: Buffer | null; picture?: Buffer | null; poseText?: string },
): Promise<{ jobId: string; cost: number }> {
  const ids = input.target.itemIds;
  if (input.photo || input.picture || (input.poseText !== undefined && input.poseText !== '')) throw new CloudError('refused', '呼び出しの形が正しくありません');
  // おまかせは、この人の最近の集合写真のおまかせと重ならない番号（仕事を読めなくても頼める）
  const recent = input.target.pose === 'random' ? recentGroupVariants(await deps.store.listJobs(uid).catch(() => [])) : [];
  const style = groupStyle(input.target, deps.random ?? Math.random, recent);
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) throw new CloudError('refused', GROUP_PICK_AGAIN);
  if (ids.length < GROUP_MIN || ids.length > GROUP_MAX) throw new CloudError('refused', `しゃしんは ${GROUP_MIN}〜${GROUP_MAX} まい えらんでください`);
  const items: ItemDoc[] = [];
  for (const id of ids) {
    const item = await deps.store.getItem(uid, id);
    if (!item || !isPose(item) || isGroup(item)) throw new CloudError('refused', GROUP_PICK_AGAIN);
    items.push(item);
  }
  const doll = await dollOf(deps, items[0].dollId);
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');
  await albumRoom(deps, uid);
  const need = 1;
  if (!user.admin && user.tickets < need) throw new CloudError('no-tickets', `チケットが足りません（のこり ${user.tickets} 枚、必要 ${need} 枚）`);
  const jobId = deps.newId();
  const job = groupJob(jobId, doll.id, deps.now(), user.admin, { itemIds: [...ids], ...style });
  await chargeAndQueue(deps, uid, user.admin, job, need, null);
  return { jobId, cost: need };
}
// 集合写真の仕事（順番待ち。チケット 1 枚）
function groupJob(jobId: string, dollId: string, now: number, admin: boolean, group: NonNullable<JobDoc['group']>): JobDoc {
  return {
    id: jobId,
    dollId,
    theme: '',
    styleId: '',
    done: false,
    tickets: 1,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    ...(admin ? { free: true } : {}),
    group,
    candidates: [{ index: 0, name: groupName(group), categoryId: POSE_CATEGORY, description: '', colors: [], status: 'waiting', notes: [] }],
  };
}

// 集合写真のもとの絵: 選ばれた写真を読んで、AI に渡す形（白の上に重ねた、長い辺 1024 以下の PNG）にする。1 枚でも無ければ、作れない
// コラボ（v0.80.0）は、さそった人（uid）の写真のあとに、さそわれた人（group.collab.uid）の写真を足す（背景は 1 枚め = さそった人の 1 枚め）
async function groupPictures(deps: CoreDeps, uid: string, group: NonNullable<JobDoc['group']>): Promise<Buffer[]> {
  const pictures: Buffer[] = [];
  for (const [owner, itemIds] of [[uid, group.itemIds], ...(group.collab ? [[group.collab.uid, group.collab.itemIds]] : [])] as [string, string[]][]) {
    // 頼んだあとに、アカウントへ移した（匿名だった）利用者の写真は、移った先にある
    const movedTo = (await deps.store.getUser(owner).catch(() => null))?.movedTo;
    for (const id of itemIds) {
      const item = (await deps.store.getItem(owner, id)) ?? (movedTo ? await deps.store.getItem(movedTo, id) : null);
      const path = item && isPose(item) && !isGroup(item) ? item.paths[item.item.image.file] : undefined;
      const data = path ? await deps.files.get(path) : null;
      if (!data) throw new Error('えらんだ しゃしんが 見つかりません');
      pictures.push(await sharp(data).flatten({ background: '#ffffff' }).resize(POSE_PICTURE_SIDE, POSE_PICTURE_SIDE, { fit: 'inside', withoutEnlargement: true }).png().toBuffer());
    }
  }
  return pictures;
}

// 企画ができるまでの、セットの名前（企画の AI が名前を返さなかったときと同じ形）
const fallbackSetName = (theme: string) => `${theme.replace(/[\\/]/g, '').trim().slice(0, 16).trim()}のセット`;

/**
 * 企画（文章の AI）を作る: チケットを引いたあと、runJob が、絵の前に呼ぶ。作れなかったら、投げる（runJob が、全部を払い戻す）。
 * 返り値の items に無いカテゴリは、作れなかった品目（セットで、AI が返さなかったもの）。
 */
async function makePlan(deps: CoreDeps, uid: string, job: JobDoc, doll: ManifestDoll, photo: Buffer | null, text: TextAi): Promise<{ items: PlannedItem[]; setName: string | null; width: JobDoc['width'] | null }> {
  if (job.remake) {
    // リメイク: 企画は、もとの絵を見て書いた説明 + コメント。もとの服が消えていたら、作れない
    const picture = await remakePicture(deps, uid, job.remake.itemId);
    if (!picture) throw new CloudError('refused', 'もとの服が見つかりません');
    const c = job.candidates[0];
    const label = doll.categories.find((x) => x.id === c.categoryId)?.label ?? c.categoryId;
    const seen = await describeItem(text, { picture, label, name: c.name });
    return { items: [{ category: c.categoryId, name: c.name, description: withComment(seen.description, job.remake.comment), colors: seen.colors }], setName: null, width: null };
  }
  const wanted = job.candidates.map((c) => c.categoryId);
  const background = wanted.includes(BACKGROUND_CATEGORY);
  const target: Target = background ? { kind: 'background' } : job.set ? { kind: 'set', categoryIds: wanted } : { kind: 'category', categoryId: wanted[0] };
  const theme = job.theme;
  // テーマの細かさに合わせた幅（写真に似せる顔・背景には、足さない）
  // メインカラー（選んでいれば）の行を、幅の行の前に足す。写真に似せる顔には、足さない
  const colours = photo ? [] : findMainColors(job.color);
  const wide = photo || background ? null : await planWidth(deps, text, uid, doll, theme, target, wanted, colours.length > 0);
  const lines = [...mainColorsLines(colours), ...(wide?.extra ?? [])];
  const extra = { ...(lines.length ? { extra: lines } : {}), ...(job.lang === 'en' ? { english: true } : {}) };
  const style = findStyle(job.styleId);
  if (target.kind === 'background') {
    // そのドールの、いまある自分の背景と、同じ名前にしない（読めなくても、作れる）
    const existing = (await deps.store.listItems(uid).catch(() => [])).filter((i) => isBackground(i) && i.dollId === doll.id).map((i) => i.item.name);
    const planned = await planBackgrounds(text, { theme, count: 1, existing, ...extra, ...(job.plaza ? { plaza: true } : {}) });
    return { items: planned.map((p) => ({ category: BACKGROUND_CATEGORY, name: p.name, description: p.description, colors: [] })), setName: null, width: null };
  }
  if (target.kind === 'set') {
    const planned = await planSet(text, doll, { theme, categories: wanted, style: style.prompt, ...extra });
    return { items: planned.items, setName: planned.name, width: wide?.width ?? null };
  }
  // 写真だけ（テーマを書いていない）なら、写真の顔に似せる
  const items = await planItems(text, doll, { theme: photo && theme === PHOTO_THEME ? 'a face that looks like the person in the photo' : theme, count: 1, categories: wanted, style: style.prompt, ...(photo ? { photo } : {}), ...extra });
  return { items, setName: null, width: wide?.width ?? null };
}

// できた絵を、自分の服として保存する（髪の前後の分け方・くつの中の肌・サムネイルは、PC のスタジオと同じ処理）
async function saveItem(
  deps: CoreDeps,
  uid: string,
  job: JobDoc,
  doll: ManifestDoll,
  itemId: string,
  source: { category: string; name: string; png: Buffer; hide?: Buffer | null; shape?: Buffer | null; front?: Buffer | null; under?: Buffer | null; armsFree?: boolean },
  notes: string[],
): Promise<ItemDoc> {
  const input = await deps.content.assets.itemInput(doll, {
    category: source.category,
    name: plainName(source.name, source.name),
    png: source.png,
    hide: source.hide ?? null,
    shape: source.shape ?? null,
    front: source.front ?? null,
    under: source.under ?? null,
  });
  const writer = new MemoryWriter();
  const encoded = await encodeItemImages(doll, input, writer);
  const item: ManifestItem = {
    id: itemId,
    name: input.name,
    category: input.category,
    image: encoded.image,
    thumb: encoded.thumb,
    ...(encoded.hide ? { hide: encoded.hide } : {}),
    ...(encoded.back ? { back: encoded.back } : {}),
    ...(encoded.backThumb ? { backThumb: encoded.backThumb } : {}),
    ...(encoded.under ? { under: encoded.under } : {}),
    ...(source.armsFree ? { armsFree: true } : {}),
  };
  const paths: Record<string, string> = {};
  for (const [file, data] of writer.files) {
    paths[file] = `${itemPrefix(uid, itemId)}${file.split('/').pop()}`;
    await deps.files.put(paths[file], data, file.endsWith('.webp') ? 'image/webp' : 'image/png');
  }
  const now = deps.now();
  const doc: ItemDoc = { id: itemId, dollId: doll.id, item, paths, ...(job.set ? { set: job.set as SetRef } : {}), createdAt: now, hue: 0, order: now, updatedAt: now, ...(notes.length > 0 ? { notes } : {}) };
  await deps.store.putItem(uid, doc);
  return doc;
}

// できたさがしものの絵を、品目として保存する（置き場は、服と同じ。カテゴリが、さがしものの印。ドールは無い）。
// 絵は、長い辺 1600 までの WebP と、小さいサムネイル。お題（hunt.targets）は、品目に書く
async function saveHunt(deps: CoreDeps, uid: string, itemId: string, source: { name: string; png: Buffer; targets: HuntTarget[] }): Promise<ItemDoc> {
  const base = sharp(source.png).flatten({ background: '#ffffff' });
  const main = await base.clone().resize({ width: HUNT_SIZE, height: HUNT_SIZE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone().resize({ width: HUNT_THUMB_SIZE, height: HUNT_THUMB_SIZE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const { width, height } = main.info;
  const item: ManifestItem = { id: itemId, name: plainName(source.name, HUNT_NAME), category: HUNT_CATEGORY, image: { file: HUNT_FILE, canvasW: width, canvasH: height, box: { x: 0, y: 0, w: width, h: height } }, thumb: HUNT_THUMB };
  const paths: Record<string, string> = { [HUNT_FILE]: `${itemPrefix(uid, itemId)}hunt.webp`, [HUNT_THUMB]: `${itemPrefix(uid, itemId)}hunt-thumb.webp` };
  await deps.files.put(paths[HUNT_FILE], main.data, 'image/webp');
  await deps.files.put(paths[HUNT_THUMB], thumb, 'image/webp');
  const now = deps.now();
  const doc: ItemDoc = { id: itemId, dollId: '', item, paths, createdAt: now, hue: 0, order: now, updatedAt: now, hunt: { targets: source.targets } };
  await deps.store.putItem(uid, doc);
  return doc;
}

// できた背景を、自分の背景（そのドール用）として保存する。置き場・一覧は、服と同じ（カテゴリが、背景の印）。
// 絵は、長い辺 1024 の WebP と、小さいサムネイル
async function saveBackground(deps: CoreDeps, uid: string, doll: ManifestDoll, itemId: string, source: { name: string; png: Buffer; plaza?: boolean }): Promise<ItemDoc> {
  const base = sharp(source.png).flatten({ background: '#ffffff' });
  const main = await base.clone().resize({ width: BACKGROUND_SIZE, height: BACKGROUND_SIZE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone().resize({ width: BACKGROUND_THUMB, height: BACKGROUND_THUMB, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const { width, height } = main.info;
  const name = plainName(source.name, 'はいけい');
  const item: ManifestItem = { id: itemId, name, category: BACKGROUND_CATEGORY, image: { file: 'files/background.webp', canvasW: width, canvasH: height, box: { x: 0, y: 0, w: width, h: height } }, thumb: 'files/background-thumb.webp' };
  // ひろば用に作った絵は、ひろば専用（ゲームの「はいけい」には出さない）
  if (source.plaza) item.plaza = true;
  const paths: Record<string, string> = { [item.image.file]: `${itemPrefix(uid, itemId)}background.webp`, [item.thumb]: `${itemPrefix(uid, itemId)}background-thumb.webp` };
  await deps.files.put(paths[item.image.file], main.data, 'image/webp');
  await deps.files.put(paths[item.thumb], thumb, 'image/webp');
  const now = deps.now();
  const doc: ItemDoc = { id: itemId, dollId: doll.id, item, paths, createdAt: now, hue: 0, order: now, updatedAt: now };
  await deps.store.putItem(uid, doc);
  return doc;
}

// できたポーズの絵を、自分のポーズ（そのドール用）として保存する。背景と同じ形（カテゴリが、ポーズの印）。
// 絵は、長い辺 1024 の WebP と、256 のサムネイル
async function savePose(deps: CoreDeps, uid: string, doll: ManifestDoll, itemId: string, source: { name: string; png: Buffer; group?: boolean; collab?: boolean }): Promise<ItemDoc> {
  // 集合写真は、絵の名前で見分ける（GROUP_FILE）
  const stem = source.collab ? 'collab' : source.group ? 'group' : 'pose';
  const base = sharp(source.png).flatten({ background: '#ffffff' });
  const main = await base.clone().resize({ width: POSE_PICTURE_SIDE, height: POSE_PICTURE_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone().resize({ width: POSE_THUMB, height: POSE_THUMB, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const { width, height } = main.info;
  const item: ManifestItem = { id: itemId, name: plainName(source.name, 'しゃしん'), category: POSE_CATEGORY, image: { file: `files/${stem}.webp`, canvasW: width, canvasH: height, box: { x: 0, y: 0, w: width, h: height } }, thumb: `files/${stem}-thumb.webp` };
  const paths: Record<string, string> = { [item.image.file]: `${itemPrefix(uid, itemId)}${stem}.webp`, [item.thumb]: `${itemPrefix(uid, itemId)}${stem}-thumb.webp` };
  await deps.files.put(paths[item.image.file], main.data, 'image/webp');
  await deps.files.put(paths[item.thumb], thumb, 'image/webp');
  const now = deps.now();
  const doc: ItemDoc = { id: itemId, dollId: doll.id, item, paths, createdAt: now, hue: 0, order: now, updatedAt: now };
  await deps.store.putItem(uid, doc);
  return doc;
}

/**
 * できなかった（failed）のに、まだ戻していない（refunded !== true）品目を、払い戻して印を付ける。
 * 失敗は、必ず「failed・refunded: false と書く → 払い戻す → refunded: true と書く」の順（先に払い戻すと、そのあと止まって作り直しになり、
 * できた服と払い戻しの両方が起きうる）。払い戻しは、品目ごとに 1 回だけ（refundOnce）なので、何度呼んでもよい。
 */
export async function settleRefunds(deps: CoreDeps, uid: string, jobId: string): Promise<void> {
  // コラボの写しの仕事は、チケットを引いていない（戻す分は無い）
  if ((await deps.store.getJob(uid, jobId))?.mirror) return;
  const job = await deps.store.getJob(uid, jobId);
  if (!job) return;
  const owed = job.candidates.filter((c) => c.status === 'failed' && c.refunded !== true);
  if (owed.length === 0) return;
  for (const c of owed) {
    // 管理者が始めた仕事は、もともと引いていない（台帳に残すだけ）
    if (job.free) await deps.store.note(uid, 1, `admin:refund:${jobId}:${c.index}`, deps.now());
    else await deps.store.refundOnce(uid, `${jobId}:${c.index}`, c.index, job.draws, `refund:${jobId}:${c.index}`, deps.now());
  }
  const settled = new Set(owed.map((c) => c.index));
  await deps.store.updateJob(uid, jobId, (current) => {
    let changed = false;
    current.candidates = current.candidates.map((c) => {
      if (!settled.has(c.index) || c.status !== 'failed' || c.refunded === true) return c;
      changed = true;
      return { ...c, refunded: true };
    });
    return changed ? current : null;
  });
}

// 前の版で「できた」のまま残っている候補（「使う」を待っていた）を、置き場の絵から、自分の服にする
async function adoptLegacy(deps: CoreDeps, uid: string, jobId: string): Promise<void> {
  const job = await deps.store.getJob(uid, jobId);
  const waiting = job?.candidates.filter((c) => c.status === 'done') ?? [];
  if (!job || waiting.length === 0) return;
  const doll = await dollOf(deps, job.dollId).catch(() => null);
  for (const c of waiting) {
    const itemId = `my:${jobId}-${c.index}`; // 前の版の「使う」と同じ ID
    const layer = async (kind: LayerKind) => (c.layers?.[kind] ? await deps.files.get(c.layers[kind]!) : null);
    const png = await layer('png');
    // 絵・ドールが無くなっていれば、できなかった扱い（チケットは、前の版で使った扱いのまま）。ほかの失敗は、やり直せるように投げる
    const ok = !!doll && !!png;
    if (doll && png) await saveItem(deps, uid, job, doll, itemId, { category: c.categoryId, name: c.name, png, hide: await layer('hide'), shape: await layer('shape'), front: await layer('front'), under: await layer('under') }, c.notes);
    await deps.store.updateJob(uid, jobId, (current) => {
      const target = current.candidates.find((x) => x.index === c.index);
      if (!target || target.status !== 'done') return null;
      if (ok) {
        target.status = 'kept';
        target.itemId = itemId;
      } else {
        target.status = 'failed';
        target.refunded = true;
        target.notes = [...target.notes, 'この服の絵が見つかりませんでした'];
      }
      current.v = 2;
      return current;
    });
    await deps.files.removeAll(jobPrefix(uid, jobId, c.index)).catch(() => undefined);
  }
}

/**
 * 生成を進める: 企画がまだなら、まず企画を作る（作れなかったら、全部を払い戻す）。順番待ちの品目を 1 点ずつ作り、できたら、その場で自分の服として保存する。時間がかかる（1 点で 30 秒〜1 分）。
 * 同時に 2 回呼ばれても、絵は 1 回しか作らない。途中で止まった仕事は、呼び直すと続きから進む。
 * 返り値: 'done' = 終わった、'busy' = ほかの呼び出しが進めている、'more' = 持ち時間切れで、残りがある
 */
export async function runJob(deps: CoreDeps, uid: string, jobId: string): Promise<'done' | 'busy' | 'more'> {
  const found = await deps.store.getJob(uid, jobId);
  if (!found) throw new CloudError('refused', 'この仕事は見つかりません');
  // コラボの写しの仕事は、ここでは進めない（さそった人の仕事の結末を、syncMirror が写す）
  if (found.mirror) return 'done';
  try {
    return await advanceJob(deps, uid, jobId, found);
  } finally {
    // この呼び出しの間に終わった（さがしもの でない）なら、持ち主へ知らせる（途中で投げても）
    if (!found.done && !found.hunt && (await deps.store.getJob(uid, jobId).catch(() => null))?.done) await pushIfQuiet(deps, uid);
  }
}

async function advanceJob(deps: CoreDeps, uid: string, jobId: string, found: JobDoc): Promise<'done' | 'busy' | 'more'> {
  let first: JobDoc = found; // 企画を作ったら、作ったあとの仕事に入れ替える
  const runner = deps.newId(); // この呼び出しの印
  const started = Date.now();
  const budget = deps.runBudgetMs ?? 480_000;
  const maxTries = deps.maxTries ?? MAX_TRIES;
  const tally = new AiTally();

  // 前の呼び出しが、払い戻しの前に止まっていたら、ここで戻す。前の版の「できた」は、服にする
  await settleRefunds(deps, uid, jobId);
  await adoptLegacy(deps, uid, jobId);

  // 順番待ちの品目を 1 つ選んで「作成中」にする（job を書き換える）。取りかかった回数が上限の品目は、できなかった扱いにして飛ばす
  const pick = (job: JobDoc): CandidateDoc | null => {
    for (const c of job.candidates) {
      if (c.status !== 'waiting') continue;
      if ((c.tries ?? 0) >= maxTries) {
        c.status = 'failed';
        c.notes = [GAVE_UP];
        c.refunded = false;
        job.tickets = Math.max(0, job.tickets - 1);
        continue;
      }
      c.status = 'working';
      c.tries = (c.tries ?? 0) + 1;
      return { ...c };
    }
    return null;
  };
  type Taken = { kind: 'item'; candidate: CandidateDoc } | { kind: 'busy' } | { kind: 'none' };
  // 次の 1 点を受け持つ（割り込まれない）。
  // updateJob の change は呼び直されることがあるので、外の変数は、毎回はじめに元へ戻す
  const take = async (): Promise<Taken> => {
    let taken: Taken = { kind: 'none' };
    await deps.store.updateJob(uid, jobId, (job) => {
      taken = { kind: 'none' };
      if (job.done) return null;
      const now = deps.now();
      // 取り引きのやり直し（確定の返事が届かなかった）: 前の回で、もう受け持っている
      const already = job.runner === runner ? job.candidates.find((c) => c.status === 'working') : undefined;
      if (already) {
        taken = { kind: 'item', candidate: { ...already } };
        return null;
      }
      // ほかの呼び出しが進めている最中なら、手を出さない
      if (job.candidates.some((c) => c.status === 'working') && now - job.heartbeat <= STALE_MS) {
        taken = { kind: 'busy' };
        return null;
      }
      // 止まっていた分は、順番待ちに戻す
      job.candidates = job.candidates.map((c) => (c.status === 'working' ? { ...c, status: 'waiting' as const } : { ...c }));
      const next = pick(job);
      job.v = 2; // ここからは、できた服が自動で自分の服になる仕事
      if (next) {
        taken = { kind: 'item', candidate: next };
        job.runner = runner;
      } else {
        job.done = true;
        delete job.runner;
      }
      job.heartbeat = now;
      return job;
    });
    return taken;
  };
  // いまも、この呼び出しが、その品目を受け持っているか（止まったとみなされて、ほかの呼び出しに追い越されていないか）
  const mine = (job: JobDoc, index: number) => job.runner === runner && job.candidates.some((c) => c.index === index && c.status === 'working');
  // 受け持った 1 点の結果を書いて、続けるなら次の 1 点を受け持つ。追い越されていたら、何も書かない（applied = false）。
  // left: 時間切れで、順番待ちが残った
  const finish = async (index: number, change: Partial<CandidateDoc>, refund: boolean, more: boolean): Promise<{ applied: boolean; next: CandidateDoc | null; left: boolean }> => {
    let applied = false;
    let next: CandidateDoc | null = null;
    let left = false;
    await deps.store.updateJob(uid, jobId, (job) => {
      applied = false;
      next = null;
      left = false;
      if (!mine(job, index)) {
        // 取り引きのやり直し（確定の返事が届かなかった）: 前の回で、もう書いてあるなら、書けたものとして続ける。
        // 服になった品目は、服の ID（受け持ちごとに別）で、自分の結果かどうかが分かる
        const written = job.candidates.find((c) => c.index === index);
        const same = !!written && written.status === change.status && (change.itemId === undefined ? job.runner === runner || job.runner === undefined : written.itemId === change.itemId);
        if (same) {
          applied = true;
          const working = job.runner === runner ? job.candidates.find((c) => c.status === 'working') : undefined;
          next = working ? { ...working } : null;
          left = !job.done && !next && job.runner === undefined && job.candidates.some((c) => c.status === 'waiting');
        }
        return null;
      }
      job.candidates = job.candidates.map((c) => (c.index === index ? { ...c, ...change } : { ...c }));
      if (refund) job.tickets = Math.max(0, job.tickets - 1);
      applied = true;
      if (more) next = pick(job);
      if (next) {
        // 続けて受け持つ（runner はそのまま）
      } else if (job.candidates.some((c) => c.status === 'waiting')) {
        // 時間切れ: 残りは、列に入れ直して進める
        left = true;
        delete job.runner;
      } else {
        job.done = true;
        delete job.runner;
      }
      job.heartbeat = deps.now();
      return job;
    });
    return { applied, next, left };
  };

  // その品目の、前の回（1〜upTo 回目）が残した服を消す。品目が「できた」になっていれば、その服は残す
  const reap = async (index: number, upTo: number) => {
    if (upTo <= 0) return;
    const now = await deps.store.getJob(uid, jobId);
    const kept = now?.candidates.find((c) => c.index === index)?.itemId;
    for (let t = 1; t <= upTo; t++) {
      const id = `my:${jobId}-${index}-${t}`;
      if (id !== kept) await deleteItem(deps, uid, id, true).catch(() => undefined);
    }
  };

  // 仕事が終わっていたら、写真を消す（顔を作るためだけに預かったもの）
  const dropPhoto = async () => {
    if (!first.photo) return;
    const now = await deps.store.getJob(uid, jobId);
    if (now && !now.done) return;
    await deps.files.removeAll(first.photo).catch(() => undefined);
  };

  const got = await take();
  if (got.kind === 'busy') return 'busy';
  let result: 'done' | 'busy' | 'more' = 'done';
  if (got.kind === 'item') {
    let current: CandidateDoc | null = got.candidate;
    const photo = first.photo ? await deps.files.get(first.photo) : null;
    // リメイク: もとの絵（絵の AI に「前の版」として見せる）。読めなければ、見せずに作る（説明文には、もう入っている）
    const base = first.remake ? await remakePicture(deps, uid, first.remake.itemId).catch(() => null) : null;
    // 作っている間は、「動いている」の合図を書き続ける（1 点に長くかかっても、止まったとみなされて二重に作られないように）
    const beat = setInterval(() => {
      void deps.store.updateJob(uid, jobId, (job) => (job.done || job.runner !== runner ? null : { ...job, heartbeat: deps.now() })).catch(() => undefined);
    }, deps.heartbeatMs ?? 30_000);
    try {
      const doll = await dollOf(deps, first.dollId).catch(() => null);
      // AI の使用量を数える（ぶんせき用。文の AI は、点検と、断られた説明文の書き直し）
      // その品目で AI に出した頼みの文と返事を控える（できなかったときだけ、記録に残す。failureLog.ts）
      const log: CallLog = { calls: [] };
      const { text, image } = recordAi(tally.meter(deps.ai, kindOf(first), 'check'), log);
      // できなかった記録を書く（書けなくても、進める）
      const noteFailure = async (stage: FailureDoc['stage'], id: string, c: CandidateDoc, error: string) => {
        const job = first;
        const doc: FailureDoc = {
          id,
          at: deps.now(),
          uid,
          jobId,
          kind: kindOf(job),
          stage,
          name: c.name,
          categoryId: c.categoryId,
          theme: job.theme,
          styleId: job.styleId,
          ...(job.pose ? { pose: { id: job.pose.id, variant: job.pose.variant, ...(job.pose.text ? { text: job.pose.text } : {}), ...(job.pose.look ? { look: job.pose.look } : {}) } } : {}),
          ...(job.group ? { group: { count: job.group.itemIds.length, ...(job.group.pose ? { pose: job.group.pose } : {}), ...(job.group.theme ? { theme: job.group.theme } : {}), ...(job.group.look ? { look: job.group.look } : {}) } } : {}),
          ...(c.description ? { description: c.description } : {}),
          error,
          calls: log.calls,
        };
        await deps.store.addFailure(doc).catch(() => undefined);
        if (log.trouble) await alertOwner(deps, log.trouble);
      };
      // 画像を 1 枚作る前: 利用者ごとの上限（1 人が、みんなの分を使い切らないように。管理者にはかけない）と、サーバー全体の上限。
      // 上限をかけない人の分も、ぶんせきのために数える
      const spend = async () => {
        const day = dayOf(deps.now());
        const perUser = !first.free && deps.limits.perUserDay !== undefined ? deps.limits.perUserDay : Number.POSITIVE_INFINITY;
        await deps.store.spendImage(`${day}:${uid}`, perUser);
        await deps.store.spendImage(day, deps.limits.perDay);
      };
      // 企画がまだなら、ここで作る（チケットは、もう引いてある）。受け持ちの印（runner）を持っている間に作るので、二重には作らない
      if (first.planning) first = (await deps.store.getJob(uid, jobId)) ?? first;
      if (first.planning) {
        const holding: CandidateDoc = current;
        let plan: Awaited<ReturnType<typeof makePlan>> = { items: [], setName: null, width: null };
        let why = '';
        try {
          if (!doll) throw new CloudError('refused', 'このドールは、いまは使えません');
          if (!text) throw new CloudError('unknown', 'サーバーの準備ができていません');
          plan = await makePlan(deps, uid, first, doll, photo, recordAi(tally.meter(deps.ai, kindOf(first), 'plan'), log).text!);
        } catch (error) {
          why = (error as Error).message;
        }
        // 企画を作れなかった・セットで企画に入らなかった品目があれば、頼みの文を記録に残す
        const unplanned = first.candidates.filter((c) => (c.status === 'waiting' || c.status === 'working') && !plan.items.some((i) => i.category === c.categoryId));
        if (unplanned.length > 0) await noteFailure('plan', `${jobId}-plan`, unplanned[0], why ? failureError(why) : `企画に入りませんでした（${unplanned.map((c) => c.categoryId).join('・')}）`);
        // 企画を書く。企画の無い品目（企画を作れなかった・セットで返ってこなかった）は、できなかった扱い（あとで払い戻す）
        const out: { ok: boolean; next: CandidateDoc | null } = { ok: false, next: null };
        const written = await deps.store.updateJob(uid, jobId, (job) => {
          out.ok = false;
          out.next = null;
          if (!job.planning) {
            // 取り引きのやり直し（確定の返事が届かなかった）: 前の回で、もう書いてある
            if (job.runner === runner || (job.done && job.runner === undefined)) {
              out.ok = true;
              const working = job.runner === runner ? job.candidates.find((c) => c.status === 'working') : undefined;
              out.next = working ? { ...working } : null;
            }
            return null;
          }
          // 追い越されていたら、何も書かない
          if (!mine(job, holding.index)) return null;
          const used = new Set<PlannedItem>();
          job.candidates = job.candidates.map((c) => {
            if (c.status !== 'waiting' && c.status !== 'working') return { ...c };
            const item = plan.items.find((i) => i.category === c.categoryId && !used.has(i));
            if (item) {
              used.add(item);
              return { ...c, name: item.name, description: item.description, colors: item.colors };
            }
            job.tickets = Math.max(0, job.tickets - 1);
            return { ...c, status: 'failed' as const, notes: [`作れませんでした（${why ? `企画を作れませんでした: ${why}` : '企画を作れませんでした'}）。チケットは戻しました`], refunded: false };
          });
          if (job.set && plan.setName) job.set = { ...job.set, name: plan.setName };
          if (plan.width) job.width = plan.width;
          delete job.planning;
          out.ok = true;
          const working = job.candidates.find((c) => c.status === 'working');
          // 受け持っていた品目が、できなかった扱いになったら、次の 1 点を受け持つ
          out.next = working ? { ...working } : pick(job);
          if (!out.next) {
            job.done = true;
            delete job.runner;
          }
          job.heartbeat = deps.now();
          return job;
        });
        if (out.ok) {
          first = written;
          current = out.next;
          // できなかった分は、チケットを戻す（failed と書いたあと）
          await settleRefunds(deps, uid, jobId);
        } else {
          result = 'busy';
          current = null;
        }
      }
      while (current) {
        const c: CandidateDoc = current;
        let change: Partial<CandidateDoc>;
        let ok = false;
        let savedId: string | null = null;
        log.calls = [];
        delete log.trouble;
        // 前の回が、服を保存したまま止まっていたら（落ちた・結果を書けなかった）、その服を片付ける
        await reap(c.index, (c.tries ?? 1) - 1);
        try {
          if (!doll && !first.hunt) throw new CloudError('refused', 'このドールは、いまは使えません');
          if (!text || !image) throw new CloudError('unknown', 'サーバーの準備ができていません');
          tally.piece(kindOf(first));
          // できた絵と、その保存のしかた（背景と服で違う。あとの段取り = 追い越しの確かめ・結果を書く・払い戻しは、同じ）
          let made: { notes: string[]; save: (itemId: string) => Promise<unknown> };
          if (first.hunt) {
            // 絵は、PNG にそろえてから、文の AI に見せる（AI が JPEG を返しても、同じ道を通る）
            const png: ImageAi = { generate: async (input) => sharp(await image.generate(input)).png().toBuffer() };
            const hunt = await generateHunt({ text, image: png, budget: { spend } }, first.hunt);
            made = { notes: [], save: (itemId) => saveHunt(deps, uid, itemId, hunt) };
          } else if (!doll) {
            throw new CloudError('refused', 'このドールは、いまは使えません');
          } else if (c.categoryId === POSE_CATEGORY && first.group) {
            const png = await generateGroup({ text, image, budget: { spend } }, { pictures: await groupPictures(deps, uid, first.group), style: groupStyleLines(first.group) });
            const collab = !!first.group.collab;
            made = { notes: [], save: (itemId) => savePose(deps, uid, doll, itemId, { name: c.name, png, group: true, collab }) };
          } else if (c.categoryId === POSE_CATEGORY) {
            if (!photo || !first.pose) throw new Error('もとの絵が見つかりません');
            const png = await generatePose({ text, image, budget: { spend } }, { picture: photo, pose: poseLine(first.pose), ...(first.pose.id === 'custom' ? { free: true } : {}), ...(first.pose.look ? { look: first.pose.look } : {}) });
            made = { notes: [], save: (itemId) => savePose(deps, uid, doll, itemId, { name: c.name, png }) };
          } else if (c.categoryId === BACKGROUND_CATEGORY) {
            const scene: BackgroundCandidate = { item: { name: c.name, description: c.description }, status: 'waiting', attempts: 0, notes: [] };
            await generateBackground({ text, image, budget: { spend }, style: findStyle(first.styleId).prompt, ...(first.plaza ? { plaza: true } : {}) }, scene);
            const png = scene.png;
            if (!png || scene.status === 'failed') throw new Error(scene.notes.join(' ') || '絵を作れませんでした');
            // 背景には、検品の注意は無い（書き直しの知らせは、残さない）
            made = {
              notes: [],
              save: async (itemId) => {
                const saved = await saveBackground(deps, uid, doll, itemId, { name: c.name, png, ...(first.plaza ? { plaza: true } : {}) });
                // ひろば用なら、作った ひろば の背景にする（ひろばが もう無い・置けない ときも、絵は手元に残る。ひろばの「はいけい」の札から選び直せる）
                if (first.plaza) {
                  const room = (await deps.store.getUser(uid).catch(() => null))?.room;
                  if (room) await setRoomBackground(deps, room, png, PLAZA_BG_HORIZON).catch(() => false);
                }
                return saved;
              },
            };
          } else {
            const candidate: Candidate = { item: { category: c.categoryId, name: c.name, description: c.description, colors: c.colors }, status: 'waiting', attempts: 0, warnings: [], notes: [] };
            await generateCandidate(
              {
                text,
                image,
                budget: { spend },
                doll,
                template: await deps.content.assets.workTemplate(doll),
                data: await deps.content.assets.workData(doll),
                // リメイクは、絵柄を文で指定しない（もとの絵の絵柄に合わせる）
                style: first.remake ? '' : findStyle(first.styleId).prompt,
                hi: await deps.content.assets.hiTemplate(doll),
                maxAttempts: deps.limits.maxAttempts,
                freeArms: true,
                ...(photo ? { photo } : {}),
                ...(base ? { base } : {}),
              },
              candidate,
            );
            const png = candidate.png;
            if (!png || candidate.status === 'failed') throw new Error(candidate.notes.join(' ') || '絵を作れませんでした');
            made = { notes: candidate.notes, save: (itemId) => saveItem(deps, uid, first, doll, itemId, { category: c.categoryId, name: c.name, png, hide: candidate.hide, shape: candidate.shape, front: candidate.front, under: candidate.under, armsFree: candidate.armsFree }, candidate.notes) };
          }
          // 追い越されていたら、服にしない（引き継いだ呼び出しが、同じ品目を作っている・作り終えている）
          const now = await deps.store.getJob(uid, jobId);
          if (!now || !mine(now, c.index)) {
            result = 'busy';
            break;
          }
          // 受け持ちごとに別の名前にする（追い越された呼び出しが、引き継いだ呼び出しの服を消さないように）
          const itemId = `my:${jobId}-${c.index}-${c.tries ?? 1}`;
          savedId = itemId;
          await made.save(itemId);
          change = { status: 'kept', notes: made.notes, itemId };
          ok = true;
        } catch (error) {
          // 保存の途中で失敗したら、書きかけを消す
          if (savedId) await deleteItem(deps, uid, savedId, true).catch(() => undefined);
          change = { status: 'failed', notes: [`作れませんでした（${(error as Error).message}）。チケットは戻しました`], refunded: false };
          await noteFailure('make', `${jobId}-${c.index}-${c.tries ?? 1}`, c, failureError(error));
        }
        // 保存した服が、仕事に「できた服」として書かれているか（書かれていなければ、残さない）
        const unclaimed = async (): Promise<boolean> => {
          const now = await deps.store.getJob(uid, jobId);
          return !!now && now.candidates.find((x) => x.index === c.index)?.itemId !== savedId;
        };
        let done: { applied: boolean; next: CandidateDoc | null; left: boolean };
        try {
          done = await finish(c.index, change, !ok, Date.now() - started < budget);
        } catch (error) {
          // 結果を書けなかった: 保存した服は残さない（やり直しで、作り直す）。仕事を読めないときは、消さない（書けているかもしれない）
          if (ok && savedId && (await unclaimed().catch(() => false))) await deleteItem(deps, uid, savedId, true).catch(() => undefined);
          throw error;
        }
        if (!done.applied) {
          // 追い越されていた: 自分が保存した服は消す。払い戻しもしない
          if (ok && savedId && (await unclaimed().catch(() => false))) await deleteItem(deps, uid, savedId, true).catch(() => undefined);
          result = 'busy';
          break;
        }
        // できなかった分は、チケットを戻す（failed と書いたあと）
        if (!ok) await settleRefunds(deps, uid, jobId);
        if (done.left) result = 'more';
        current = done.next;
      }
    } finally {
      clearInterval(beat);
      await tally.flush(deps.store, dayOf(deps.now()));
    }
  }
  // 取りかかった回数の上限で打ち切った品目の分（前の回が残した服があれば、片付ける）
  const after = await deps.store.getJob(uid, jobId);
  for (const c of after?.candidates ?? []) if (c.status === 'failed' && (c.tries ?? 0) > 0 && c.refunded !== true) await reap(c.index, c.tries ?? 0);
  await settleRefunds(deps, uid, jobId);
  await dropPhoto();
  // コラボ: 結末（できた・できなかった）を、さそわれた人の側へ写す。写せなくても、この仕事は失敗にしない（相手の側の手当て・見回りが、また写す）
  if (first.group?.collab) await syncMirror(deps, uid, jobId).catch(() => undefined);
  return result;
}

// 列の関数の中身: 生成を進め、終わっていなければ、列に入れ直す
export async function workJob(deps: CoreDeps, uid: string, jobId: string): Promise<void> {
  try {
    const result = await runJob(deps, uid, jobId);
    // ほかの呼び出しが進めている最中: そのまま終わると、落ちた直後のやり直しが空振りになり、だれも続きを進めなくなる
    if (result === 'busy') await deps.enqueue(uid, jobId, BUSY_RETRY_SECONDS);
    else if (result === 'more') await deps.enqueue(uid, jobId, 0);
  } finally {
    // アカウントへ移した（匿名だった）利用者なら、この仕事でできた服・戻ったチケットも移す。
    // 移すのに失敗しても、仕事は失敗にしない（次の仕事の終わり・アカウントの signIn で、また移す）
    await drainMoved(deps, uid).catch(() => undefined);
  }
}

// 終わっていないのに、だれも作っていない（まだ呼ばれていない・時間切れでやめた・落ちた）か、作成中のまま合図がとぎれている
const stalled = (job: JobDoc, now: number) => !job.done && (!job.candidates.some((c) => c.status === 'working') || now - job.heartbeat > STALE_MS);

/**
 * 仕事 1 つの手当て: 打ち切り（24 時間）→ 払い戻しの残り → 止まっていれば列に入れ直す。返り値は、手当てのあとの仕事。
 * アプリが進み具合を聞いたときと、見回りが呼ぶ（列のやり直しが尽きても・列に入れるのに失敗しても、ここで続きが進む）。
 */
export async function tendJob(deps: CoreDeps, uid: string, job: JobDoc): Promise<JobDoc> {
  const now = deps.now();
  let current = job;
  // コラボの写しの仕事: 列に入れない・打ち切らない・払い戻さない。さそった人の仕事が終わっていれば（または、無ければ）、その結末を写して閉じる
  if (current.mirror) {
    if (current.done) return current;
    await syncMirror(deps, current.mirror.uid, current.mirror.jobId, { uid, mirrorId: current.id }).catch(() => undefined);
    return (await deps.store.getJob(uid, job.id)) ?? current;
  }
  if (!current.done && now - current.createdAt > EXPIRE_MS) {
    // 残りの品目を、できなかった扱いにして終わる。進めていた呼び出しがあっても、受け持ちの印を消すので、あとから服は残らない
    let expired = false;
    current = await deps.store.updateJob(uid, job.id, (j) => {
      expired = false;
      if (j.done) return null;
      expired = true;
      let dropped = 0;
      j.candidates = j.candidates.map((c) => {
        if (c.status !== 'waiting' && c.status !== 'working') return c;
        dropped++;
        return { ...c, status: 'failed' as const, notes: [EXPIRED], refunded: false };
      });
      j.tickets = Math.max(0, j.tickets - dropped);
      j.done = true;
      delete j.runner;
      j.heartbeat = deps.now();
      return j;
    });
    // 預かった絵（顔の写真・ポーズの絵）も、置き場から消す
    if (current.photo) await deps.files.removeAll(current.photo).catch(() => undefined);
    if (expired && !current.hunt) await pushIfQuiet(deps, uid);
  }
  if (current.candidates.some((c) => c.status === 'failed' && c.refunded !== true)) {
    await settleRefunds(deps, uid, job.id);
    current = (await deps.store.getJob(uid, job.id)) ?? current;
  }
  // コラボ: 終わっていれば、結末を、さそわれた人の側へ写す（打ち切りで終わったとき・写す前に止まったとき）
  if (current.done && current.group?.collab) await syncMirror(deps, uid, job.id).catch(() => undefined);
  // 前の版の「できた」が残っている仕事も、列に入れる（runJob が、服にする）
  const needsWork = stalled(current, now) || current.candidates.some((c) => c.status === 'done');
  // 列に入れられなかったと分かっていれば、早めに。入れてあるはずなら、長めに待ってから（こみあっているだけかもしれない）
  const wait = current.queueFailed ? REQUEUE_MS : QUEUE_WAIT_MS;
  if (needsWork && now - (current.queuedAt ?? 0) >= wait) {
    let queue = false;
    current = await deps.store.updateJob(uid, job.id, (j) => {
      queue = false;
      // 取り引きのやり直し: 前の回で、もう書いてある
      if (j.queuedAt === now) {
        queue = true;
        return null;
      }
      if (now - (j.queuedAt ?? 0) < (j.queueFailed ? REQUEUE_MS : QUEUE_WAIT_MS)) return null;
      queue = true;
      return { ...j, queuedAt: now };
    });
    if (queue) {
      const failed = await deps.enqueue(uid, job.id).then(
        () => false,
        () => true,
      );
      if (failed !== (current.queueFailed ?? false)) {
        current = await deps.store.updateJob(uid, job.id, (j) => {
          const next = { ...j };
          if (failed) next.queueFailed = true;
          else delete next.queueFailed;
          return next;
        });
      }
    }
  }
  return current;
}

// 見回り: 終わっていない仕事（どの利用者の分も）を手当てする。返り値は、見た数
export async function sweep(deps: CoreDeps): Promise<number> {
  const open = await deps.store.listOpenJobs(SWEEP_MAX);
  for (const { uid, job } of open) await tendJob(deps, uid, job).catch(() => undefined);
  // ひろばの古い投稿も、ここで消す（失敗しても、仕事の手当ては済んでいる）
  await plazaSweep(deps).catch(() => undefined);
  await roomSweep(deps).catch(() => undefined);
  // 失敗は、記録に残す（索引が無いと、ここだけ ずっと失敗して、言葉が消えないままになる）
  await chatSweep(deps).catch((error: unknown) => console.error('chatSweep に失敗', error));
  await reportSweep(deps).catch((error: unknown) => console.error('reportSweep に失敗', error));
  await inquirySweep(deps).catch((error: unknown) => console.error('inquirySweep に失敗', error));
  await leaveSweep(deps).catch((error: unknown) => console.error('leaveSweep に失敗', error));
  return open.length;
}

// まだ見ていない仕事（作りかけ + 終わって、結果をまだ見ていないもの）。新しい順。それぞれ、手当て済み。
// 前の版の仕事（v なし）は、決まっていない候補が残っているものだけ。
// v 2 の仕事は unseenJob（知らせの arrivals と同じ決まり。ずれると、ack できない仕事を数えて、印が残る）
export async function openJobs(deps: CoreDeps, uid: string): Promise<JobDoc[]> {
  const jobs = (await deps.store.listJobs(uid)).filter((job) => (job.v === 2 ? unseenJob(job) : job.candidates.some(undecided)));
  const tended: JobDoc[] = [];
  for (const job of jobs) tended.push(await tendJob(deps, uid, job));
  return tended;
}

// 結果（できた・できなかった）を見た、の印を付ける。終わっていない仕事には付けない
export async function ackJob(deps: CoreDeps, uid: string, jobId: string): Promise<void> {
  const job = await deps.store.updateJob(uid, jobId, (job) => (!job.done || job.seen ? null : { ...job, seen: true }));
  // コラボの仕事なら、そのコラボ（あいてが選んだ）も見た
  const collab = job.seen ? job.group?.collab?.id : undefined;
  if (collab) await seeCollab(deps, collab);
}
// コラボの「あいてが選んだ」を見た、の印（もう付いていれば書かない。失敗しても、もとの op は止めない）
async function seeCollab(deps: CoreDeps, id: string): Promise<void> {
  await deps.store.updateCollab(id, (cur) => (cur.status !== 'joined' || cur.joinedSeen ? null : { ...cur, joinedSeen: true })).catch(() => undefined);
}

// 自分の服のカテゴリを変える（v0.70.0）。同じドールのカテゴリへ。背景・写真・さがしものの絵は、変えられない。
// 移した先に合わせて、隠す所（着ているあいだ、ドールを隠す所）を付け外しする: かお → 頭、くつ → 足の先、てぶくろ → 手の先、ほか → 無し。
// 入れ替えの種類が同じ（くつ → ブーツ など）なら、もとの隠す所を残す。絵そのもの（髪の前後・くつの中の肌）は、作り直さない。
// セットの印は外し、並びは、移した先の先頭にする。変えるものが無ければ、何もしない
// 入れ替えの隠す所（かお → 頭、くつ → 足、てぶくろ → 手）を、そのドールの型紙から作って、服のフォルダに置く。作れなければ null
async function makeSwapHide(deps: CoreDeps, uid: string, itemId: string, doll: ManifestDoll, kind: NonNullable<ReturnType<typeof swapKind>>): Promise<{ hide: NonNullable<ManifestItem['hide']>; path: string } | null> {
  const template = await deps.content.assets.dollTemplate(doll);
  const alpha = new Uint8Array(template.canvasW * template.canvasH);
  for (let p = 0; p < alpha.length; p++) alpha[p] = template.rgba[p * 4 + 3];
  const writer = new MemoryWriter();
  const hide = await encodeMask(swapHide(alpha, (await deps.content.assets.templateData(doll)).parts, kind, template.canvasW, template.canvasH), template.canvasW, template.canvasH, writer);
  if (!hide) return null;
  const path = `${itemPrefix(uid, itemId)}${hide.file.split('/').pop()}`;
  await deps.files.put(path, writer.files.get(hide.file)!, 'image/webp');
  return { hide, path };
}

// 服の隠す所を、取り替える（made が null なら、外すだけ）。もとの隠す所の絵の名前を外す（ほかの絵と同じ名前でなければ）。置き場のファイルは、服を消すときに一緒に消える
function replaceHide(next: ItemDoc, made: { hide: NonNullable<ManifestItem['hide']>; path: string } | null): void {
  const old = next.item.hide?.file;
  delete next.item.hide;
  delete next.item.hideWhole;
  if (old && old !== made?.hide.file && ![next.item.image.file, next.item.thumb, next.item.back?.file, next.item.backThumb, next.item.under?.file].includes(old)) delete next.paths[old];
  if (made) {
    next.item.hide = made.hide;
    next.item.hideWhole = true; // 丸ごと入れ替える: 服を動かしても、隠したまま（アプリの hides.ts）
    next.paths[made.hide.file] = made.path;
  }
}

async function changeCategory(deps: CoreDeps, uid: string, itemId: string, category: string): Promise<void> {
  const item = await deps.store.getItem(uid, itemId);
  if (!item) throw new CloudError('refused', 'この服は見つかりません');
  if (isBackground(item) || isPose(item) || isHunt(item)) throw new CloudError('refused', 'この えの しゅるいは、かえられません');
  if (item.item.category === category) return;
  const doll = (await deps.content.manifest()).dolls.find((d) => d.id === item.dollId);
  if (!doll) throw new CloudError('refused', 'この服の ドールが、いまは つかえません');
  const labelOf = (id: string) => doll.categories.find((c) => c.id === id)?.label;
  const label = labelOf(category);
  if (label === undefined) throw new CloudError('refused', 'その しゅるいは、ありません');
  const kind = swapKind(label);
  const keep = kind === swapKind(labelOf(item.item.category) ?? item.item.category);
  const made = !keep && kind ? await makeSwapHide(deps, uid, itemId, doll, kind) : null;
  const from = item.item.category;
  await deps.store.updateItem(uid, itemId, (cur) => {
    // 読んでから書くまでに、ほかの端末がカテゴリを変えていたら、やめる（隠す所が、合わなくなる）
    if (cur.item.category !== from) throw new CloudError('refused', 'この服は、ほかの たんまつで かえられました。もういちど ためしてください');
    const now = deps.now();
    const next: ItemDoc = { ...cur, item: { ...cur.item, category }, paths: { ...cur.paths }, order: now, updatedAt: now };
    delete next.set;
    if (!keep) replaceHide(next, made);
    return next;
  });
}

// 服を、べつのドールへ移す（v0.76.0）。カテゴリは、そのまま。絵は作り直さない。
// 入れ替えのあるカテゴリ（かお・くつ・てぶくろ）の隠す所は、移した先のドールの型紙から作り直す。ほかのカテゴリは、隠す所を外す（元のドールの形なので）。
// セットの印は外し、並びは、移した先の先頭。色・名前・はじめの位置は、そのまま
async function moveDoll(deps: CoreDeps, uid: string, itemId: string, dollId: string): Promise<void> {
  const item = await deps.store.getItem(uid, itemId);
  if (!item) throw new CloudError('refused', 'この服は見つかりません');
  if (isBackground(item) || isPose(item) || isHunt(item)) throw new CloudError('refused', 'この えは、ほかの ドールへ うつせません');
  if (item.dollId === dollId) return;
  const doll = (await deps.content.manifest()).dolls.find((d) => d.id === dollId);
  if (!doll) throw new CloudError('refused', 'その ドールは、いまは つかえません');
  const label = doll.categories.find((c) => c.id === item.item.category)?.label;
  if (label === undefined) throw new CloudError('refused', 'その ドールには、この しゅるいが ありません');
  const kind = swapKind(label);
  const made = kind ? await makeSwapHide(deps, uid, itemId, doll, kind) : null;
  const from = { dollId: item.dollId, category: item.item.category };
  await deps.store.updateItem(uid, itemId, (cur) => {
    // 読んでから書くまでに、ほかの端末が変えていたら、やめる（隠す所が、合わなくなる）
    if (cur.dollId !== from.dollId || cur.item.category !== from.category) throw new CloudError('refused', 'この服は、ほかの たんまつで かえられました。もういちど ためしてください');
    const now = deps.now();
    const next: ItemDoc = { ...cur, dollId, item: { ...cur.item }, paths: { ...cur.paths }, order: now, updatedAt: now };
    delete next.set;
    replaceHide(next, made);
    return next;
  });
}

// 自分の服の、名前・既定の色・はじめの位置・カテゴリを変える（fit: null = もとの位置にもどす）
export async function updateItem(deps: CoreDeps, uid: string, itemId: string, change: { name?: string; hue?: number; fit?: ItemFit | null; category?: string; dollId?: string }): Promise<ItemDoc> {
  // 相手が「はい」と決めた服は、変えない（名前・色が変わると、決めた服と別のものになる）
  if (await inLiveTrade(deps, uid, itemId, 'joined')) throw new CloudError('refused', 'この服は、こうかんの はなしが すすんでいるので、かえられません');
  if (typeof change.category === 'string') await changeCategory(deps, uid, itemId, change.category);
  if (typeof change.dollId === 'string') await moveDoll(deps, uid, itemId, change.dollId);
  return deps.store.updateItem(uid, itemId, (item) => {
    const next: ItemDoc = { ...item, item: { ...item.item } };
    if (typeof change.name === 'string') next.item.name = plainName(change.name, item.item.name);
    // 背景・ポーズの絵には、色・はじめの位置を付けない（頼まれても、変えずに、そのまま返す。名前は変えられる）
    if (isBackground(item) || isPose(item)) {
      if (next.item.name === item.item.name) return null;
      next.updatedAt = deps.now();
      return next;
    }
    if (typeof change.hue === 'number' && Number.isFinite(change.hue)) next.hue = Math.max(HUE_MIN, Math.min(HUE_MAX, Math.round(change.hue)));
    const fit = change.fit ? normalizeFit(change.fit) : change.fit;
    if (change.fit && !fit) throw new CloudError('refused', '呼び出しの形が正しくありません');
    if (fit === null || (fit && isPlainFit(fit))) delete next.fit;
    else if (fit) next.fit = fit;
    if (next.item.name === item.item.name && (next.hue ?? 0) === (item.hue ?? 0) && sameFit(next.fit, item.fit)) return null;
    next.updatedAt = deps.now();
    return next;
  });
}

// 自分の服の並び順を変える: ids の順に、order を now, now-1, now-2 … にする（大きいほど先。あとから作った服は、その前に来る）
export async function orderItems(deps: CoreDeps, uid: string, ids: string[]): Promise<ItemDoc[]> {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > ORDER_MAX || new Set(ids).size !== ids.length) throw new CloudError('refused', '並び順を読み取れませんでした');
  // 先に、全部が自分の服かを確かめる（途中まで変えて止まらないように）
  for (const id of ids) if (!(await deps.store.getItem(uid, id))) throw new CloudError('refused', 'この服は見つかりません');
  const now = deps.now();
  const result: ItemDoc[] = [];
  for (const [i, id] of ids.entries()) result.push(await deps.store.updateItem(uid, id, (item) => ({ ...item, order: now - i, updatedAt: now })));
  return result;
}

export function listItems(deps: CoreDeps, uid: string): Promise<ItemDoc[]> {
  return deps.store.listItems(uid);
}

// force: 一覧に無くても、置き場の絵を消す（保存の途中で止まった書きかけの片付け）
export async function deleteItem(deps: CoreDeps, uid: string, itemId: string, force = false): Promise<void> {
  const item = force ? null : await deps.store.getItem(uid, itemId);
  if (!force && !item) return;
  if (!force && (await inLiveTrade(deps, uid, itemId))) throw new CloudError('refused', 'この服は、こうかんに だしているので、けせません');
  const deleted = await deps.store.deleteItem(uid, itemId);
  // 読んだあとで、交換で別の人へ動いていた服は、絵を消さない（動いた先で使っている）
  if (!force && !deleted) return;
  for (const folder of itemFolders(uid, itemId, item)) await deps.files.removeAll(folder);
}
// この服の絵のある場所（消してよい所だけ）
export function itemFolders(uid: string, itemId: string, item: Pick<ItemDoc, 'paths'> | null): Set<string> {
  // 引き継いだ服は、絵が元の利用者の置き場にある（移すときに、絵は動かさない）。服が持っているパスのフォルダも消す。
  // ほかの服の絵を消さないように、`users/{だれか}/items/{この服の ID}/` の形のものだけ
  // 自分の場所は、服の記録が無いときだけ（いつも消すと、前に交換で渡した、同じ番号の服の絵まで消える）
  const folders = new Set<string>();
  for (const path of Object.values(item?.paths ?? {})) {
    const m = /^users\/[^/]+\/items\/([^/]+)\//.exec(path);
    if (m && m[1] === safe(itemId)) folders.add(m[0]);
  }
  if (!item) folders.add(itemPrefix(uid, itemId));
  return folders;
}

// ── 引き継ぎ（2 台めの端末の、匿名の利用者のチケットと服を、アカウントへ移す。設計書 8.5）──
// どれも、何度呼ばれても、2 重に足さない（移すのは、置き場の 1 つの取り引きの中で読み直してから）

// 匿名の利用者に、引き継ぎの合い言葉を渡す（まだ使われていなければ、前と同じもの）
export async function offerHandoff(deps: CoreDeps, uid: string): Promise<string> {
  await signIn(deps, uid);
  return deps.store.offerHandoff(uid, deps.newWord, deps.now());
}

export type AdoptStatus = 'done' | 'used' | 'unknown' | 'refused';
/**
 * 合い言葉を出した（匿名でない）利用者 toUid へ、合い言葉の元の利用者のチケットと服を移す。
 * 合い言葉は、移す前に、1 つの取り引きで押さえる（2 つのアカウントが同時に出しても、移せるのは 1 つだけ。服が分かれない）。
 * 印（movedTo・adopted）を先に書いてから移すので、途中で止まっても、あとの drain（仕事の終わり・signIn・もう一度の adopt）が続きを移す。
 * 押さえたあとで断る・何もしない（自分の合い言葉・元が名前のある利用者・元がいない）ときは、合い言葉は押さえたまま。
 * チケットと服は、元に残る（元は、本物のアカウント。ほかの人は、もう、その合い言葉で取れない）
 */
export async function adoptUser(deps: CoreDeps, toUid: string, word: string): Promise<{ status: AdoptStatus; tickets: number; items: number }> {
  const none = { tickets: 0, items: 0 };
  const claim = await deps.store.claimHandoff(word, toUid);
  if (claim.status !== 'ok') return { status: claim.status, ...none };
  const from = claim.uid;
  if (from === toUid) return { status: 'done', ...none };
  const source = await deps.store.getUser(from);
  if (!source) return { status: 'unknown', ...none };
  // 元が、あとから名前のある利用者になった（1 台めとして Google と結び付けた）: そのアカウントを、ほかへ移さない
  if (source.named) return { status: 'refused', ...none };
  await deps.store.markUser(from, { movedTo: toUid });
  await signIn(deps, toUid);
  // 開いているコラボのリンクの印は、移った先に無ければ、持っていく（移った先で、送り直し・取り消しができるように）
  if (source.collab && !(await deps.store.getUser(toUid))?.collab) await deps.store.setUserCollab(toUid, source.collab).catch(() => undefined);
  await deps.store.addAdopted(toUid, from);
  return { status: 'done', ...(await drain(deps, from, toUid)) };
}

// 服の ID（`my:{仕事}-{番号}-{回}`、前の版は `my:{仕事}-{番号}`）から、考えられる（仕事・番号）の組
function jobRefs(itemId: string): { jobId: string; index: number }[] {
  if (!itemId.startsWith('my:')) return [];
  const parts = itemId.slice(3).split('-');
  const refs: { jobId: string; index: number }[] = [];
  for (let k = 1; k < parts.length; k++) {
    const rest = parts.slice(k);
    if (rest.length > 2 || !rest.every((p) => /^\d+$/.test(p))) continue;
    refs.push({ jobId: parts.slice(0, k).join('-'), index: Number(rest[0]) });
  }
  return refs;
}

// その服を、いま移してよいか。
// - 仕事が終わっていない: 移さない（進めている呼び出しが、やり直しで、その服と絵を消すことがある。終わったら、workJob の終わりが移す）
// - 仕事は終わったが、その品目の「できた服」でない（前の回の残り物・できなかった品目の残り物）: 移さない
//   （片付け = reap が、元の置き場の絵を消すので、移すと、絵の無い服になる。チケットも戻っている）
// 「終わった」は、もとに戻らないので、読んだあとで変わっても、移してよいかは変わらない
export async function movable(deps: CoreDeps, from: string, item: ItemDoc): Promise<boolean> {
  for (const ref of jobRefs(item.id)) {
    const job = await deps.store.getJob(from, ref.jobId);
    if (!job) continue;
    if (!job.done) return false;
    const c = job.candidates.find((x) => x.index === ref.index);
    if (!c) return true;
    // 前の版の「使う」は、itemId を書いていない
    return c.status === 'kept' && (c.itemId === undefined || c.itemId === item.id);
  }
  return true;
}

// from のチケットと服を、to へ移す。何度呼ばれてもよい（残りがあれば移る。無ければ何も起きない）。絵のファイルは、動かさない
export async function drain(deps: CoreDeps, from: string, to: string): Promise<{ tickets: number; items: number }> {
  const source = await deps.store.getUser(from);
  if (!source || source.named) return { tickets: 0, items: 0 };
  const tickets = await deps.store.moveTickets(from, to, deps.now());
  let items = 0;
  for (const item of await deps.store.listItems(from)) {
    if (!(await movable(deps, from, item))) continue;
    if (await deps.store.moveItem(from, to, item.id)) items++;
  }
  // じぶんのセットも移す（移せなくても、チケットと服は移っている。次に呼ばれたとき、もう一度）
  await moveOutfits(deps, from, to).catch(() => undefined);
  return { tickets, items };
}

// 移した印（movedTo）のある利用者なら、残りを移す
async function drainMoved(deps: CoreDeps, uid: string): Promise<void> {
  const user = await deps.store.getUser(uid);
  if (user?.movedTo) await drain(deps, uid, user.movedTo);
}

// アカウントが、つないだとき（signIn）: もらった元（新しい順に 5 人まで）に残りがあれば移す（払い戻し・作者が配った分）。
// 元が、そのあとほかのアカウントへ移っていたら、取らない
export async function drainAdopted(deps: CoreDeps, uid: string): Promise<void> {
  const user = await deps.store.getUser(uid);
  for (const from of (user?.adopted ?? []).slice(-DRAIN_ADOPTED).reverse()) {
    const source = await deps.store.getUser(from).catch(() => null);
    if (source?.movedTo !== uid) continue;
    await drain(deps, from, uid).catch(() => undefined);
  }
}

// ── じぶんのセット（v0.71.0）: 着ている服と位置を、利用者ごとに覚える ──
export async function listOutfits(deps: CoreDeps, uid: string): Promise<UserOutfit[]> {
  return (await deps.store.getOutfits(uid)).sort(byOutfitOrder);
}
// 足す（同じ ID は上書き）。形が違えば断る。新しく足すときに、上限なら断る
export async function saveOutfit(deps: CoreDeps, uid: string, value: unknown): Promise<UserOutfit[]> {
  const outfit = normalizeOutfit(value);
  if (!outfit) throw new CloudError('refused', '呼び出しの形が正しくありません');
  const now = deps.now();
  let full = false;
  const list = await deps.store.updateOutfits(uid, (current) => {
    full = false;
    const rest = current.filter((o) => o.id !== outfit.id);
    if (rest.length === current.length && current.length >= OUTFIT_MAX) {
      full = true;
      return null;
    }
    return [...rest, { ...outfit, updatedAt: now }];
  });
  if (full) throw new CloudError('refused', OUTFIT_FULL);
  return list.sort(byOutfitOrder);
}
// 消す（もう無くても、そのまま）
export async function deleteOutfit(deps: CoreDeps, uid: string, id: string): Promise<UserOutfit[]> {
  const list = await deps.store.updateOutfits(uid, (current) => (current.some((o) => o.id === id) ? current.filter((o) => o.id !== id) : null));
  return list.sort(byOutfitOrder);
}
// 引き継ぎ: from のセットを、to に足して（同じ ID は、to のものを残す。上限まで）、from を空にする。何度呼ばれてもよい
async function moveOutfits(deps: CoreDeps, from: string, to: string): Promise<void> {
  const source = await deps.store.getOutfits(from);
  if (source.length === 0) return;
  await deps.store.updateOutfits(to, (current) => {
    const have = new Set(current.map((o) => o.id));
    const added = source.filter((o) => !have.has(o.id)).slice(0, Math.max(0, OUTFIT_MAX - current.length));
    return added.length > 0 ? [...current, ...added] : null;
  });
  await deps.store.updateOutfits(from, (current) => (current.length > 0 ? [] : null));
}

// ── 交換（2 台で、服を 1 点ずつ入れ替える。設計書 3・5・6 章）──
// 読み取りの印の命（アプリは、QR を出している間、60 秒おきに新しくする）
export const TRADE_CODE_MS = 90_000;
// 時間切れ: open のまま・読み取ってから（claimed）・服がそろってから（joined）
export const TRADE_OPEN_MS = 600_000;
export const TRADE_CLAIMED_MS = 300_000;
export const TRADE_JOINED_MS = 180_000;
// 1 人 1 日の回数（tradeOpen + tradeClaim）
export const TRADE_PER_DAY = 30;

// 断る。message の先頭の `trade:{理由}` を、アプリが見分ける
const tradeRefuse = (reason: TradeRefusal, message: string) => new CloudError('refused', `trade:${reason} ${message}`);
const TRADE_MESSAGES: Record<TradeRefusal, string> = {
  unknown: 'この こうかんは みつかりません',
  expired: 'じかんが きれました。もういちど やりなおしてね',
  self: 'じぶんの コードは よめません',
  busy: 'この こうかんは、ほかの ひとと すすんでいます',
  'not-movable': 'この ふくは、まだ こうかんに だせません',
  limit: 'きょうは こうかんできる かいすうが いっぱいです。あした また ためしてね',
};
const refuseTrade = (reason: TradeRefusal) => tradeRefuse(reason, TRADE_MESSAGES[reason]);

const isLive = (t: TradeDoc) => t.status === 'open' || t.status === 'claimed' || t.status === 'joined';
function timedOut(t: TradeDoc, now: number): boolean {
  if (t.status === 'open') return now - t.createdAt > TRADE_OPEN_MS;
  if (t.status === 'claimed') return now - (t.claimedAt ?? t.createdAt) > TRADE_CLAIMED_MS;
  if (t.status === 'joined') return now - (t.joinedAt ?? t.claimedAt ?? t.createdAt) > TRADE_JOINED_MS;
  return false;
}
const sideOf = (t: TradeDoc, uid: string): 'a' | 'b' | null => (t.a.uid === uid ? 'a' : t.b?.uid === uid ? 'b' : null);

// 生きている交換を、やめにする（中で読み直す。もう終わっていれば、何もしない）
async function endTrade(deps: CoreDeps, id: string, reason: TradeEndReason): Promise<TradeDoc> {
  const now = deps.now();
  return deps.store.updateTrade(id, (t) => (isLive(t) ? { ...t, status: 'cancelled', reason, endedAt: now } : null));
}
// 時間切れなら、ここで cancelled にする
async function settleTrade(deps: CoreDeps, t: TradeDoc): Promise<TradeDoc> {
  if (!isLive(t) || !timedOut(t, deps.now())) return t;
  const now = deps.now();
  return deps.store.updateTrade(t.id, (cur) => (isLive(cur) && timedOut(cur, now) ? { ...cur, status: 'cancelled', reason: 'expired', endedAt: now } : null));
}
async function loadTrade(deps: CoreDeps, uid: string, tradeId: string): Promise<TradeDoc> {
  const t = await deps.store.getTrade(tradeId);
  if (!t || !sideOf(t, uid)) throw refuseTrade('unknown');
  return settleTrade(deps, t);
}
// その人の、前の交換（生きていれば）をやめにする
async function replacePrevious(deps: CoreDeps, uid: string): Promise<void> {
  const prev = (await deps.store.getUser(uid))?.trade;
  if (!prev) return;
  try {
    await endTrade(deps, prev, 'replaced');
  } catch (e) {
    // 交換が無い（'refused'）ときだけ、見のがす。ほかの失敗は、前の交換が生きたままかもしれないので、そのまま返す
    if (!(e instanceof CloudError && e.code === 'refused')) throw e;
  }
}
// その服が、その人の生きている（時間切れでない）交換に出ているか
export async function inLiveTrade(deps: CoreDeps, uid: string, itemId: string, only?: 'joined'): Promise<boolean> {
  const id = (await deps.store.getUser(uid))?.trade;
  const t = id ? await deps.store.getTrade(id) : null;
  if (!t || !isLive(t) || timedOut(t, deps.now()) || (only && t.status !== only)) return false;
  const side = sideOf(t, uid);
  return side !== null && t[side]?.itemId === itemId;
}
// 交換に出せる、自分の服
async function offerable(deps: CoreDeps, uid: string, itemId: string): Promise<ItemDoc> {
  const item = itemId.startsWith('my:') ? await deps.store.getItem(uid, itemId) : null;
  if (!item) throw refuseTrade('unknown');
  // ポーズの絵は、そのドール・そのときの服の姿。交換には出せない
  if (isPose(item)) throw refuseTrade('not-movable');
  // さがしものの絵は、きせかえの服ではない。交換には出せない
  if (isHunt(item)) throw refuseTrade('not-movable');
  if (!(await movable(deps, uid, item))) throw refuseTrade('not-movable');
  return item;
}
async function countTrade(deps: CoreDeps, uid: string): Promise<void> {
  try {
    await deps.store.countTrade(uid, dayOf(deps.now()), TRADE_PER_DAY);
  } catch (e) {
    if (e instanceof CloudError && e.code === 'limit') throw refuseTrade('limit');
    throw e;
  }
}

// 交換を出す: 服を決めて、読み取りの印を作る。前の自分の交換は、やめにする
export async function tradeOpen(deps: CoreDeps, uid: string, itemId: string): Promise<{ tradeId: string; code: string }> {
  await signIn(deps, uid);
  await offerable(deps, uid, itemId);
  await countTrade(deps, uid);
  await replacePrevious(deps, uid);
  const now = deps.now();
  const trade: TradeDoc = { id: deps.newId(), status: 'open', a: { uid, itemId }, code: deps.newWord(), codeAt: now, createdAt: now };
  await deps.store.putTrade(trade);
  await deps.store.setUserTrade(uid, trade.id);
  return { tradeId: trade.id, code: trade.code };
}

// 読み取りの印を、新しくする（前の印は、使えなくなる）。読み取られたあとでも、できる
export async function tradeCode(deps: CoreDeps, uid: string, tradeId: string): Promise<{ code: string }> {
  const t = await loadTrade(deps, uid, tradeId);
  if (t.a.uid !== uid) throw refuseTrade('unknown');
  if (t.status !== 'open' && t.status !== 'claimed') throw refuseTrade('expired');
  const now = deps.now();
  const next = await deps.store.updateTrade(tradeId, (cur) => (cur.status === 'open' || cur.status === 'claimed' ? { ...cur, code: deps.newWord(), codeAt: now } : null));
  if (next.status !== 'open' && next.status !== 'claimed') throw refuseTrade('expired');
  return { code: next.code };
}

// 印を読み取る。相手の交換の B になる
export async function tradeClaim(deps: CoreDeps, uid: string, code: string): Promise<{ tradeId: string }> {
  await signIn(deps, uid);
  const found = await deps.store.findTradeByCode(code);
  if (!found) throw refuseTrade('unknown');
  if (found.a.uid === uid) throw refuseTrade('self');
  // 古い印は、交換の文書から消えている。終わった交換の印は、生きた交換には、つながらない
  const t = await settleTrade(deps, found);
  if (!isLive(t)) throw refuseTrade('expired');
  // 返事が届かず、同じ人がもう一度読み取った: 同じ交換のまま（回数も、前の交換のやめも、しない）
  if (t.status === 'claimed' && t.b?.uid === uid && t.code === code) return { tradeId: t.id };
  if (t.status !== 'open') throw refuseTrade('busy');
  if (deps.now() - t.codeAt > TRADE_CODE_MS) throw refuseTrade('expired');
  await countTrade(deps, uid);
  // 前の交換は、読み取りを書く前にやめにする（やめられなければ、ここで止まり、この交換は読み取られない）
  await replacePrevious(deps, uid);
  const now = deps.now();
  // 読み直して決める（割り込まれたら、やり直し）。change は、2 回以上呼ばれることがある
  let verdict = null as TradeRefusal | null;
  const claimed = await deps.store.updateTrade(t.id, (cur) => {
    verdict = null;
    if (cur.code !== code) verdict = 'unknown';
    else if (!isLive(cur) || timedOut(cur, now)) verdict = 'expired';
    else if (cur.status === 'claimed' && cur.b?.uid === uid) return null; // 同じ人の、2 回め（書かない）
    else if (cur.status !== 'open') verdict = 'busy';
    else if (now - cur.codeAt > TRADE_CODE_MS) verdict = 'expired';
    if (verdict) return null;
    return { ...cur, status: 'claimed', b: { uid }, claimedAt: now };
  });
  if (verdict) throw refuseTrade(verdict);
  await deps.store.setUserTrade(uid, claimed.id);
  return { tradeId: claimed.id };
}

// B が、自分の服を決める
export async function tradeJoin(deps: CoreDeps, uid: string, tradeId: string, itemId: string): Promise<void> {
  const t = await loadTrade(deps, uid, tradeId);
  if (t.b?.uid !== uid) throw refuseTrade('unknown');
  if (!isLive(t)) throw refuseTrade('expired');
  if (t.status !== 'claimed') throw refuseTrade('busy');
  await offerable(deps, uid, itemId);
  const now = deps.now();
  const next = await deps.store.updateTrade(tradeId, (cur) => (cur.status === 'claimed' && cur.b?.uid === uid && !timedOut(cur, now) ? { ...cur, status: 'joined', b: { uid, itemId }, joinedAt: now } : null));
  if (next.status !== 'joined') throw refuseTrade('expired');
}

// 絵（サムネイル）つきの、交換の服。持ち主が変わっていても（入れ替えたあと）見つかるように、両方の持ち主を探す
const THUMB_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
async function tradeItem(deps: CoreDeps, owners: string[], itemId: string | undefined): Promise<WireTradeItem | undefined> {
  if (!itemId) return undefined;
  for (const owner of owners) {
    const doc = await deps.store.getItem(owner, itemId);
    if (!doc) continue;
    const path = doc.paths[doc.item.thumb];
    const data = path ? await deps.files.get(path) : null;
    return {
      id: doc.id,
      dollId: doc.dollId,
      name: doc.item.name,
      categoryId: doc.item.category,
      hue: doc.hue ?? 0,
      thumb: data ? data.toString('base64') : '',
      thumbType: THUMB_TYPES[doc.item.thumb.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/webp',
    };
  }
  return undefined;
}
async function wireTrade(deps: CoreDeps, uid: string, t: TradeDoc): Promise<WireTrade> {
  const me = sideOf(t, uid);
  if (!me) throw refuseTrade('unknown');
  const other = me === 'a' ? 'b' : 'a';
  const mine = t[me];
  const theirs = t[other];
  const owners = [t.a.uid, ...(t.b ? [t.b.uid] : [])];
  const myItem = await tradeItem(deps, owners, mine?.itemId);
  // 相手の服は、読み取ったあと（claimed 以降）から
  const theirItem = t.status === 'open' ? undefined : await tradeItem(deps, owners, theirs?.itemId);
  return {
    id: t.id,
    status: t.status,
    me,
    ...(myItem ? { mine: myItem } : {}),
    ...(theirItem ? { theirs: theirItem } : {}),
    myAccepted: !!mine?.accepted,
    theirAccepted: !!theirs?.accepted,
    ...(t.reason ? { reason: t.reason } : {}),
    ...(t.status === 'done' && theirs?.itemId ? { receivedId: theirs.itemId } : {}),
  };
}

export async function tradeView(deps: CoreDeps, uid: string, tradeId: string): Promise<WireTrade> {
  return wireTrade(deps, uid, await loadTrade(deps, uid, tradeId));
}

// 「こうかんする」: 自分の分を立て、両方立ったら入れ替える。2 人が同時に押しても、入れ替えは 1 回（swapTrade が決める）
export async function tradeAccept(deps: CoreDeps, uid: string, tradeId: string): Promise<WireTrade> {
  const t = await loadTrade(deps, uid, tradeId);
  if (t.status === 'done' || t.status === 'cancelled') return wireTrade(deps, uid, t);
  if (t.status !== 'joined') throw refuseTrade('unknown');
  const me = sideOf(t, uid)!;
  const marked = await deps.store.updateTrade(tradeId, (cur) => {
    if (cur.status !== 'joined' || cur[me]?.accepted || timedOut(cur, deps.now())) return null;
    return { ...cur, [me]: { ...cur[me]!, accepted: true } };
  });
  // 自分の分を立てたあとの交換を読み直して、両方立っていれば入れ替える（相手が先に立てていても、あとでも）
  let latest = await settleTrade(deps, (await deps.store.getTrade(tradeId)) ?? marked);
  if (latest.status === 'joined' && latest.a.accepted && latest.b?.accepted) latest = await deps.store.swapTrade(tradeId, deps.now());
  return wireTrade(deps, uid, latest);
}

export async function tradeCancel(deps: CoreDeps, uid: string, tradeId: string): Promise<void> {
  const t = await loadTrade(deps, uid, tradeId);
  if (isLive(t)) await endTrade(deps, tradeId, 'cancel');
}

// ── くばる（服のコピーを、リンクで配る。v0.77.0）──
// 2 人が同時に開かなくてよい。リンクに時間切れは無い。断るときは、エラーではなく、返事の status で返す
export const SHARE_TAKERS_MAX = 10; // 1 本のリンクで、もらえる人数
export const SHARE_PER_DAY = 30; // 1 人が 1 日に作れるリンクの数
export const SHARE_TAKE_PER_DAY = 30; // 1 人が 1 日に もらえる回数

const isLimit = (e: unknown) => e instanceof CloudError && e.code === 'limit';
// そのリンクが、いまも その人の その服のものか（交換・引き継ぎで持ち主が変わった服のリンクは、使えない）
async function shareSource(deps: CoreDeps, share: ShareDoc): Promise<ItemDoc | null> {
  const item = await deps.store.getItem(share.uid, share.itemId);
  return item && item.share === share.id && !isPose(item) && !isHunt(item) ? item : null;
}

// リンクを作る（同じ服の、まだ配れるリンクがあれば、それを返す。1 日の数は、新しく作ったときだけ数える）
export async function shareOpen(deps: CoreDeps, uid: string, itemId: string): Promise<WireShareOpen> {
  await signIn(deps, uid);
  const item = itemId.startsWith('my:') ? await deps.store.getItem(uid, itemId) : null;
  if (!item) throw new CloudError('refused', 'この服は見つかりません');
  // ポーズの絵・さがしものの絵・作りかけの服は、配れない（交換と同じ）
  if (isPose(item) || isHunt(item) || !(await movable(deps, uid, item))) return { status: 'not-movable' };
  const old = item.share ? await deps.store.getShare(item.share) : null;
  if (old && old.uid === uid && old.itemId === itemId && old.takers.length < SHARE_TAKERS_MAX) return { status: 'ok', code: old.id, left: SHARE_TAKERS_MAX - old.takers.length };
  try {
    await deps.store.countUse('share', uid, dayOf(deps.now()), SHARE_PER_DAY);
  } catch (e) {
    if (isLimit(e)) return { status: 'limit' };
    throw e;
  }
  const share: ShareDoc = { id: deps.newWord().slice(0, 24), uid, itemId, createdAt: deps.now(), takers: [] };
  await deps.store.putShare(share);
  await deps.store.updateItem(uid, itemId, (cur) => ({ ...cur, share: share.id }));
  return { status: 'ok', code: share.id, left: SHARE_TAKERS_MAX };
}

function shareStatus(share: ShareDoc | null, source: ItemDoc | null, uid: string): ShareStatus {
  if (!share) return 'unknown';
  if (share.uid === uid) return 'self';
  if (share.takers.includes(uid)) return 'taken';
  if (!source) return 'gone';
  if (share.takers.length >= SHARE_TAKERS_MAX) return 'full';
  return 'ok';
}

// リンクの中身（もらう前に見せる。配った人のことは、返さない）
export async function shareView(deps: CoreDeps, uid: string, code: string): Promise<WireShareView> {
  const share = await deps.store.getShare(code);
  const source = share ? await shareSource(deps, share) : null;
  const status = shareStatus(share, source, uid);
  const item = share && source ? await tradeItem(deps, [share.uid], share.itemId) : undefined;
  return { status, ...(item ? { item } : {}) };
}

// もらう: 枠を取ってから、服と絵を写す（写せなければ、枠を返す）。元の服は、そのまま
export async function shareTake(deps: CoreDeps, uid: string, code: string): Promise<WireShareTake> {
  await signIn(deps, uid);
  const share = await deps.store.getShare(code);
  const source = share ? await shareSource(deps, share) : null;
  const first = shareStatus(share, source, uid);
  if (first !== 'ok' || !share || !source) return { status: first };
  try {
    await deps.store.countUse('share-take', uid, dayOf(deps.now()), SHARE_TAKE_PER_DAY);
  } catch (e) {
    if (isLimit(e)) return { status: 'limit' };
    throw e;
  }
  // 読み直して決める（同時に押した人がいても、人数を超えない）。change は、2 回以上呼ばれることがある
  let verdict: ShareStatus = 'ok';
  await deps.store.updateShare(code, (cur) => {
    verdict = shareStatus(cur, source, uid);
    return verdict === 'ok' ? { ...cur, takers: [...cur.takers, uid] } : null;
  });
  if (verdict !== 'ok') return { status: verdict };
  const now = deps.now();
  const id = `my:gift-${deps.newId()}`;
  try {
    const paths: Record<string, string> = {};
    for (const [file, from] of Object.entries(source.paths)) {
      const data = await deps.files.get(from);
      if (!data) throw new CloudError('refused', 'この服の絵が見つかりません');
      paths[file] = `${itemPrefix(uid, id)}${file.split('/').pop()}`;
      await deps.files.put(paths[file], data, file.endsWith('.webp') ? 'image/webp' : file.endsWith('.png') ? 'image/png' : 'image/jpeg');
    }
    // 色・名前・はじめの位置は そのまま。セットの印・リンクの印は、写さない。そのカテゴリの先頭に入る
    const copy: ItemDoc = { ...source, id, item: { ...source.item, id }, paths, createdAt: now, order: now, updatedAt: now };
    delete copy.set;
    delete copy.share;
    await deps.store.putItem(uid, copy);
  } catch (e) {
    // 写せなかった: 枠を返して、途中まで写した絵を消す（どちらも、できなくても、もとの失敗を返す）
    await deps.store.updateShare(code, (cur) => (cur.takers.includes(uid) ? { ...cur, takers: cur.takers.filter((t) => t !== uid) } : null)).catch(() => undefined);
    await deps.files.removeAll(itemPrefix(uid, id)).catch(() => undefined);
    throw e;
  }
  return { status: 'ok', itemId: id };
}

// ── コラボ（v0.80.0）: べつの利用者 2 人の写真で、集合写真を 1 枚。チケットは、さそった人（A）だけ。できた絵は、2 人のアルバムへ ──
// A がリンクを作り（引かない）、さそわれた人（B）が写真を選んで押した時に、A から 1 枚引いて、A の集合写真の仕事を作る。
// B の側には「写しの仕事」（JobDoc.mirror）を作り、A の仕事の結末を写す（B のアプリが、いつもの「作りかけ → 届いた」で受け取るため）。
// 断るときは、エラーではなく、返事の status
export const COLLAB_DAYS = 7; // リンクの期限
export const COLLAB_PER_DAY = 30; // 1 人が 1 日に作れるリンクの数
export const COLLAB_JOIN_PER_DAY = 30; // 1 人が 1 日に参加できる回数
export const COLLAB_REPAIR_MS = 300_000; // 「使われた」のに仕事が無いリンクを、open に戻すまで（関数の時間切れ 180 秒より、じゅうぶん長く。押さえた回が、まだ引く途中かもしれない）
const COLLAB_MS = COLLAB_DAYS * 86_400_000;
export const COLLAB_CODE_TRIES = 50; // コード（数字 4 けた）を引き直す回数
const isShortCode = (code: string) => /^\d{4}$/.test(code);
// 空いているコードを取る（くじの数から、となりへ順に）。取れなければ null
async function takeShort(deps: CoreDeps, collab: Pick<CollabDoc, 'id' | 'createdAt'>): Promise<string | null> {
  const start = Math.min(9999, Math.floor((deps.random ?? Math.random)() * 10000));
  for (let i = 0; i < COLLAB_CODE_TRIES; i++) {
    const short = String((start + i) % 10000).padStart(4, '0');
    if (await deps.store.takeCollabCode(short, collab.id, deps.now(), collab.createdAt + COLLAB_MS + 1)) return short;
  }
  return null;
}
const freeShort = (deps: CoreDeps, collab: CollabDoc | null | undefined) => (collab?.short ? deps.store.freeCollabCode(collab.short, collab.id).catch(() => undefined) : Promise.resolve());
// 4 けたのコードなら、長い印に直す（知らないコードは、そのまま = 見つからない）
const longCode = async (deps: CoreDeps, code: string) => (isShortCode(code) ? ((await deps.store.findCollabCode(code, deps.now())) ?? code) : code);
const collabStyle = (collab: CollabDoc): WireCollabStyle => {
  const { pose, look } = collab.style;
  return { pose: pose?.id ?? 'friends', ...(pose?.id === 'custom' ? { poseText: pose.text ?? '' } : {}), ...(look ? { look } : {}), ...(collab.secret ? { secret: true } : {}), ...(collab.hidePhotos ? { hidePhotos: true } : {}) };
};
export const COLLAB_FAILED = 'コラボしゃしんを つくれませんでした';
export const COLLAB_NOT_DELIVERED = 'しゃしんを うけとれませんでした';

// 移った先（匿名 → アカウント）を追う（3 回まで）
async function movedUid(deps: CoreDeps, uid: string): Promise<string> {
  let to = uid;
  for (let i = 0; i < 3; i++) {
    const next = (await deps.store.getUser(to).catch(() => null))?.movedTo;
    if (!next) break;
    to = next;
  }
  return to;
}
// コラボに出せる写真か: 自分のポーズの写真（集合写真・コラボでない）を 1〜COLLAB_MAX_EACH 枚・重なりなし。だめなら null
async function collabPhotos(deps: CoreDeps, uid: string, ids: unknown): Promise<ItemDoc[] | null> {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > COLLAB_MAX_EACH || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) return null;
  const items: ItemDoc[] = [];
  for (const id of ids as string[]) {
    const item = await deps.store.getItem(uid, id);
    if (!item || !isPose(item) || isGroup(item)) return null;
    items.push(item);
  }
  return items;
}
// 「使われた」のに、さそった人の仕事が無いまま（押さえたあと、引く前に止まった）なら、open に戻す。返り値は、直したあとのリンク
async function collabRepaired(deps: CoreDeps, code: string): Promise<CollabDoc | null> {
  const collab = await deps.store.getCollab(code);
  const joined = collab?.status === 'joined' ? collab.joined : undefined;
  if (!collab || !joined || deps.now() - joined.at <= COLLAB_REPAIR_MS || (await deps.store.getJob(joined.owner, joined.jobId))) return collab;
  return deps.store.updateCollab(code, (cur) => (cur.status === 'joined' && cur.joined?.jobId === joined.jobId ? reopened(cur) : null));
}
const reopened = (collab: CollabDoc): CollabDoc => {
  const next: CollabDoc = { ...collab, status: 'open' };
  delete next.joined;
  delete next.short; // コードは、使われた時に空けた（collabMine が、付け直す）
  return next;
};
const collabExpired = (collab: CollabDoc, now: number) => now - collab.createdAt > COLLAB_MS;
// リンクの様子（uid = 見ている人。owner = さそった人の、いまの uid）。写真を確かめる前まで
function collabStatus(collab: CollabDoc | null, owner: string, uid: string, now: number): CollabStatus {
  if (!collab) return 'unknown';
  if (owner === uid || collab.uid === uid) return 'self';
  if (collab.status === 'joined') return 'used';
  if (collab.status === 'cancelled' || collabExpired(collab, now)) return 'gone';
  return 'ok';
}

// リンクを作る（チケットは、まだ引かない）。前のリンクが開いていれば、使えなくして、新しいものに替える
export async function collabOpen(deps: CoreDeps, uid: string, input: { itemIds: string[]; pose?: string; poseText?: string; theme?: string; themeText?: string; look?: string; secret?: boolean; hidePhotos?: boolean }): Promise<WireCollabOpen> {
  const user = await signIn(deps, uid);
  const recent = input.pose === 'random' ? recentGroupVariants(await deps.store.listJobs(uid).catch(() => [])) : [];
  const style = groupStyle(input, deps.random ?? Math.random, recent);
  if (!(await collabPhotos(deps, uid, input.itemIds))) return { status: 'pick' };
  if (!user.admin && user.tickets < 1) return { status: 'no-tickets' };
  try {
    await deps.store.countUse('collab', uid, dayOf(deps.now()), COLLAB_PER_DAY);
  } catch (e) {
    if (isLimit(e)) return { status: 'limit' };
    throw e;
  }
  const old = (await deps.store.getUser(uid))?.collab;
  if (old) await freeShort(deps, await deps.store.updateCollab(old, (cur) => (cur.status === 'open' ? { ...cur, status: 'cancelled' } : null)).catch(() => null));
  const base = { id: deps.newWord().slice(0, 24), createdAt: deps.now() };
  const short = await takeShort(deps, base);
  if (!short) return { status: 'busy' };
  const collab: CollabDoc = { ...base, uid, itemIds: [...input.itemIds], style, ...(input.secret ? { secret: true } : {}), ...(input.hidePhotos ? { hidePhotos: true } : {}), status: 'open', short };
  try {
    await deps.store.putCollab(collab);
    await deps.store.setUserCollab(uid, collab.id);
  } catch (e) {
    await freeShort(deps, collab); // つまずいたら、取ったコードは空ける
    throw e;
  }
  return { status: 'ok', code: collab.id, short };
}

// 自分のリンク: まだ使われていない（open）か、使われて、その仕事の結果をまだ見ていない（joined）か、作れなかった（failed）。ほかは null
export async function collabMine(deps: CoreDeps, uid: string): Promise<WireCollabMine> {
  const code = (await deps.store.getUser(uid))?.collab;
  const collab = code ? await collabRepaired(deps, code) : null;
  if (!collab || (await movedUid(deps, collab.uid)) !== uid) return null;
  if (collab.status === 'open') {
    if (collabExpired(collab, deps.now())) return null;
    // この版より前に作ったリンクには、ここでコードを付ける
    let short = collab.short;
    if (!short) {
      const taken = await takeShort(deps, collab);
      if (taken) {
        // 重なった回・そのあいだに使われた・取り消された なら、取ったコードは空けて、残ったほうを返す
        const after = await deps.store.updateCollab(collab.id, (cur) => (cur.status === 'open' && !cur.short ? { ...cur, short: taken } : null)).catch(() => null);
        if (after?.short !== taken) await deps.store.freeCollabCode(taken, collab.id).catch(() => undefined);
        if (after?.status !== 'open') return null;
        short = after.short;
      }
    }
    return { status: 'open', code: collab.id, ...(short ? { short } : {}), itemIds: collab.itemIds };
  }
  if (collab.status !== 'joined' || !collab.joined) return null;
  const job = await deps.store.getJob(collab.joined.owner, collab.joined.jobId);
  // 作れなかった: 同じ写真・お題で さそい直せるように、さそい直す（collabOpen が付け替える）・とりけす（collabCancel）・期限 まで返す（v0.96.9）
  if (job?.done && !job.candidates.some((c) => c.status === 'kept')) {
    return deps.now() - collab.joined.at <= COLLAB_MS ? { status: 'failed', code: collab.id, itemIds: collab.itemIds, style: collabStyle(collab) } : null;
  }
  if (!job || job.seen) return null;
  // アルバムのコラボの札を開いた = あいてが選んだ を見た
  if (!collab.joinedSeen) await seeCollab(deps, collab.id);
  const name = await nickOf(deps, await movedUid(deps, collab.joined.uid));
  return { status: 'joined', jobId: job.id, ...(name ? { name } : {}) };
}

// 取り消す（自分の、まだ使われていないリンクだけ）
export async function collabCancel(deps: CoreDeps, uid: string, code: string): Promise<void> {
  const collab = await deps.store.getCollab(code);
  if (!collab || (await movedUid(deps, collab.uid)) !== uid) return;
  await freeShort(deps, await deps.store.updateCollab(code, (cur) => (cur.status === 'open' ? { ...cur, status: 'cancelled' } : null)));
  if ((await deps.store.getUser(uid))?.collab === code) await deps.store.setUserCollab(uid, null);
}

// リンクの中身（参加する前に見せる）: さそった人の写真（large なら、もとの絵。ほかはサムネイル）と、お題と、さそった人の なまえ（v0.103.0。決めていれば）。ほかの さそった人のことは、返さない。
// お題が ひみつ なら、お題は返さない（印だけ。v0.106.0）。code は、長い印か、4 けたのコード
export async function collabView(deps: CoreDeps, uid: string, code: string, large = false): Promise<WireCollabView> {
  const collab = await collabRepaired(deps, await longCode(deps, code));
  const owner = collab ? await movedUid(deps, collab.uid) : '';
  const status = collabStatus(collab, owner, uid, deps.now());
  if (status !== 'ok' || !collab) return { status };
  const items = await collabPhotos(deps, owner, collab.itemIds);
  if (!items) return { status: 'gone' };
  const photos: NonNullable<WireCollabView['photos']> = [];
  // 写真が ひみつ なら、1 枚も返さない（何枚あるかも。v0.107.0）
  for (const item of collab.hidePhotos ? [] : items) {
    const file = large ? item.item.image.file : item.item.thumb;
    const data = await deps.files.get(item.paths[file] ?? '');
    photos.push({ thumb: data ? data.toString('base64') : '', thumbType: THUMB_TYPES[file.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/webp' });
  }
  const name = await nickOf(deps, owner);
  return { status, code: collab.id, photos, ...(collab.hidePhotos ? { hidePhotos: true } : {}), ...(collab.secret ? { secret: true } : { style: collabStyle({ ...collab, hidePhotos: undefined }) }), ...(name ? { name } : {}) };
}

// 参加する: 確かめる（何も変えない）→ リンクを押さえる（先に押した 1 人だけ）→ A から 1 枚引いて、A の仕事を作る → B の写しの仕事を作る。
// 同じ B の押し直しは、足りない所だけやり直して ok。引けなかったら、リンクを open に戻す
export async function collabJoin(deps: CoreDeps, uid: string, code: string, itemIds: string[]): Promise<WireCollabJoin> {
  await signIn(deps, uid);
  const collab = await collabRepaired(deps, code);
  if (collab?.status === 'joined' && collab.joined?.uid === uid) return collabStart(deps, collab);
  const owner = collab ? await movedUid(deps, collab.uid) : '';
  const status = collabStatus(collab, owner, uid, deps.now());
  if (status !== 'ok' || !collab) return { status };
  if (!(await collabPhotos(deps, owner, collab.itemIds))) return { status: 'gone' };
  if (!(await collabPhotos(deps, uid, itemIds))) return { status: 'pick' };
  if (!deps.ai.text || !deps.ai.image) throw new CloudError('unknown', 'サーバーの準備ができていません（AI のキーが設定されていません）');
  const full = (who: string) => albumRoom(deps, who).then(() => false, () => true);
  if (await full(uid)) return { status: 'full-mine' };
  if (await full(owner)) return { status: 'full-theirs' };
  const host = await signIn(deps, owner);
  if (!host.admin && host.tickets < 1) return { status: 'no-tickets' };
  try {
    await deps.store.countUse('collab-join', uid, dayOf(deps.now()), COLLAB_JOIN_PER_DAY);
  } catch (e) {
    if (isLimit(e)) return { status: 'limit' };
    throw e;
  }
  // 読み直して決める（同時に押した人がいても、1 人だけ）。change は、2 回以上呼ばれることがある
  const joined = { uid, itemIds: [...itemIds], jobId: deps.newId(), mirrorId: deps.newId(), owner, at: deps.now() };
  let verdict: CollabStatus = 'ok';
  const taken = await deps.store.updateCollab(code, (cur) => {
    verdict = cur.status === 'joined' && cur.joined?.uid === uid ? 'ok' : collabStatus(cur, owner, uid, deps.now());
    return verdict === 'ok' && cur.status === 'open' ? { ...cur, status: 'joined', joined } : null;
  });
  if (verdict !== 'ok') return { status: verdict };
  await freeShort(deps, taken); // 使われたコードは、空ける
  const started = await collabStart(deps, taken);
  // さそった人（A）へ知らせる（作れずに open へ戻っていれば、まだ見ていない が無いので送らない）
  await pushIfQuiet(deps, owner);
  return started;
}
// 押さえたリンクの、仕事を作る（何度呼ばれてもよい。チケットを引くのは 1 回）
async function collabStart(deps: CoreDeps, collab: CollabDoc): Promise<WireCollabJoin> {
  const joined = collab.joined!;
  const { owner, jobId, mirrorId } = joined;
  let job = await deps.store.getJob(owner, jobId);
  if (!job) {
    const back = () => deps.store.updateCollab(collab.id, (cur) => (cur.status === 'joined' && cur.joined?.jobId === jobId ? reopened(cur) : null)).catch(() => undefined);
    try {
      const host = await signIn(deps, owner);
      const items = await collabPhotos(deps, owner, collab.itemIds);
      if (!items) {
        await back();
        return { status: 'gone' };
      }
      const doll = await dollOf(deps, items[0].dollId);
      job = groupJob(jobId, doll.id, deps.now(), host.admin, { itemIds: [...collab.itemIds], ...collab.style, collab: { id: collab.id, uid: joined.uid, itemIds: [...joined.itemIds], mirrorId } });
      await chargeAndQueue(deps, owner, host.admin, job, 1, null);
    } catch (e) {
      // 重なった別の回が、もう引いて作っていたら、戻さない（戻すと、同じリンクで 2 枚めを引けてしまう）
      job = await deps.store.getJob(owner, jobId).catch(() => null);
      if (!job) {
        await back();
        if (e instanceof CloudError && e.code === 'no-tickets') return { status: 'no-tickets' };
        throw e;
      }
    }
  }
  await ensureMirror(deps, joined.uid, mirrorId, owner, job);
  return { status: 'ok', jobId: mirrorId };
}
// 写しの仕事（無ければ作る）
async function ensureMirror(deps: CoreDeps, uid: string, mirrorId: string, owner: string, source: JobDoc): Promise<JobDoc> {
  const have = await deps.store.getJob(uid, mirrorId);
  if (have) return have;
  const now = deps.now();
  const mirror: JobDoc = {
    id: mirrorId,
    dollId: source.dollId,
    theme: '',
    styleId: '',
    done: false,
    tickets: 0,
    free: true,
    createdAt: now,
    heartbeat: now,
    v: 2,
    queuedAt: now,
    mirror: { uid: owner, jobId: source.id },
    candidates: [{ index: 0, name: source.candidates[0]?.name ?? GROUP_NAME, categoryId: POSE_CATEGORY, description: '', colors: [], status: 'waiting', notes: [] }],
  };
  await deps.store.createJob(uid, mirror);
  return mirror;
}
/**
 * さそった人の仕事（owner・jobId）の結末を、さそわれた人の側へ写す。終わっていなければ、何もしない。何度呼ばれてもよい。
 *  - できた: 同じ絵を、さそわれた人の置き場へ写して、アルバムに入れ、写しの仕事を「できた」にする。写せなければ「うけとれませんでした」
 *  - できなかった・仕事が無い: 写しの仕事を「できなかった」にする（チケットは使っていないので、戻す分は無い）
 * orphan = 写しの仕事の側から呼ぶとき（さそった人の仕事が無くても、閉じられるように）
 */
export async function syncMirror(deps: CoreDeps, owner: string, jobId: string, orphan?: { uid: string; mirrorId: string }): Promise<void> {
  const source = await deps.store.getJob(owner, jobId);
  const link = source?.group?.collab;
  const to = link ? { uid: link.uid, mirrorId: link.mirrorId } : orphan;
  if (!to || (source && !source.done)) return;
  const have = await deps.store.getJob(to.uid, to.mirrorId);
  if (have?.done) return;
  // さそわれた人が、アカウントを消していたら、何も書かない（写しが無いからと作り直すと、消した人の置き場に、写真が戻ってしまう）
  if (!(await deps.store.getUser(to.uid)) || (await deps.store.getLeaving(to.uid))) return;
  const mirror = have ?? (source ? await ensureMirror(deps, to.uid, to.mirrorId, owner, source) : null);
  if (!mirror) return;
  const made = source?.candidates.find((c) => c.status === 'kept' && c.itemId);
  const itemId = `my:${to.mirrorId}-0-1`;
  let change: Partial<CandidateDoc> = { status: 'failed', notes: [COLLAB_FAILED], refunded: true };
  if (made?.itemId) {
    try {
      const original = await deps.store.getItem(owner, made.itemId);
      if (!original) throw new Error('もとの絵が見つかりません');
      const paths: Record<string, string> = {};
      for (const [file, from] of Object.entries(original.paths)) {
        const data = await deps.files.get(from);
        if (!data) throw new Error('もとの絵が見つかりません');
        paths[file] = `${itemPrefix(to.uid, itemId)}${file.split('/').pop()}`;
        await deps.files.put(paths[file], data, 'image/webp');
      }
      const now = deps.now();
      await deps.store.putItem(to.uid, { ...original, id: itemId, item: { ...original.item, id: itemId }, paths, createdAt: now, order: now, updatedAt: now });
      change = { status: 'kept', notes: [], itemId };
    } catch {
      // 重なった別の回が、もう届け終えていたら、その絵には触らない
      if ((await deps.store.getJob(to.uid, to.mirrorId).catch(() => null))?.done) return;
      await deps.store.deleteItem(to.uid, itemId).catch(() => undefined);
      await deps.files.removeAll(itemPrefix(to.uid, itemId)).catch(() => undefined);
      change = { status: 'failed', notes: [COLLAB_NOT_DELIVERED], refunded: true };
    }
  }
  let closed = false;
  await deps.store.updateJob(to.uid, to.mirrorId, (job) => {
    closed = !job.done;
    return job.done ? null : { ...job, done: true, heartbeat: deps.now(), candidates: job.candidates.map((c) => (c.index === 0 ? { ...c, ...change } : c)) };
  });
  if (closed) await pushIfQuiet(deps, to.uid);
  // さそわれた人が、押したあとにアカウントへ移っていたら、できた絵も移す
  await drainMoved(deps, to.uid).catch(() => undefined);
}

// ── チケットを配る（管理者だけ。テストの利用者などに、無料で）──
export const GIFT_MAX = 100; // 1 回に配れる枚数の上限（打ち間違いで、大きな数を配らないように）
/**
 * 管理者が、利用者コードで指した人に、チケットを count 枚配る。台帳の理由は `gift:{配った人の利用者コード}`。
 * 相手が、ほかのアカウントへ移った（2 台めの端末として合わせた）利用者なら、移った先に配る。
 * 返り値は、相手の利用者コード（移った先）と、配ったあとの枚数
 */
export async function giveTickets(deps: CoreDeps, uid: string, input: { userCode: string; count: number }): Promise<{ userCode: string; tickets: number }> {
  const me = await signIn(deps, uid);
  if (!me.admin) throw new CloudError('refused', 'チケットを配れるのは、管理者だけです');
  return grantTickets(deps, input, `gift:${me.userCode}`);
}
// 配る中身（だれが配るかは、呼ぶ側で確かめてある: アプリの管理者・PC のスタジオの合い鍵）。reason は、記録に残す配り主
export async function grantTickets(deps: CoreDeps, input: { userCode: unknown; count: unknown }, reason: string): Promise<{ userCode: string; tickets: number }> {
  const count = input.count;
  if (typeof count !== 'number') throw new CloudError('refused', `配る枚数は 1〜${GIFT_MAX} 枚にしてください`);
  if (!Number.isInteger(count) || count < 1 || count > GIFT_MAX) throw new CloudError('refused', `配る枚数は 1〜${GIFT_MAX} 枚にしてください`);
  const code = String(input.userCode ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  const found = code ? await deps.store.findUidByCode(code) : null;
  if (!found) throw new CloudError('refused', `利用者コード「${code}」の人が見つかりません`);
  let to = found;
  let user = await deps.store.getUser(to);
  // 移った先をたどる（念のため、3 回まで）
  for (let i = 0; i < 3 && user?.movedTo; i++) {
    const next = await deps.store.getUser(user.movedTo);
    if (!next) break;
    to = user.movedTo;
    user = next;
  }
  if (!user) throw new CloudError('refused', `利用者コード「${code}」の人が見つかりません`);
  // 財布の、配った分（無料・期限なし）に足す。買った分（期限つき）には入れない
  const tickets = await deps.store.addTickets(to, count, reason, deps.now());
  return { userCode: user.userCode, tickets };
}
