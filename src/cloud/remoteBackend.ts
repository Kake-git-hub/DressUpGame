/**
 * 本物の裏側: サーバーの関数（functions/）を呼んで動く StudioBackend
 *
 * 通信そのものは「運び役」（StudioTransport。本物は firebaseTransport.ts）に任せ、ここは段取りだけを受け持つ:
 *   - 進み具合は、終わるまで、数秒おきに聞きに行く（アプリは、サーバーの置き場を直接は読めない）
 *   - 生成を進めるのは、サーバーの列。アプリは「進める」を呼ばない（閉じていても、最後まで進む）
 *   - 絵は base64 で届くので、保存用の Blob に直す
 */
import { ADMIN_INQUIRY_API, INQUIRY_API, LEAVE_API, REPORT_API, BIG_API, CHAT_API, HEART_API, NOTICE_API, ROOM_API, NICK_API } from './wire';
import { vapidKey } from './firebaseConfig';
import type { WireAdminInquiries, WireInquiry, WireLeave, WireLeaveLook, TalkStatus, WireNotices, WirePushTest, WireChatLine, WireMailLine, WireMailThread, WireTalk, WirePlazaPost, WirePlazaPulse, WirePlazaStage, WirePlazaView, WireRoomBackground, WireRoomMine, WireRoomOpen } from './wire';
import { browserAccountEnv, createAccount } from './account';
import type { AuthPort, StudioAccount } from './account';
import { BackendError, normalizeUserCode, OLD_SERVER_MESSAGE } from './backend';
import type { AdoptAnswer, GiftAnswer, MyItem, MyItemInfo, StudioBackend, StudioJob, StudioUser, TradeItem, TradeState } from './backend';
import { COLLAB_API, COLLAB_CODE_API, COLLAB_SECRET_API, COLLAB_HIDE_API, CATEGORY_API, MOVE_DOLL_API, SHARE_API, REMAKE_API, OUTFIT_API, ADOPT_API, ALBUM_MAX, ALBUM_MORE_API, ALBUM_STEP, ASIS_API, BG_API, FIT_API, GIFT_API, GROUP_API, GROUP_STYLE_API, PHOTO_LOOK_API, MAIN_COLOR_API, RAINBOW_COLOR_API, MULTI_COLOR_API, ORIGAMI_STYLE_API, MIN_API, PAY_API, POSE_API, STATS_API, TRADE_API } from './wire';
import { normalizeFit } from '../engine/fit';
import { RAINBOW_COLOR } from './mainColors';
import type { WireCollabJoin, WireCollabMine, WireCollabOpen, WireCollabView, WireShareOpen, WireShareTake, WireShareView, PayRefusal, TradeRefusal, UserOutfit, WirePurchase, WireShop, WireStats, WireSub, WireFiles, WireItem, WireJob, WireTrade, WireTradeItem, WireUser } from './wire';
import { lang } from '../i18n/lang';

// 英語の画面から、と伝える印（知らないサーバーは、見ないで、日本語のまま答える）
const inEnglish = (): { lang?: 'en' } => (lang() === 'en' ? { lang: 'en' } : {});

export interface StudioTransport {
  // サーバーの関数 studio を呼ぶ。失敗は BackendError
  call<T>(data: Record<string, unknown>): Promise<T>;
  // ログインの口（Firebase の読み込みと匿名のログインが済んでから返る）。失敗は BackendError
  auth(): Promise<AuthPort>;
  // この端末の知らせの宛先（token）を取る。使えない端末は null。本物は firebase/messaging を、ここで初めて読み込む
  pushToken?(registration: ServiceWorkerRegistration, vapidKey: string): Promise<string | null>;
}

export interface RemoteOptions {
  pollMs?: number; // 進み具合を聞きに行く間隔
  account?: StudioAccount; // ログインの段取り（テストで差し替える。既定は、運び役の口を使う本物）
}

const TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const typeOf = (name: string) => TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/png';
function toBlob(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

interface Watch {
  listeners: Set<(job: StudioJob) => void>;
  timer: ReturnType<typeof setTimeout> | null;
  asking: boolean;
  over: boolean; // もう聞きに行かない（終わった・無くなった）
}

// 古く見えるサーバーの版を、聞き直すまでの間（ミリ秒）
export const REASK_MS = 20_000;

export function createRemoteBackend(transport: StudioTransport, options: RemoteOptions = {}): StudioBackend {
  const pollMs = options.pollMs ?? 2500;
  // ログインの段取りは、初めて使うときに作る（window を読むので。エミュレーターのテストなど、ブラウザでない所でも、裏側は作れるように）
  let account: StudioAccount | null = options.account ?? null;
  const getAccount = (): StudioAccount => (account ??= createAccount(() => transport.auth(), browserAccountEnv()));
  let user: StudioUser | null = null;
  let askedAt = 0; // 版を最後に聞いた時刻
  let serverApi: number | null = null; // signIn の返事の api（合わせるのに要る版かを見る）
  const userListeners = new Set<(user: StudioUser) => void>();
  const welcomeListeners = new Set<(tickets: number) => void>();
  const known = new Map<string, StudioJob>(); // 最後に分かった進み具合
  const watches = new Map<string, Watch>();

  // 返事に利用者が入っていたら、覚えて、変わっていれば知らせる
  const took = <T extends { user?: WireUser }>(answer: T): T => {
    const wire = answer.user;
    // 古いサーバーの返事には、free・lots が無い（全部、配った分として扱う）
    const next = wire && { ...wire, free: wire.free ?? wire.tickets, lots: wire.lots ?? [], albumMax: wire.albumMax ?? ALBUM_MAX };
    if (next && (!user || user.userCode !== next.userCode || user.tickets !== next.tickets || user.free !== next.free || JSON.stringify(user.lots) !== JSON.stringify(next.lots) || user.admin !== next.admin || user.albumMax !== next.albumMax || user.nick !== next.nick)) {
      user = { userCode: next.userCode, tickets: next.tickets, free: next.free, lots: next.lots, admin: next.admin, albumMax: next.albumMax, ...(typeof next.nick === 'string' ? { nick: next.nick } : {}) };
      const snapshot = user;
      userListeners.forEach((listener) => listener({ ...snapshot }));
    }
    return answer;
  };
  const me = async (): Promise<StudioUser> => user ?? (await backend.signIn());

  const collabReady = async () => {
    if (!(await backend.canCollab())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const toJob = (wire: WireJob): StudioJob => ({
    id: wire.id,
    dollId: wire.dollId,
    ...(wire.set ? { set: wire.set } : {}),
    done: wire.done,
    candidates: wire.candidates.map((c) => ({ index: c.index, name: c.name, categoryId: c.categoryId, status: c.status, notes: c.notes, ...(c.itemId ? { itemId: c.itemId } : {}) })),
    tickets: wire.tickets,
    createdAt: wire.createdAt,
    ...(wire.mirror ? { mirror: true } : {}),
  });
  const copy = (job: StudioJob): StudioJob => JSON.parse(JSON.stringify(job)) as StudioJob;
  const publish = (job: StudioJob) => {
    const before = known.get(job.id);
    known.set(job.id, job);
    if (before && JSON.stringify(before) === JSON.stringify(job)) return;
    watches.get(job.id)?.listeners.forEach((listener) => listener(copy(job)));
  };

  const schedule = (jobId: string) => {
    const watch = watches.get(jobId);
    if (!watch || watch.over || watch.listeners.size === 0 || watch.timer) return;
    watch.timer = setTimeout(() => {
      watch.timer = null;
      void ask(jobId);
    }, pollMs);
  };
  // 進み具合を 1 回聞く。終わっていなければ、次を予約する
  // （聞かれたサーバーは、止まっている仕事を、自分で列に入れ直す）
  const ask = async (jobId: string): Promise<void> => {
    const watch = watches.get(jobId);
    if (!watch || watch.over || watch.asking || watch.listeners.size === 0) return;
    watch.asking = true;
    try {
      const { job } = took(await transport.call<{ job: WireJob; user: WireUser }>({ op: 'job', jobId }));
      publish(toJob(job));
      if (job.done) watch.over = true;
    } catch (error) {
      // 仕事が無くなっていたら、やめる。つながらないだけなら、また聞く
      if ((error as { code?: unknown }).code === 'refused') watch.over = true;
    } finally {
      watch.asking = false;
    }
    schedule(jobId);
  };
  const toInfo = (item: WireItem): MyItemInfo => ({
    id: item.id,
    dollId: item.dollId,
    item: item.item,
    ...(item.set ? { set: item.set } : {}),
    createdAt: item.createdAt,
    hue: item.hue ?? 0,
    order: item.order ?? item.createdAt,
    updatedAt: item.updatedAt ?? item.createdAt,
    notes: item.notes ?? [],
    ...(normalizeFit(item.fit) ? { fit: normalizeFit(item.fit) } : {}),
  });
  const toMyItem = (item: WireItem, files: WireFiles, owner: string): MyItem => ({
    ...toInfo(item),
    files: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, toBlob(data, typeOf(name))])),
    owner,
  });

  const toTradeItem = (item: WireTradeItem): TradeItem => ({
    id: item.id,
    dollId: item.dollId,
    name: item.name,
    categoryId: item.categoryId,
    hue: item.hue,
    thumb: toBlob(item.thumb, item.thumbType),
  });
  const toTrade = (wire: WireTrade): TradeState => {
    const { mine, theirs, ...rest } = wire;
    return {
      ...rest,
      ...(mine ? { mine: toTradeItem(mine) } : {}),
      ...(theirs ? { theirs: toTradeItem(theirs) } : {}),
    };
  };
  // 交換の呼び出し。古いサーバーは呼ばずに断り、断りの理由（`trade:{理由} 日本語`）は tradeRefusal に出す
  const TRADE_REFUSALS: readonly string[] = ['unknown', 'expired', 'self', 'busy', 'not-movable', 'limit'] satisfies TradeRefusal[];
  const tradeCall = async <T>(data: Record<string, unknown>): Promise<T> => {
    if (!(await backend.canTrade())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
    try {
      return await transport.call<T>(data);
    } catch (error) {
      if (!(error instanceof BackendError) || error.code !== 'refused') throw error;
      const match = /^trade:(\S+)\s*/.exec(error.message);
      if (!match) throw error;
      const text = error.message.slice(match[0].length);
      // 知らない語（新しいサーバーの理由）は、tradeRefusal にせず、サーバーの文をそのまま出す
      if (!TRADE_REFUSALS.includes(match[1] as TradeRefusal)) throw new BackendError('refused', text, { uncertain: error.uncertain });
      throw new BackendError('refused', text, { uncertain: error.uncertain, tradeRefusal: match[1] as TradeRefusal });
    }
  };

  // 支払いの呼び出し。古いサーバーは呼ばずに断り、断りの理由（`pay:{理由} 日本語`）は payRefusal に出す
  const PAY_REFUSALS: readonly string[] = ['login', 'closed', 'pack', 'limit', 'other', 'subscribed'] satisfies PayRefusal[];
  const payCall = async <T>(data: Record<string, unknown>): Promise<T> => {
    if (!(await backend.canPay())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
    try {
      return await transport.call<T>(data);
    } catch (error) {
      if (!(error instanceof BackendError) || error.code !== 'refused') throw error;
      const match = /^pay:(\S+)\s*/.exec(error.message);
      if (!match) throw error;
      const text = error.message.slice(match[0].length);
      if (!PAY_REFUSALS.includes(match[1] as PayRefusal)) throw new BackendError('refused', text, { uncertain: error.uncertain });
      throw new BackendError('refused', text, { uncertain: error.uncertain, payRefusal: match[1] as PayRefusal });
    }
  };

  // つないだサーバーの版が、これ以上か（まだ分からなければ、signIn で確かめる。古すぎるサーバーは false）
  const atLeast = async (api: number): Promise<boolean> => {
    if (serverApi === null) {
      try {
        await backend.signIn();
      } catch (error) {
        if (error instanceof BackendError && error.code === 'old-server') return false;
        throw error;
      }
    }
    // サーバーが古く見えるときは、ときどき聞き直す（アプリを開いたまま、サーバーが載せ直されたかもしれない。v0.77.3）
    else if (serverApi < api && Date.now() - askedAt >= REASK_MS) {
      await backend.signIn().catch(() => undefined);
    }
    return (serverApi ?? 0) >= api;
  };

  // ひろば（あいことばで入る ひろば）が使える版か
  const roomReady = async () => {
    if (!(await backend.canRoom())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  // ひろばの言葉（v0.96.0）
  const chatReady = async () => {
    if (!(await atLeast(CHAT_API))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
  };
  const TALK: TalkStatus[] = ['ok', 'guest', 'nodoll', 'off', 'limit', 'fast', 'same', 'refused', 'gone', 'wait', 'away'];
  const talkStatus = (answer: WireTalk | undefined): TalkStatus => (answer && TALK.includes(answer.status) ? answer.status : 'refused');
  const nameOf = (name: unknown) => (typeof name === 'string' && name ? { name } : {});
  const chatLines = (lines: WireChatLine[] | undefined) =>
    (Array.isArray(lines) ? lines : []).filter((l) => typeof l?.id === 'string' && typeof l.pid === 'string' && typeof l.text === 'string' && typeof l.at === 'number').map((l) => ({ id: l.id, pid: l.pid, text: l.text, at: l.at, mine: l.mine === true, ...nameOf(l.name) }));
  // 最後に取った背景の絵（同じ ひろば・同じ時刻の絵は、取り直さない）
  let stageSeen: { key: string; picture: string | null } | null = null;
  const backend: StudioBackend = {
    get account() {
      return getAccount();
    },
    async signIn() {
      const answer = took(await transport.call<{ user: WireUser; api?: number; welcome?: number }>({ op: 'signIn' }));
      if (typeof answer.api === 'number') serverApi = answer.api;
      askedAt = Date.now();
      // ようこそのチケット（サーバーは、最初の 1 回しか返さない）
      if (typeof answer.welcome === 'number' && answer.welcome > 0) welcomeListeners.forEach((listener) => listener(answer.welcome!));
      // 古いサーバーは、生成を列で進めない（アプリが呼ばないと、だれも進めない）ので、作らせない
      if (typeof answer.api !== 'number' || answer.api < MIN_API) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return { ...user! };
    },
    async setNick(nick) {
      if (!(await atLeast(NICK_API))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { status } = took(await transport.call<{ status: 'ok' | 'guest' | 'refused'; user?: WireUser }>({ op: 'setNick', nick }));
      return status === 'ok' || status === 'guest' ? status : 'refused';
    },
    async sendInquiry(input) {
      // 先につなぐ（はじめての人にも、利用者コードができる）
      if (!(await atLeast(INQUIRY_API))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { status } = await transport.call<WireInquiry>({ op: 'inquiry', ...input });
      return status === 'ok' || status === 'limit' || status === 'mail' ? status : 'refused';
    },
    canLeave: () => atLeast(LEAVE_API),
    leaveLook: () => transport.call<WireLeaveLook>({ op: 'leaveLook' }),
    leave: (bought) => transport.call<WireLeave>({ op: 'leave', ...(bought === undefined ? {} : { bought }) }),
    onUser(listener) {
      userListeners.add(listener);
      return () => userListeners.delete(listener);
    },
    async startJob(input) {
      // 古いサーバーは、背景を知らない。呼ばずに、断る
      if (input.target.kind === 'background' && !(await backend.canMakeBackground())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 古いサーバーは、ポーズも知らない
      // ひろば用の背景は、版 29 から（古いサーバーは、ふつうの背景を作ってしまうので、呼ばずに断る）
      if (input.target.kind === 'background' && input.target.plaza && !(await backend.canRoom())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (input.target.kind === 'pose' && !(await backend.canPose())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 古いサーバーは、集合写真も知らない
      if (input.target.kind === 'group' && !(await backend.canGroup())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 集合写真のポーズ・テーマは、版 14 から（古いサーバーは、黙って無視するので、呼ばずに断る）
      const t = input.target;
      if (t.kind === 'group' && (t.pose !== undefined || t.theme !== undefined || t.poseText !== undefined || t.themeText !== undefined) && !(await backend.canGroupStyle())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 写真の画風は、版 16 から（古いサーバーは、黙って無視するので、呼ばずに断る）
      if ((t.kind === 'pose' || t.kind === 'group') && t.look !== undefined && !(await backend.canPhotoLook())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // リメイクは、版 21 から
      if (input.target.kind === 'remake' && !(await backend.canRemake())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // メインカラーは、版 18 から（古いサーバーは、黙って無視するので、呼ばずに断る）
      if (input.color !== undefined && !(await backend.canMainColor())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // にじいろ は、版 25 から（古いサーバーは、知らない色を おまかせ にするので、呼ばずに断る）
      if (input.color?.includes(',') && !(await backend.canMultiColor())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (input.color === RAINBOW_COLOR && !(await backend.canRainbowColor())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // 絵と文は、ポーズの頼みのときだけ付ける（服の頼みの形は、いままでどおり）
      const started = took(
        await transport.call<{ jobId: string; cost: number; user: WireUser }>({
          op: 'startJob',
          dollId: input.dollId,
          theme: input.theme,
          styleId: input.styleId,
          target: input.target,
          ...(input.picture !== undefined ? { picture: input.picture } : {}),
          ...(input.poseText !== undefined ? { poseText: input.poseText } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...inEnglish(), // できた服の名前の言葉（知らないサーバーは、見ないで日本語の名前を付ける）
        }),
      );
      return { jobId: started.jobId, cost: started.cost };
    },
    canMakeBackground: () => atLeast(BG_API),
    canPose: () => atLeast(POSE_API),
    canGroup: () => atLeast(GROUP_API),
    canGroupStyle: () => atLeast(GROUP_STYLE_API),
    canPhotoLook: () => atLeast(PHOTO_LOOK_API),
    canMainColor: () => atLeast(MAIN_COLOR_API),
    canRainbowColor: () => atLeast(RAINBOW_COLOR_API),
    canMultiColor: () => atLeast(MULTI_COLOR_API),
    canOrigamiStyle: () => atLeast(ORIGAMI_STYLE_API),
    canAlbumMore: () => atLeast(ALBUM_MORE_API),
    async addAlbumRoom() {
      if (!(await backend.canAlbumMore())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      // have = いま見ている、ふやした回数（返事が届かず、もう一度押されても、サーバーは 2 枚めを引かない）
      const have = Math.round(((await me()).albumMax - ALBUM_MAX) / ALBUM_STEP);
      took(await transport.call<{ user: WireUser }>({ op: 'albumMore', have }));
      return me();
    },
    canSavePhoto: () => atLeast(ASIS_API),
    async savePhoto(input) {
      if (!(await backend.canSavePhoto())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { item } = await transport.call<{ item: WireItem }>({ op: 'savePhoto', dollId: input.dollId, picture: input.picture });
      return toInfo(item);
    },
    watchJob(jobId, listener) {
      const watch = watches.get(jobId) ?? { listeners: new Set(), timer: null, asking: false, over: false };
      watches.set(jobId, watch);
      watch.listeners.add(listener);
      const job = known.get(jobId);
      if (job) listener(copy(job));
      // まだ分かっていない仕事は、すぐ聞く。分かっている仕事は、次の間隔から
      if (job) schedule(jobId);
      else void ask(jobId);
      return () => {
        watch.listeners.delete(listener);
        if (watch.listeners.size === 0 && watch.timer) {
          clearTimeout(watch.timer);
          watch.timer = null;
        }
      };
    },
    async openJobs() {
      const { jobs } = took(await transport.call<{ jobs: WireJob[]; user: WireUser }>({ op: 'jobs' }));
      const converted = jobs.map(toJob);
      for (const job of converted) known.set(job.id, job);
      return converted.map(copy);
    },
    async ackJob(jobId) {
      await transport.call({ op: 'ack', jobId });
    },
    async listMyItems() {
      return (await transport.call<{ items: WireItem[] }>({ op: 'items' })).items.map(toInfo);
    },
    async fetchMyItem(id) {
      const { item, files } = await transport.call<{ item: WireItem; files: WireFiles }>({ op: 'itemFiles', id });
      return toMyItem(item, files, (await me()).userCode);
    },
    async updateMyItem(id, change) {
      if (change.fit !== undefined && !(await backend.canFit())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (change.category !== undefined && !(await backend.canChangeCategory())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      if (change.dollId !== undefined && !(await backend.canMoveDoll())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { item } = await transport.call<{ item: WireItem }>({
        op: 'updateItem',
        id,
        ...(change.name !== undefined ? { name: change.name } : {}),
        ...(change.hue !== undefined ? { hue: change.hue } : {}),
        ...(change.fit !== undefined ? { fit: change.fit } : {}),
        ...(change.category !== undefined ? { category: change.category } : {}),
        ...(change.dollId !== undefined ? { dollId: change.dollId } : {}),
      });
      return toInfo(item);
    },
    canChangeCategory: () => atLeast(CATEGORY_API),
    canMoveDoll: () => atLeast(MOVE_DOLL_API),
    canRemake: () => atLeast(REMAKE_API),
    canOutfits: () => atLeast(OUTFIT_API),
    async listOutfits() {
      if (!(await backend.canOutfits())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return (await transport.call<{ outfits: UserOutfit[] }>({ op: 'outfits' })).outfits;
    },
    async saveOutfit(outfit) {
      if (!(await backend.canOutfits())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return (await transport.call<{ outfits: UserOutfit[] }>({ op: 'outfitSave', outfit })).outfits;
    },
    async deleteOutfit(id) {
      if (!(await backend.canOutfits())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return (await transport.call<{ outfits: UserOutfit[] }>({ op: 'outfitDelete', id })).outfits;
    },
    async canFit() {
      if (serverApi === null) {
        try {
          await backend.signIn();
        } catch (error) {
          if (error instanceof BackendError && error.code === 'old-server') return false;
          throw error;
        }
      }
      return (serverApi ?? 0) >= FIT_API;
    },
    async orderMyItems(ids) {
      return (await transport.call<{ items: WireItem[] }>({ op: 'orderItems', ids })).items.map(toInfo);
    },
    async deleteMyItem(id) {
      await transport.call({ op: 'deleteItem', id });
    },
    async offerHandoff() {
      if (serverApi === null) await backend.signIn();
      // 古いサーバーは、offer を知らない。呼ばずに、断る（ほかの動きは、古いままで動く）
      if ((serverApi ?? 0) < ADOPT_API) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { word } = await transport.call<{ word?: unknown }>({ op: 'offer' });
      if (typeof word !== 'string' || !word) throw new BackendError('unknown', 'サーバーの返事を読み取れませんでした', { uncertain: true });
      return word;
    },
    async adopt(word): Promise<AdoptAnswer> {
      const { status, tickets, items } = took(await transport.call<AdoptAnswer & { user?: WireUser }>({ op: 'adopt', word }));
      return { status, tickets, items };
    },
    async canTrade() {
      if (serverApi === null) {
        try {
          await backend.signIn();
        } catch (error) {
          if (error instanceof BackendError && error.code === 'old-server') return false;
          throw error;
        }
      }
      return (serverApi ?? 0) >= TRADE_API;
    },
    async tradeOpen(itemId) {
      const { tradeId, code } = await tradeCall<{
        tradeId: string;
        code: string;
      }>({ op: 'tradeOpen', itemId });
      return { tradeId, code };
    },
    async tradeCode(tradeId) {
      return (await tradeCall<{ code: string }>({ op: 'tradeCode', tradeId })).code;
    },
    async tradeClaim(code) {
      const { tradeId } = await tradeCall<{ tradeId: string }>({
        op: 'tradeClaim',
        code,
      });
      return { tradeId };
    },
    async tradeJoin(tradeId, itemId) {
      await tradeCall({ op: 'tradeJoin', tradeId, itemId });
    },
    async trade(tradeId) {
      return toTrade((await tradeCall<{ trade: WireTrade }>({ op: 'trade', tradeId })).trade);
    },
    async tradeAccept(tradeId) {
      return toTrade((await tradeCall<{ trade: WireTrade }>({ op: 'tradeAccept', tradeId })).trade);
    },
    async tradeCancel(tradeId) {
      await tradeCall({ op: 'tradeCancel', tradeId });
    },
    async plazaPost(input) {
      await roomReady();
      return (await transport.call<WirePlazaPost>({ op: 'plazaPost', dollId: input.dollId, picture: input.picture, ...(input.big !== undefined ? { big: input.big } : {}), room: input.room })).status;
    },
    async plazaLeave(room) {
      await roomReady();
      await transport.call({ op: 'plazaLeave', room });
    },
    async plazaView(room) {
      await roomReady();
      const answer = await transport.call<WirePlazaView>({ op: 'plazaView', room });
      const stage = answer.stage && typeof answer.stage.at === 'number' && typeof answer.stage.horizon === 'number' ? { at: answer.stage.at, horizon: answer.stage.horizon } : null;
      return { status: answer.status ?? 'ok', owner: answer.owner === true, ...(typeof answer.host === 'string' && answer.host ? { host: answer.host } : {}), stage, dolls: (answer.dolls ?? []).map((doll) => ({ picture: doll.picture, mine: doll.mine === true, ...(typeof doll.key === 'string' && doll.key ? { key: doll.key } : {}), ...(doll.big === true ? { big: true as const } : {}), ...(typeof doll.pid === 'string' && doll.pid ? { pid: doll.pid } : {}), ...(typeof doll.hearts === 'number' && doll.hearts > 0 ? { hearts: doll.hearts } : {}), ...nameOf(doll.name) })), ...(typeof answer.now === 'number' ? { now: answer.now } : {}), ...(answer.talk === true ? { talk: true } : {}), ...(answer.box === true ? { box: true } : {}), ...(answer.chatOff === true ? { chatOff: true } : {}), ...(answer.out === true ? { out: true } : {}) };
    },
    async plazaBig(key, room) {
      if (!(await atLeast(BIG_API))) return null;
      const answer = await transport.call<WirePlazaStage>({ op: 'plazaBig', key, room });
      return typeof answer?.picture === 'string' && answer.picture ? answer.picture : null;
    },
    canHeart: () => atLeast(HEART_API),
    async plazaPulse(input) {
      if (!(await backend.canHeart())) return { now: Date.now(), hearts: [] };
      const talk = await atLeast(CHAT_API);
      const answer = await transport.call<WirePlazaPulse>({ op: 'plazaPulse', room: input.room, ...(input.heart ? { heart: true } : {}), ...(input.since !== undefined ? { since: input.since } : {}), ...(talk && input.heartTo !== undefined ? { heartTo: input.heartTo } : {}), ...(talk && input.chatSince !== undefined ? { chatSince: input.chatSince } : {}), ...(input.bye ? { bye: true } : {}) });
      const hearts = (Array.isArray(answer.hearts) ? answer.hearts : []).filter((h) => typeof h?.key === 'string' && typeof h?.at === 'number').map((h) => ({ key: h.key, at: h.at, ...(typeof h.n === 'number' ? { n: h.n } : {}) }));
      return { now: typeof answer.now === 'number' ? answer.now : Date.now(), hearts, ...(Array.isArray(answer.chat) ? { chat: chatLines(answer.chat) } : {}), ...(typeof answer.mail === 'number' ? { mail: answer.mail } : {}), ...(answer.chatOff === true ? { chatOff: true } : {}), ...(typeof answer.chatAt === 'number' ? { chatAt: answer.chatAt } : {}), ...(answer.news === true ? { news: true } : {}) };
    },
    canChat: () => atLeast(CHAT_API),
    async chatSend(room, text) {
      await chatReady();
      return talkStatus(await transport.call<WireTalk>({ op: 'chatSend', room, text }));
    },
    async chatLog(room) {
      await chatReady();
      return chatLines((await transport.call<{ lines?: WireChatLine[] }>({ op: 'chatLog', room })).lines);
    },
    async chatRemove(room, id) {
      await chatReady();
      await transport.call({ op: 'chatRemove', room, id });
    },
    async mailSend(room, to, text) {
      await chatReady();
      return talkStatus(await transport.call<WireTalk>({ op: 'mailSend', room, to, text }));
    },
    async mailList(room) {
      await chatReady();
      const threads = (await transport.call<{ threads?: WireMailThread[] }>({ op: 'mailList', room })).threads;
      return (Array.isArray(threads) ? threads : []).filter((t) => typeof t?.pid === 'string' && typeof t.last?.text === 'string').map((t) => ({ pid: t.pid, last: { text: t.last.text, at: Number(t.last.at) || 0, mine: t.last.mine === true }, unread: Number(t.unread) || 0, here: t.here === true, ...nameOf(t.name) }));
    },
    async mailRead(room, withPid) {
      await chatReady();
      const answer = await transport.call<{ lines?: WireMailLine[]; here?: boolean }>({ op: 'mailRead', room, with: withPid });
      return { lines: (Array.isArray(answer.lines) ? answer.lines : []).filter((l) => typeof l?.text === 'string').map((l) => ({ text: l.text, at: Number(l.at) || 0, mine: l.mine === true })), here: answer.here === true };
    },
    async plazaMute(room, pid) {
      await chatReady();
      await transport.call({ op: 'plazaMute', room, pid });
    },
    async plazaReport(room, what) {
      await chatReady();
      const status = (await transport.call<{ status?: string }>({ op: 'plazaReport', room, ...what })).status;
      return status === 'ok' || status === 'limit' ? status : 'refused';
    },
    canReportPicture: () => atLeast(REPORT_API),
    async reportItem(id) {
      const status = (await transport.call<{ status?: string }>({ op: 'itemReport', id })).status;
      return status === 'ok' || status === 'limit' ? status : 'refused';
    },
    async roomChat(on) {
      await chatReady();
      await transport.call({ op: 'roomChat', on });
    },
    async roomOut(pid) {
      await chatReady();
      await transport.call({ op: 'roomOut', pid });
    },
    async plazaStage(room, at) {
      // 古いサーバーは、背景を知らない
      if (!(await backend.canRoom())) return null;
      const key = `${room}@${at}`;
      if (stageSeen?.key === key) return stageSeen.picture;
      const picture = (await transport.call<WirePlazaStage>({ op: 'plazaStage', room })).picture ?? null;
      stageSeen = { key, picture };
      return picture;
    },
    canRoom: () => atLeast(ROOM_API),
    async roomOpen() {
      await roomReady();
      const answer = await transport.call<WireRoomOpen>({ op: 'roomOpen' });
      return { status: answer.status, ...(answer.code ? { code: answer.code } : {}) };
    },
    async roomMine() {
      await roomReady();
      const answer = await transport.call<WireRoomMine>({ op: 'roomMine' });
      return { code: answer.code ?? null, background: answer.background === true };
    },
    async roomClose() {
      await roomReady();
      await transport.call({ op: 'roomClose' });
    },
    async roomBackground(itemId) {
      await roomReady();
      return (await transport.call<WireRoomBackground>({ op: 'roomBackground', itemId })).status;
    },
    canShare: () => atLeast(SHARE_API),
    async shareOpen(itemId) {
      if (!(await backend.canShare())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const answer = await transport.call<WireShareOpen>({ op: 'shareOpen', itemId });
      if (answer.status !== 'ok') return { status: answer.status };
      return { status: 'ok', code: answer.code ?? '', left: answer.left ?? 0 };
    },
    async shareView(code) {
      if (!(await backend.canShare())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const answer = await transport.call<WireShareView>({ op: 'shareView', code });
      return { status: answer.status, ...(answer.item ? { item: toTradeItem(answer.item) } : {}) };
    },
    async shareTake(code) {
      if (!(await backend.canShare())) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const answer = await transport.call<WireShareTake>({ op: 'shareTake', code });
      if (answer.status !== 'ok') return { status: answer.status };
      return { status: 'ok', itemId: answer.itemId ?? '' };
    },
    canCollab: () => atLeast(COLLAB_API),
    canCollabCode: () => atLeast(COLLAB_CODE_API),
    canCollabSecret: () => atLeast(COLLAB_SECRET_API),
    canCollabHide: () => atLeast(COLLAB_HIDE_API),
    async collabOpen(input) {
      await collabReady();
      const answer = await transport.call<WireCollabOpen>({ op: 'collabOpen', ...input });
      return answer.status === 'ok' ? { status: 'ok', code: answer.code ?? '', ...(answer.short ? { short: answer.short } : {}) } : { status: answer.status };
    },
    async collabMine() {
      await collabReady();
      return (await transport.call<{ collab: WireCollabMine }>({ op: 'collabMine' })).collab ?? null;
    },
    async collabCancel(code) {
      await collabReady();
      await transport.call({ op: 'collabCancel', code });
    },
    async collabView(code) {
      await collabReady();
      const answer = await transport.call<WireCollabView>({ op: 'collabView', code, large: true });
      return { status: answer.status, ...(answer.code ? { code: answer.code } : {}), ...(answer.photos ? { photos: answer.photos.map((p) => toBlob(p.thumb, p.thumbType)) } : {}), ...(answer.style ? { style: answer.style } : {}), ...(answer.secret ? { secret: true as const } : {}), ...(answer.hidePhotos ? { hidePhotos: true as const } : {}), ...nameOf(answer.name) };
    },
    async collabJoin(code, itemIds) {
      await collabReady();
      const answer = await transport.call<WireCollabJoin>({ op: 'collabJoin', code, itemIds });
      return answer.status === 'ok' ? { status: 'ok', jobId: answer.jobId ?? '' } : { status: answer.status };
    },
    async canPay() {
      if (serverApi === null) {
        try {
          await backend.signIn();
        } catch (error) {
          if (error instanceof BackendError && error.code === 'old-server') return false;
          throw error;
        }
      }
      return (serverApi ?? 0) >= PAY_API;
    },
    async shop() {
      const { open, packs, announce, plan, sub } = took(await payCall<WireShop & { user?: WireUser }>({ op: 'shop' }));
      return { open, packs, announce, ...(plan ? { plan } : {}), ...(sub ? { sub } : {}) };
    },
    async checkout(pack, adultAt, agreedAt) {
      const { session, url, expiresAt } = took(await payCall<{ session: string; url: string; expiresAt: number; user?: WireUser }>({ op: 'checkout', pack, adultAt, agreedAt, ...inEnglish() }));
      return { session, url, expiresAt };
    },
    async subscribe(plan, adultAt, agreedAt) {
      const { session, url, expiresAt } = took(await payCall<{ session: string; url: string; expiresAt: number; user?: WireUser }>({ op: 'subscribe', plan, adultAt, agreedAt, ...inEnglish() }));
      return { session, url, expiresAt };
    },
    async cancelSub() {
      return took(await payCall<{ sub: WireSub | null; user?: WireUser }>({ op: 'subCancel' })).sub;
    },
    async purchase(session) {
      const { status, added, tickets } = took(await payCall<WirePurchase & { user?: WireUser }>({ op: 'purchase', session }));
      return { status, added, tickets };
    },
    async shopAck(session) {
      await payCall({ op: 'shopAck', session });
    },
    onWelcome(listener) {
      welcomeListeners.add(listener);
      return () => welcomeListeners.delete(listener);
    },
    async giveTickets(userCode, count) {
      if (serverApi === null) await backend.signIn();
      // 古いサーバーは、giveTickets を知らない
      if ((serverApi ?? 0) < GIFT_API) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      const { gift } = took(await transport.call<{ gift: GiftAnswer; user: WireUser }>({ op: 'giveTickets', userCode: normalizeUserCode(userCode), count }));
      return gift;
    },
    async adminInquiries(before) {
      if (!(await atLeast(ADMIN_INQUIRY_API))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return transport.call<WireAdminInquiries>({ op: 'adminInquiries', ...(before === undefined ? {} : { before }) });
    },
    async adminInquiryDone(id) {
      await transport.call({ op: 'adminInquiryDone', id });
    },
    async adminStats() {
      // 古いサーバーは、adminStats を知らない
      if (!(await atLeast(STATS_API))) throw new BackendError('old-server', OLD_SERVER_MESSAGE);
      return (await transport.call<{ stats: WireStats }>({ op: 'adminStats' })).stats;
    },
    async notices(): Promise<WireNotices> {
      const none: WireNotices = { mail: false, hearts: false, collab: false, arrivals: false, rooms: [], chats: [] };
      const codes = (list: unknown) => (Array.isArray(list) ? list.filter((r): r is string => typeof r === 'string') : []);
      try {
        if (!(await atLeast(NOTICE_API))) return none;
        const a = (await transport.call<Partial<Record<keyof WireNotices, unknown>> | null>({ op: 'notices' })) ?? {};
        return { mail: a.mail === true, hearts: a.hearts === true, collab: a.collab === true, arrivals: a.arrivals === true, rooms: codes(a.rooms), chats: codes(a.chats), ...(typeof a.hosts === 'object' && a.hosts !== null ? { hosts: Object.fromEntries(Object.entries(a.hosts).filter((row): row is [string, string] => typeof row[1] === 'string' && row[1] !== '')) } : {}) };
      } catch {
        return none;
      }
    },
    async pushOn(deviceId, registration) {
      if (!vapidKey || !transport.pushToken) return 'unsupported';
      if (!(await atLeast(NOTICE_API))) return 'unsupported';
      const token = await transport.pushToken(registration, vapidKey);
      if (token === null) return 'unsupported';
      await transport.call({ op: 'pushOn', deviceId, token });
      return 'enabled';
    },
    async pushOff(deviceId) {
      if (!(await atLeast(NOTICE_API))) return;
      await transport.call({ op: 'pushOff', deviceId });
    },
    async pushTest(deviceId) {
      return transport.call<WirePushTest>({ op: 'pushTest', deviceId });
    },
    async pushState(deviceId) {
      if (!(await atLeast(NOTICE_API))) return false;
      return (await transport.call<{ on?: unknown }>({ op: 'pushState', deviceId })).on === true;
    },
  };
  return backend;
}
