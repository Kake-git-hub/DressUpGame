/**
 * アプリからの呼び出しの受け口（サーバーの関数の中身）
 *
 * アプリは、Firestore や Storage を直接は読まない（決まりで全部断る）。どの読み書きも、ここを通る。
 * 絵は、base64 にして返す（アプリが、置き場の CORS の設定なしで受け取れるように）。
 */
import type { PoseId, WireCandidate, WireItem, WireJob } from '../../src/cloud/wire.ts';
import { CloudError } from './store.ts';
import type { ItemDoc, JobDoc } from './store.ts';
import { SERVER_API } from '../../src/cloud/wire.ts';
import { normalizeFit } from '../../src/engine/fit.ts';
import { adminStats } from './analytics.ts';
import { cancelSub, checkout, purchase, shop, shopAck, subscribe, welcome } from './payment.ts';
import { collabCancel, collabJoin, collabMine, collabOpen, collabView, albumMore, deleteOutfit, listOutfits, saveOutfit, isHunt, isHuntJob, ackJob, adoptUser, deleteItem, drainAdopted, listItems, offerHandoff, openJobs, orderItems, PHOTO_MAX_BYTES, savePhoto, signIn, startJob, tendJob, tradeAccept, tradeCancel, tradeClaim, tradeCode, tradeJoin, tradeOpen, tradeView, updateItem, giveTickets, shareOpen, shareTake, shareView } from './studioCore.ts';
import type { CoreDeps, Target, UserView } from './studioCore.ts';
import { chatLog, chatRemove, chatSend, mailList, mailRead, mailSend, plazaMute, plazaReport, roomChat, roomOut } from './plazaChat.ts';
import { publicNotes } from './failureLog.ts';
import { setNick } from './nick.ts';
import { itemReport } from './report.ts';
import { adminOnly, inquiryPage, inquirySend } from './inquiry.ts';
import { leave, leaveLook, recallOnce } from './leave.ts';
import { noticesCall, pushOff, pushOn, pushState, pushTest } from './notices.ts';
import { plazaBig, plazaLeave, plazaPost, plazaPulse, plazaStage, plazaView, roomBackground, roomClose, roomMine, roomOpen } from './plaza.ts';


export type CandidateView = WireCandidate;
export type JobView = WireJob;
export type ItemView = WireItem;

const jobView = (job: JobDoc): JobView => {
  // 前の版の「できた」（まだ服にしていない）は、作成中として見せる。「捨てた」は、見せない
  const pending = job.candidates.some((c) => c.status === 'done');
  return {
    id: job.id,
    dollId: job.dollId,
    ...(job.set ? { set: job.set } : {}),
    done: job.done && !pending,
    tickets: job.tickets,
    createdAt: job.createdAt,
    ...(job.mirror ? { mirror: true as const } : {}),
    candidates: job.candidates
      .filter((c) => c.status !== 'discarded')
      .map((c) => ({
        index: c.index,
        name: c.name,
        categoryId: c.categoryId,
        status: c.status === 'done' ? ('working' as const) : (c.status as CandidateView['status']),
        notes: c.status === 'failed' ? publicNotes(c.notes) : c.notes,
        ...(c.itemId ? { itemId: c.itemId } : {}),
      })),
  };
};
const itemView = (item: ItemDoc): ItemView => ({
  id: item.id,
  dollId: item.dollId,
  item: item.item,
  ...(item.set ? { set: item.set } : {}),
  createdAt: item.createdAt,
  hue: item.hue ?? 0,
  order: item.order ?? item.createdAt,
  updatedAt: item.updatedAt ?? item.createdAt,
  notes: item.notes ?? [],
  ...(item.fit ? { fit: item.fit } : {}),
  ...(item.hunt ? { hunt: item.hunt } : {}),
});

const refused = (message = '呼び出しの形が正しくありません') => new CloudError('refused', message);
const str = (value: unknown, max = 200): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw refused();
  return value;
};
// 写真の ID の並び（コラボ。中身の確かめは、studioCore がする）
const idList = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 4) throw refused();
  return value as string[];
};
const num = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw refused();
  return value;
};
// 写真の画風: 文字でなければ断る。空・長すぎる文は、知らない id と同じ（startJob が「そのまま」に丸める）
const lookText = (value: unknown): string => {
  if (typeof value !== 'string') throw refused();
  return value.slice(0, 40);
};
function target(value: unknown): Target {
  const v = value as { kind?: unknown; categoryId?: unknown; categoryIds?: unknown } | null;
  if (typeof v !== 'object' || v === null) throw refused();
  if (v.kind === 'category') return { kind: 'category', categoryId: str(v.categoryId) };
  // plaza = ひろば用の背景（v0.92.0。できたら、作った ひろば の背景になる）
  if (v.kind === 'background') return (v as { plaza?: unknown }).plaza === true ? { kind: 'background', plaza: true } : { kind: 'background' };
  // リメイク（v0.71.0）。中身（自分の服か・コメントの長さ）の確かめは startJob
  if (v.kind === 'remake') {
    const r = v as { itemId?: unknown; comment?: unknown };
    if (r.comment !== undefined && typeof r.comment !== 'string') throw refused();
    return { kind: 'remake', itemId: str(r.itemId, 100), comment: typeof r.comment === 'string' ? r.comment.slice(0, 2000) : '' };
  }
  // さがしものの絵（頼むのは、さがしものゲーム。テーマの確かめは startJob）
  if (v.kind === 'hunt') return { kind: 'hunt' };
  // 中身（ポーズの ID）の確かめは startJob
  if (v.kind === 'pose') {
    // look = 写真の画風（v0.64.0）。無ければ、いままでの写真。知らない id の丸めは startJob
    const look = (v as { look?: unknown }).look;
    return { kind: 'pose', poseId: str((v as { poseId?: unknown }).poseId, 40) as PoseId, ...(look === undefined ? {} : { look: lookText(look) }) };
  }
  // 中身（自分の写真か・数）の確かめは startJob
  if (v.kind === 'group') {
    const ids = (v as { itemIds?: unknown }).itemIds;
    if (!Array.isArray(ids) || ids.length > 20) throw refused();
    // ポーズ・テーマ（v0.58.0）。中身の確かめは startJob。無ければ、いままでの集合写真
    const g = v as { pose?: unknown; poseText?: unknown; theme?: unknown; themeText?: unknown; look?: unknown };
    const opt = (x: unknown, max: number) => (x === undefined ? undefined : str(x, max));
    const style = { pose: opt(g.pose, 40), poseText: opt(g.poseText, 200), theme: opt(g.theme, 40), themeText: opt(g.themeText, 200), look: g.look === undefined ? undefined : lookText(g.look) };
    return { kind: 'group', itemIds: ids.map((id) => str(id)), ...Object.fromEntries(Object.entries(style).filter(([, x]) => x !== undefined)) } as Target;
  }
  if (v.kind === 'set' && Array.isArray(v.categoryIds) && v.categoryIds.length <= 20) return { kind: 'set', categoryIds: v.categoryIds.map((id) => str(id)) };
  throw refused();
}

async function filesOf(deps: CoreDeps, item: ItemDoc): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const [name, path] of Object.entries(item.paths)) {
    const data = await deps.files.get(path);
    if (!data) throw new CloudError('unknown', 'この服の絵が見つかりません');
    files[name] = data.toString('base64');
  }
  return files;
}

// 呼んだ人について、関数が Firebase の証明から分かること
export interface Caller {
  anonymous: boolean; // 匿名のログイン（まだ Google と結び付けていない）
  ids?: string[]; // つないだアカウントの番号（`google.com:{sub}`・`apple.com:{sub}`）。はじめのチケットの印（leave.ts）にだけ使う
}

/**
 * Firebase の証明（関数が確かめたあとの中身）から、呼んだ人が匿名かを決める。
 * 匿名 = sign_in_provider が anonymous（無ければ anonymous とみなす）で、しかも、結び付けた提供元が無い
 * （identities の中に、空でない一覧が 1 つも無い）。
 * 匿名のまま Google と結び付けた利用者（1 台めの端末が、アカウントになる道）は、証明の sign_in_provider が
 * anonymous のままのことがある。そのときも、identities に google.com が入るので、匿名でない（named になり、offer できない）
 */
export function callerOfToken(token: unknown): Caller {
  const firebase = (typeof token === 'object' && token !== null ? (token as { firebase?: unknown }).firebase : undefined) as { sign_in_provider?: unknown; identities?: unknown } | null | undefined;
  const provider = typeof firebase === 'object' && firebase !== null ? firebase.sign_in_provider : undefined;
  const identities = typeof firebase === 'object' && firebase !== null ? firebase.identities : undefined;
  const ids = ['google.com', 'apple.com'].flatMap((name) => {
    const list = (identities as Record<string, unknown> | null | undefined)?.[name];
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string').map((id) => `${name}:${id}`) : [];
  });
  if (typeof provider === 'string' && provider !== 'anonymous') return { anonymous: false, ...(ids.length > 0 ? { ids } : {}) };
  const linked = typeof identities === 'object' && identities !== null && Object.values(identities).some((list) => Array.isArray(list) && list.length > 0);
  return { anonymous: !linked, ...(ids.length > 0 ? { ids } : {}) };
}

/**
 * アプリからの呼び出し（利用者・始める・進み具合・見た印・自分の服・引き継ぎ）。data.op で振り分ける。
 * 時間のかかる「進める」（runJob）は、列が呼ぶ別の関数（アプリからは呼べない）。
 * caller は、分からなければ匿名として扱う（引き継ぎの「もらう」側にならない = 安全な側）
 */
export async function handleCall(deps: CoreDeps, uid: string, data: unknown, caller: Caller = { anonymous: true }): Promise<unknown> {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  const user = (): Promise<UserView> => signIn(deps, uid);
  // 消した（消している）利用者は、何もできない（作り直されないように）。ひろばの様子を聞くのは、とても多いので確かめない（記録を作らない）
  if (d.op !== 'leave' && d.op !== 'plazaPulse' && (await deps.store.getLeaving(uid))) throw new CloudError('gone', 'このアカウントは、消しました。アプリを開き直してください');
  switch (d.op) {
    // アカウントを消す（v0.110.0）。leaveLook = 何が消えるかの数、leave = 消す（もう一度呼ばれたら、続きをする）
    case 'leaveLook':
      return await leaveLook(deps, uid);
    case 'leave':
      return await leave(deps, uid, caller, d.bought);
    case 'signIn': {
      // was = この端末が前に使っていた利用者（ログインが無くなっていたとき）。消したものなら、端末を片付けてもらう（利用者は、まだ作らない）
      if (typeof d.was === 'string' && d.was !== '' && d.was.length <= 128 && d.was !== uid && (await deps.store.getLeaving(d.was))) return { gone: true };
      const view = await user();
      if (caller.anonymous) return { user: view, api: SERVER_API };
      // 名前のある利用者の印（古い合い言葉で、ほかへ移されないように）と、もらった元に残っている分を移す。
      // 失敗しても、signIn は通す（つなげないと、アプリが何もできなくなる）
      try {
        if (!(await deps.store.getUser(uid))?.named) await recallOnce(deps, uid, caller);
        await deps.store.markUser(uid, { named: true });
        await drainAdopted(deps, uid);
      } catch {
        return { user: view, api: SERVER_API };
      }
      // 最初のログインなら、ようこそのチケット（失敗しても通す）
      let given = 0;
      try {
        given = await welcome(deps, uid);
      } catch {
        given = 0;
      }
      return { user: await user(), api: SERVER_API, ...(given > 0 ? { welcome: given } : {}) };
    }
    // なまえ（v0.103.0。ログインした人だけ）。長すぎる名前は、中で断る（refused）
    case 'setNick':
      return { ...(await setNick(deps, uid, caller, str(d.nick, 200))), user: await user() };
    case 'offer':
      // 合い言葉は、匿名の利用者（2 台めの端末）だけ。アカウントのチケットと服を、合い言葉で持ち出させない
      if (!caller.anonymous) throw refused('この利用者は、引き継ぎの合い言葉をもらえません');
      return { word: await offerHandoff(deps, uid) };
    case 'adopt': {
      const word = str(d.word, 100);
      // 匿名のうちは、移さない（アカウントに入ってから、もう一度）
      if (caller.anonymous) return { status: 'wait', tickets: 0, items: 0 };
      return { ...(await adoptUser(deps, uid, word)), user: await user() };
    }
    case 'startJob': {
      // 写真（顔を似せる。base64）。無ければ null
      const photo = d.photo === undefined || d.photo === null ? null : Buffer.from(str(d.photo, Math.ceil((PHOTO_MAX_BYTES * 4) / 3) + 4), 'base64');
      // ポーズの絵（PNG の base64）。上限は写真と同じ
      const picture = d.picture === undefined || d.picture === null ? null : Buffer.from(str(d.picture, Math.ceil((PHOTO_MAX_BYTES * 4) / 3) + 4), 'base64');
      if (d.poseText !== undefined && (typeof d.poseText !== 'string' || d.poseText.length > 200)) throw refused();
      const wanted = target(d.target);
      // 集合写真は、ドールを選ばない（写真のドールを使う）。dollId は、空でもよい
      const dollId = wanted.kind === 'group' || wanted.kind === 'hunt' || wanted.kind === 'remake' ? (typeof d.dollId === 'string' && d.dollId.length <= 200 ? d.dollId : '') : str(d.dollId);
      const started = await startJob(deps, uid, { dollId, theme: typeof d.theme === 'string' ? d.theme : '', styleId: typeof d.styleId === 'string' ? d.styleId : '', target: wanted, photo, picture, ...(d.poseText !== undefined ? { poseText: d.poseText } : {}), ...(typeof d.color === 'string' ? { color: d.color.slice(0, 40) } : {}), ...(d.lang === 'en' ? { lang: 'en' as const } : {}) });
      return { ...started, user: await user() };
    }
    case 'savePhoto': {
      // 「そのまま」の写真（PNG の base64）を、アルバムに入れる（絵は、いつもの合わせ方で、あとからアプリが取る）
      const picture = Buffer.from(str(d.picture, Math.ceil((PHOTO_MAX_BYTES * 4) / 3) + 4), 'base64');
      const item = await savePhoto(deps, uid, { dollId: str(d.dollId), picture });
      return { item: itemView(item) };
    }
    case 'albumMore': {
      // アルバムの枚数をふやす（チケット 1 枚で 5 枚）。have = アプリが見ている、ふやした回数
      if (typeof d.have !== 'number' || !Number.isInteger(d.have) || d.have < 0 || d.have > 1_000_000) throw refused();
      return { user: await albumMore(deps, uid, d.have) };
    }
    case 'job': {
      const job = await deps.store.getJob(uid, str(d.jobId, 100));
      if (!job) throw refused('この仕事は見つかりません');
      // 止まっていれば、列に入れ直す（列のやり直しが尽きた・列に入れるのに失敗した仕事を、ここで拾う）
      return { job: jobView(await tendJob(deps, uid, job)), user: await user() };
    }
    case 'jobs':
      // さがしものの絵の仕事は、さがしものゲーム（hunt: true を付けて聞く）にだけ返す。きせかえのアプリには、きせかえの仕事だけ
      return { jobs: (await openJobs(deps, uid)).filter((job) => isHuntJob(job) === (d.hunt === true)).map(jobView), user: await user() };
    case 'ack':
      await ackJob(deps, uid, str(d.jobId, 100));
      return { ok: true };
    case 'items':
      // さがしものの絵は、きせかえのアプリには見せない（クローゼットやアルバムに出さない）
      return { items: (await listItems(deps, uid)).filter((item) => !isHunt(item)).map(itemView) };
    case 'huntItems':
      return { items: (await listItems(deps, uid)).filter(isHunt).map(itemView) };
    case 'itemFiles': {
      const item = await deps.store.getItem(uid, str(d.id, 100));
      if (!item) throw refused('この服は見つかりません');
      return { item: itemView(item), files: await filesOf(deps, item) };
    }
    case 'updateItem': {
      if (d.name !== undefined && typeof d.name !== 'string') throw refused();
      if (d.hue !== undefined && (typeof d.hue !== 'number' || !Number.isFinite(d.hue))) throw refused();
      // fit: はじめの位置（null = もとにもどす）。形がおかしければ断る
      const fit = d.fit === undefined || d.fit === null ? d.fit : normalizeFit(d.fit);
      if (fit === undefined && d.fit !== undefined) throw refused();
      // category: 移す先のカテゴリ（同じドールの中。v0.70.0）
      if (d.category !== undefined && (typeof d.category !== 'string' || d.category.length === 0 || d.category.length > 100)) throw refused();
      // dollId: 移す先のドール（v0.76.0）
      if (d.dollId !== undefined && (typeof d.dollId !== 'string' || d.dollId.length === 0 || d.dollId.length > 100)) throw refused();
      if (d.name === undefined && d.hue === undefined && d.fit === undefined && d.category === undefined && d.dollId === undefined) throw refused();
      const change = { ...(typeof d.name === 'string' ? { name: d.name.slice(0, 200) } : {}), ...(typeof d.hue === 'number' ? { hue: d.hue } : {}), ...(fit !== undefined ? { fit } : {}), ...(typeof d.category === 'string' ? { category: d.category } : {}), ...(typeof d.dollId === 'string' ? { dollId: d.dollId } : {}) };
      return { item: itemView(await updateItem(deps, uid, str(d.id, 100), change)) };
    }
    case 'orderItems': {
      if (!Array.isArray(d.ids) || d.ids.length > 500) throw refused();
      return { items: (await orderItems(deps, uid, d.ids.map((id) => str(id, 100)))).map(itemView) };
    }
    case 'deleteItem':
      await deleteItem(deps, uid, str(d.id, 100));
      return { ok: true };
    // じぶんのセット（v0.71.0）。どれも、変えたあとの一覧を返す
    case 'outfits':
      return { outfits: await listOutfits(deps, uid) };
    case 'outfitSave':
      return { outfits: await saveOutfit(deps, uid, d.outfit) };
    case 'outfitDelete':
      return { outfits: await deleteOutfit(deps, uid, str(d.id, 100)) };
    // 交換（2 台で、服を 1 点ずつ入れ替える）
    case 'tradeOpen':
      return await tradeOpen(deps, uid, str(d.itemId, 100));
    case 'tradeCode':
      return await tradeCode(deps, uid, str(d.tradeId, 100));
    case 'tradeClaim':
      return await tradeClaim(deps, uid, str(d.code, 200));
    case 'tradeJoin':
      await tradeJoin(deps, uid, str(d.tradeId, 100), str(d.itemId, 100));
      return { ok: true };
    case 'trade':
      return { trade: await tradeView(deps, uid, str(d.tradeId, 100)) };
    case 'tradeAccept':
      return { trade: await tradeAccept(deps, uid, str(d.tradeId, 100)) };
    case 'tradeCancel':
      await tradeCancel(deps, uid, str(d.tradeId, 100));
      return { ok: true };
    // くばる（服のコピーを、リンクで配る。v0.77.0）。断るときも、返事の status で返す
    case 'shareOpen':
      return await shareOpen(deps, uid, str(d.itemId, 100));
    case 'shareView':
      return await shareView(deps, uid, str(d.code, 200));
    case 'shareTake':
      return await shareTake(deps, uid, str(d.code, 200));
    // コラボ（べつの利用者 2 人の写真で、集合写真を 1 枚。v0.80.0）。断るときも、返事の status で返す
    case 'collabOpen': {
      const opt = (value: unknown) => (value === undefined ? undefined : str(value, 200));
      return await collabOpen(deps, uid, { itemIds: idList(d.itemIds), pose: opt(d.pose), poseText: opt(d.poseText), theme: opt(d.theme), themeText: opt(d.themeText), look: opt(d.look), secret: d.secret === true, hidePhotos: d.hidePhotos === true });
    }
    case 'collabMine':
      return { collab: await collabMine(deps, uid) };
    case 'collabCancel':
      await collabCancel(deps, uid, str(d.code, 200));
      return { ok: true };
    case 'collabView':
      return await collabView(deps, uid, str(d.code, 200), d.large === true);
    case 'collabJoin':
      return await collabJoin(deps, uid, str(d.code, 200), idList(d.itemIds));
    // ひろば（着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める。v0.89.0）。断るときも、返事の status で返す
    // v0.102.0: 共通の ひろば（room なし）は無くした。古いアプリからは、出せない・だれもいない・背景なし、と答える（自分のドールを下げることだけは、できる）
    case 'plazaPost':
      if (d.room === undefined) return { status: 'refused' };
      return await plazaPost(deps, uid, caller, { dollId: str(d.dollId, 200), picture: str(d.picture, 400_000), ...(typeof d.big === 'string' && d.big.length <= 1_000_000 ? { big: d.big } : {}), room: str(d.room, 40) });
    case 'plazaLeave':
      await plazaLeave(deps, uid, d.room === undefined ? undefined : str(d.room, 40));
      return { ok: true };
    case 'plazaView':
      if (d.room === undefined) return { dolls: [], now: deps.now() };
      return await plazaView(deps, uid, str(d.room, 40));
    // ハート（v0.94.0）: heart = 自分のドールから出す。返事は、さいきん ハートを出したドール
    case 'plazaBig':
      if (d.room === undefined) return {};
      return await plazaBig(deps, { key: str(d.key, 40), room: str(d.room, 40) });
    case 'plazaPulse':
      if (d.room === undefined) return { now: deps.now(), hearts: [] };
      return await plazaPulse(deps, uid, { room: str(d.room, 40), heart: d.heart === true, ...(typeof d.since === 'number' ? { since: d.since } : {}), ...(typeof d.heartTo === 'string' ? { heartTo: str(d.heartTo, 40) } : {}), ...(typeof d.chatSince === 'number' ? { chatSince: d.chatSince } : {}), ...(d.bye === true ? { bye: true } : {}) });
    // ひろばの言葉（v0.96.0。フレンドひろば だけ）。長すぎる言葉は、中で断る（refused）
    case 'chatSend':
      return await chatSend(deps, uid, caller, { room: str(d.room, 40), text: str(d.text, 2000) });
    case 'chatLog':
      return await chatLog(deps, uid, str(d.room, 40));
    case 'chatRemove':
      await chatRemove(deps, uid, { room: str(d.room, 40), id: str(d.id, 100) });
      return { ok: true };
    case 'mailSend':
      return await mailSend(deps, uid, caller, { room: str(d.room, 40), to: str(d.to, 40), text: str(d.text, 2000) });
    case 'mailList':
      return await mailList(deps, uid, str(d.room, 40));
    case 'mailRead':
      return await mailRead(deps, uid, { room: str(d.room, 40), with: str(d.with, 40) });
    case 'plazaMute':
      await plazaMute(deps, uid, { room: str(d.room, 40), pid: str(d.pid, 40) });
      return { ok: true };
    case 'plazaReport':
      return await plazaReport(deps, uid, caller, { room: str(d.room, 40), ...(typeof d.chat === 'string' ? { chat: str(d.chat, 100) } : {}), ...(typeof d.doll === 'string' ? { doll: str(d.doll, 40), ...(typeof d.pid === 'string' ? { pid: str(d.pid, 40) } : {}) } : {}), ...(typeof d.mail === 'string' ? { mail: str(d.mail, 40) } : {}) });
    case 'inquiry':
      return await inquirySend(deps, uid, caller, { text: str(d.text, 4000), ...(typeof d.mail === 'string' && d.mail ? { mail: str(d.mail, 254) } : {}), ...(typeof d.version === 'string' ? { version: d.version.slice(0, 20) } : {}), ...(typeof d.device === 'string' ? { device: d.device.slice(0, 300) } : {}) });
    case 'itemReport':
      return await itemReport(deps, uid, caller, str(d.id, 100));
    case 'roomChat':
      await roomChat(deps, uid, d.on === true);
      return { ok: true };
    case 'roomOut':
      await roomOut(deps, uid, str(d.pid, 40));
      return { ok: true };
    // 新着の知らせ（v0.97.0）。宛先も op を通す
    case 'pushOn':
      await pushOn(deps, uid, { deviceId: str(d.deviceId, 64), token: str(d.token, 4096) });
      return { ok: true };
    case 'pushOff':
      await pushOff(deps, uid, str(d.deviceId, 64));
      return { ok: true };
    case 'pushTest':
      return await pushTest(deps, uid, str(d.deviceId, 64));
    case 'pushState':
      return await pushState(deps, uid, str(d.deviceId, 64));
    case 'notices':
      return await noticesCall(deps, uid);
    // フレンドひろば（あいことばで入る ひろば。1 人 1 つ作れる。v0.92.0）。room = あいことば
    case 'plazaStage':
      if (d.room === undefined) return {};
      return await plazaStage(deps, uid, str(d.room, 40));
    case 'roomOpen':
      return await roomOpen(deps, uid, caller);
    case 'roomMine':
      return await roomMine(deps, uid);
    case 'roomClose':
      await roomClose(deps, uid);
      return { ok: true };
    case 'roomBackground':
      // itemId = 手持ちの「はいけい」。null = なし
      return await roomBackground(deps, uid, d.itemId === null ? null : str(d.itemId, 100));
    // 支払い（チケットを買う）
    case 'shop':
      return { ...(await shop(deps, uid)), user: await user() };
    case 'checkout':
      return { ...(await checkout(deps, uid, caller, { pack: str(d.pack, 100), adultAt: num(d.adultAt), agreedAt: num(d.agreedAt), english: d.lang === 'en' })), user: await user() };
    case 'subscribe':
      return { ...(await subscribe(deps, uid, caller, { plan: str(d.plan, 100), adultAt: num(d.adultAt), agreedAt: num(d.agreedAt), english: d.lang === 'en' })), user: await user() };
    case 'subCancel':
      return { sub: await cancelSub(deps, uid), user: await user() };
    case 'purchase':
      return { ...(await purchase(deps, uid, str(d.session, 200))), user: await user() };
    case 'shopAck':
      await shopAck(deps, uid, str(d.session, 200));
      return { ok: true, user: await user() };
    case 'giveTickets': {
      // 管理者だけ（giveTickets の中で確かめる）
      if (typeof d.count !== 'number') throw refused();
      return { gift: await giveTickets(deps, uid, { userCode: str(d.userCode, 40), count: d.count }), user: await user() };
    }
    case 'adminStats':
      // 管理者だけ（adminStats の中で確かめる）。メールアドレスを返すので、ログインした端末だけ
      if (caller.anonymous) throw refused('ぶんせきは、ログインした 管理者の端末だけで 見られます');
      return { stats: await adminStats(deps, uid) };
    case 'adminInquiries':
      await adminOnly(deps, uid, caller);
      if (d.before !== undefined && (typeof d.before !== 'number' || !Number.isFinite(d.before))) throw refused();
      return await inquiryPage(deps, d.before);
    case 'adminInquiryDone':
      await adminOnly(deps, uid, caller);
      await deps.store.deleteInquiry(str(d.id, 100));
      return { ok: true };
    default:
      throw refused();
  }
}
