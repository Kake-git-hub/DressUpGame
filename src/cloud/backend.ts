/**
 * アプリの中のスタジオの「裏側」の形
 *
 * アプリは、裏側をこの形としてだけ知る。本物は Firebase（段階 E3）、テストと開発は端末の中だけで動く偽物（fakeBackend.ts）。
 * チケットの残り・生成・保存は、どれも裏側が決める（アプリの側では増減しない）。
 */
import type { WireInquiry, WireLeave, WireLeaveLook, PlazaPostStatus, RoomOpenStatus, TalkStatus, WireNotices, WirePushTest } from './wire';
import type { ItemFit } from '../engine/fit';
import type { ManifestItem } from '../content/manifest';
import type { StudioAccount } from './account';
import { BACKGROUND_CATEGORY, COLLAB_FILE, GROUP_FILE, POSE_CATEGORY } from './wire';
import type { WireAdminInquiries, CollabStatus, WireCollabStyle, GroupPoseId, GroupThemeId, PayRefusal, PhotoLookId, PoseId, ShareStatus, TradeRefusal, UserOutfit, WirePurchase, WireShop, WireStats, WireSub, WireTrade } from './wire';
import { tm } from '../i18n/core';

export interface StudioUser {
  userCode: string; // 作者に伝えると、チケットや服を届けてもらえる短い文字列
  tickets: number; // 使える枚数（配った分と、期限内の買った分）
  free: number; // 配った分
  lots: { count: number; left: number; expiresAt: number }[]; // 買った分（期限内で、残りがあるものだけ。期限の早い順）
  admin: boolean;
  albumMax: number; // アルバムの上限（ALBUM_MAX + ふやした分。古いサーバーなら ALBUM_MAX）
  nick?: string; // なまえ（v0.103.0。ひろば・コラボに出る）。空 = ログインしているのに、まだ決めていない（聞く）。無い = ログインしていない・古いサーバー（聞かない）
}

// remake（v0.71.0）= 自分の服 1 点を、もとの絵とコメントで作り直して、新しい 1 点にする（dollId・theme・styleId は見ない）
// 何を作るか: カテゴリを 1 つ選んで 1 点、カテゴリをいくつか選んでセット、そのドール用の背景を 1 枚、または、着せた姿を、ポーズをつけて 1 枚
export type StudioTarget = { kind: 'category'; categoryId: string } | { kind: 'remake'; itemId: string; comment: string } | { kind: 'set'; categoryIds: string[] } | { kind: 'background'; plaza?: true } | { kind: 'pose'; poseId: PoseId; look?: PhotoLookId } | { kind: 'group'; itemIds: string[]; pose?: GroupPoseId; poseText?: string; theme?: GroupThemeId; themeText?: string; look?: PhotoLookId };

// 背景の印（仕事の品目の categoryId・できた背景の item.category）と、画面に出す名前
export { BACKGROUND_CATEGORY };
export const BACKGROUND_LABEL = 'はいけい';
// 自分の背景か（服と同じ形で届く。カテゴリが、背景の印）
export const isBackgroundItem = (item: { item: { category: string } }): boolean => item.item.category === BACKGROUND_CATEGORY;

// ポーズの印（仕事の品目の categoryId・できた絵の item.category）と、できなかった知らせ・作りかけの一覧に出す名前
export { POSE_CATEGORY };
export const POSE_LABEL = 'しゃしん';
// 自分のポーズの絵か（服と同じ形で届く。カテゴリが、ポーズの印）
export const isPoseItem = (item: { item: { category: string } }): boolean => item.item.category === POSE_CATEGORY;
// 集合写真か（ポーズの絵のうち、絵の名前が集合写真の印のもの。アルバムには出るが、次の集合写真には選べない）
export const isGroupItem = (item: { item: { category: string; image: { file: string } } }): boolean => isPoseItem(item) && (item.item.image.file === GROUP_FILE || item.item.image.file === COLLAB_FILE);
// コラボの写真か（v0.80.0。集合写真のうち、べつの利用者と作ったもの。isGroupItem も真）
export const isCollabItem = (item: { item: { category: string; image: { file: string } } }): boolean => isPoseItem(item) && item.item.image.file === COLLAB_FILE;

export interface SetRef {
  id: string;
  name: string;
}

export interface StudioCandidate {
  index: number;
  name: string;
  categoryId: string;
  // waiting = 順番待ち、working = 作成中、kept = 自分の服になった（itemId）、failed = できなかった（チケットは戻る）
  status: 'waiting' | 'working' | 'kept' | 'failed';
  notes: string[]; // 検品で気づいたこと・失敗の理由（日本語）
  itemId?: string; // できた服（自分の服）の ID
}

export interface StudioJob {
  id: string;
  dollId: string;
  set?: SetRef;
  done: boolean; // 全部の候補が、服になった・できなかった、のどちらかになった
  candidates: StudioCandidate[];
  tickets: number; // 使った枚数（戻した分を引いたあと）
  createdAt: number;
  mirror?: boolean; // コラボの、さそわれた側の仕事（チケットは使っていない。できなくても、戻る分は無い）
}

/**
 * 自分の服 1 点。item は、公開の一覧（manifest）の服と同じ形。
 * item の中の絵の名前（image.file・thumb・back.file など）は、files の名前（そのまま）。
 */
export interface MyItem {
  id: string; // `my:` で始まる（公開の服と重ならない）
  dollId: string;
  item: ManifestItem;
  files: Record<string, Blob>;
  set?: SetRef;
  createdAt: number;
  // どの利用者の服か（利用者コード）。端末の控えをサーバーに合わせるとき、ほかの利用者だったころの服を消さないために持つ
  owner?: string;
  hue: number; // 既定の色（色スライダーの角度。-180〜180。0 = もとの色）
  order: number; // 並び順（大きいほど先。作ったときは createdAt）
  updatedAt: number; // 名前・色・並び順を最後に変えた時刻
  notes: string[]; // 検品で気づいたこと（注意あり）
  fit?: ItemFit; // はじめの位置（クローゼットで決める。無ければ、もとの位置）
}
// 一覧に載る中身（絵は含まない）
export type MyItemInfo = Omit<MyItem, 'files' | 'owner'>;

// gone = このアカウントは、消してある（消しているところ）。端末も片付ける（account.ts の leftElsewhere）
// old-server = サーバーが古い版（生成を、サーバーの列で進めない版）。作者が載せ直すまで、作れない
export type BackendErrorCode = 'offline' | 'no-tickets' | 'limit' | 'refused' | 'unknown' | 'old-server' | 'gone';
export class BackendError extends Error {
  readonly code: BackendErrorCode;
  // 結果が分からない失敗（返事が届かなかった、など。サーバーの側では、もう済んでいるかもしれない）。
  // false なら、サーバーが理由つきで断った = 何も起きていない、と言い切れる
  readonly uncertain: boolean;
  // 交換を断られたときの理由（サーバーが `trade:{理由}` で返したもの）
  readonly tradeRefusal?: TradeRefusal;
  // 支払いを断られたときの理由（サーバーが `pay:{理由}` で返したもの）
  readonly payRefusal?: PayRefusal;
  constructor(code: BackendErrorCode, message: string, options: { uncertain?: boolean; tradeRefusal?: TradeRefusal; payRefusal?: PayRefusal } = {}) {
    // サーバーの文は日本語。ここで画面の言葉にする（先に付いている `trade:{理由} ` などの印は、読む側のために残す）
    const mark = /^(?:trade|pay):\S+\s*/.exec(message)?.[0] ?? '';
    super(mark + tm(message.slice(mark.length)));
    this.code = code;
    this.uncertain = options.uncertain ?? false;
    if (options.tradeRefusal) this.tradeRefusal = options.tradeRefusal;
    if (options.payRefusal) this.payRefusal = options.payRefusal;
  }
}
export const OLD_SERVER_MESSAGE = 'サーバーが古い版です（作者が載せ直す必要があります）';

// adopt の答え。done = 移した（数は、いま移した分。もう移ったあとなら 0）、wait = 匿名のうちは移さない、used = ほかの人が使った合い言葉、
// unknown = 知らない（もう使い終わった）合い言葉、refused = 移せない利用者
export interface AdoptAnswer {
  status: 'done' | 'wait' | 'used' | 'unknown' | 'refused';
  tickets: number;
  items: number;
}

// 交換に出ている服 1 点（絵は、サムネイルだけ）
export interface TradeItem {
  id: string;
  dollId: string;
  name: string;
  categoryId: string;
  hue: number;
  thumb: Blob;
}
// くばる（v0.77.0）
export type ShareOpened = { status: 'ok'; code: string; left: number } | { status: 'not-movable' | 'limit' };
export interface ShareView {
  status: ShareStatus;
  item?: TradeItem;
}
export type ShareTaken = { status: 'ok'; itemId: string } | { status: Exclude<ShareStatus, 'ok'> | 'limit' };

// コラボ（v0.80.0）
// short = 相手に伝えるコード（数字 4 けた。v0.90.0。古いサーバーでは無い）
export type CollabOpened = { status: 'ok'; code: string; short?: string } | { status: 'pick' | 'no-tickets' | 'limit' | 'busy' };
// failed = 使われたが、写真を作れなかった（v0.96.9。同じ写真・お題で さそい直せる）
export type CollabMine = { status: 'open'; code: string; short?: string; itemIds: string[] } | { status: 'joined'; jobId: string; name?: string } | { status: 'failed'; code: string; itemIds: string[]; style: WireCollabStyle } | null;
export interface CollabView {
  status: CollabStatus;
  code?: string; // 長い印（4 けたのコードで見たときも、参加は、これで頼む。v0.90.0）
  photos?: Blob[]; // さそった人の写真（v0.90.0 のサーバーからは、大きい絵。その前はサムネイル）
  style?: WireCollabStyle; // さそった人が決めた お題（v0.90.0）
  secret?: true; // お題は ひみつ（style は無い。v0.106.0）
  hidePhotos?: true; // 写真は ひみつ（photos は空。v0.107.0）
  name?: string; // さそった人の なまえ（v0.103.0）
}
export type CollabJoined = { status: 'ok'; jobId: string } | { status: Exclude<CollabStatus, 'ok'> };

// 交換の様子。服は、絵つき（TradeItem）で持つ
export interface TradeState extends Omit<WireTrade, 'mine' | 'theirs'> {
  mine?: TradeItem;
  theirs?: TradeItem;
}

export interface StudioBackend {
  // Google のアカウントでのログイン・ログアウト（段階 ③-a）
  readonly account: StudioAccount;
  // 利用者を確かめる（初めてなら作る）。サーバーが古い版なら BackendError('old-server')
  signIn(): Promise<StudioUser>;
  // なまえを決める・変える（v0.103.0。ログインした人だけ）。refused = 空・長すぎる。サーバーが NICK_API 未満なら BackendError('old-server')
  setNick(nick: string): Promise<'ok' | 'guest' | 'refused'>;
  // といあわせ・ようぼう を、作者に送る（v0.112.0）。mail = 返事がほしい人が書いたアドレス
  sendInquiry(input: { text: string; mail?: string; version: string; device: string }): Promise<WireInquiry['status']>;
  // アカウントを消す（v0.110.0）。canLeave = 使える版、leaveLook = 消える物の数、leave = 消す（もう一度呼ぶと、続きから）
  canLeave(): Promise<boolean>;
  leaveLook(): Promise<WireLeaveLook>;
  // bought = 画面に見せた、買ったチケットの数（増えていたら、消さずに paid が返る）
  leave(bought?: number): Promise<WireLeave>;
  // チケットの残りなどが変わったら知らせる。返り値を呼ぶと、知らせを止める
  onUser(listener: (user: StudioUser) => void): () => void;
  // 生成を始める。チケットは、ここで引かれる（できなかった品目の分は、あとで戻る）。
  // 返ってきたあとは、アプリを閉じても、サーバーが最後まで進める。できた服は、自動で自分の服になる
  // 集合写真の頼み（target.kind = 'group'）は、自分のポーズの絵の ID を 2〜4 つ（絵は送らない。dollId・theme・styleId は見ない）
  // ポーズの頼みは、着せた姿の絵（picture = PNG の base64。data: の前置きなし）を付ける。poseText は、じゆうにのときだけ
  startJob(input: { dollId: string; theme: string; styleId: string; target: StudioTarget; picture?: string; poseText?: string; color?: string }): Promise<{ jobId: string; cost: number }>;
  // 背景を作れるか（つないだサーバーの版が BG_API 以上か）。作れないサーバーでは、「はいけい」を出さない
  canMakeBackground(): Promise<boolean>;
  // ポーズを作れるか（つないだサーバーの版が POSE_API 以上か）。作れないサーバーでは、ポーズの入り口を出さない
  canPose(): Promise<boolean>;
  // 「そのまま」の写真（PNG の base64。data: の前置きなし）を、AI を使わずに、アルバムに入れる。チケットは使わない。アルバムがいっぱいなら BackendError('refused')
  savePhoto(input: { dollId: string; picture: string }): Promise<MyItemInfo>;
  // 「そのまま」をアルバムに入れられるか（つないだサーバーの版が ASIS_API 以上か）。入れられないサーバーでは、いままでどおり端末に保存する
  canSavePhoto(): Promise<boolean>;
  // アルバムの枚数をふやせるか（つないだサーバーの版が ALBUM_MORE_API 以上か）。ふやせないサーバーでは、「＋5」を出さない
  canAlbumMore(): Promise<boolean>;
  // チケット 1 枚で、アルバムの上限を ALBUM_STEP 枚ふやす（ずっと残る）。足りなければ BackendError('no-tickets')。返り値は、ふやしたあとの利用者
  addAlbumRoom(): Promise<StudioUser>;
  // 集合写真を作れるか（つないだサーバーの版が GROUP_API 以上か）
  canGroup(): Promise<boolean>;
  // 集合写真のポーズ・テーマを選べるか（つないだサーバーの版が GROUP_STYLE_API 以上か）。選べないサーバーでは、選ぶ札を出さない
  canGroupStyle(): Promise<boolean>;
  // 写真の画風（target.look。v0.64.0）を知っているサーバーか。古いサーバーには、画風のタイルを出さない・look を送らない
  canPhotoLook(): Promise<boolean>;
  // 「つくる」のメインカラー（startJob の color。v0.67.0）を知っているサーバーか。古いサーバーには、色のボタンを出さない・color を送らない
  canMainColor(): Promise<boolean>;
  // メインカラーの「にじいろ」を知っているサーバーか（v0.78.0）。false なら、にじいろ のボタンを出さない
  canRainbowColor(): Promise<boolean>;
  // メインカラーを複数（color に、id をカンマでつなぐ。v0.83.0）選べるサーバーか。古いサーバーでは、1 つだけ選ばせる
  canMultiColor(): Promise<boolean>;
  // 「つくる」の絵柄「おりがみ」（v0.73.0）を知っているサーバーか。古いサーバーは、知らない絵柄をアニメで描くので、タイルを出さない
  canOrigamiStyle(): Promise<boolean>;
  // 進み具合を知らせる。返り値を呼ぶと、知らせを止める
  watchJob(jobId: string, listener: (job: StudioJob) => void): () => void;
  // まだ見ていない仕事（作りかけ + 終わって、結果をまだ見ていないもの）。新しい順
  openJobs(): Promise<StudioJob[]>;
  // 結果（できた・できなかった）を見た、の印を付ける（次からは openJobs に出ない）
  ackJob(jobId: string): Promise<void>;
  // 自分の服の一覧（サーバーにあるもの全部。絵は含まない）
  listMyItems(): Promise<MyItemInfo[]>;
  // 自分の服 1 点を、絵ごと取る
  fetchMyItem(id: string): Promise<MyItem>;
  // 名前・既定の色・はじめの位置を変える（fit: null = もとの位置にもどす）。
  // fit は、サーバーが FIT_API 未満なら BackendError('old-server')
  // category は、同じドールのカテゴリへ移す（v0.70.0）。移した先に合わせて、サーバーが、隠す所（item.hide）を付け外しし、セットの印を外す。
  // 絵（隠す所）が変わるので、呼んだあとは、fetchMyItem で絵ごと取り直す。サーバーが CATEGORY_API 未満なら BackendError('old-server')
  // dollId は、べつのドールへ移す（v0.76.0。カテゴリは、そのまま）。隠す所は、移した先のドールの形に作り直す。呼んだあとは、fetchMyItem で絵ごと取り直す。サーバーが MOVE_DOLL_API 未満なら BackendError('old-server')
  updateMyItem(id: string, change: { name?: string; hue?: number; fit?: ItemFit | null; category?: string; dollId?: string }): Promise<MyItemInfo>;
  // べつのドールへ移せるか（つないだサーバーの版が MOVE_DOLL_API 以上か）
  canMoveDoll(): Promise<boolean>;
  // カテゴリを変えられるか（つないだサーバーの版が CATEGORY_API 以上か）
  canChangeCategory(): Promise<boolean>;
  // リメイクできるか（つないだサーバーの版が REMAKE_API 以上か）。できないサーバーでは、「リメイク」を出さない
  canRemake(): Promise<boolean>;
  // ---- じぶんのセット（v0.71.0）。サーバーが OUTFIT_API 未満なら、どれも BackendError('old-server')。どれも、変えたあとの一覧（新しい順）を返す ----
  canOutfits(): Promise<boolean>;
  listOutfits(): Promise<UserOutfit[]>;
  // 足す（同じ ID は上書き）。updatedAt は、サーバーが付ける
  saveOutfit(outfit: Omit<UserOutfit, 'updatedAt'>): Promise<UserOutfit[]>;
  deleteOutfit(id: string): Promise<UserOutfit[]>;
  // はじめの位置を使えるか（つないだサーバーの版が FIT_API 以上か）
  canFit(): Promise<boolean>;
  // 並び順を変える（ids の先頭ほど、先に並ぶ）。返り値は、変えた服
  orderMyItems(ids: string[]): Promise<MyItemInfo[]>;
  deleteMyItem(id: string): Promise<void>;
  // 引き継ぎの合い言葉をもらう（匿名の利用者のうちに）。サーバーが古ければ BackendError('old-server')
  offerHandoff(): Promise<string>;
  // 合い言葉を出して、この利用者へ移してもらう
  adopt(word: string): Promise<AdoptAnswer>;
  // ---- 交換（2 台で、服を 1 点ずつ入れ替える）。サーバーが TRADE_API 未満なら、どれも BackendError('old-server')。
  // 断られたときは BackendError('refused') で、tradeRefusal に理由が入る ----
  // 自分の服を 1 点出して、交換を始める（合い言葉つき）
  tradeOpen(itemId: string): Promise<{ tradeId: string; code: string }>;
  // 始めた交換の合い言葉を、もう一度もらう
  tradeCode(tradeId: string): Promise<string>;
  // 相手の合い言葉を読んで、相手の交換に入る
  tradeClaim(code: string): Promise<{ tradeId: string }>;
  // 読んだ交換に、自分の服を出す
  tradeJoin(tradeId: string, itemId: string): Promise<void>;
  // 交換の様子を聞く
  trade(tradeId: string): Promise<TradeState>;
  // 「はい」を押す。2 人とも押すと、入れ替わる
  tradeAccept(tradeId: string): Promise<TradeState>;
  // 交換をやめる
  tradeCancel(tradeId: string): Promise<void>;
  // 交換を使えるか（つないだサーバーの版が TRADE_API 以上か）
  canTrade(): Promise<boolean>;

  // ---- くばる（v0.77.0。服のコピーを、リンクで配る）。断られたときは、エラーではなく、返事の status。サーバーが SHARE_API 未満なら BackendError('old-server') ----
  // くばれるか（つないだサーバーの版が SHARE_API 以上か）
  canShare(): Promise<boolean>;
  // リンクの印を作る（同じ服なら、同じ印）。left = あと何人に配れるか
  shareOpen(itemId: string): Promise<ShareOpened>;
  // リンクの中身（もらう前に見せる）
  shareView(code: string): Promise<ShareView>;
  // もらう。ok なら、itemId の服が、自分の服に増えている（refresh で届く）
  shareTake(code: string): Promise<ShareTaken>;

  // ---- ひろば（v0.89.0。着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める）。サーバーが ROOM_API 未満なら BackendError('old-server') ----
  // 出す（出し直すと、入れ替わる）。picture = 背景なしの絵の data URL。guest = ログインが要る、limit = 今日の回数の上限、refused = 受け取れない
  // room = その ひろば の あいことば（v0.102.0 から、いつも要る。共通の ひろば は無くした）。gone = その ひろば は、もう無い
  // big = 大きい絵（v0.95.0。ドールを押した人だけが、あとから取る。古いサーバーは、捨てる）
  plazaPost(input: { dollId: string; picture: string; big?: string; room: string }): Promise<PlazaPostStatus>;
  // 自分のドールを、ひろばから下げる
  plazaLeave(room: string): Promise<void>;
  // ひろばのドール（自分のドールがあれば先頭。ほかは、開くたびに選び直される）と、背景の印
  plazaView(room: string): Promise<PlazaView>;
  // 大きい絵（v0.95.0。data URL）。key = plazaView のドールの key。無い・古いサーバーなら null
  plazaBig(key: string, room: string): Promise<string | null>;
  // ハート（v0.94.0）が使えるサーバーか（HEART_API 以上）
  canHeart(): Promise<boolean>;
  // heart = 自分のドールからハートを出す。since = 前の返事の now あたり（これより新しいハートを返す）。使えないサーバーなら、空
  // v0.96.0: heartTo = そのドール（key）にハートを贈る。chatSince = フレンドひろば の言葉も聞く（これより新しい言葉）
  // bye = その ひろば を見るのをやめた（すぐあとのコメントから、通知で知らせてもらう。v0.101.0）
  plazaPulse(input: { room: string; heart?: boolean; heartTo?: string; since?: number; chatSince?: number; bye?: true }): Promise<PlazaPulse>;
  // ---- ひろばの言葉（v0.96.0。フレンドひろば の チャット・おてがみ。ドールを出している子だけ）。サーバーが CHAT_API 未満なら、canChat が false（呼ぶと BackendError('old-server')）----
  canChat(): Promise<boolean>;
  chatSend(room: string, text: string): Promise<TalkStatus>;
  chatLog(room: string): Promise<PlazaChatLine[]>;
  chatRemove(room: string, id: string): Promise<void>; // 作った子だけ
  // to・withPid・pid = plazaView のドールの pid
  mailSend(room: string, to: string, text: string): Promise<TalkStatus>;
  mailList(room: string): Promise<PlazaMailThread[]>;
  mailRead(room: string, withPid: string): Promise<{ lines: PlazaMailLine[]; here: boolean }>;
  plazaMute(room: string, pid: string): Promise<void>;
  // doll = ドールの印（key）。pid = その子の印（見ている間に出し直したときに、探すため）。doll は canReportPicture のときだけ（v0.111.0）
  plazaReport(room: string, what: { chat: string } | { mail: string } | { doll: string; pid?: string }): Promise<'ok' | 'limit' | 'refused'>;
  // 絵の通報（v0.111.0）: 自分が作った服・写真・背景の絵を、作者に知らせる
  canReportPicture(): Promise<boolean>;
  reportItem(itemId: string): Promise<'ok' | 'limit' | 'refused'>;
  roomChat(on: boolean): Promise<void>; // 作った子: おはなし の入り切り
  roomOut(pid: string): Promise<void>; // 作った子: ひろばから出す
  // 背景の絵（data URL。無ければ null）。at = plazaView の stage.at（同じ絵は、取り直さない）
  plazaStage(room: string, at: number): Promise<string | null>;

  // ---- フレンドひろば（v0.92.0。あいことばで入る ひろば。1 人 1 つ作れる）。サーバーが ROOM_API 未満なら BackendError('old-server') ----
  canRoom(): Promise<boolean>;
  // 作る（もうあれば、その あいことば）。guest = ログインが要る、limit = 今日の回数の上限、refused = 作れない
  roomOpen(): Promise<{ status: RoomOpenStatus; code?: string }>;
  // 自分の作った ひろば（無ければ code は null）
  roomMine(): Promise<{ code: string | null; background: boolean }>;
  roomClose(): Promise<void>;
  // 背景を選ぶ（itemId = 手持ちの「はいけい」。null = なし）。gone = ひろばが無い、refused = その絵は使えない
  roomBackground(itemId: string | null): Promise<'ok' | 'gone' | 'refused'>;

  // ---- コラボ（v0.80.0。べつの利用者 2 人の写真で、集合写真を 1 枚。チケットは、さそった人だけ）。断られたときは、返事の status。サーバーが COLLAB_API 未満なら BackendError('old-server') ----
  canCollab(): Promise<boolean>;
  // コラボのコード（数字 4 けた。v0.90.0）が使えるサーバーか（COLLAB_CODE_API 以上）
  canCollabCode(): Promise<boolean>;
  // お題を、あいてに見せないで さそえるサーバーか（COLLAB_SECRET_API 以上。v0.106.0）
  canCollabSecret(): Promise<boolean>;
  // 写真（キャラ）を、あいてに見せないで さそえるサーバーか（COLLAB_HIDE_API 以上。v0.107.0）
  canCollabHide(): Promise<boolean>;
  // secret = お題（ポーズ・画風）を、hidePhotos = 写真を、あいてに見せない
  // さそう: 自分の写真 1〜2 枚と、ポーズ・画風で、リンクの印を作る（チケットは、相手が参加した時に 1 枚）。前のリンクは、使えなくなる
  collabOpen(input: { itemIds: string[]; pose?: GroupPoseId; poseText?: string; look?: PhotoLookId; secret?: true; hidePhotos?: true }): Promise<CollabOpened>;
  // 自分のリンク（まだ使われていない = open、使われて、結果をまだ見ていない = joined）
  collabMine(): Promise<CollabMine>;
  collabCancel(code: string): Promise<void>;
  // さそわれた側: リンクの中身を見る（code は、長い印か、数字 4 けたのコード）・自分の写真 1〜2 枚で参加する（ok の jobId は、自分の側の仕事）
  collabView(code: string): Promise<CollabView>;
  collabJoin(code: string, itemIds: string[]): Promise<CollabJoined>;
  // ---- 支払い（チケットを買う）。サーバーが PAY_API 未満なら、どれも BackendError('old-server')。
  // 断られたときは BackendError('refused') で、payRefusal に理由が入る ----
  // 買えるか（つないだサーバーの版が PAY_API 以上か）
  canPay(): Promise<boolean>;
  // お店の様子（買えるか・パック・まだ伝えていない支払い）
  shop(): Promise<WireShop>;
  // 支払いのページを作る。url へ移ると、支払える
  checkout(pack: string, adultAt: number, agreedAt: number): Promise<{ session: string; url: string; expiresAt: number }>;
  // サブスク（毎月チケットが届く。shop の plan）の、申し込みのページを作る。戻ったあとは、checkout と同じ（purchase で聞く）
  subscribe(plan: string, adultAt: number, agreedAt: number): Promise<{ session: string; url: string; expiresAt: number }>;
  // サブスクをやめる（次の支払いから止まる = ending。支払いができていなければ、すぐ終わる = null）
  cancelSub(): Promise<WireSub | null>;
  // 支払いの様子を聞く（済んでいれば、サーバーがチケットを足す。足した分は added）
  purchase(session: string): Promise<WirePurchase>;
  // 足されたことを伝えた、の印を付ける（次からは shop の announce に出ない）
  shopAck(session: string): Promise<void>;
  // 初めてログインしたときの、ようこそのチケットの枚数を知らせる（1 回だけ）。返り値を呼ぶと、知らせを止める
  onWelcome(listener: (tickets: number) => void): () => void;
  // 管理者だけ: 利用者コードの人に、チケットを count 枚配る（無料）。サーバーが古ければ BackendError('old-server')
  giveTickets(userCode: string, count: number): Promise<GiftAnswer>;
  // 管理者だけ（Google でログインした端末）: ぶんせき。サーバーが古ければ BackendError('old-server')
  adminStats(): Promise<WireStats>;
  // 管理者だけ（ログインした端末）: 届いた といあわせ・ようぼう を読む・済みにする（消す）。サーバーが古ければ BackendError('old-server')
  adminInquiries(before?: number): Promise<WireAdminInquiries>;
  adminInquiryDone(id: string): Promise<void>;
  // まだ見ていない もの（v0.97.0）。古いサーバー・失敗は「全部 false・rooms 空」（投げない）
  notices(): Promise<WireNotices>;
  // この端末で知らせを受ける。宛先（token）が取れない・公開鍵が無い・古いサーバーは 'unsupported'（op は呼ばない）
  pushOn(deviceId: string, registration: ServiceWorkerRegistration): Promise<'enabled' | 'unsupported'>;
  // この端末の宛先を消す。古いサーバーでは何もしない
  pushOff(deviceId: string): Promise<void>;
  // この端末が知らせを受ける宛先を持っているか。古いサーバーは false
  pushState(deviceId: string): Promise<boolean>;
  // ためしに、この端末へ 1 件送ってもらう（v0.103.2）
  pushTest(deviceId: string): Promise<WirePushTest>;
}

// 配った結果: 相手の利用者コード（アカウントへ移った人なら、移った先）と、配ったあとの枚数
export interface GiftAnswer {
  userCode: string;
  tickets: number;
}
// 1 回に配れる枚数の上限（サーバーと同じ）
export const GIFT_MAX = 100;
// 利用者コードの書き方をそろえる（大文字に。空白と - は取る）
export const normalizeUserCode = (code: string): string => code.trim().toUpperCase().replace(/[\s-]/g, '');

// 自分の服の並び順: order の大きい順（同じなら、新しい順 → ID）
export function byClosetOrder(a: { order: number; createdAt: number; id: string }, b: { order: number; createdAt: number; id: string }): number {
  return b.order - a.order || b.createdAt - a.createdAt || a.id.localeCompare(b.id);
}

// 何枚のチケットを使うか（1 点 = 1 枚。セットは、パーツの数だけ）
export const ticketCost = (target: StudioTarget): number => (target.kind === 'set' ? target.categoryIds.length : 1);
export const THEME_MAX = 60;
export const SET_MIN = 2;
export const SET_MAX = 6;
export const NAME_MAX = 20;
export const HUE_MIN = -180;
export const HUE_MAX = 180;

// ひろばのドール 1 体（picture = 絵の data URL。mine = 自分のドール）
// key = ハートの あて先（古いサーバーは、付けない）
export interface PlazaDoll {
  picture: string;
  mine: boolean;
  key?: string;
  big?: true; // 大きい絵がある（plazaBig で取る）
  pid?: string; // フレンドひろば での、その人の印（おてがみ の あて先。v0.96.0）
  hearts?: number; // もらったハートの数（v0.96.0）
  name?: string; // その人の なまえ（v0.103.0）
}
// ひろばのハート: now = サーバーの時刻。hearts = さいきん ハートを出したドール
// v0.96.0: hearts の n = そのドールが もらった数。chat = 新しい言葉（言葉を読める人が、chatSince を付けて聞いたときだけ）。mail = 読んでいない おてがみ の数
export interface PlazaPulse {
  now: number;
  hearts: { key: string; at: number; n?: number }[];
  chat?: PlazaChatLine[];
  mail?: number;
  chatOff?: boolean;
  chatAt?: number; // 次に聞くときの chatSince
  news?: boolean; // 開いてから、ほかの子のドールか、背景が変わった（v0.103.0）
}
export interface PlazaChatLine {
  id: string;
  pid: string;
  text: string;
  at: number;
  mine: boolean;
  name?: string; // 言った人の なまえ（v0.103.0）
}
export interface PlazaMailThread {
  pid: string;
  last: { text: string; at: number; mine: boolean };
  unread: number;
  here: boolean; // いま、その ひろば にドールを出している（送れる）
  name?: string; // 相手の なまえ（v0.103.0）
}
export interface PlazaMailLine {
  text: string;
  at: number;
  mine: boolean;
}
// ひろばの中身。status: gone = その あいことば の ひろば は無い ／ limit = 無い あいことば を、打ちすぎた。
// owner = 自分が作った ひろば。stage = 背景（at = 変えた時刻。horizon = 絵の高さに対する、地平線の位置）
export interface PlazaStage {
  at: number;
  horizon: number;
}
export interface PlazaView {
  status: 'ok' | 'gone' | 'limit';
  dolls: PlazaDoll[];
  owner: boolean;
  host?: string; // 作った子の なまえ（v0.103.0）
  stage: PlazaStage | null;
  // v0.96.0: now = サーバーの時刻。talk = 言葉を読める・送れる。chatOff = おはなし が切ってある。out = この ひろば から出された
  now?: number;
  talk?: boolean;
  box?: boolean; // ドールは無いが、前の おてがみ がある（読む・しらせる だけ）
  chatOff?: boolean;
  out?: boolean;
}
export type { PlazaPostStatus, RoomOpenStatus, TalkStatus } from './wire';
