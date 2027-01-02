/**
 * メモリの中の置き場（テストと、手元の確認用）。本物（Firestore・Storage）と同じ形。
 */
import { ADOPTED_MAX, CloudError, COUNT_KINDS } from './store.ts';
import type { CountKind, InquiryDoc, ReportPic, ChatDoc, MailDoc, MailboxDoc, ReportDoc, PlazaDoc, RoomDoc, CloudFiles, CloudStore, Draw, FailureDoc, LeavingDoc, OnceDoc, HandoffClaim, HandoffDoc, ItemDoc, JobDoc, Lot, CollabDoc, PurchaseDoc, PushTargetDoc, ShareDoc, SubscriptionDoc, TradeDoc, UserDoc } from './store.ts';
import { addFree, addLot, draw, expire, merge, readWallet, reclaim, refundTicket, usable, walletFields } from './wallet.ts';
import type { Wallet } from './wallet.ts';
import { albumExtraOf } from '../../src/cloud/wire.ts';
import type { UserOutfit } from '../../src/cloud/wire.ts';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
// 台帳の行（draws = 引いた所、to = 戻した所）
interface LedgerRow {
  uid: string;
  count: number;
  reason: string;
  at: number;
}

export class MemoryStore implements CloudStore {
  readonly users = new Map<string, UserDoc>();
  readonly jobs = new Map<string, JobDoc>(); // `${uid}/${jobId}`
  readonly items = new Map<string, ItemDoc>(); // `${uid}/${itemId}`
  readonly ledger: (LedgerRow & { draws?: Draw[]; to?: string })[] = [];
  readonly usage = new Map<string, number>();
  readonly aiUsage = new Map<string, Record<string, number>>();
  readonly failures = new Map<string, FailureDoc>();
  readonly refunds = new Set<string>();
  readonly handoffs = new Map<string, HandoffDoc>();
  readonly trades = new Map<string, TradeDoc>();
  readonly shares = new Map<string, ShareDoc>();
  readonly collabs = new Map<string, CollabDoc>();
  readonly collabCodes = new Map<string, { collabId: string; until: number }>();
  readonly plaza = new Map<string, PlazaDoc>();
  readonly rooms = new Map<string, RoomDoc>();
  readonly roomDolls = new Map<string, Map<string, PlazaDoc>>();
  readonly chats = new Map<string, ChatDoc>();
  readonly mails = new Map<string, MailDoc>();
  readonly mailboxes = new Map<string, MailboxDoc>(); // `${room}/${uid}`
  readonly reports = new Map<string, ReportDoc>();
  readonly inquiries = new Map<string, InquiryDoc>();
  private talkIds = 0;
  private dollsOf(room?: string): Map<string, PlazaDoc> {
    if (room === undefined) return this.plaza;
    let dolls = this.roomDolls.get(room);
    if (!dolls) this.roomDolls.set(room, (dolls = new Map()));
    return dolls;
  }
  readonly purchases = new Map<string, PurchaseDoc>();
  readonly subscriptions = new Map<string, SubscriptionDoc>();
  readonly pushTargets = new Map<string, Map<string, PushTargetDoc>>(); // uid → deviceId

  async getUser(uid: string): Promise<UserDoc | null> {
    const user = this.users.get(uid);
    return user ? clone(user) : null;
  }
  async createUser(uid: string, makeCode: () => string, now: number): Promise<UserDoc> {
    const existing = this.users.get(uid);
    if (existing) return clone(existing);
    let userCode = makeCode();
    while ([...this.users.values()].some((u) => u.userCode === userCode)) userCode = makeCode();
    const user: UserDoc = { userCode, tickets: 0, createdAt: now };
    this.users.set(uid, user);
    return clone(user);
  }
  async findUidByCode(userCode: string): Promise<string | null> {
    for (const [uid, user] of this.users) if (user.userCode === userCode) return uid;
    return null;
  }
  // 利用者の財布を読み、期限の切れた分を落とす（落とした分は、台帳に残す）
  // （台帳に書くのは、save で保存するときだけ）
  private open(uid: string, now: number): { uid: string; user: UserDoc; wallet: Wallet; expired: { lot: string; n: number }[] } {
    const user = this.users.get(uid);
    if (!user) throw new CloudError('refused', '利用者が見つかりません');
    const { wallet, expired } = expire(readWallet(user, now), now);
    return { uid, user, wallet, expired };
  }
  private save(opened: { uid: string; user: UserDoc; expired: { lot: string; n: number }[] }, wallet: Wallet, now: number): number {
    const { uid, user, expired } = opened;
    for (const e of expired) this.ledger.push({ uid, count: -e.n, reason: `expire:${e.lot}`, at: now });
    Object.assign(user, walletFields(wallet, now));
    return user.tickets;
  }
  private lack(wallet: Wallet, cost: number, now: number): CloudError {
    return new CloudError('no-tickets', `チケットが足りません（のこり ${usable(wallet, now)} 枚、必要 ${cost} 枚）`);
  }
  async charge(uid: string, cost: number, reason: string, now: number): Promise<number> {
    const opened = this.open(uid, now);
    const { wallet } = opened;
    const drawn = draw(wallet, cost, now);
    if (!drawn) throw this.lack(wallet, cost, now);
    this.ledger.push({ uid, count: -cost, reason, at: now, draws: drawn.draws });
    return this.save(opened, drawn.wallet, now);
  }
  async chargeAlbum(uid: string, have: number, cost: number, reason: string, now: number): Promise<number> {
    const opened = this.open(uid, now);
    const extra = albumExtraOf(opened.user.albumExtra);
    if (extra !== have) return extra;
    if (cost > 0) {
      const drawn = draw(opened.wallet, cost, now);
      if (!drawn) throw this.lack(opened.wallet, cost, now);
      this.ledger.push({ uid, count: -cost, reason, at: now, draws: drawn.draws });
      this.save(opened, drawn.wallet, now);
    }
    opened.user.albumExtra = extra + 1;
    return extra + 1;
  }
  async addTickets(uid: string, count: number, reason: string, now: number): Promise<number> {
    const opened = this.open(uid, now);
    const { wallet } = opened;
    this.ledger.push({ uid, count, reason, at: now });
    return this.save(opened, { free: wallet.free + count, lots: wallet.lots }, now);
  }
  async getWallet(uid: string, now: number): Promise<{ free: number; lots: Lot[] }> {
    const { wallet } = expire(readWallet(this.mustUser(uid), now), now);
    return clone(wallet);
  }
  async refundOnce(uid: string, key: string, index: number, draws: Draw[] | undefined, reason: string, now: number): Promise<boolean> {
    if (this.refunds.has(`${uid}/${key}`)) return false;
    const opened = this.open(uid, now);
    const { wallet } = opened;
    this.refunds.add(`${uid}/${key}`);
    const back = refundTicket(wallet, draws, index, now);
    const to = back.lots.find((l, i) => l.left !== wallet.lots[i].left)?.id ?? 'free';
    this.ledger.push({ uid, count: 1, reason, at: now, to });
    this.save(opened, back, now);
    return true;
  }
  async note(uid: string, count: number, reason: string, now: number): Promise<void> {
    this.ledger.push({ uid, count, reason, at: now });
  }
  async spendImage(day: string, perDay: number): Promise<void> {
    const used = this.usage.get(day) ?? 0;
    if (used >= perDay) throw new CloudError('limit', '今日は、作れる枚数の上限に達しました。あした、もう一度ためしてください');
    this.usage.set(day, used + 1);
  }
  async createJob(uid: string, job: JobDoc): Promise<void> {
    this.jobs.set(`${uid}/${job.id}`, clone(job));
  }
  async chargeAndCreateJob(uid: string, job: JobDoc, cost: number, reason: string, now: number): Promise<number> {
    // 間に待ちを入れない（引くのと作るのが、片方だけにならない）
    const opened = this.open(uid, now);
    const { wallet } = opened;
    // やり直し: 前の回で、もう引いて、作ってある
    if (this.jobs.has(`${uid}/${job.id}`)) return usable(wallet, now);
    const drawn = draw(wallet, cost, now);
    if (!drawn) throw this.lack(wallet, cost, now);
    this.ledger.push({ uid, count: -cost, reason, at: now, draws: drawn.draws });
    this.jobs.set(`${uid}/${job.id}`, clone({ ...job, draws: drawn.draws }));
    return this.save(opened, drawn.wallet, now);
  }
  async getJob(uid: string, jobId: string): Promise<JobDoc | null> {
    const job = this.jobs.get(`${uid}/${jobId}`);
    return job ? clone(job) : null;
  }
  // 本物（Firestore の取り引き）と同じく、読んでから書くまでの間に割り込まれうる。割り込まれたら、やり直す（change は、もう一度呼ばれる）
  async updateJob(uid: string, jobId: string, change: (job: JobDoc) => JobDoc | null): Promise<JobDoc> {
    const key = `${uid}/${jobId}`;
    for (;;) {
      const current = this.jobs.get(key);
      if (!current) throw new CloudError('refused', 'この仕事は見つかりません');
      const before = JSON.stringify(current);
      const next = change(clone(current));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (JSON.stringify(this.jobs.get(key)) !== before) continue;
      if (next) this.jobs.set(key, clone(next));
      return clone(next ?? current);
    }
  }
  async listJobs(uid: string): Promise<JobDoc[]> {
    return [...this.jobs.entries()]
      .filter(([key]) => key.startsWith(`${uid}/`))
      .map(([, job]) => clone(job))
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  async listOpenJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]> {
    return [...this.jobs.entries()]
      .filter(([, job]) => !job.done)
      .map(([key, job]) => ({ uid: key.slice(0, key.indexOf('/')), job: clone(job) }))
      .sort((a, b) => a.job.createdAt - b.job.createdAt)
      .slice(0, limit);
  }
  // updateJob と同じく、割り込まれたら、やり直す
  async updateItem(uid: string, itemId: string, change: (item: ItemDoc) => ItemDoc | null): Promise<ItemDoc> {
    const key = `${uid}/${itemId}`;
    for (;;) {
      const current = this.items.get(key);
      if (!current) throw new CloudError('refused', 'この服は見つかりません');
      const before = JSON.stringify(current);
      const next = change(clone(current));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const now = this.items.get(key);
      if (!now) throw new CloudError('refused', 'この服は見つかりません');
      if (JSON.stringify(now) !== before) continue;
      if (next) this.items.set(key, clone(next));
      return clone(next ?? current);
    }
  }
  async putItem(uid: string, item: ItemDoc): Promise<void> {
    this.items.set(`${uid}/${item.id}`, clone(item));
  }
  async getItem(uid: string, itemId: string): Promise<ItemDoc | null> {
    const item = this.items.get(`${uid}/${itemId}`);
    return item ? clone(item) : null;
  }
  async listItems(uid: string): Promise<ItemDoc[]> {
    return [...this.items.entries()]
      .filter(([key]) => key.startsWith(`${uid}/`))
      .map(([, item]) => clone(item))
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  async deleteItem(uid: string, itemId: string): Promise<boolean> {
    return this.items.delete(`${uid}/${itemId}`);
  }
  readonly outfits = new Map<string, UserOutfit[]>(); // uid → じぶんのセット
  async getOutfits(uid: string): Promise<UserOutfit[]> {
    return clone(this.outfits.get(uid) ?? []);
  }
  async updateOutfits(uid: string, change: (list: UserOutfit[]) => UserOutfit[] | null): Promise<UserOutfit[]> {
    for (;;) {
      const before = JSON.stringify(this.outfits.get(uid) ?? []);
      const next = change(JSON.parse(before) as UserOutfit[]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (JSON.stringify(this.outfits.get(uid) ?? []) !== before) continue;
      if (!next) return JSON.parse(before) as UserOutfit[];
      this.outfits.set(uid, clone(next));
      return clone(next);
    }
  }
  // 引き継ぎの操作は、どれも、間に待ちを入れない（読んで書くまでが、割り込まれない = 本物の 1 つの取り引き）
  private mustUser(uid: string): UserDoc {
    const user = this.users.get(uid);
    if (!user) throw new CloudError('refused', '利用者が見つかりません');
    return user;
  }
  async markUser(uid: string, change: { movedTo?: string; named?: true }): Promise<void> {
    const user = this.mustUser(uid);
    if (change.movedTo !== undefined && user.movedTo !== change.movedTo) user.movedTo = change.movedTo;
    if (change.named && user.named !== true) user.named = true;
  }
  async setUserNick(uid: string, nick: string): Promise<void> {
    this.mustUser(uid).nick = nick;
  }
  async putPushTarget(uid: string, target: PushTargetDoc): Promise<void> {
    let devices = this.pushTargets.get(uid);
    if (!devices) this.pushTargets.set(uid, (devices = new Map()));
    devices.set(target.deviceId, clone(target));
  }
  async deletePushTarget(uid: string, deviceId: string): Promise<void> {
    this.pushTargets.get(uid)?.delete(deviceId);
  }
  async listPushTargets(uid: string): Promise<PushTargetDoc[]> {
    return [...(this.pushTargets.get(uid)?.values() ?? [])].map(clone);
  }
  async setUserPushed(uid: string, pushed: boolean): Promise<void> {
    const user = this.users.get(uid);
    if (!user) return;
    if (pushed) user.pushed = true;
    else delete user.pushed;
  }
  async seeHearts(uid: string, room?: string): Promise<void> {
    const doc = this.dollsOf(room).get(uid);
    if (doc && doc.heartsSeen !== (doc.hearts ?? 0)) doc.heartsSeen = doc.hearts ?? 0;
  }
  async addAdopted(uid: string, from: string): Promise<void> {
    const user = this.mustUser(uid);
    const list = user.adopted ?? [];
    if (list.at(-1) === from) return;
    user.adopted = [...list.filter((u) => u !== from), from].slice(-ADOPTED_MAX);
  }
  async offerHandoff(uid: string, makeWord: () => string, now: number): Promise<string> {
    const user = this.mustUser(uid);
    const current = user.handoff ? this.handoffs.get(user.handoff) : undefined;
    if (user.handoff && current && current.uid === uid && !current.usedBy) return user.handoff;
    let word = makeWord();
    while (this.handoffs.has(word)) word = makeWord();
    this.handoffs.set(word, { uid, createdAt: now });
    user.handoff = word;
    return word;
  }
  async getHandoff(word: string): Promise<HandoffDoc | null> {
    const handoff = this.handoffs.get(word);
    return handoff ? clone(handoff) : null;
  }
  async claimHandoff(word: string, by: string): Promise<HandoffClaim> {
    const handoff = this.handoffs.get(word);
    if (!handoff) return { status: 'unknown' };
    if (handoff.usedBy && handoff.usedBy !== by) return { status: 'used' };
    if (!handoff.usedBy) handoff.usedBy = by;
    return { status: 'ok', uid: handoff.uid };
  }
  async moveTickets(from: string, to: string, now: number): Promise<number> {
    const target = this.open(to, now);
    const source = this.users.get(from);
    if (!source || source.named) return 0;
    const extra = albumExtraOf(source.albumExtra);
    if (extra > 0) {
      target.user.albumExtra = albumExtraOf(target.user.albumExtra) + extra;
      source.albumExtra = 0;
    }
    const { wallet: moving } = expire(readWallet(source, now), now);
    const count = usable(moving, now);
    if (count <= 0) return 0;
    this.save({ uid: from, user: source, expired: [] }, { free: 0, lots: [] }, now);
    // 買った分は、期限も一緒に移る
    this.save(target, merge(target.wallet, moving), now);
    this.ledger.push({ uid: from, count: -count, reason: `adopt:out:${to}`, at: now });
    this.ledger.push({ uid: to, count, reason: `adopt:in:${from}`, at: now });
    return count;
  }
  async moveItem(from: string, to: string, itemId: string): Promise<boolean> {
    const item = this.items.get(`${from}/${itemId}`);
    if (!item) return false;
    if (!this.items.has(`${to}/${itemId}`)) this.items.set(`${to}/${itemId}`, clone(item));
    this.items.delete(`${from}/${itemId}`);
    return true;
  }

  // 交換
  async putTrade(trade: TradeDoc): Promise<void> {
    this.trades.set(trade.id, clone(trade));
  }
  async getTrade(id: string): Promise<TradeDoc | null> {
    const trade = this.trades.get(id);
    return trade ? clone(trade) : null;
  }
  async findTradeByCode(code: string): Promise<TradeDoc | null> {
    for (const trade of this.trades.values()) if (trade.code === code) return clone(trade);
    return null;
  }
  // updateJob と同じく、割り込まれたら、やり直す
  async updateTrade(id: string, change: (trade: TradeDoc) => TradeDoc | null): Promise<TradeDoc> {
    for (;;) {
      const current = this.trades.get(id);
      if (!current) throw new CloudError('refused', 'この交換は見つかりません');
      const before = JSON.stringify(current);
      const next = change(clone(current));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (JSON.stringify(this.trades.get(id)) !== before) continue;
      if (next) this.trades.set(id, clone(next));
      return clone(next ?? current);
    }
  }
  // 間に待ちを入れない（読んで書くまでが、割り込まれない = 本物の 1 つの取り引き）
  async swapTrade(id: string, now: number): Promise<TradeDoc> {
    const trade = this.trades.get(id);
    if (!trade) throw new CloudError('refused', 'この交換は見つかりません');
    const { a, b } = trade;
    if (trade.status !== 'joined' || !b || !a.accepted || !b.accepted || !a.itemId || !b.itemId) return clone(trade);
    const end = (reason: 'gone' | 'conflict'): TradeDoc => {
      trade.status = 'cancelled';
      trade.reason = reason;
      trade.endedAt = now;
      return clone(trade);
    };
    const mine = this.items.get(`${a.uid}/${a.itemId}`);
    const theirs = this.items.get(`${b.uid}/${b.itemId}`);
    if (!mine || !theirs) return end('gone');
    if (this.items.has(`${b.uid}/${a.itemId}`) || this.items.has(`${a.uid}/${b.itemId}`)) return end('conflict');
    this.items.delete(`${a.uid}/${a.itemId}`);
    this.items.delete(`${b.uid}/${b.itemId}`);
    for (const [owner, doc] of [[b.uid, mine], [a.uid, theirs]] as const) {
      const moved: ItemDoc = { ...clone(doc), order: now, updatedAt: now };
      delete moved.set;
      this.items.set(`${owner}/${moved.id}`, moved);
    }
    trade.status = 'done';
    trade.endedAt = now;
    return clone(trade);
  }
  async countTrade(uid: string, day: string, perDay: number): Promise<void> {
    const key = `trade:${day}:${uid}`;
    const used = this.usage.get(key) ?? 0;
    if (used >= perDay) throw new CloudError('limit', '今日は、こうかんできる回数の上限に達しました。あした、もう一度ためしてください');
    this.usage.set(key, used + 1);
  }
  async setUserTrade(uid: string, tradeId: string | null): Promise<void> {
    const user = this.mustUser(uid);
    if (tradeId === null) delete user.trade;
    else user.trade = tradeId;
  }

  // くばる
  async putShare(share: ShareDoc): Promise<void> {
    this.shares.set(share.id, clone(share));
  }
  async getShare(id: string): Promise<ShareDoc | null> {
    const share = this.shares.get(id);
    return share ? clone(share) : null;
  }
  // updateJob と同じく、割り込まれたら、やり直す
  async updateShare(id: string, change: (share: ShareDoc) => ShareDoc | null): Promise<ShareDoc> {
    for (;;) {
      const current = this.shares.get(id);
      if (!current) throw new CloudError('refused', 'この リンクは見つかりません');
      const before = JSON.stringify(current);
      const next = change(clone(current));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (JSON.stringify(this.shares.get(id)) !== before) continue;
      if (next) this.shares.set(id, clone(next));
      return clone(next ?? current);
    }
  }
  // コラボ
  async putCollab(collab: CollabDoc): Promise<void> {
    this.collabs.set(collab.id, clone(collab));
  }
  async getCollab(id: string): Promise<CollabDoc | null> {
    const collab = this.collabs.get(id);
    return collab ? clone(collab) : null;
  }
  async updateCollab(id: string, change: (collab: CollabDoc) => CollabDoc | null): Promise<CollabDoc> {
    for (;;) {
      const current = this.collabs.get(id);
      if (!current) throw new CloudError('refused', 'この リンクは見つかりません');
      const before = JSON.stringify(current);
      const next = change(clone(current));
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (JSON.stringify(this.collabs.get(id)) !== before) continue;
      if (next) this.collabs.set(id, clone(next));
      return clone(next ?? current);
    }
  }
  async setUserCollab(uid: string, collabId: string | null): Promise<void> {
    const user = this.mustUser(uid);
    if (collabId === null) delete user.collab;
    else user.collab = collabId;
  }
  async takeCollabCode(code: string, collabId: string, now: number, until: number): Promise<boolean> {
    const row = this.collabCodes.get(code);
    if (row && row.until > now) return false;
    this.collabCodes.set(code, { collabId, until });
    return true;
  }
  async findCollabCode(code: string, now: number): Promise<string | null> {
    const row = this.collabCodes.get(code);
    return row && row.until > now ? row.collabId : null;
  }
  async freeCollabCode(code: string, collabId: string): Promise<void> {
    if (this.collabCodes.get(code)?.collabId === collabId) this.collabCodes.delete(code);
  }
  async putPlaza(doc: PlazaDoc, room?: string): Promise<void> {
    this.dollsOf(room).set(doc.uid, clone(doc));
  }
  async getPlaza(uid: string, room?: string): Promise<PlazaDoc | null> {
    const doc = this.dollsOf(room).get(uid);
    return doc ? clone(doc) : null;
  }
  async deletePlaza(uid: string, room?: string): Promise<void> {
    this.dollsOf(room).delete(uid);
  }
  async heartPlaza(uid: string, at: number, gap: number, room?: string, count?: boolean): Promise<boolean> {
    const doc = this.dollsOf(room).get(uid);
    if (!doc || (doc.heartAt ?? 0) + gap > at) return false;
    doc.heartAt = at;
    if (count) doc.hearts = (doc.hearts ?? 0) + 1;
    return true;
  }
  // ── ひろばの言葉（v0.96.0）──
  private talkId(): string {
    return `t${String(++this.talkIds).padStart(6, '0')}`;
  }
  async addChat(doc: Omit<ChatDoc, 'id'>): Promise<string> {
    const id = this.talkId();
    this.chats.set(id, clone({ ...doc, id }));
    return id;
  }
  async listChat(room: string, since: number, max: number): Promise<ChatDoc[]> {
    return [...this.chats.values()].filter((c) => c.room === room && c.at > since).sort((a, b) => a.at - b.at).slice(-max).map(clone);
  }
  async getChat(room: string, id: string): Promise<ChatDoc | null> {
    const doc = this.chats.get(id);
    return doc && doc.room === room ? clone(doc) : null;
  }
  async deleteChat(room: string, id: string): Promise<void> {
    if (this.chats.get(id)?.room === room) this.chats.delete(id);
  }
  async deleteChatBy(room: string, uid: string): Promise<void> {
    for (const [key, doc] of this.chats) if (doc.room === room && doc.uid === uid) this.chats.delete(key);
  }
  async pruneChat(room: string, keep: number, max: number): Promise<void> {
    const old = [...this.chats].filter(([, c]) => c.room === room).sort(([, a], [, b]) => b.at - a.at).slice(keep, keep + max);
    for (const [key] of old) this.chats.delete(key);
  }
  async listChatOf(uid: string, max: number): Promise<ChatDoc[]> {
    return [...this.chats.values()].filter((c) => c.uid === uid).slice(0, max).map(clone);
  }
  async addMail(doc: Omit<MailDoc, 'id'>): Promise<string> {
    const id = this.talkId();
    this.mails.set(id, clone({ ...doc, id }));
    return id;
  }
  async listMail(room: string, pair: string, max: number): Promise<MailDoc[]> {
    return [...this.mails.values()].filter((m) => m.room === room && m.pair === pair).sort((a, b) => a.at - b.at).slice(-max).map(clone);
  }
  async deleteMailPair(room: string, pair: string): Promise<void> {
    for (const [key, doc] of this.mails) if (doc.room === room && doc.pair === pair) this.mails.delete(key);
  }
  async deleteMail(room: string, id: string): Promise<void> {
    if (this.mails.get(id)?.room === room) this.mails.delete(id);
  }
  async listMailBefore(before: number, max: number): Promise<MailDoc[]> {
    return [...this.mails.values()].filter((m) => m.at < before).sort((a, b) => a.at - b.at).slice(0, max).map(clone);
  }
  async getMailbox(room: string, uid: string): Promise<MailboxDoc | null> {
    const box = this.mailboxes.get(`${room}/${uid}`);
    return box ? clone(box) : null;
  }
  async changeMailbox(room: string, uid: string, change: (box: MailboxDoc | null) => MailboxDoc | null): Promise<MailboxDoc | null> {
    const key = `${room}/${uid}`;
    const now = this.mailboxes.get(key);
    const next = change(now ? clone(now) : null);
    if (next) this.mailboxes.set(key, clone(next));
    return next ? clone(next) : now ? clone(now) : null;
  }
  async findMailboxByPid(room: string, pid: string): Promise<MailboxDoc | null> {
    const box = [...this.mailboxes.values()].find((b) => b.room === room && b.pid === pid);
    return box ? clone(box) : null;
  }
  async listMailboxesOf(uid: string, max: number): Promise<MailboxDoc[]> {
    return [...this.mailboxes.values()].filter((b) => b.uid === uid).slice(0, max).map(clone);
  }
  async listMailboxesIn(room: string, max: number): Promise<MailboxDoc[]> {
    return [...this.mailboxes.values()].filter((b) => b.room === room && b.in).slice(0, max).map(clone);
  }
  async listMailboxesIdleBefore(before: number, max: number): Promise<MailboxDoc[]> {
    return [...this.mailboxes.values()].filter((b) => b.at < before).sort((a, b) => a.at - b.at).slice(0, max).map(clone);
  }
  async deleteMailbox(room: string, uid: string): Promise<void> {
    this.mailboxes.delete(`${room}/${uid}`);
  }
  async changeUserMuted(uid: string, change: (now: string[]) => string[]): Promise<string[]> {
    const user = this.users.get(uid);
    if (!user) return [];
    const next = change([...(user.plazaMuted ?? [])]);
    if (next.length === 0) delete user.plazaMuted;
    else user.plazaMuted = [...next];
    return next;
  }
  async addReport(doc: Omit<ReportDoc, 'id'>): Promise<string> {
    const id = this.talkId();
    this.reports.set(id, clone({ ...doc, id }));
    return id;
  }
  async listReports(max: number, before?: number): Promise<ReportDoc[]> {
    return [...this.reports.values()].filter((r) => before === undefined || r.at < before).sort((a, b) => b.at - a.at).slice(0, max).map(clone);
  }
  async setReportPics(id: string, pics: ReportPic[]): Promise<boolean> {
    const doc = this.reports.get(id);
    if (doc) doc.pics = [...pics];
    return !!doc;
  }
  async deleteReport(id: string): Promise<void> {
    this.reports.delete(id);
  }
  async listReportsBefore(before: number, max: number): Promise<ReportDoc[]> {
    return [...this.reports.values()].filter((r) => r.at < before).sort((a, b) => a.at - b.at).slice(0, max).map(clone);
  }
  async listPlazaHearts(since: number, max: number, room?: string): Promise<PlazaDoc[]> {
    return [...this.dollsOf(room).values()].filter((d) => (d.heartAt ?? 0) > since).sort((a, b) => (a.heartAt ?? 0) - (b.heartAt ?? 0)).slice(0, max).map(clone);
  }
  async findPlazaByKey(key: string, room?: string): Promise<PlazaDoc | null> {
    const doc = [...this.dollsOf(room).values()].find((d) => d.key === key);
    return doc ? clone(doc) : null;
  }
  async pickPlaza(from: number, max: number, room?: string): Promise<PlazaDoc[]> {
    return [...this.dollsOf(room).values()].filter((d) => d.rand >= from).sort((a, b) => a.rand - b.rand).slice(0, max).map(clone);
  }
  async createRoom(room: RoomDoc): Promise<boolean> {
    if (this.rooms.has(room.id)) return false;
    this.rooms.set(room.id, clone(room));
    return true;
  }
  async getRoom(id: string): Promise<RoomDoc | null> {
    const room = this.rooms.get(id);
    return room ? clone(room) : null;
  }
  async updateRoom(id: string, change: (room: RoomDoc) => RoomDoc | null): Promise<void> {
    const room = this.rooms.get(id);
    if (!room) throw new CloudError('refused', 'ひろばが見つかりません');
    const next = change(clone(room));
    if (next) this.rooms.set(id, clone(next));
  }
  async deleteRoom(id: string): Promise<void> {
    this.rooms.delete(id);
    this.roomDolls.delete(id);
    for (const [key, doc] of this.chats) if (doc.room === id) this.chats.delete(key);
    for (const [key, doc] of this.mails) if (doc.room === id) this.mails.delete(key);
    for (const [key, doc] of this.mailboxes) if (doc.room === id) this.mailboxes.delete(key);
  }
  async listRooms(max: number, before?: number): Promise<RoomDoc[]> {
    return [...this.rooms.values()].filter((r) => before === undefined || r.createdAt < before).sort((a, b) => b.createdAt - a.createdAt).slice(0, max).map(clone);
  }
  async listRoomsIdleBefore(before: number, max: number): Promise<RoomDoc[]> {
    return [...this.rooms.values()].filter((r) => r.lastAt < before).sort((a, b) => a.lastAt - b.lastAt).slice(0, max).map(clone);
  }
  async setUserRoom(uid: string, roomId: string | null): Promise<void> {
    const user = this.mustUser(uid);
    if (roomId === null) delete user.room;
    else user.room = roomId;
  }
  async setUserPlazaRooms(uid: string, roomIds: string[]): Promise<void> {
    const user = this.mustUser(uid);
    if (roomIds.length === 0) delete user.plazaRooms;
    else user.plazaRooms = [...roomIds];
  }
  async changeUserPlazaRooms(uid: string, change: (now: string[]) => string[]): Promise<string[]> {
    const user = this.users.get(uid);
    if (!user) return [];
    const next = change([...(user.plazaRooms ?? [])]);
    if (next.length === 0) delete user.plazaRooms;
    else user.plazaRooms = [...next];
    return next;
  }
  async claimUserRoom(uid: string, roomId: string): Promise<string> {
    const user = this.mustUser(uid);
    if (user.room && user.room !== roomId && this.rooms.has(user.room)) return user.room;
    user.room = roomId;
    return roomId;
  }
  async listPlaza(max: number, before?: number, room?: string): Promise<PlazaDoc[]> {
    return [...this.dollsOf(room).values()].filter((d) => before === undefined || d.createdAt < before).sort((a, b) => b.createdAt - a.createdAt).slice(0, max).map(clone);
  }
  async listPlazaBefore(before: number, max: number): Promise<PlazaDoc[]> {
    return [...this.plaza.values()].filter((d) => d.createdAt < before).sort((a, b) => a.createdAt - b.createdAt).slice(0, max).map(clone);
  }
  async setPlazaBlocked(uid: string, blocked: boolean): Promise<void> {
    const user = this.mustUser(uid);
    if (blocked) user.plazaBlocked = true;
    else delete user.plazaBlocked;
  }
  async countUse(kind: CountKind, uid: string, day: string, perDay: number): Promise<void> {
    const key = `${kind}:${day}:${uid}`;
    const used = this.usage.get(key) ?? 0;
    if (used >= perDay) throw new CloudError('limit', '今日は、回数の上限に達しました。あした、もう一度ためしてください');
    this.usage.set(key, used + 1);
  }

  // アカウントを消す
  readonly leaving = new Map<string, LeavingDoc>();
  readonly once = new Map<string, OnceDoc>();
  async putLeaving(doc: LeavingDoc): Promise<void> {
    this.leaving.set(doc.uid, clone(doc));
  }
  async getLeaving(uid: string): Promise<LeavingDoc | null> {
    const doc = this.leaving.get(uid);
    return doc ? clone(doc) : null;
  }
  async listLeaving(now: number, max: number): Promise<LeavingDoc[]> {
    return [...this.leaving.values()].filter((doc) => doc.next <= now).sort((a, b) => a.next - b.next).slice(0, max).map(clone);
  }
  async deleteLeaving(uid: string): Promise<void> {
    this.leaving.delete(uid);
  }
  async putOnce(mark: string, doc: OnceDoc): Promise<void> {
    this.once.set(mark, { ...this.once.get(mark), ...doc });
  }
  async getOnce(mark: string): Promise<OnceDoc | null> {
    const doc = this.once.get(mark);
    return doc ? clone(doc) : null;
  }
  async deleteOnceBefore(before: number): Promise<void> {
    for (const [mark, doc] of this.once) if (doc.at < before) this.once.delete(mark);
  }
  async deletePaymentsBefore(before: number): Promise<void> {
    for (const [id, p] of this.purchases) if (p.createdAt < before) this.purchases.delete(id);
    for (const [id, s] of this.subscriptions) if (s.updatedAt > 0 && s.updatedAt < before) this.subscriptions.delete(id);
  }
  async deleteCountsBefore(day: string): Promise<void> {
    for (const key of this.usage.keys()) {
      const m = /^([^:]+):(\d{4}-\d{2}-\d{2}):/.exec(key);
      if (m && (COUNT_KINDS as readonly string[]).includes(m[1]) && m[2] < day) this.usage.delete(key);
    }
  }
  async eraseUser(uid: string): Promise<void> {
    const drop = <T>(map: Map<string, T>, mine: (row: T, key: string) => boolean) => {
      for (const [key, row] of [...map]) if (mine(row, key)) map.delete(key);
    };
    const under = (_: unknown, key: string) => key.startsWith(`${uid}/`);
    drop(this.jobs, under);
    drop(this.items, under);
    this.outfits.delete(uid);
    for (let i = this.ledger.length - 1; i >= 0; i--) if (this.ledger[i].uid === uid) this.ledger.splice(i, 1);
    for (const key of [...this.refunds]) if (key.startsWith(`${uid}/`)) this.refunds.delete(key);
    this.pushTargets.delete(uid);
    drop(this.handoffs, (h) => h.uid === uid || h.usedBy === uid);
    drop(this.trades, (t) => t.a.uid === uid || t.b?.uid === uid);
    drop(this.shares, (s) => s.uid === uid);
    for (const s of this.shares.values()) s.takers = s.takers.map((t) => (t === uid ? 'gone' : t));
    for (const c of [...this.collabs.values()]) {
      if (c.uid !== uid && c.joined?.uid !== uid) continue;
      this.collabs.delete(c.id);
      drop(this.collabCodes, (row) => row.collabId === c.id);
    }
    drop(this.failures, (f) => f.uid === uid);
    drop(this.inquiries, (q) => q.by === uid);
    drop(this.usage, (_, key) => key.endsWith(`:${uid}`));
    for (const [other, user] of this.users) {
      if (!user.plazaMuted?.includes(uid)) continue;
      user.plazaMuted = user.plazaMuted.filter((id) => id !== uid);
      for (const box of this.mailboxes.values()) if (box.uid === other && box.muted) box.muted = box.muted.filter((id) => id !== uid);
    }
    for (const room of this.rooms.values()) if (room.out?.includes(uid)) room.out = room.out.filter((id) => id !== uid);
    this.users.delete(uid);
  }

  // 支払い（どれも、間に待ちを入れない = 本物の 1 つの取り引き）
  async putPurchase(p: PurchaseDoc): Promise<void> {
    this.purchases.set(p.id, clone(p));
  }
  async createPurchase(p: PurchaseDoc): Promise<boolean> {
    if (this.purchases.has(p.id)) return false;
    this.purchases.set(p.id, clone(p));
    return true;
  }
  async listOpenSubs(uid: string): Promise<PurchaseDoc[]> {
    return [...this.purchases.values()].filter((p) => p.uid === uid && p.status === 'open' && p.sub).map(clone);
  }
  async listOpenPurchases(uid: string): Promise<PurchaseDoc[]> {
    return [...this.purchases.values()].filter((p) => p.uid === uid && p.status === 'open').map(clone);
  }
  async putSubscription(s: SubscriptionDoc): Promise<void> {
    this.subscriptions.set(s.id, clone(s));
  }
  async listSubscriptions(uid: string): Promise<SubscriptionDoc[]> {
    return [...this.subscriptions.values()].filter((s) => s.uid === uid).map(clone);
  }
  async getPurchase(id: string): Promise<PurchaseDoc | null> {
    const p = this.purchases.get(id);
    return p ? clone(p) : null;
  }
  async fulfillPurchase(id: string, paidAt: number, now: number): Promise<{ added: number; purchase: PurchaseDoc } | null> {
    const p = this.purchases.get(id);
    if (!p) return null;
    if (p.status === 'paid') return { added: 0, purchase: clone(p) };
    const opened = this.open(p.uid, now);
    const lot: Lot = { id, count: p.tickets, left: p.tickets, boughtAt: paidAt, expiresAt: p.expiresAt };
    this.ledger.push({ uid: p.uid, count: p.tickets, reason: `buy:${id}`, at: now });
    this.save(opened, addLot(opened.wallet, lot), now);
    p.status = 'paid';
    p.paidAt = paidAt;
    return { added: p.tickets, purchase: clone(p) };
  }
  async expirePurchase(id: string): Promise<void> {
    const p = this.purchases.get(id);
    if (p && p.status === 'open') p.status = 'expired';
  }
  async reclaimPurchase(id: string, target: number, now: number): Promise<number> {
    const p = this.purchases.get(id);
    if (!p || p.status !== 'paid') return 0;
    const before = p.reclaimed ?? 0;
    if (!(target > before)) return 0;
    const opened = this.open(p.uid, now);
    const { wallet, taken } = reclaim(opened.wallet, id, target - before);
    if (taken > 0) this.ledger.push({ uid: p.uid, count: -taken, reason: `refund-paid:${id}`, at: now });
    this.save(opened, wallet, now);
    p.reclaimed = target;
    return taken;
  }
  async listUnannounced(uid: string): Promise<PurchaseDoc[]> {
    return [...this.purchases.values()]
      .filter((p) => p.uid === uid && p.status === 'paid' && !p.announced)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(clone);
  }
  async markAnnounced(id: string): Promise<void> {
    const p = this.purchases.get(id);
    if (p) p.announced = true;
  }
  async countCheckout(uid: string, day: string, perDay: number): Promise<void> {
    const key = `checkout:${day}:${uid}`;
    const used = this.usage.get(key) ?? 0;
    if (used >= perDay) throw new CloudError('limit', '今日は、お支払いを始められる回数の上限に達しました。あした、もう一度ためしてください');
    this.usage.set(key, used + 1);
  }
  async markWelcome(uid: string, n: number, now: number): Promise<number> {
    const opened = this.open(uid, now);
    if (opened.user.welcomed) return 0;
    this.ledger.push({ uid, count: n, reason: 'welcome', at: now });
    this.save(opened, addFree(opened.wallet, n), now);
    opened.user.welcomed = true;
    return n;
  }
  async listAllUsers(limit: number): Promise<{ uid: string; user: UserDoc }[]> {
    return [...this.users.entries()].slice(0, limit).map(([uid, user]) => ({ uid, user: clone(user) }));
  }
  async listAllJobs(limit: number): Promise<{ uid: string; job: JobDoc }[]> {
    return [...this.jobs.entries()].slice(0, limit).map(([key, job]) => ({ uid: key.slice(0, key.indexOf('/')), job: clone(job) }));
  }
  async listImageUsage(): Promise<{ key: string; count: number }[]> {
    return [...this.usage.entries()].map(([key, count]) => ({ key, count }));
  }
  async addAiUsage(day: string, adds: Record<string, number>): Promise<void> {
    const counts = this.aiUsage.get(day) ?? {};
    for (const [key, n] of Object.entries(adds)) counts[key] = (counts[key] ?? 0) + n;
    this.aiUsage.set(day, counts);
  }
  async listAiUsage(): Promise<{ day: string; counts: Record<string, number> }[]> {
    return [...this.aiUsage.entries()].map(([day, counts]) => ({ day, counts: { ...counts } }));
  }
  private readonly alerts = new Map<string, number>();
  async claimAlert(kind: string, now: number, gapMs: number): Promise<boolean> {
    const at = this.alerts.get(kind);
    if (at !== undefined && now - at < gapMs) return false;
    this.alerts.set(kind, now);
    return true;
  }
  async addInquiry(doc: Omit<InquiryDoc, 'id'>): Promise<string> {
    const id = `q${this.inquiries.size + 1}-${doc.at}`;
    this.inquiries.set(id, clone({ ...doc, id }));
    return id;
  }
  async listInquiries(max: number, before?: number): Promise<InquiryDoc[]> {
    return [...this.inquiries.values()].filter((q) => before === undefined || q.at < before).sort((a, b) => b.at - a.at).slice(0, max).map(clone);
  }
  async deleteInquiry(id: string): Promise<void> {
    this.inquiries.delete(id);
  }
  async deleteInquiriesBefore(before: number): Promise<void> {
    for (const [id, q] of [...this.inquiries]) if (q.at < before) this.inquiries.delete(id);
  }
  async lastAlert(kind: string): Promise<number | null> {
    return this.alerts.get(kind) ?? null;
  }
  async releaseAlert(kind: string): Promise<void> {
    this.alerts.delete(kind);
  }
  async addFailure(doc: FailureDoc): Promise<void> {
    this.failures.set(doc.id, clone(doc));
  }
  async listFailures(limit: number): Promise<FailureDoc[]> {
    return [...this.failures.values()].sort((a, b) => b.at - a.at).slice(0, limit).map(clone);
  }
  async listPurchases(limit: number): Promise<PurchaseDoc[]> {
    return [...this.purchases.values()].slice(0, limit).map(clone);
  }
}

export class MemoryFiles implements CloudFiles {
  readonly files = new Map<string, { data: Buffer; contentType: string }>();
  async put(path: string, data: Buffer, contentType: string): Promise<void> {
    this.files.set(path, { data, contentType });
  }
  async get(path: string): Promise<Buffer | null> {
    return this.files.get(path)?.data ?? null;
  }
  async removeAll(prefix: string): Promise<void> {
    for (const key of [...this.files.keys()]) if (key.startsWith(prefix)) this.files.delete(key);
  }
}
