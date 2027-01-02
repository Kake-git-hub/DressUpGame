/**
 * 置き場の本物（Firestore）。形は tools/cloud/store.ts、ふるまいの手本は tools/cloud/memoryStore.ts。
 *
 *   users/{uid}                 利用者（利用者コード・チケットの残り）
 *   users/{uid}/ledger/{自動}   チケットの台帳（増減と理由）
 *   users/{uid}/jobs/{jobId}    生成の仕事（進み具合）
 *   users/{uid}/items/{itemId}  自分の服
 *   users/{uid}/meta/outfits    じぶんのセット（{ list }。v0.71.0）
 *   userCodes/{利用者コード}    利用者コード → uid（重ならないようにするため）
 *   system/ai-{日付}            その日の AI の使用量（トークン。種類 × 段階ごと。ぶんせきで読む）
 *   system/usage-{日付}         その日に作った画像の枚数（usage-{日付}:{uid} = その人の分。ぶんせきでも読む）
 *   system/alert-{わけ}         作者へ連絡した時刻（同じわけで、続けて送らない）
 *   system/trade-{日付}-{uid}   その人がその日に始めた交換の回数
 *   handoffs/{合い言葉}         引き継ぎの合い言葉（元の uid・時刻・使った人）
 *   trades/{id}                 交換（双方の uid・服・状態・読み取りの印）
 *   purchases/{session}         支払い（Checkout Session の ID。サブスクの 2 か月め以降は、請求書の ID。買った人・枚数・状態）
 *   subscriptions/{id}          サブスク（Stripe の ID。だれの・毎月の枚数・状態の写し）
 *   leaving/{uid}               アカウントを消している・消した印（30 日で消える）
 *   once/{元に戻せない印}       前に消した人の印（はじめのチケットを、もう配らない。1 年で消える）
 *   checkouts/{uid}_{日付}      その人がその日に作った支払いページの回数
 *
 * アプリからは直接読めない（firestore.rules で全部断る）。ここは、管理者の権限で読み書きする。
 */
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import type { DocumentReference, Firestore, Query, Transaction } from 'firebase-admin/firestore';
import { ADOPTED_MAX, CloudError, COUNT_KINDS } from '../../tools/cloud/store.ts';
import type { CountKind, InquiryDoc, ReportPic, ChatDoc, MailDoc, MailboxDoc, ReportDoc, PlazaDoc, RoomDoc, CollabDoc, CloudStore, Draw, FailureDoc, LeavingDoc, OnceDoc, HandoffClaim, HandoffDoc, ItemDoc, JobDoc, Lot, PurchaseDoc, PushTargetDoc, ShareDoc, SubscriptionDoc, TradeDoc, UserDoc } from '../../tools/cloud/store.ts';
import { addFree, addLot, draw, expire, merge, readWallet, reclaim, refundTicket, usable, walletFields } from '../../tools/cloud/wallet.ts';
import type { Wallet } from '../../tools/cloud/wallet.ts';
import { albumExtraOf } from '../../src/cloud/wire.ts';
import type { UserOutfit } from '../../src/cloud/wire.ts';

// 文書の名前に使えない形（/、.、..、__x__）を避ける
const docId = (id: string) => encodeURIComponent(id).replace(/\./g, '%2E').replace(/^__/, '%5F%5F');
// 読んだあとで、もう無くなっていた（消すときは、それでよい）
const ignoreGone = (error: unknown): void => {
  if (!(error instanceof CloudError && error.code === 'refused')) throw error;
};
// 仕事の一覧は、新しいものだけ（古い仕事は消さないので、開くたびに全部は読まない）
const JOBS_MAX = 100;

export class FirestoreStore implements CloudStore {
  private readonly db: Firestore;
  constructor(db: Firestore) {
    this.db = db;
  }
  private user(uid: string): DocumentReference {
    return this.db.collection('users').doc(docId(uid));
  }
  private job(uid: string, jobId: string): DocumentReference {
    return this.user(uid).collection('jobs').doc(docId(jobId));
  }
  private trade(id: string): DocumentReference {
    return this.db.collection('trades').doc(docId(id));
  }
  private collab(id: string): DocumentReference {
    return this.db.collection('collabs').doc(docId(id));
  }
  // ドール = rooms/{あいことば}/dolls/{uid}。plaza/{uid} は、v0.102.0 で無くした 共通の ひろば の残り
  private plazaAll(room?: string) {
    return room === undefined ? this.db.collection('plaza') : this.roomDoc(room).collection('dolls');
  }
  private plazaDoc(uid: string, room?: string): DocumentReference {
    return this.plazaAll(room).doc(docId(uid));
  }
  private roomDoc(id: string): DocumentReference {
    return this.db.collection('rooms').doc(docId(id));
  }
  private collabCode(code: string): DocumentReference {
    return this.db.collection('collabCodes').doc(docId(code));
  }
  private share(id: string): DocumentReference {
    return this.db.collection('shares').doc(docId(id));
  }
  private purchase(id: string): DocumentReference {
    return this.db.collection('purchases').doc(docId(id));
  }
  private item(uid: string, itemId: string): DocumentReference {
    return this.user(uid).collection('items').doc(docId(itemId));
  }

  async getUser(uid: string): Promise<UserDoc | null> {
    const snap = await this.user(uid).get();
    return snap.exists ? (snap.data() as UserDoc) : null;
  }
  async createUser(uid: string, makeCode: () => string, now: number): Promise<UserDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (snap.exists) return snap.data() as UserDoc;
      // 取り引きの中では、読むのを先に済ませる（空いている利用者コードを探してから、書く）
      for (let i = 0; i < 20; i++) {
        const userCode = makeCode();
        const codeRef = this.db.collection('userCodes').doc(docId(userCode));
        if ((await tx.get(codeRef)).exists) continue;
        const user: UserDoc = { userCode, tickets: 0, createdAt: now };
        tx.create(ref, user);
        tx.create(codeRef, { uid });
        return user;
      }
      throw new Error('利用者コードを作れませんでした');
    });
  }
  async findUidByCode(userCode: string): Promise<string | null> {
    if (!userCode) return null;
    const snap = await this.db.collection('userCodes').doc(docId(userCode)).get();
    const uid = snap.exists ? (snap.data() as { uid?: unknown }).uid : null;
    return typeof uid === 'string' ? uid : null;
  }
  // 取り引きの中で、利用者の財布を読み、期限の切れた分を落とす（落とした分は、台帳に残す）。
  // 書くのは、読んだあと（tx は、読むのを先に済ませる）
  private async open(tx: Transaction, uid: string, now: number): Promise<{ ref: DocumentReference; wallet: Wallet; expired: { lot: string; n: number }[] }> {
    const ref = this.user(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
    const { wallet, expired } = expire(readWallet(snap.data() as UserDoc, now), now);
    return { ref, wallet, expired };
  }
  private write(tx: Transaction, opened: { ref: DocumentReference; expired: { lot: string; n: number }[] }, wallet: Wallet, now: number): number {
    const fields = walletFields(wallet, now);
    tx.update(opened.ref, fields);
    for (const e of opened.expired) tx.create(opened.ref.collection('ledger').doc(), { count: -e.n, reason: `expire:${e.lot}`, at: now });
    return fields.tickets;
  }
  private lack(wallet: Wallet, cost: number, now: number): CloudError {
    return new CloudError('no-tickets', `チケットが足りません（のこり ${usable(wallet, now)} 枚、必要 ${cost} 枚）`);
  }
  async charge(uid: string, cost: number, reason: string, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const opened = await this.open(tx, uid, now);
      const drawn = draw(opened.wallet, Math.abs(cost), now);
      if (!drawn) throw this.lack(opened.wallet, Math.abs(cost), now);
      tx.create(opened.ref.collection('ledger').doc(), { count: -Math.abs(cost), reason, at: now, draws: drawn.draws });
      return this.write(tx, opened, drawn.wallet, now);
    });
  }
  async chargeAlbum(uid: string, have: number, cost: number, reason: string, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(this.user(uid));
      const opened = await this.open(tx, uid, now);
      // 取り引きは、確定の返事が届かなかったとき、もう一度呼ばれる。前の回が確定していたら（回数が、もう進んでいる）、二重に引かない
      const extra = albumExtraOf((snap.data() as UserDoc | undefined)?.albumExtra);
      if (extra !== have) return extra;
      if (cost > 0) {
        const drawn = draw(opened.wallet, cost, now);
        if (!drawn) throw this.lack(opened.wallet, cost, now);
        tx.create(opened.ref.collection('ledger').doc(), { count: -cost, reason, at: now, draws: drawn.draws });
        this.write(tx, opened, drawn.wallet, now);
      }
      tx.update(opened.ref, { albumExtra: extra + 1 });
      return extra + 1;
    });
  }
  async addTickets(uid: string, count: number, reason: string, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const opened = await this.open(tx, uid, now);
      const n = Math.abs(count);
      tx.create(opened.ref.collection('ledger').doc(), { count: n, reason, at: now });
      return this.write(tx, opened, { free: opened.wallet.free + n, lots: opened.wallet.lots }, now);
    });
  }
  async getWallet(uid: string, now: number): Promise<{ free: number; lots: Lot[] }> {
    const snap = await this.user(uid).get();
    if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
    return expire(readWallet(snap.data() as UserDoc, now), now).wallet;
  }
  async refundOnce(uid: string, key: string, index: number, draws: Draw[] | undefined, reason: string, now: number): Promise<boolean> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      // 台帳の行の名前を key から決める。もうあれば、戻し済み
      const row = ref.collection('ledger').doc(docId(`refund:${key}`));
      if ((await tx.get(row)).exists) return false;
      const opened = await this.open(tx, uid, now);
      const back = refundTicket(opened.wallet, draws, index, now);
      const to = back.lots.find((l, i) => l.left !== opened.wallet.lots[i].left)?.id ?? 'free';
      tx.create(row, { count: 1, reason, at: now, to });
      this.write(tx, opened, back, now);
      return true;
    });
  }
  async note(uid: string, count: number, reason: string, now: number): Promise<void> {
    await this.user(uid).collection('ledger').doc().create({ count, reason, at: now });
  }
  async spendImage(day: string, perDay: number): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('system').doc(`usage-${docId(day)}`);
      const snap = await tx.get(ref);
      const used = snap.exists ? Number((snap.data() as { count?: unknown }).count) || 0 : 0;
      if (used >= perDay) throw new CloudError('limit', '今日は、作れる枚数の上限に達しました。あした、もう一度ためしてください');
      tx.set(ref, { count: used + 1 });
    });
  }
  async countTrade(uid: string, day: string, perDay: number): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('system').doc(`trade-${docId(day)}-${docId(uid)}`);
      const snap = await tx.get(ref);
      const used = snap.exists ? Number((snap.data() as { count?: unknown }).count) || 0 : 0;
      if (used >= perDay) throw new CloudError('limit', '今日は、こうかんできる回数の上限に達しました。あした、もう一度ためしてください');
      tx.set(ref, { count: used + 1 });
    });
  }
  async createJob(uid: string, job: JobDoc): Promise<void> {
    await this.job(uid, job.id).create(job);
  }
  async chargeAndCreateJob(uid: string, job: JobDoc, cost: number, reason: string, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const opened = await this.open(tx, uid, now);
      // 取り引きは、確定の返事が届かなかったとき、もう一度呼ばれる。前の回が確定していたら（仕事が、もうある）、二重に引かない
      const jobRef = this.job(uid, job.id);
      if ((await tx.get(jobRef)).exists) return usable(opened.wallet, now);
      const drawn = draw(opened.wallet, cost, now);
      if (!drawn) throw this.lack(opened.wallet, cost, now);
      tx.create(opened.ref.collection('ledger').doc(), { count: -cost, reason, at: now, draws: drawn.draws });
      tx.create(jobRef, { ...job, draws: drawn.draws });
      return this.write(tx, opened, drawn.wallet, now);
    });
  }
  async getJob(uid: string, jobId: string): Promise<JobDoc | null> {
    const snap = await this.job(uid, jobId).get();
    return snap.exists ? (snap.data() as JobDoc) : null;
  }
  async updateJob(uid: string, jobId: string, change: (job: JobDoc) => JobDoc | null): Promise<JobDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.job(uid, jobId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'この仕事は見つかりません');
      const current = snap.data() as JobDoc;
      // change が中身を書き換えても、読んだものが変わらないように、写しを渡す
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, next);
      return next;
    });
  }
  async listJobs(uid: string): Promise<JobDoc[]> {
    const snap = await this.user(uid).collection('jobs').orderBy('createdAt', 'desc').limit(JOBS_MAX).get();
    return snap.docs.map((doc) => doc.data() as JobDoc);
  }
  async listOpenJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]> {
    // 全部の利用者の仕事をまたいで探す（索引は firestore.indexes.json）
    const snap = await this.db.collectionGroup('jobs').where('done', '==', false).orderBy('createdAt', 'asc').limit(limit).get();
    return snap.docs.flatMap((doc) => {
      const owner = doc.ref.parent.parent;
      return owner ? [{ uid: decodeURIComponent(owner.id), job: doc.data() as JobDoc }] : [];
    });
  }
  async updateItem(uid: string, itemId: string, change: (item: ItemDoc) => ItemDoc | null): Promise<ItemDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.item(uid, itemId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'この服は見つかりません');
      const current = snap.data() as ItemDoc;
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, next);
      return next;
    });
  }
  async putItem(uid: string, item: ItemDoc): Promise<void> {
    await this.item(uid, item.id).set(item);
  }
  async getItem(uid: string, itemId: string): Promise<ItemDoc | null> {
    const snap = await this.item(uid, itemId).get();
    return snap.exists ? (snap.data() as ItemDoc) : null;
  }
  async listItems(uid: string): Promise<ItemDoc[]> {
    const snap = await this.user(uid).collection('items').orderBy('createdAt', 'asc').get(); // 全部（途中で切ると、アプリが「消えた」とみなして端末の控えを消してしまう）
    return snap.docs.map((doc) => doc.data() as ItemDoc);
  }
  private outfits(uid: string): DocumentReference {
    return this.user(uid).collection('meta').doc('outfits');
  }
  async getOutfits(uid: string): Promise<UserOutfit[]> {
    const snap = await this.outfits(uid).get();
    const list = snap.exists ? (snap.data() as { list?: unknown }).list : undefined;
    return Array.isArray(list) ? (list as UserOutfit[]) : [];
  }
  async updateOutfits(uid: string, change: (list: UserOutfit[]) => UserOutfit[] | null): Promise<UserOutfit[]> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.outfits(uid);
      const snap = await tx.get(ref);
      const list = snap.exists ? (snap.data() as { list?: unknown }).list : undefined;
      const current = Array.isArray(list) ? (list as UserOutfit[]) : [];
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, { list: next });
      return next;
    });
  }
  async deleteItem(uid: string, itemId: string): Promise<boolean> {
    try {
      await this.item(uid, itemId).delete({ exists: true }); // 無ければ NOT_FOUND（5）
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === 5) return false;
      throw e;
    }
  }

  // ── 引き継ぎ。どれも、取り引きの中で読み直すので、確定の返事が届かずにもう一度呼ばれても、2 回めは何も変えない ──
  private handoff(word: string): DocumentReference {
    return this.db.collection('handoffs').doc(docId(word));
  }
  async markUser(uid: string, change: { movedTo?: string; named?: true }): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      const user = snap.data() as UserDoc;
      const patch: Partial<UserDoc> = {};
      if (change.movedTo !== undefined && user.movedTo !== change.movedTo) patch.movedTo = change.movedTo;
      if (change.named && user.named !== true) patch.named = true;
      if (Object.keys(patch).length > 0) tx.update(ref, patch);
    });
  }
  async setUserNick(uid: string, nick: string): Promise<void> {
    await this.setUserField(uid, { nick });
  }
  private pushDevices(uid: string) {
    return this.db.collection('pushTargets').doc(docId(uid)).collection('devices');
  }
  async putPushTarget(uid: string, target: PushTargetDoc): Promise<void> {
    await this.pushDevices(uid).doc(docId(target.deviceId)).set(target);
  }
  async deletePushTarget(uid: string, deviceId: string): Promise<void> {
    await this.pushDevices(uid).doc(docId(deviceId)).delete();
  }
  async listPushTargets(uid: string): Promise<PushTargetDoc[]> {
    const snap = await this.pushDevices(uid).get();
    return snap.docs.map((d) => d.data() as PushTargetDoc);
  }
  async setUserPushed(uid: string, pushed: boolean): Promise<void> {
    try {
      await this.user(uid).update({ pushed: pushed ? true : FieldValue.delete() });
    } catch (e) {
      if ((e as { code?: unknown }).code !== 5) throw e; // 5 = NOT_FOUND（利用者がいなければ、何もしない）
    }
  }
  async seeHearts(uid: string, room?: string): Promise<void> {
    const ref = this.plazaDoc(uid, room);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const doc = snap.data() as PlazaDoc;
      const hearts = doc.hearts ?? 0;
      if (doc.heartsSeen !== hearts) tx.update(ref, { heartsSeen: hearts }); // もう同じなら、書かない
    });
  }
  async addAdopted(uid: string, from: string): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      const list = (snap.data() as UserDoc).adopted;
      const adopted = Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : [];
      if (adopted.at(-1) === from) return;
      tx.update(ref, { adopted: [...adopted.filter((u) => u !== from), from].slice(-ADOPTED_MAX) });
    });
  }
  async offerHandoff(uid: string, makeWord: () => string, now: number): Promise<string> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      const current = (snap.data() as UserDoc).handoff;
      if (typeof current === 'string' && current) {
        const old = await tx.get(this.handoff(current));
        const data = old.data() as HandoffDoc | undefined;
        if (data && data.uid === uid && !data.usedBy) return current;
      }
      // 合い言葉は 32 バイトの乱数なので、重なりは考えない（重なったら create が落ちて、取り引きごと失敗する = 上書きはしない）
      const word = makeWord();
      const handoff: HandoffDoc = { uid, createdAt: now };
      tx.create(this.handoff(word), handoff);
      tx.update(ref, { handoff: word });
      return word;
    });
  }
  async getHandoff(word: string): Promise<HandoffDoc | null> {
    const snap = await this.handoff(word).get();
    return snap.exists ? (snap.data() as HandoffDoc) : null;
  }
  async claimHandoff(word: string, by: string): Promise<HandoffClaim> {
    return this.db.runTransaction(async (tx): Promise<HandoffClaim> => {
      const ref = this.handoff(word);
      const snap = await tx.get(ref);
      if (!snap.exists) return { status: 'unknown' };
      const handoff = snap.data() as HandoffDoc;
      if (handoff.usedBy && handoff.usedBy !== by) return { status: 'used' };
      if (!handoff.usedBy) tx.update(ref, { usedBy: by });
      return { status: 'ok', uid: handoff.uid };
    });
  }
  async moveTickets(from: string, to: string, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const fromRef = this.user(from);
      const toSnap = await tx.get(this.user(to));
      const [source, target] = [await tx.get(fromRef), await this.open(tx, to, now)];
      if (!source.exists || (source.data() as UserDoc).named) return 0;
      // アルバムをふやした回数も、一緒に移す（前の回が確定していれば、元は 0）
      const extra = albumExtraOf((source.data() as UserDoc).albumExtra);
      if (extra > 0) {
        tx.update(fromRef, { albumExtra: 0 });
        tx.update(target.ref, { albumExtra: albumExtraOf((toSnap.data() as UserDoc | undefined)?.albumExtra) + extra });
      }
      // ここで読み直した財布（前の回が確定していれば 0）
      const { wallet: moving } = expire(readWallet(source.data() as UserDoc, now), now);
      const count = usable(moving, now);
      if (count <= 0) return 0;
      tx.update(fromRef, walletFields({ free: 0, lots: [] }, now));
      // 買った分は、期限も一緒に移る
      this.write(tx, target, merge(target.wallet, moving), now);
      tx.create(fromRef.collection('ledger').doc(), { count: -count, reason: `adopt:out:${to}`, at: now });
      tx.create(target.ref.collection('ledger').doc(), { count, reason: `adopt:in:${from}`, at: now });
      return count;
    });
  }
  async moveItem(from: string, to: string, itemId: string): Promise<boolean> {
    return this.db.runTransaction(async (tx) => {
      const fromRef = this.item(from, itemId);
      const toRef = this.item(to, itemId);
      const [source, target] = [await tx.get(fromRef), await tx.get(toRef)];
      if (!source.exists) return false;
      if (!target.exists) tx.set(toRef, source.data() as ItemDoc);
      tx.delete(fromRef);
      return true;
    });
  }

  async putTrade(trade: TradeDoc): Promise<void> {
    await this.trade(trade.id).set(trade);
  }
  async getTrade(id: string): Promise<TradeDoc | null> {
    const snap = await this.trade(id).get();
    return snap.exists ? (snap.data() as TradeDoc) : null;
  }
  async findTradeByCode(code: string): Promise<TradeDoc | null> {
    const snap = await this.db.collection('trades').where('code', '==', code).limit(1).get();
    return snap.empty ? null : (snap.docs[0].data() as TradeDoc);
  }
  async updateTrade(id: string, change: (trade: TradeDoc) => TradeDoc | null): Promise<TradeDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.trade(id);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'この交換は見つかりません');
      const current = snap.data() as TradeDoc;
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, next);
      return next;
    });
  }
  async swapTrade(id: string, now: number): Promise<TradeDoc> {
    return this.db.runTransaction(async (tx) => {
      const tradeRef = this.trade(id);
      const tradeSnap = await tx.get(tradeRef);
      if (!tradeSnap.exists) throw new CloudError('refused', 'この交換は見つかりません');
      const trade = tradeSnap.data() as TradeDoc;
      const { a, b } = trade;
      if (trade.status !== 'joined' || !b || !a.accepted || !b.accepted || !a.itemId || !b.itemId) return trade;
      // 読むのを先に全部済ませる（2 点の服と、受け取る側の同じ ID）
      const mineRef = this.item(a.uid, a.itemId);
      const theirsRef = this.item(b.uid, b.itemId);
      const toBRef = this.item(b.uid, a.itemId);
      const toARef = this.item(a.uid, b.itemId);
      const [mine, theirs, toB, toA] = [await tx.get(mineRef), await tx.get(theirsRef), await tx.get(toBRef), await tx.get(toARef)];
      const end = (reason: 'gone' | 'conflict'): TradeDoc => {
        const ended: TradeDoc = { ...trade, status: 'cancelled', reason, endedAt: now };
        tx.set(tradeRef, ended);
        return ended;
      };
      if (!mine.exists || !theirs.exists) return end('gone');
      if (toB.exists || toA.exists) return end('conflict');
      const moved = (doc: ItemDoc): ItemDoc => {
        const next: ItemDoc = { ...doc, order: now, updatedAt: now };
        delete next.set;
        return next;
      };
      tx.delete(mineRef);
      tx.delete(theirsRef);
      tx.set(toBRef, moved(mine.data() as ItemDoc));
      tx.set(toARef, moved(theirs.data() as ItemDoc));
      const done: TradeDoc = { ...trade, status: 'done', endedAt: now };
      tx.set(tradeRef, done);
      return done;
    });
  }
  async setUserTrade(uid: string, tradeId: string | null): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      tx.update(ref, { trade: tradeId ?? FieldValue.delete() });
    });
  }

  // くばる
  async putShare(share: ShareDoc): Promise<void> {
    await this.share(share.id).set(share);
  }
  async getShare(id: string): Promise<ShareDoc | null> {
    const snap = await this.share(id).get();
    return snap.exists ? (snap.data() as ShareDoc) : null;
  }
  async updateShare(id: string, change: (share: ShareDoc) => ShareDoc | null): Promise<ShareDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.share(id);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'この リンクは見つかりません');
      const current = snap.data() as ShareDoc;
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, next);
      return next;
    });
  }
  // コラボ
  async putCollab(collab: CollabDoc): Promise<void> {
    await this.collab(collab.id).set(collab);
  }
  async getCollab(id: string): Promise<CollabDoc | null> {
    const snap = await this.collab(id).get();
    return snap.exists ? (snap.data() as CollabDoc) : null;
  }
  async updateCollab(id: string, change: (collab: CollabDoc) => CollabDoc | null): Promise<CollabDoc> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.collab(id);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'この リンクは見つかりません');
      const current = snap.data() as CollabDoc;
      const next = change(structuredClone(current));
      if (!next) return current;
      tx.set(ref, next);
      return next;
    });
  }
  async setUserCollab(uid: string, collabId: string | null): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      tx.update(ref, { collab: collabId ?? FieldValue.delete() });
    });
  }
  // コラボのコード（v0.90.0）
  async takeCollabCode(code: string, collabId: string, now: number, until: number): Promise<boolean> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.collabCode(code);
      const snap = await tx.get(ref);
      if (snap.exists && ((snap.data() as { until?: number }).until ?? 0) > now) return false;
      tx.set(ref, { collabId, until });
      return true;
    });
  }
  async findCollabCode(code: string, now: number): Promise<string | null> {
    const snap = await this.collabCode(code).get();
    const row = snap.exists ? (snap.data() as { collabId?: string; until?: number }) : null;
    return row && typeof row.collabId === 'string' && (row.until ?? 0) > now ? row.collabId : null;
  }
  async freeCollabCode(code: string, collabId: string): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.collabCode(code);
      const snap = await tx.get(ref);
      if (snap.exists && (snap.data() as { collabId?: string }).collabId === collabId) tx.delete(ref);
    });
  }
  // ── ひろば（v0.89.0）。どの問い合わせも、1 つの項目だけなので、索引の定義は要らない ──
  async putPlaza(doc: PlazaDoc, room?: string): Promise<void> {
    await this.plazaDoc(doc.uid, room).set(doc);
  }
  async getPlaza(uid: string, room?: string): Promise<PlazaDoc | null> {
    const snap = await this.plazaDoc(uid, room).get();
    return snap.exists ? (snap.data() as PlazaDoc) : null;
  }
  async heartPlaza(uid: string, at: number, gap: number, room?: string, count?: boolean): Promise<boolean> {
    const ref = this.plazaDoc(uid, room);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || ((snap.data() as PlazaDoc).heartAt ?? 0) + gap > at) return false;
      tx.update(ref, count ? { heartAt: at, hearts: FieldValue.increment(1) } : { heartAt: at });
      return true;
    });
  }
  // ── ひろばの言葉（v0.96.0）: rooms/{room}/chat・mail・mailbox/{uid}、reports ──
  private chatAll(room: string) {
    return this.roomDoc(room).collection('chat');
  }
  private mailAll(room: string) {
    return this.roomDoc(room).collection('mail');
  }
  private mailbox(room: string, uid: string): DocumentReference {
    return this.roomDoc(room).collection('mailbox').doc(docId(uid));
  }
  private async wipe(query: Query): Promise<void> {
    for (;;) {
      const snap = await query.limit(200).get();
      if (snap.empty) break;
      const batch = this.db.batch();
      for (const doc of snap.docs) batch.delete(doc.ref);
      await batch.commit();
    }
  }
  async addChat(doc: Omit<ChatDoc, 'id'>): Promise<string> {
    const ref = this.chatAll(doc.room).doc();
    await ref.set({ ...doc, id: ref.id });
    return ref.id;
  }
  async listChat(room: string, since: number, max: number): Promise<ChatDoc[]> {
    const snap = await this.chatAll(room).where('at', '>', since).orderBy('at', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as ChatDoc).reverse();
  }
  async getChat(room: string, id: string): Promise<ChatDoc | null> {
    const snap = await this.chatAll(room).doc(docId(id)).get();
    return snap.exists ? (snap.data() as ChatDoc) : null;
  }
  async deleteChat(room: string, id: string): Promise<void> {
    await this.chatAll(room).doc(docId(id)).delete();
  }
  async deleteChatBy(room: string, uid: string): Promise<void> {
    await this.wipe(this.chatAll(room).where('uid', '==', uid));
  }
  async pruneChat(room: string, keep: number, max: number): Promise<void> {
    const snap = await this.chatAll(room).orderBy('at', 'desc').offset(keep).limit(max).get();
    for (const doc of snap.docs) await doc.ref.delete();
  }
  async listChatOf(uid: string, max: number): Promise<ChatDoc[]> {
    const snap = await this.db.collectionGroup('chat').where('uid', '==', uid).limit(max).get();
    return snap.docs.map((doc) => doc.data() as ChatDoc);
  }
  async addMail(doc: Omit<MailDoc, 'id'>): Promise<string> {
    const ref = this.mailAll(doc.room).doc();
    await ref.set({ ...doc, id: ref.id });
    return ref.id;
  }
  async listMail(room: string, pair: string, max: number): Promise<MailDoc[]> {
    const snap = await this.mailAll(room).where('pair', '==', pair).orderBy('at', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as MailDoc).reverse();
  }
  async deleteMailPair(room: string, pair: string): Promise<void> {
    await this.wipe(this.mailAll(room).where('pair', '==', pair));
  }
  async deleteMail(room: string, id: string): Promise<void> {
    await this.mailAll(room).doc(docId(id)).delete();
  }
  async listMailBefore(before: number, max: number): Promise<MailDoc[]> {
    const snap = await this.db.collectionGroup('mail').where('at', '<', before).orderBy('at', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as MailDoc);
  }
  async getMailbox(room: string, uid: string): Promise<MailboxDoc | null> {
    const snap = await this.mailbox(room, uid).get();
    return snap.exists ? (snap.data() as MailboxDoc) : null;
  }
  async changeMailbox(room: string, uid: string, change: (box: MailboxDoc | null) => MailboxDoc | null): Promise<MailboxDoc | null> {
    const ref = this.mailbox(room, uid);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const now = snap.exists ? (snap.data() as MailboxDoc) : null;
      const next = change(now);
      if (next) tx.set(ref, next);
      return next ?? now;
    });
  }
  async findMailboxByPid(room: string, pid: string): Promise<MailboxDoc | null> {
    const snap = await this.roomDoc(room).collection('mailbox').where('pid', '==', pid).limit(1).get();
    return snap.empty ? null : (snap.docs[0].data() as MailboxDoc);
  }
  async listMailboxesOf(uid: string, max: number): Promise<MailboxDoc[]> {
    const snap = await this.db.collectionGroup('mailbox').where('uid', '==', uid).limit(max).get();
    return snap.docs.map((doc) => doc.data() as MailboxDoc);
  }
  async listMailboxesIn(room: string, max: number): Promise<MailboxDoc[]> {
    const snap = await this.roomDoc(room).collection('mailbox').where('in', '==', true).limit(max).get();
    return snap.docs.map((doc) => doc.data() as MailboxDoc);
  }
  async listMailboxesIdleBefore(before: number, max: number): Promise<MailboxDoc[]> {
    const snap = await this.db.collectionGroup('mailbox').where('at', '<', before).orderBy('at', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as MailboxDoc);
  }
  async deleteMailbox(room: string, uid: string): Promise<void> {
    await this.mailbox(room, uid).delete();
  }
  async changeUserMuted(uid: string, change: (now: string[]) => string[]): Promise<string[]> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) return [];
      const stored = (snap.data() as { plazaMuted?: unknown }).plazaMuted;
      const next = change(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
      tx.update(ref, { plazaMuted: next.length > 0 ? next : FieldValue.delete() });
      return next;
    });
  }
  async addReport(doc: Omit<ReportDoc, 'id'>): Promise<string> {
    const ref = this.db.collection('reports').doc();
    await ref.set({ ...doc, id: ref.id });
    return ref.id;
  }
  async listReports(max: number, before?: number): Promise<ReportDoc[]> {
    const all = this.db.collection('reports');
    const snap = await (before === undefined ? all : all.where('at', '<', before)).orderBy('at', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as ReportDoc);
  }
  async setReportPics(id: string, pics: ReportPic[]): Promise<boolean> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('reports').doc(docId(id));
      if (!(await tx.get(ref)).exists) return false;
      tx.update(ref, { pics });
      return true;
    });
  }
  async deleteReport(id: string): Promise<void> {
    await this.db.collection('reports').doc(docId(id)).delete();
  }
  async listReportsBefore(before: number, max: number): Promise<ReportDoc[]> {
    const snap = await this.db.collection('reports').where('at', '<', before).orderBy('at', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as ReportDoc);
  }
  async listPlazaHearts(since: number, max: number, room?: string): Promise<PlazaDoc[]> {
    const snap = await this.plazaAll(room).where('heartAt', '>', since).orderBy('heartAt', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as PlazaDoc);
  }
  async findPlazaByKey(key: string, room?: string): Promise<PlazaDoc | null> {
    const snap = await this.plazaAll(room).where('key', '==', key).limit(1).get();
    return snap.empty ? null : (snap.docs[0].data() as PlazaDoc);
  }
  async deletePlaza(uid: string, room?: string): Promise<void> {
    await this.plazaDoc(uid, room).delete();
  }
  // ── フレンドひろば（v0.92.0）──
  async createRoom(room: RoomDoc): Promise<boolean> {
    try {
      await this.roomDoc(room.id).create(room);
      return true;
    } catch (e) {
      // 6 = ALREADY_EXISTS
      if ((e as { code?: unknown }).code === 6) return false;
      throw e;
    }
  }
  async getRoom(id: string): Promise<RoomDoc | null> {
    const snap = await this.roomDoc(id).get();
    return snap.exists ? (snap.data() as RoomDoc) : null;
  }
  async updateRoom(id: string, change: (room: RoomDoc) => RoomDoc | null): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.roomDoc(id);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', 'ひろばが見つかりません');
      const next = change(snap.data() as RoomDoc);
      if (next) tx.set(ref, next);
    });
  }
  async deleteRoom(id: string): Promise<void> {
    // 下のドール・言葉の記録を、少しずつ消してから、ひろばを消す
    await this.wipe(this.plazaAll(id));
    await this.wipe(this.chatAll(id));
    await this.wipe(this.mailAll(id));
    await this.wipe(this.roomDoc(id).collection('mailbox'));
    await this.roomDoc(id).delete();
  }
  async listRooms(max: number, before?: number): Promise<RoomDoc[]> {
    const all = this.db.collection('rooms');
    const snap = await (before === undefined ? all : all.where('createdAt', '<', before)).orderBy('createdAt', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as RoomDoc);
  }
  async listRoomsIdleBefore(before: number, max: number): Promise<RoomDoc[]> {
    const snap = await this.db.collection('rooms').where('lastAt', '<', before).orderBy('lastAt', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as RoomDoc);
  }
  private async setUserField(uid: string, change: Record<string, unknown>): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      tx.update(ref, change);
    });
  }
  async setUserRoom(uid: string, roomId: string | null): Promise<void> {
    await this.setUserField(uid, { room: roomId ?? FieldValue.delete() });
  }
  async setUserPlazaRooms(uid: string, roomIds: string[]): Promise<void> {
    await this.setUserField(uid, { plazaRooms: roomIds.length > 0 ? roomIds : FieldValue.delete() });
  }
  async changeUserPlazaRooms(uid: string, change: (now: string[]) => string[]): Promise<string[]> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) return [];
      const stored = (snap.data() as { plazaRooms?: unknown }).plazaRooms;
      const next = change(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
      tx.update(ref, { plazaRooms: next.length > 0 ? next : FieldValue.delete() });
      return next;
    });
  }
  async claimUserRoom(uid: string, roomId: string): Promise<string> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      const held = (snap.data() as { room?: unknown }).room;
      if (typeof held === 'string' && held !== roomId && (await tx.get(this.roomDoc(held))).exists) return held;
      tx.update(ref, { room: roomId });
      return roomId;
    });
  }
  async pickPlaza(from: number, max: number, room?: string): Promise<PlazaDoc[]> {
    const snap = await this.plazaAll(room).where('rand', '>=', from).orderBy('rand', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as PlazaDoc);
  }
  async listPlaza(max: number, before?: number, room?: string): Promise<PlazaDoc[]> {
    const all = this.plazaAll(room);
    const snap = await (before === undefined ? all : all.where('createdAt', '<', before)).orderBy('createdAt', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as PlazaDoc);
  }
  async listPlazaBefore(before: number, max: number): Promise<PlazaDoc[]> {
    const snap = await this.db.collection('plaza').where('createdAt', '<', before).orderBy('createdAt', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as PlazaDoc);
  }
  async setPlazaBlocked(uid: string, blocked: boolean): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.user(uid);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new CloudError('refused', '利用者が見つかりません');
      tx.update(ref, { plazaBlocked: blocked ? true : FieldValue.delete() });
    });
  }
  async countUse(kind: CountKind, uid: string, day: string, perDay: number): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('system').doc(`${docId(kind)}-${docId(day)}-${docId(uid)}`);
      const snap = await tx.get(ref);
      const used = snap.exists ? Number((snap.data() as { count?: unknown }).count) || 0 : 0;
      if (used >= perDay) throw new CloudError('limit', '今日は、回数の上限に達しました。あした、もう一度ためしてください');
      tx.set(ref, { count: used + 1 });
    });
  }

  // 支払い
  async putPurchase(p: PurchaseDoc): Promise<void> {
    await this.purchase(p.id).set(p);
  }
  async createPurchase(p: PurchaseDoc): Promise<boolean> {
    try {
      await this.purchase(p.id).create(p);
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code === 6) return false; // 6 = ALREADY_EXISTS
      throw e;
    }
  }
  async listOpenSubs(uid: string): Promise<PurchaseDoc[]> {
    const snap = await this.db.collection('purchases').where('uid', '==', uid).where('status', '==', 'open').get();
    return snap.docs.map((d) => d.data() as PurchaseDoc).filter((p) => p.sub);
  }
  async listOpenPurchases(uid: string): Promise<PurchaseDoc[]> {
    const snap = await this.db.collection('purchases').where('uid', '==', uid).where('status', '==', 'open').get();
    return snap.docs.map((doc) => doc.data() as PurchaseDoc);
  }
  async putSubscription(s: SubscriptionDoc): Promise<void> {
    await this.db.collection('subscriptions').doc(docId(s.id)).set(s);
  }
  async listSubscriptions(uid: string): Promise<SubscriptionDoc[]> {
    const snap = await this.db.collection('subscriptions').where('uid', '==', uid).get();
    return snap.docs.map((d) => d.data() as SubscriptionDoc);
  }
  async getPurchase(id: string): Promise<PurchaseDoc | null> {
    const snap = await this.purchase(id).get();
    return snap.exists ? (snap.data() as PurchaseDoc) : null;
  }
  async fulfillPurchase(id: string, paidAt: number, now: number): Promise<{ added: number; purchase: PurchaseDoc } | null> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.purchase(id);
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const p = snap.data() as PurchaseDoc;
      if (p.status === 'paid') return { added: 0, purchase: p };
      const opened = await this.open(tx, p.uid, now);
      const lot: Lot = { id, count: p.tickets, left: p.tickets, boughtAt: paidAt, expiresAt: p.expiresAt };
      // 台帳の行の名前を支払いから決める（取り引きのやり直しでも、2 行にならない）
      tx.create(opened.ref.collection('ledger').doc(docId(`buy:${id}`)), { count: p.tickets, reason: `buy:${id}`, at: now });
      this.write(tx, opened, addLot(opened.wallet, lot), now);
      const purchase: PurchaseDoc = { ...p, status: 'paid', paidAt };
      tx.update(ref, { status: 'paid', paidAt });
      return { added: p.tickets, purchase };
    });
  }
  async expirePurchase(id: string): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.purchase(id);
      const snap = await tx.get(ref);
      if (snap.exists && (snap.data() as PurchaseDoc).status === 'open') tx.update(ref, { status: 'expired' });
    });
  }
  async reclaimPurchase(id: string, target: number, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.purchase(id);
      const snap = await tx.get(ref);
      if (!snap.exists) return 0;
      const p = snap.data() as PurchaseDoc;
      const before = p.reclaimed ?? 0;
      if (p.status !== 'paid' || !(target > before)) return 0;
      const opened = await this.open(tx, p.uid, now);
      const { wallet, taken } = reclaim(opened.wallet, id, target - before);
      if (taken > 0) tx.create(opened.ref.collection('ledger').doc(), { count: -taken, reason: `refund-paid:${id}`, at: now });
      this.write(tx, opened, wallet, now);
      tx.update(ref, { reclaimed: target });
      return taken;
    });
  }
  async listUnannounced(uid: string): Promise<PurchaseDoc[]> {
    const snap = await this.db.collection('purchases').where('uid', '==', uid).where('status', '==', 'paid').get();
    return snap.docs
      .map((d) => d.data() as PurchaseDoc)
      .filter((p) => !p.announced)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  async markAnnounced(id: string): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.purchase(id);
      const snap = await tx.get(ref);
      if (snap.exists) tx.update(ref, { announced: true });
    });
  }
  async countCheckout(uid: string, day: string, perDay: number): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('checkouts').doc(`${docId(uid)}_${docId(day)}`);
      const snap = await tx.get(ref);
      const used = snap.exists ? Number((snap.data() as { count?: unknown }).count) || 0 : 0;
      if (used >= perDay) throw new CloudError('limit', '今日は、お支払いを始められる回数の上限に達しました。あした、もう一度ためしてください');
      tx.set(ref, { count: used + 1 });
    });
  }
  async markWelcome(uid: string, n: number, now: number): Promise<number> {
    return this.db.runTransaction(async (tx) => {
      const opened = await this.open(tx, uid, now);
      const snap = await tx.get(opened.ref);
      if ((snap.data() as UserDoc).welcomed) return 0;
      tx.create(opened.ref.collection('ledger').doc(), { count: n, reason: 'welcome', at: now });
      this.write(tx, opened, addFree(opened.wallet, n), now);
      tx.update(opened.ref, { welcomed: true });
      return n;
    });
  }

  // ── アカウントを消す（leave.ts）──
  private leaving(uid: string): DocumentReference {
    return this.db.collection('leaving').doc(docId(uid));
  }
  private once(mark: string): DocumentReference {
    return this.db.collection('once').doc(docId(mark));
  }
  async putLeaving(doc: LeavingDoc): Promise<void> {
    await this.leaving(doc.uid).set(doc);
  }
  async getLeaving(uid: string): Promise<LeavingDoc | null> {
    const snap = await this.leaving(uid).get();
    return snap.exists ? (snap.data() as LeavingDoc) : null;
  }
  async listLeaving(now: number, max: number): Promise<LeavingDoc[]> {
    const snap = await this.db.collection('leaving').where('next', '<=', now).orderBy('next', 'asc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as LeavingDoc);
  }
  async deleteLeaving(uid: string): Promise<void> {
    await this.leaving(uid).delete();
  }
  async putOnce(mark: string, doc: OnceDoc): Promise<void> {
    await this.once(mark).set(doc, { merge: true });
  }
  async getOnce(mark: string): Promise<OnceDoc | null> {
    const snap = await this.once(mark).get();
    return snap.exists ? (snap.data() as OnceDoc) : null;
  }
  async deleteOnceBefore(before: number): Promise<void> {
    await this.wipe(this.db.collection('once').where('at', '<', before));
  }
  async deletePaymentsBefore(before: number): Promise<void> {
    await this.wipe(this.db.collection('purchases').where('createdAt', '<', before));
    await this.wipe(this.db.collection('subscriptions').where('updatedAt', '>', 0).where('updatedAt', '<', before));
  }
  async deleteCountsBefore(day: string): Promise<void> {
    const id = FieldPath.documentId();
    for (const kind of COUNT_KINDS) {
      // 1 回に消すのは少しずつ（たまっていても、見回りの時間を使い切らないように。残りは次の回）
      const snap = await this.db.collection('system').where(id, '>=', `${docId(kind)}-0`).where(id, '<', `${docId(kind)}-${docId(day)}`).limit(400).get();
      if (snap.empty) continue;
      const batch = this.db.batch();
      for (const doc of snap.docs) batch.delete(doc.ref);
      await batch.commit();
    }
  }
  async eraseUser(uid: string): Promise<void> {
    const all = (name: string) => this.db.collection(name);
    await this.wipe(all('handoffs').where('uid', '==', uid));
    await this.wipe(all('handoffs').where('usedBy', '==', uid));
    await this.wipe(all('trades').where('a.uid', '==', uid));
    await this.wipe(all('trades').where('b.uid', '==', uid));
    await this.wipe(all('shares').where('uid', '==', uid));
    await this.wipe(all('failures').where('uid', '==', uid));
    await this.wipe(all('inquiries').where('by', '==', uid));
    for (const field of ['uid', 'joined.uid']) {
      for (const doc of (await all('collabs').where(field, '==', uid).get()).docs) {
        await this.wipe(all('collabCodes').where('collabId', '==', (doc.data() as CollabDoc).id));
        await doc.ref.delete();
      }
    }
    // ほかの人の記録から、番号を外す
    for (const doc of (await all('shares').where('takers', 'array-contains', uid).get()).docs) {
      await this.updateShare((doc.data() as ShareDoc).id, (s) => ({ ...s, takers: s.takers.map((t) => (t === uid ? 'gone' : t)) })).catch(ignoreGone);
    }
    for (const doc of (await all('rooms').where('out', 'array-contains', uid).get()).docs) {
      await this.updateRoom((doc.data() as RoomDoc).id, (r) => ({ ...r, out: (r.out ?? []).filter((id) => id !== uid) })).catch(ignoreGone);
    }
    for (const doc of (await all('users').where('plazaMuted', 'array-contains', uid).get()).docs) {
      const other = decodeURIComponent(doc.id);
      const muted = await this.changeUserMuted(other, (now) => now.filter((id) => id !== uid));
      for (const box of await this.listMailboxesOf(other, 200)) await this.changeMailbox(box.room, other, (now) => (now ? { ...now, muted } : null));
    }
    // 回数の記録: 文書の名前に番号が入っている（system/…{uid}。古い日の分は deleteCountsBefore が消しているので、多くない、checkouts/{uid}_{日付}）
    for (const ref of await all('system').listDocuments()) if (ref.id.endsWith(docId(uid))) await ref.delete();
    await this.wipe(all('checkouts').where(FieldPath.documentId(), '>=', `${docId(uid)}_`).where(FieldPath.documentId(), '<', `${docId(uid)}_~`));
    await this.db.recursiveDelete(all('pushTargets').doc(docId(uid)));
    // 利用者は、最後（途中で落ちたとき、ここから たどり直せるように）
    await this.wipe(all('userCodes').where('uid', '==', uid));
    await this.db.recursiveDelete(this.user(uid));
  }

  // ── ぶんせき（管理者だけ。読むだけ）──
  async listAllUsers(limit: number): Promise<{ uid: string; user: UserDoc }[]> {
    const snap = await this.db.collection('users').limit(limit).get();
    return snap.docs.map((doc) => ({ uid: decodeURIComponent(doc.id), user: doc.data() as UserDoc }));
  }
  async listAllJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]> {
    // 並べないで読む（並べると、全部の利用者をまたぐ索引が要る）
    const snap = await this.db.collectionGroup('jobs').limit(limit).get();
    return snap.docs.flatMap((doc) => {
      const owner = doc.ref.parent.parent;
      return owner ? [{ uid: decodeURIComponent(owner.id), job: doc.data() as JobDoc }] : [];
    });
  }
  async listImageUsage(): Promise<{ key: string; count: number }[]> {
    // system/usage-{日付} と system/usage-{日付}:{uid}（spendImage が書く。名前は docId で書き換えてある）
    const snap = await this.db.collection('system').where(FieldPath.documentId(), '>=', 'usage-').where(FieldPath.documentId(), '<', 'usage.').get();
    return snap.docs.map((doc) => ({ key: decodeURIComponent(doc.id.slice('usage-'.length)), count: Number((doc.data() as { count?: unknown }).count) || 0 }));
  }
  async addAiUsage(day: string, adds: Record<string, number>): Promise<void> {
    // system/ai-{日付}（名前ごとの数。足すだけなので、取り引きにしない）
    const fields = Object.fromEntries(Object.entries(adds).map(([key, n]) => [key, FieldValue.increment(n)]));
    await this.db.collection('system').doc(`ai-${docId(day)}`).set(fields, { merge: true });
  }
  async listAiUsage(): Promise<{ day: string; counts: Record<string, number> }[]> {
    const snap = await this.db.collection('system').where(FieldPath.documentId(), '>=', 'ai-').where(FieldPath.documentId(), '<', 'ai.').get();
    return snap.docs.map((doc) => ({
      day: decodeURIComponent(doc.id.slice('ai-'.length)),
      counts: Object.fromEntries(Object.entries(doc.data()).flatMap(([key, value]) => (typeof value === 'number' ? [[key, value]] : []))),
    }));
  }
  async claimAlert(kind: string, now: number, gapMs: number): Promise<boolean> {
    return this.db.runTransaction(async (tx) => {
      const ref = this.db.collection('system').doc(`alert-${docId(kind)}`);
      const at = (await tx.get(ref)).data()?.at as unknown;
      if (typeof at === 'number' && now - at < gapMs) return false;
      tx.set(ref, { at: now });
      return true;
    });
  }
  async addInquiry(doc: Omit<InquiryDoc, 'id'>): Promise<string> {
    const ref = this.db.collection('inquiries').doc();
    await ref.set({ ...doc, id: ref.id });
    return ref.id;
  }
  async listInquiries(max: number, before?: number): Promise<InquiryDoc[]> {
    const all = this.db.collection('inquiries');
    const snap = await (before === undefined ? all : all.where('at', '<', before)).orderBy('at', 'desc').limit(max).get();
    return snap.docs.map((doc) => doc.data() as InquiryDoc);
  }
  async deleteInquiry(id: string): Promise<void> {
    await this.db.collection('inquiries').doc(docId(id)).delete();
  }
  async deleteInquiriesBefore(before: number): Promise<void> {
    await this.wipe(this.db.collection('inquiries').where('at', '<', before));
  }
  async lastAlert(kind: string): Promise<number | null> {
    const at = (await this.db.collection('system').doc(`alert-${docId(kind)}`).get()).data()?.at as unknown;
    return typeof at === 'number' ? at : null;
  }
  async releaseAlert(kind: string): Promise<void> {
    await this.db.collection('system').doc(`alert-${docId(kind)}`).delete();
  }
  async addFailure(doc: FailureDoc): Promise<void> {
    // failures/{id}（同じ品目の同じ回は、同じ名前。やり直しで書いても 1 件）
    await this.db.collection('failures').doc(docId(doc.id)).set(doc);
  }
  async listFailures(limit: number): Promise<FailureDoc[]> {
    const snap = await this.db.collection('failures').orderBy('at', 'desc').limit(limit).get();
    return snap.docs.map((doc) => doc.data() as FailureDoc);
  }
  async listPurchases(limit: number): Promise<PurchaseDoc[]> {
    const snap = await this.db.collection('purchases').limit(limit).get();
    return snap.docs.map((doc) => doc.data() as PurchaseDoc);
  }
}
