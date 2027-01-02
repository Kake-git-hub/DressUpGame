/**
 * サーバーの置き場の形（利用者・チケット・生成の進み具合・自分の服）
 *
 * 本物は Firestore と Storage（functions/src/）。テストと手元の確認は、メモリの中の偽物（memoryStore.ts）。
 * 「読んで、変えて、書く」が途中で割り込まれてはいけない操作（チケットを引く・進み具合を書き換える）は、
 * この形の 1 つの操作にまとめてある（本物は、取り引きで行う）。
 */
import type { GroupPosePreset, GroupThemeId, HuntTarget, PhotoLookId, PoseId, UserOutfit, WireFailure } from '../../src/cloud/wire.ts';
import type { ItemFit } from '../../src/engine/fit.ts';
import type { Box, ManifestItem } from '../../src/content/manifest.ts';

// gone = この利用者は、消した（消している）
export type CloudErrorCode = 'no-tickets' | 'limit' | 'refused' | 'unknown' | 'gone';
// 利用者に伝える失敗（message は、そのまま画面に出す日本語）
export class CloudError extends Error {
  readonly code: CloudErrorCode;
  constructor(code: CloudErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface UserDoc {
  userCode: string;
  tickets: number;
  createdAt: number;
  movedTo?: string; // この利用者（匿名だった）のチケットと服は、この uid へ移す
  adopted?: string[]; // この利用者が、もらった元の uid（古い順。20 件まで）
  named?: boolean; // 匿名でない利用者として、1 回でも呼んだ（移す元には、できない）
  handoff?: string; // この利用者の、いまの合い言葉
  trade?: string; // この利用者の、いまの交換（ひとつだけ）の ID
  free?: number; // 配った分のチケット
  lots?: Lot[]; // 買った分のチケット（期限つき）
  ticketsWritten?: number; // 最後に書いた tickets（手で書き換えた差を見分ける）
  welcomed?: true; // 最初に配る分を、もう配った
  collab?: string; // この利用者の、いま開いているコラボのリンクの印（collabs/{印}。1 本だけ。v0.80.0）
  room?: string; // この利用者が作った フレンドひろば（rooms/{あいことば}。1 つだけ。v0.92.0）
  plazaRooms?: string[]; // ドールを出している フレンドひろば（消すときに、たどる）
  plazaBlocked?: boolean; // ひろばに出せない（作者が、投稿を消した。v0.89.0）
  plazaMuted?: string[]; // 言葉を うけとらない 相手の uid（v0.96.0。100 人まで）
  albumExtra?: number; // アルバムの枚数をふやした回数（1 回 = ALBUM_STEP 枚。無ければ 0）
  nick?: string; // なまえ（ひろば・コラボに出す。ログインした人が決める。v0.103.0）
  pushed?: true; // 知らせを「送った」印（まだ見ていない間は、もう送らない。見終わったら外す）
}
// 知らせの宛先（pushTargets/{uid}/devices/{deviceId}。端末ごとに 1 つ）
export interface PushTargetDoc {
  deviceId: string;
  token: string;
  createdAt: number;
}
// ひろば（plaza/{uid}。1 人 1 体。v0.89.0）。絵は、置き場の plaza/{uid}/front。rand = 選ぶときのくじの数（0 以上 1 未満）
export interface PlazaDoc {
  uid: string;
  dollId: string;
  type: 'webp' | 'png';
  createdAt: number;
  rand: number;
  heartAt?: number; // 最後に ハートを出した時刻（v0.94.0）
  big?: 'webp' | 'png'; // 大きい絵の形式（v0.95.0。あるときだけ）
  key?: string; // ハートの あて先・大きい絵を取るときの印（v0.96.0 から、いつも書く。古い記録には、大きい絵があるときだけ）
  hearts?: number; // もらったハートの数（v0.96.0）
  pid?: string; // フレンドひろば での、その人の印（出し直しても変わらない。v0.96.0）
  heartsSeen?: number; // 見たハートの数（無ければ hearts と同じ = 見た、とみなす）
}
// フレンドひろば（rooms/{あいことば}。v0.92.0）。ドールは rooms/{id}/dolls/{uid}（PlazaDoc と同じ形）。lastAt = 最後に だれかが出した時刻。bg = 背景（絵は、置き場の rooms/{id}/background）
export interface RoomDoc {
  id: string;
  uid: string;
  createdAt: number;
  lastAt: number;
  bg?: { at: number; horizon: number };
  chatOff?: true; // 作った人が、おはなし を切った（v0.96.0）
  out?: string[]; // 作った人が、ひろばから出した uid（50 人まで）
  chatAt?: number; // さいごのチャットの時刻（新しい言葉が無ければ、chat を読まない）
  chatN?: number; // 書かれたコメントの通し番号（ときどき、あふれた分を消すため。v0.112.0）
}
// ── ひろばの言葉（v0.96.0。フレンドひろば だけ）。room = あいことば ──
// チャット（rooms/{room}/chat/{id}）
export interface ChatDoc {
  id: string;
  room: string;
  uid: string;
  text: string;
  at: number;
}
// おてがみ（rooms/{room}/mail/{id}）。pair = 2 人の uid を並べ替えて「|」でつないだ物
export interface MailDoc {
  id: string;
  room: string;
  pair: string;
  from: string;
  to: string;
  text: string;
  at: number;
  hid?: true; // 相手が「うけとらない」にしていた（相手には見せない。送った側には見える）
}
// その ひろば での、1 人の印と おてがみ の一覧（rooms/{room}/mailbox/{uid}）。in = いま、ドールを出している（言葉を読める・送れる）
export interface MailboxDoc {
  room: string;
  uid: string;
  pid: string;
  in: boolean;
  at: number; // さいごに動いた時刻（掃除）
  muted?: string[]; // 利用者の plazaMuted の写し
  unread?: Record<string, number>; // 相手の uid → 読んでいない数
  last?: Record<string, { text: string; at: number; mine: boolean }>; // 相手の uid → さいごの 1 通
  ahead?: Record<string, number>; // 相手の uid → 返事の前に送った数（-1 = もう数えない）
  sayAt?: number; // さいごに送った時刻（連投）
  said?: { id: string; text: string; at: number }; // さいごのコメント（吹き出し）。次を書くまで残る（chat からあふれて消えても。v0.112.0）
  same?: { text: string; n: number }; // 続けて送った、同じ言葉
  chatNew?: number; // まだ見ていない、はじめのコメント（チャット）の時刻（v0.101.0。新着の知らせ）
  showNew?: number; // まだ見ていない、さいごの「ドール・背景が変わった」の時刻（v0.103.0。新着の知らせ。消えるのは、ひろば を読んだとき）
  lookAt?: number; // この ひろば を、さいごに見ていた時刻（見ている子には、コメントの知らせを送らない）
}
// 通報（reports/{id}）。lines = そのときの言葉の写し。
// v0.111.0: doll = ひろばのドール、item = 自分が作った絵（about も自分。room は空）。pics = 写した絵の名前（置き場の reports/{id}/{名前}）。
// nick = そのときの なまえ、name = 服の名前、theme = 作るときに書いた文
// target = 通報した物の印（ドールの key・服の番号。同じ人が同じ物を続けて知らせても、1 件にするため）、moved = 見ている間に、相手が出し直していた（絵は、出し直したあとの物）、
// own = 自分が頼んで作った物（無ければ、もらった・交換した物かもしれない）
export type ReportPic = 'doll' | 'dollBig' | 'background' | 'item';
export interface ReportDoc {
  id: string;
  at: number;
  by: string;
  about: string;
  room: string;
  kind: 'chat' | 'mail' | 'doll' | 'item';
  lines: { from: string; text: string; at: number }[];
  pics?: ReportPic[];
  nick?: string;
  name?: string;
  theme?: string[];
  target?: string;
  moved?: true;
  own?: true;
}
// といあわせ・ようぼう（inquiries/{id}。v0.112.0）。mail = 返事がほしい人が、自分で書いたアドレス（ログインのアドレスは、ここには書かない）
export interface InquiryDoc {
  id: string;
  at: number;
  by: string;
  text: string;
  mail?: string;
  version?: string; // アプリの版
  device?: string; // 端末の種類（ユーザーエージェント）
}
// 支払い（purchases/{Checkout Session の ID}）。expiresAt = 買ったチケットの期限
export interface PurchaseDoc {
  id: string;
  uid: string;
  pack: string;
  tickets: number;
  price: number;
  status: 'open' | 'paid' | 'expired';
  createdAt: number;
  expiresAt: number;
  adultAt: number; // 保護者の確認を通した時刻
  agreedAt: number; // 最終確認で同意した時刻
  paidAt?: number;
  reclaimed?: number; // 返金・取り消しで、もう取り戻した枚数（目標の数。引けなかった分も含む）
  announced?: true; // アプリに「ふえました」を伝え終えた
  sub?: true; // サブスクの分。1 回めは id = Checkout Session、2 か月め以降は id = Stripe の請求書（in_…）
}
// サブスク（subscriptions/{Stripe の ID}）。正しいのは Stripe で、これは写し（payment.ts の syncSub が、聞き直して書く）
//   active = 続いている、ending = 次の支払いの日（nextAt）で終わる、late = 支払いができていない、ended = 終わった
// 利用者ごとの、1 日の回数の記録の種類（文書の名前は `{種類}-{日付}-{利用者}`）。countUse に新しい種類を足したら、ここにも足す（古い日の分を、見回りが消す）
export const COUNT_KINDS = ['trade', 'share', 'share-take', 'collab', 'collab-join', 'room', 'roomMiss', 'plaza', 'chat', 'mail', 'report', 'reportCopy', 'inquiry', 'heartGive'] as const;
export type CountKind = Exclude<(typeof COUNT_KINDS)[number], 'trade'>;
export interface SubscriptionDoc {
  id: string;
  uid: string;
  tickets: number; // 毎月届く枚数（申し込んだとき）
  price: number; // 毎月の税込の円（申し込んだとき）
  state: 'active' | 'ending' | 'late' | 'ended';
  nextAt: number; // 次の支払いの日（ending なら、終わる日）
  updatedAt: number;
}
// 買ったチケットのまとまり（id = 支払いの番号）
export interface Lot {
  id: string;
  count: number;
  left: number;
  boughtAt: number;
  expiresAt: number;
}
// 仕事が引いた所（lot 無し = 配った分）
export interface Draw {
  lot?: string;
  n: number;
}
// 消している・消した利用者の印（leaving/{uid}。leave.ts）。stage: open = 消しているところ、done = 1 回消し終えた、again = 遅れて書かれた分も見た。
// next = 見回りが次に見る時刻（again のときは、印を消す時刻）
export interface LeavingDoc {
  uid: string;
  at: number;
  stage: 'open' | 'done' | 'again';
  next: number;
}
// 前に消した人の印（once/{元に戻せない印}）。はじめのチケットを、もう配らない。blocked = ひろばに出せなくされていた
export interface OnceDoc {
  at: number;
  blocked?: true;
}
// 引き継ぎの合い言葉（handoffs/{合い言葉}）。uid = 移す元（合い言葉をもらった匿名の利用者）、usedBy = 使った人（移す先）
export interface HandoffDoc {
  uid: string;
  createdAt: number;
  usedBy?: string;
}
export type HandoffClaim = { status: 'ok'; uid: string } | { status: 'unknown' } | { status: 'used' };
// adopted に覚えておく、元の uid の数
export const ADOPTED_MAX = 20;

// waiting = 順番待ち、working = 作成中、kept = 自分の服になった（itemId）、failed = できなかった（チケットは戻す）。
// done（できたが、まだ服にしていない）・discarded（捨てた）は、前の版の名残
export type CandidateStatus = 'waiting' | 'working' | 'done' | 'failed' | 'kept' | 'discarded';
export type LayerKind = 'png' | 'hide' | 'shape' | 'front' | 'under';
export interface CandidateDoc {
  index: number;
  name: string;
  categoryId: string;
  description: string; // 画像の AI への指示（英語）
  colors: string[];
  status: CandidateStatus;
  notes: string[]; // 検品で気づいたこと・失敗の理由（日本語）
  // できた服の絵（切り抜き済み。置き場のパス）と、ドールのキャンバスの上での位置
  preview?: { path: string; canvasW: number; canvasH: number; box: Box };
  // 保存するときに使う絵（置き場のパス）。前の版の「できた」候補だけが持つ
  layers?: Partial<Record<LayerKind, string>>;
  tries?: number; // 取りかかった回数（上限を超えたら、打ち切って払い戻す）
  itemId?: string; // できた服（自分の服）の ID
  refunded?: boolean; // できなかった分のチケットを、戻し終えた
}
// さがしものの絵のくじ（どれも、huntLots.ts の表の id）
export interface HuntLots {
  style: string;
  view: string;
  twist: string;
  palette: string;
  extras: string[];
}
export interface SetRef {
  id: string;
  name: string;
}
// できなかった品目の記録（failures/{id}）。頼みの文と理由をためて、あとで調べる。利用者には見せない（管理者の ぶんせき だけ）
export type FailureDoc = Omit<WireFailure, 'userCode'> & { uid: string };

export interface JobDoc {
  id: string;
  dollId: string;
  theme: string;
  styleId: string;
  set?: SetRef;
  done: boolean;
  tickets: number; // 使った枚数（戻した分を引いたあと）
  draws?: Draw[]; // どこから何枚引いたか
  createdAt: number;
  heartbeat: number; // 最後に進めた時刻（止まっている仕事を見分ける）
  runner?: string; // いま進めている呼び出しの印（追い越された古い呼び出しが、あとから書き込まないように）
  free?: boolean; // 管理者が始めた仕事（チケットを引いていないので、できなくても戻さない）
  photo?: string; // 顔を似せる写真、または、ポーズのもとの絵の置き場のパス。仕事が終わったら消す
  pose?: { id: PoseId; variant: number; text?: string; look?: Exclude<PhotoLookId, 'same'> }; // ポーズの仕事（variant = おまかせの番号 0〜19。ほかは 0。text = じゆうにの文）
  // 集合写真の仕事（選ばれた写真 = 自分のポーズの絵の ID。2〜4）。pose・theme（v0.58.0）= 選んだポーズ・テーマ（おまかせは variant = GROUP_OMAKASE の番号。text = じゆうにの文）。無ければ、いままでの集合写真
  group?: { itemIds: string[]; pose?: { id: GroupPosePreset | 'custom' | 'random'; text?: string; variant?: number }; theme?: { id: GroupThemeId; text?: string }; look?: Exclude<PhotoLookId, 'same'>; collab?: { id: string; uid: string; itemIds: string[]; mirrorId: string } }; // look = 写真の画風（v0.64.0。そのまま は付けない）
  // さがしものの絵の仕事（theme = 絵の頼みに使うテーマ。lots = 引いたくじ。調べもの用で、利用者には見せない）
  hunt?: { theme: string; lots: HuntLots };
  v?: 2; // 列で進める版の仕事（できた服は、自動で自分の服になる）
  seen?: boolean; // 利用者が、結果（できた・できなかった）を見た
  queuedAt?: number; // 最後に列に入れた（入れようとした）時刻（入れ直しすぎないため）
  queueFailed?: boolean; // 列に入れられなかった、と分かっている（早めに入れ直す）
  // テーマの細かさと、引いたくじ（日本語の名前）。none = 測れなかった（いままでどおりに企画した）。写真から作る仕事には無い。調べもの用で、利用者には見せない
  width?: { level: 'tight' | 'normal' | 'wide' | 'none'; hints: string[] };
  // 企画（品目の名前・説明・色、セットの名前）が、まだ（v0.65.0）。runJob が、絵の前に作って、この印を消す。それまで、品目の名前はカテゴリの名前・説明は空
  planning?: true;
  // ひろば用の背景の仕事（v0.92.0）。できたら、作った ひろば の背景にする
  plaza?: true;
  // メインカラー（v0.67.0。mainColors.ts の id）。企画のときに「この色を主役に」と足す。無ければ、おまかせ
  color?: string;
  // 英語の画面から頼まれた仕事（v0.114.0）。できた服の名前を、英語で付ける。無ければ日本語
  lang?: 'en';
  // リメイク（v0.71.0）: この服（自分の服）の絵をもとに、コメントの直しを入れて、新しい 1 点を作る
  remake?: { itemId: string; comment: string };
  // コラボ（v0.80.0）の、さそわれた人の側の「写しの仕事」: さそった人の仕事（uid・jobId）の結末を写すだけ。列で進めない・チケットは引かない・戻さない
  mirror?: { uid: string; jobId: string };
  candidates: CandidateDoc[];
}
// 自分の服。item の中の絵の名前（files/…）は、paths で置き場のパスに引ける。
// 自分の背景も、この形（item.category が BACKGROUND_CATEGORY。image = 背景の絵（キャンバス全体）、thumb = サムネイル。dollId = そのドール用）。
// 一覧・消す・交換・引き継ぎは、服と同じ道を通る。色（hue）・はじめの位置（fit）は、背景には付けない
export interface ItemDoc {
  id: string; // `my:` で始まる
  dollId: string;
  item: ManifestItem;
  paths: Record<string, string>;
  set?: SetRef;
  createdAt: number;
  hue?: number; // 既定の色（色スライダーの角度。-180〜180。無ければ 0）
  order?: number; // 並び順（大きいほど先。無ければ createdAt）
  updatedAt?: number; // 名前・色・並び順を最後に変えた時刻（無ければ createdAt）
  notes?: string[]; // 検品で気づいたこと（注意あり）
  fit?: ItemFit; // はじめの位置（クローゼットで決める。無ければ、もとの位置）
  hunt?: { targets: HuntTarget[] }; // さがしものの絵（item.category が HUNT_CATEGORY）のお題
  share?: string; // この服の「くばる」リンクの印（shares/{印}。v0.77.0）
}

// くばる（shares/{id}。id = リンクの印）。uid・itemId = 配った人と、元の服。takers = もらった人
export interface ShareDoc {
  id: string;
  uid: string;
  itemId: string;
  createdAt: number;
  takers: string[];
}

// コラボ（collabs/{id}。id = リンクの印。v0.80.0）。uid・itemIds = さそった人（A）と、その写真（1〜2）。style = A が決めたポーズ・テーマ・画風。
// joined = さそわれた人（B）と、その写真、A の仕事（jobId）と B の写しの仕事（mirrorId）の ID
export interface CollabDoc {
  id: string;
  uid: string;
  itemIds: string[];
  style: Pick<NonNullable<JobDoc['group']>, 'pose' | 'theme' | 'look'>;
  secret?: true; // お題（style）を、さそわれた人に見せない（v0.106.0）
  hidePhotos?: true; // 写真を、さそわれた人に見せない（v0.107.0）
  createdAt: number;
  status: 'open' | 'joined' | 'cancelled';
  short?: string; // 相手に伝えるコード（数字 4 けた。collabCodes/{コード} が、この印を指す。v0.90.0）
  joined?: { uid: string; itemIds: string[]; jobId: string; mirrorId: string; owner: string; at: number }; // owner = 仕事を作った時の A（移った先を追ったあと）
  joinedSeen?: true; // A が、参加を見た（無い joined は「まだ見ていない」）
}

// 交換（trades/{id}）。a = 出した人、b = 読み取った人。code = 読み取りの印、codeAt = 印を出した時刻
export type TradeStatus = 'open' | 'claimed' | 'joined' | 'done' | 'cancelled';
export type TradeEndReason = 'cancel' | 'expired' | 'gone' | 'conflict' | 'replaced';
export interface TradeSide {
  uid: string;
  itemId?: string;
  accepted?: boolean;
}
export interface TradeDoc {
  id: string;
  status: TradeStatus;
  a: TradeSide;
  b?: TradeSide;
  code: string;
  codeAt: number;
  createdAt: number;
  claimedAt?: number;
  joinedAt?: number;
  endedAt?: number;
  reason?: TradeEndReason;
}

export interface CloudStore {
  getUser(uid: string): Promise<UserDoc | null>;
  // 利用者を作る（もういれば、そのまま返す）。利用者コードは、ほかの利用者と重ならないものにする
  createUser(uid: string, makeCode: () => string, now: number): Promise<UserDoc>;
  findUidByCode(userCode: string): Promise<string | null>;
  // チケットを引く（期限の近い買った分から、足りなければ配った分から）。足りなければ CloudError('no-tickets')（引かない）。返り値は残り（使える枚数）
  charge(uid: string, cost: number, reason: string, now: number): Promise<number>;
  // アルバムの枚数を 1 回ふやす（1 つの取り引き）: 利用者の albumExtra が have のときだけ、cost 枚引いて（0 なら引かない）、albumExtra を 1 足す。
  // have と違えば（確定の返事が届かず、もう一度呼ばれた）、何もしない。足りなければ CloudError('no-tickets')。返り値は、いまの albumExtra
  chargeAlbum(uid: string, have: number, cost: number, reason: string, now: number): Promise<number>;
  // チケットを配る（配った分に足す）。返り値は残り
  addTickets(uid: string, count: number, reason: string, now: number): Promise<number>;
  // 財布を読むだけ（期限切れを除いた lots）
  getWallet(uid: string, now: number): Promise<{ free: number; lots: Lot[] }>;
  // できなかった品目（index）の分を 1 枚戻す。draws は、その仕事が引いた所（無ければ配った分へ）。
  // 同じ key では、何度呼ばれても 1 回しか戻さない（戻したら true）。台帳の行に、戻した所（to = lot の id か 'free'）を書く
  refundOnce(uid: string, key: string, index: number, draws: Draw[] | undefined, reason: string, now: number): Promise<boolean>;
  // 台帳に書くだけ（管理者が使った分。残りは変えない）
  note(uid: string, count: number, reason: string, now: number): Promise<void>;
  // 画像を 1 枚作る前に呼ぶ。その日の上限に達していたら CloudError('limit')（数は増えない）
  spendImage(day: string, perDay: number): Promise<void>;
  createJob(uid: string, job: JobDoc): Promise<void>;
  // チケットを引くことと、仕事を作ることを、1 つの取り引きで行う。足りなければ CloudError('no-tickets')（どちらも起きない）。返り値は残り。
  // 同じ仕事が、もうあれば（確定の返事が届かなかったときのやり直し）、何もせずに、いまの残りを返す
  chargeAndCreateJob(uid: string, job: JobDoc, cost: number, reason: string, now: number): Promise<number>;
  getJob(uid: string, jobId: string): Promise<JobDoc | null>;
  // 進み具合を、読んで書き換える（割り込まれない）。change が null を返したら、何も書かない。返り値は、書いたあとの内容。
  // **change は、2 回以上呼ばれることがある**（ほかの書き込みと重なると、読み直して呼び直す）。
  // change の中で外の変数に結果を入れるときは、毎回、最初に元へ戻すこと
  updateJob(uid: string, jobId: string, change: (job: JobDoc) => JobDoc | null): Promise<JobDoc>;
  listJobs(uid: string): Promise<JobDoc[]>; // 新しい順
  // 終わっていない仕事（全部の利用者。古い順、limit 件まで）
  listOpenJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]>;
  putItem(uid: string, item: ItemDoc): Promise<void>;
  getItem(uid: string, itemId: string): Promise<ItemDoc | null>;
  // 服を、読んで書き換える（割り込まれない）。無ければ CloudError('refused')。change が null を返したら、書かない。
  // updateJob と同じく、change は 2 回以上呼ばれることがある
  updateItem(uid: string, itemId: string, change: (item: ItemDoc) => ItemDoc | null): Promise<ItemDoc>;
  listItems(uid: string): Promise<ItemDoc[]>; // 作った順
  // 消せたら true（もう無ければ false。交換で別の人へ動いた服の絵を、うっかり消さないため）
  deleteItem(uid: string, itemId: string): Promise<boolean>;

  // ── じぶんのセット（v0.71.0。利用者ごとに、一覧を 1 つ）──
  getOutfits(uid: string): Promise<UserOutfit[]>;
  // 一覧を、読んで書き換える（割り込まれない）。change が null を返したら、書かない。返り値は、書いたあとの一覧。
  // updateJob と同じく、change は 2 回以上呼ばれることがある
  updateOutfits(uid: string, change: (list: UserOutfit[]) => UserOutfit[] | null): Promise<UserOutfit[]>;

  // ── 引き継ぎ（2 台めの端末の、匿名の利用者のチケットと服を、アカウントへ移す）──
  // どれも、確定の返事が届かずに、もう一度呼ばれてよい（2 回めは、何も変えない）
  // 利用者の印を書く。もう同じ値なら、書かない。利用者がいなければ CloudError('refused')
  markUser(uid: string, change: { movedTo?: string; named?: true }): Promise<void>;
  // なまえを書く。利用者がいなければ CloudError('refused')
  setUserNick(uid: string, nick: string): Promise<void>;
  // ── 知らせの宛先と「見た」の印 ──
  // 宛先を書く（同じ deviceId は上書き）
  putPushTarget(uid: string, target: PushTargetDoc): Promise<void>;
  // 宛先を消す（無くても、失敗しない）
  deletePushTarget(uid: string, deviceId: string): Promise<void>;
  listPushTargets(uid: string): Promise<PushTargetDoc[]>;
  // 「送った」印を立てる・外す（false は項目を消す）。利用者がいなければ、何もしない
  setUserPushed(uid: string, pushed: boolean): Promise<void>;
  // そのドールの heartsSeen を hearts（無ければ 0）に追いつかせる。ドールが無い・もう同じなら、何も書かない
  seeHearts(uid: string, room?: string): Promise<void>;
  // adopted に足す（重ならない。もうあれば、新しい側へ動かす。20 件を超えたら、古いものから落とす）
  addAdopted(uid: string, from: string): Promise<void>;
  // その利用者の、まだ使っていない合い言葉があれば返す。無ければ、makeWord() で作って、handoffs と利用者に書く（1 つの取り引き）。
  // makeWord は、取り引きのやり直しで、2 回以上呼ばれることがある（確定したものだけが残る）
  offerHandoff(uid: string, makeWord: () => string, now: number): Promise<string>;
  getHandoff(word: string): Promise<HandoffDoc | null>;
  // 合い言葉を、移す前に押さえる（1 つの取り引き）。無ければ unknown。ほかの人が押さえていれば used。
  // そうでなければ usedBy = by を書いて（もう by なら、書かない）、移す元の uid を返す。同じ人なら、何度呼んでも ok
  claimHandoff(word: string, by: string): Promise<HandoffClaim>;
  // from の使えるチケットを全部（買った分は期限のまま）、to へ移す（1 つの取り引き。中で from を読み直す）。台帳に、from へ -n・to へ +n
  // （理由 `adopt:out:{to}`・`adopt:in:{from}`）。返り値は、移した枚数。0 なら、チケットは何も書かない。
  // アルバムをふやした回数（albumExtra）も、to に足して、from は 0 にする（チケットが 0 枚でも）。
  // from が名前のある利用者（named）なら、移さない（0）。to がいなければ CloudError('refused')
  moveTickets(from: string, to: string, now: number): Promise<number>;
  // 服 1 点を、from から to へ移す（1 つの取り引き。中で読み直す）。from に無ければ false。to に同じ ID があれば、書かずに from から消す（true）
  moveItem(from: string, to: string, itemId: string): Promise<boolean>;

  // ── 交換（2 台で、服を 1 点ずつ入れ替える）──
  putTrade(trade: TradeDoc): Promise<void>;
  getTrade(id: string): Promise<TradeDoc | null>;
  // 読み取りの印から探す（無ければ null）
  findTradeByCode(code: string): Promise<TradeDoc | null>;
  // 交換を、読んで書き換える（割り込まれない）。無ければ CloudError('refused')。change が null を返したら、書かない。
  // updateJob と同じく、change は 2 回以上呼ばれることがある
  updateTrade(id: string, change: (trade: TradeDoc) => TradeDoc | null): Promise<TradeDoc>;
  // a.itemId を b.uid へ、b.itemId を a.uid へ（1 つの取り引き。中で、交換と 2 点の服と、受け取る側の同じ ID を読み直す）。
  // まだ status=joined・両方 accepted・両方の服がそれぞれの持ち主にある・受け取る側に同じ ID が無い、ときだけ動かして done にする。
  // 服が無ければ cancelled（reason 'gone'）、受け取る側に同じ ID があれば cancelled（'conflict'）で、何も動かさない。
  // もう done（や cancelled）、まだ joined でない・両方 accepted でないときは、何も変えずに、そのまま返す。
  // 動かした服は、set を外し、order と updatedAt を now にする（名前・色・絵・ID はそのまま）
  swapTrade(id: string, now: number): Promise<TradeDoc>;
  // 交換を 1 回始めた（出した・読み取った）と数える。その日（day）の上限（perDay）に達していたら CloudError('limit')（数は増えない）
  countTrade(uid: string, day: string, perDay: number): Promise<void>;
  // 利用者のいまの交換の ID を書く（null で消す）。利用者がいなければ CloudError('refused')
  setUserTrade(uid: string, tradeId: string | null): Promise<void>;

  // ── くばる（服のコピーを、リンクで配る。v0.77.0）──
  putShare(share: ShareDoc): Promise<void>;
  getShare(id: string): Promise<ShareDoc | null>;
  // 読んで書き換える（割り込まれない）。無ければ CloudError('refused')。change が null を返したら、書かない。
  // updateJob と同じく、change は 2 回以上呼ばれることがある
  updateShare(id: string, change: (share: ShareDoc) => ShareDoc | null): Promise<ShareDoc>;
  // ── コラボ（v0.80.0）。updateCollab の決まりは updateShare と同じ ──
  putCollab(collab: CollabDoc): Promise<void>;
  getCollab(id: string): Promise<CollabDoc | null>;
  updateCollab(id: string, change: (collab: CollabDoc) => CollabDoc | null): Promise<CollabDoc>;
  // 利用者の、いま開いているコラボの印を書く（null で消す）。利用者がいなければ CloudError('refused')
  setUserCollab(uid: string, collabId: string | null): Promise<void>;
  // コラボのコード（数字 4 けた → コラボの印。collabCodes/{コード}。v0.90.0）。
  // take = 空き、または期限（until）が切れた行なら、取って true（割り込まれない）。find = 期限内の行の印。free = 自分の行なら消す
  takeCollabCode(code: string, collabId: string, now: number, until: number): Promise<boolean>;
  findCollabCode(code: string, now: number): Promise<string | null>;
  freeCollabCode(code: string, collabId: string): Promise<void>;
  // ── ひろば（v0.89.0）──
  // room = その ひろば の あいことば（無ければ、v0.102.0 で無くした 共通の ひろば に残ったドール。30 日で消える）
  putPlaza(doc: PlazaDoc, room?: string): Promise<void>;
  getPlaza(uid: string, room?: string): Promise<PlazaDoc | null>;
  deletePlaza(uid: string, room?: string): Promise<void>; // 無くても、失敗しない
  // rand >= from の投稿を、rand の小さい順に max 件
  pickPlaza(from: number, max: number, room?: string): Promise<PlazaDoc[]>;
  // ハートを出す（v0.94.0）: 自分のドールがあり、前のハートから gap ミリ秒たっていれば、heartAt = at にする。書いたら true
  // count = もらった数（hearts）も 1 ふやす（v0.96.0。ほかの子が贈ったとき）
  heartPlaza(uid: string, at: number, gap: number, room?: string, count?: boolean): Promise<boolean>;
  // heartAt > since のドールを、古い順に max 件
  listPlazaHearts(since: number, max: number, room?: string): Promise<PlazaDoc[]>;
  // key の付いた投稿（大きい絵のある投稿。v0.95.0）。無ければ null
  findPlazaByKey(key: string, room?: string): Promise<PlazaDoc | null>;
  // 新しい順に max 件（before があれば、createdAt < before の投稿から）
  listPlaza(max: number, before?: number, room?: string): Promise<PlazaDoc[]>;
  // ── フレンドひろば（v0.92.0）──
  // 作る。同じ あいことば が、もうあれば false（書かない）
  createRoom(room: RoomDoc): Promise<boolean>;
  getRoom(id: string): Promise<RoomDoc | null>;
  // 読んで直す（null を返したら、書かない）。無ければ CloudError('refused')
  updateRoom(id: string, change: (room: RoomDoc) => RoomDoc | null): Promise<void>;
  // ひろばと、その下のドール・チャット・おてがみ・mailbox の記録を消す（無くても、失敗しない）
  deleteRoom(id: string): Promise<void>;
  // 新しい順に max 件（before があれば、createdAt < before から）
  listRooms(max: number, before?: number): Promise<RoomDoc[]>;
  // lastAt < before の ひろば を、古い順に max 件
  listRoomsIdleBefore(before: number, max: number): Promise<RoomDoc[]>;
  // 利用者の印。利用者がいなければ CloudError('refused')
  setUserRoom(uid: string, roomId: string | null): Promise<void>;
  setUserPlazaRooms(uid: string, roomIds: string[]): Promise<void>; // 空なら、消す
  // 利用者の「ドールを出している ひろば」を、読んで書くまで ひと続きで変える。返り値は、変えたあとの並び（利用者がいなければ、空）
  changeUserPlazaRooms(uid: string, change: (now: string[]) => string[]): Promise<string[]>;
  // 利用者の ひろば を、ひと続きで決める: もう ひろば（記録のある物）を持っていれば、その ID を返す。無ければ roomId を書いて、それを返す
  claimUserRoom(uid: string, roomId: string): Promise<string>;
  // createdAt < before の投稿を、古い順に max 件
  listPlazaBefore(before: number, max: number): Promise<PlazaDoc[]>;
  // ひろばに出せない印を、付け外しする。利用者がいなければ CloudError('refused')
  setPlazaBlocked(uid: string, blocked: boolean): Promise<void>;
  // ── ひろばの言葉（v0.96.0）──
  addChat(doc: Omit<ChatDoc, 'id'>): Promise<string>;
  // at > since の、新しい max 件を、古い順で
  listChat(room: string, since: number, max: number): Promise<ChatDoc[]>;
  getChat(room: string, id: string): Promise<ChatDoc | null>;
  deleteChat(room: string, id: string): Promise<void>;
  deleteChatBy(room: string, uid: string): Promise<void>;
  // 新しい keep 件より古い分を消す（1 回に max 件まで）
  pruneChat(room: string, keep: number, max: number): Promise<void>;
  // 全部の ひろば から、その人の分
  listChatOf(uid: string, max: number): Promise<ChatDoc[]>;
  addMail(doc: Omit<MailDoc, 'id'>): Promise<string>;
  // その 2 人の、新しい max 件を、古い順で
  listMail(room: string, pair: string, max: number): Promise<MailDoc[]>;
  deleteMailPair(room: string, pair: string): Promise<void>;
  deleteMail(room: string, id: string): Promise<void>;
  listMailBefore(before: number, max: number): Promise<MailDoc[]>;
  getMailbox(room: string, uid: string): Promise<MailboxDoc | null>;
  // 読んで書くまで ひと続き。null を返したら、書かない。返り値は、そのあとの記録
  changeMailbox(room: string, uid: string, change: (box: MailboxDoc | null) => MailboxDoc | null): Promise<MailboxDoc | null>;
  findMailboxByPid(room: string, pid: string): Promise<MailboxDoc | null>;
  listMailboxesOf(uid: string, max: number): Promise<MailboxDoc[]>;
  // その ひろば に いる人（in。ドールを出している）の分
  listMailboxesIn(room: string, max: number): Promise<MailboxDoc[]>;
  listMailboxesIdleBefore(before: number, max: number): Promise<MailboxDoc[]>;
  deleteMailbox(room: string, uid: string): Promise<void>;
  // 利用者の「うけとらない」を、ひと続きで変える。返り値は、変えたあとの並び（利用者がいなければ、空）
  changeUserMuted(uid: string, change: (now: string[]) => string[]): Promise<string[]>;
  addReport(doc: Omit<ReportDoc, 'id'>): Promise<string>;
  // 新しい順に max 件（before があれば、at < before から）
  listReports(max: number, before?: number): Promise<ReportDoc[]>;
  deleteReport(id: string): Promise<void>;
  // 写せた絵の名前を書く。通報が、もう消えていたら false
  setReportPics(id: string, pics: ReportPic[]): Promise<boolean>;
  listReportsBefore(before: number, max: number): Promise<ReportDoc[]>;
  // 1 回使ったと数える（kind = 何の数か）。その日（day）の上限（perDay）に達していたら CloudError('limit')（数は増えない）
  countUse(kind: CountKind, uid: string, day: string, perDay: number): Promise<void>;

  // ── 支払い（買ったチケットを、財布に足す・取り戻す）──
  // Checkout を作ったあとに書く
  putPurchase(p: PurchaseDoc): Promise<void>;
  // まだ無いときだけ書く（書いたら true）。もうあれば、何も変えない
  createPurchase(p: PurchaseDoc): Promise<boolean>;
  getPurchase(id: string): Promise<PurchaseDoc | null>;
  // その人の、支払いページを開いたまま（open）のサブスクの申し込み
  listOpenSubs(uid: string): Promise<PurchaseDoc[]>;
  // 支払いページを開いたまま（open）の、全部の申し込み
  listOpenPurchases(uid: string): Promise<PurchaseDoc[]>;
  // サブスクの写し（書くときは丸ごと上書き。読むのは、終わったものも含めて全部）
  putSubscription(s: SubscriptionDoc): Promise<void>;
  listSubscriptions(uid: string): Promise<SubscriptionDoc[]>;
  // 支払い済みにして、買った分を財布に足す（1 つの取り引き）。open なら lot {id, tickets, left: tickets, boughtAt: paidAt, expiresAt}・paid・台帳 buy:{id}。
  // もう paid なら added 0。expired でも、支払い済みと言われたら足す（30 分を過ぎて払えたとき）。無ければ null
  fulfillPurchase(id: string, paidAt: number, now: number): Promise<{ added: number; purchase: PurchaseDoc } | null>;
  // open のときだけ expired にする
  expirePurchase(id: string): Promise<void>;
  // 買った分から、target - reclaimed 枚を取り戻す（1 つの取り引き。大きくなるときだけ。lot の left より多くは取らない）。台帳 refund-paid:{id}。取った枚数を返す
  reclaimPurchase(id: string, target: number, now: number): Promise<number>;
  // paid で、まだアプリに伝えていない支払い
  listUnannounced(uid: string): Promise<PurchaseDoc[]>;
  markAnnounced(id: string): Promise<void>;
  // 支払いページを 1 回作ったと数える。その日（day）の上限（perDay）に達していたら CloudError('limit')（数は増えない）
  countCheckout(uid: string, day: string, perDay: number): Promise<void>;
  // 最初に配る分（ようこそ）を配る（1 つの取り引き）。welcomed が無ければ free に n 枚・welcomed・台帳 welcome。足した枚数（もう配っていれば 0）
  markWelcome(uid: string, n: number, now: number): Promise<number>;

  // ── アカウントを消す（leave.ts）──
  putLeaving(doc: LeavingDoc): Promise<void>;
  getLeaving(uid: string): Promise<LeavingDoc | null>;
  listLeaving(now: number, max: number): Promise<LeavingDoc[]>; // next が来たものを、早い順
  deleteLeaving(uid: string): Promise<void>;
  putOnce(mark: string, doc: OnceDoc): Promise<void>; // もうあれば、blocked は残して、at を新しくする
  getOnce(mark: string): Promise<OnceDoc | null>;
  deleteOnceBefore(before: number): Promise<void>;
  deletePaymentsBefore(before: number): Promise<void>; // 古い購入（createdAt）・サブスク（updatedAt。0 = まだ確かめていない、は残す）の記録
  deleteCountsBefore(day: string): Promise<void>; // 1 日の回数の記録（利用者ごと）のうち、day より前の日のもの
  // その人の記録を、全部消す（何度でも同じ）: 利用者とその下・利用者コード・知らせの宛先・合い言葉・交換・くばる・コラボ（参加した分も）・
  // できなかった記録・回数の記録。ほかの人の記録からも、その人の番号を外す（もらった人の一覧は、数が変わらないように 'gone' に替える）。
  // 残すのは、購入・サブスク（帳簿）と、通報（90 日）。服の絵は、先に deleteItem で消しておく。
  // **新しい記録に uid を書いたら、ここにも足す**（leave.test.ts が、消し残しを見つける）
  eraseUser(uid: string): Promise<void>;

  // ── ぶんせき（管理者だけ。読むだけ）──
  // 全部の利用者（limit 件まで。並びは決まっていない）
  listAllUsers(limit: number): Promise<{ uid: string; user: UserDoc }[]>;
  // 全部の利用者の仕事（limit 件まで。並びは決まっていない）
  listAllJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]>;
  // spendImage が数えた枚数（key = spendImage の day。`{日付}` = サーバー全体、`{日付}:{uid}` = その人）
  listImageUsage(): Promise<{ key: string; count: number }[]>;
  // AI の使用量を足す（day の文書の、名前ごとの数に足す。aiUsage.ts）
  addAiUsage(day: string, adds: Record<string, number>): Promise<void>;
  // できなかった品目の記録（調べもの用）。足す・新しい順に limit 件まで読む
  addFailure(doc: FailureDoc): Promise<void>;
  // 作者への連絡の印（system/alert-{わけ}）。前の連絡から gapMs たっていれば、いまの時刻を書いて true（同時に呼ばれても、true は 1 つ）
  claimAlert(kind: string, now: number, gapMs: number): Promise<boolean>;
  releaseAlert(kind: string): Promise<void>;
  lastAlert(kind: string): Promise<number | null>;
  // といあわせ・ようぼう（v0.112.0）。一覧は新しい順
  addInquiry(doc: Omit<InquiryDoc, 'id'>): Promise<string>;
  listInquiries(max: number, before?: number): Promise<InquiryDoc[]>;
  deleteInquiry(id: string): Promise<void>;
  deleteInquiriesBefore(before: number): Promise<void>;
  listFailures(limit: number): Promise<FailureDoc[]>;
  listAiUsage(): Promise<{ day: string; counts: Record<string, number> }[]>;
  // 支払い（limit 件まで）
  listPurchases(limit: number): Promise<PurchaseDoc[]>;
}

// 絵の置き場
export interface CloudFiles {
  put(path: string, data: Buffer, contentType: string): Promise<void>;
  get(path: string): Promise<Buffer | null>;
  // prefix で始まるパスを全部消す
  removeAll(prefix: string): Promise<void>;
}
