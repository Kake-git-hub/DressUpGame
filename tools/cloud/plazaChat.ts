/**
 * ひろばの言葉（v0.96.0）: フレンドひろば の チャット・おてがみ（2 人だけ）・ドールへのハートと、その見守り。
 *
 * - 読める・送れるのは、その ひろば にドールを出している利用者だけ（= Google でログイン済み）。その印が mailbox（in）
 * - だれの言葉かは、pid（その ひろば での印。uid には戻せない）で返す。uid・Google の名前・利用者コードは返さない（出すのは、その人が決めた なまえ = nick だけ。v0.103.0）
 * - 言葉の中身では、断らない（v0.102.0。形だけ ととのえる = plazaWords.ts）。守りは、上限・うけとらない・つうほう・作った子の「けす」「だす」・作者の画面
 * - コメント（チャット）は、見ていない子に知らせる（v0.101.0。tellChat）。mailbox の chatNew = まだ見ていない、lookAt = さいごに見ていた時刻
 * - ドール・背景が変わったときも、同じ道で知らせる（v0.103.0。tellShow）。mailbox の showNew
 * - 聞くのは、plazaPulse に乗せる（talkPulse）。ひろば の記録と mailbox を 1 回ずつ読み、新しい言葉があるときだけ chat を読む
 */
import { createHash } from 'node:crypto';
import { CHAT_LOG_MAX, CHAT_MAX, MAIL_MAX } from '../../src/cloud/wire.ts';
import type { TalkStatus, WireChatLine, WireMailLine, WireMailThread, WirePlazaPulse, WireReport, WireTalk } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { nickOf, nicksOf } from './nick.ts';
import { pushIfQuiet } from './notices.ts';
import { HEART_GAP_MS, heartKey, overLimit, plazaBigPath, plazaLeave, plazaPath, roomCode, roomStagePath } from './plaza.ts';
import { tidyText } from './plazaWords.ts';
import { dropReport, fileReport, reportsPerDay } from './report.ts';
import type { ChatDoc, MailboxDoc, PlazaDoc, ReportDoc, RoomDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
export const CHAT_GAP_MS = 2000; // 1 人が、これより短い間には送れない
export const CHAT_PER_DAY = 300;
export const MAIL_PER_DAY = 100;
export const MAIL_AHEAD = 3; // 返事が来るまでに送れる数
export const SAME_MAX = 2; // 同じ言葉を続けて送れる回数
export const GIVE_PER_DAY = 1000; // ドールへ ハートを贈れる回数
export const REPORT_LINES = 20; // 通報に写す おてがみ の数
export const MUTE_MAX = 100;
export const OUT_MAX = 50;
const PRUNE_EVERY = 20; // コメントを、これだけ書くごとに、あふれた分（CHAT_LOG_MAX より古い）を消す
export const MAIL_DAYS = 30;
export const REPORT_DAYS = 90;
export const PULSE_CHAT_MAX = 40; // 1 回の「聞く」で返す数
export const CHAT_OVERLAP_MS = 3000; // 聞くときに、重ねて読む長さ
export const LOOK_MS = 20_000; // さいごに見ていてから、これだけの間は「見ている」（コメントの知らせを送らない）
export const LOOK_EVERY_MS = 10_000; // 見ている印を、書き直す間（聞くのは、おそくても 5 秒おき）
export const TELL_MAX = 100; // コメント 1 件で、知らせる人数
export const TELL_WAIT_MS = 2500; // 知らせ終えるのを待つ長さ（書いた子の返事を、これより遅らせない）
const MAIL_READ_MAX = 50;
const THREADS_MAX = 30;
const OLD_DOLLS_MAX = 300; // 古い記録（印の無いドール）を探すときに読む数

// その ひろば での、その人の印。出し直しても変わらない。uid には戻せない
export function pidOf(room: RoomDoc, uid: string): string {
  return createHash('sha256').update(`${room.id}:${uid}:${room.createdAt}`).digest('base64url').slice(0, 16);
}
const pairOf = (a: string, b: string) => [a, b].sort().join('|');
const isOut = (room: RoomDoc, uid: string) => room.out?.includes(uid) === true;
const freshBox = (room: RoomDoc, uid: string, at: number): MailboxDoc => ({ room: room.id, uid, pid: pidOf(room, uid), in: true, at });

async function roomOf(deps: CoreDeps, typed: string): Promise<RoomDoc | null> {
  const code = roomCode(typed);
  return code ? await deps.store.getRoom(code) : null;
}
// 作った人の ひろば（とじる・はいけい と同じ決め方: 利用者の room が指す物）
async function ownRoom(deps: CoreDeps, uid: string): Promise<RoomDoc | null> {
  const id = (await deps.store.getUser(uid))?.room;
  const room = id ? await deps.store.getRoom(id) : null;
  return room && room.uid === uid ? room : null;
}

// 言葉を読める・送れる人なら、その mailbox。古い記録（mailbox の無いドール）は、ここで作る
export async function memberOf(deps: CoreDeps, room: RoomDoc, uid: string): Promise<MailboxDoc | null> {
  if (isOut(room, uid)) return null;
  const box = await deps.store.getMailbox(room.id, uid);
  if (box) return box.in ? box : null;
  if (!(await deps.store.getPlaza(uid, room.id))) return null;
  const muted = (await deps.store.getUser(uid))?.plazaMuted;
  return deps.store.changeMailbox(room.id, uid, (now) => now ?? { ...freshBox(room, uid, deps.now()), ...(muted?.length ? { muted } : {}) });
}
// ドールを出した（plazaPost から）: mailbox を「いる」にする
export async function talkJoin(deps: CoreDeps, room: RoomDoc, uid: string): Promise<void> {
  const muted = (await deps.store.getUser(uid))?.plazaMuted;
  const at = deps.now();
  await deps.store.changeMailbox(room.id, uid, (now) => {
    const next: MailboxDoc = { ...(now ?? freshBox(room, uid, at)), in: true, at };
    if (muted?.length) next.muted = muted;
    else delete next.muted;
    return next;
  });
}
// 見るのをやめた（plazaPulse の bye。ひろばを閉じた・アプリを離れた）: 見ている印を外す（すぐあとのコメントから、知らせる）
export async function byeRoom(deps: CoreDeps, roomId: string, uid: string): Promise<void> {
  await deps.store.changeMailbox(roomId, uid, (now) => {
    if (now?.lookAt === undefined) return null;
    const next = { ...now };
    delete next.lookAt;
    return next;
  });
}
// ドールを下げた（plazaLeave から）: mailbox は残す（おてがみ を読めるように）
export async function talkLeave(deps: CoreDeps, roomId: string, uid: string): Promise<void> {
  await deps.store.changeMailbox(roomId, uid, (now) => {
    if (!now?.in) return null;
    const next: MailboxDoc = { ...now, in: false };
    delete next.chatNew;
    delete next.showNew;
    delete next.lookAt;
    delete next.said; // 吹き出しは、ドールといっしょに消える（一覧に残っている分は、そのまま）
    return next;
  });
}
// その ひろば を見ている: 見ている印を書き、upTo（この時刻）までのコメントを見たことにする。
// shown = この時刻までに変わったドール・背景を見た（plazaView が、読みはじめた時刻を渡す。聞くだけでは、見たことにならない）。
// 変わらなければ書かない（聞くたびに呼ばれる）。失敗は飲み込む（ひろばは、そのまま見られる）
export async function lookRoom(deps: CoreDeps, box: MailboxDoc, upTo: number, shown = -Infinity): Promise<void> {
  const now = deps.now();
  const seen = (b: MailboxDoc) => b.chatNew !== undefined && b.chatNew <= upTo;
  const saw = (b: MailboxDoc) => b.showNew !== undefined && b.showNew <= shown;
  if (!seen(box) && !saw(box) && (box.lookAt ?? -Infinity) + LOOK_EVERY_MS > now) return;
  await deps.store
    .changeMailbox(box.room, box.uid, (current) => {
      if (!current?.in) return null;
      const next: MailboxDoc = { ...current, lookAt: now };
      if (seen(current)) delete next.chatNew;
      if (saw(current)) delete next.showNew;
      return next;
    })
    .catch(() => undefined);
}

// pid から、その人の uid。mailbox の無い古いドールは、ドールの一覧から探して、mailbox を作る
async function uidOfPid(deps: CoreDeps, room: RoomDoc, pid: string): Promise<string | null> {
  const box = await deps.store.findMailboxByPid(room.id, pid);
  if (box) return box.uid;
  const dolls = await deps.store.listPlaza(OLD_DOLLS_MAX, undefined, room.id);
  const doll = dolls.find((d) => pidOf(room, d.uid) === pid);
  if (!doll) return null;
  await memberOf(deps, room, doll.uid);
  return doll.uid;
}

type Gate = { status: TalkStatus } | { room: RoomDoc; box: MailboxDoc; text: string };
// 送る前の、共通の確かめ（書かない）
async function gate(deps: CoreDeps, uid: string, caller: Caller, typed: string, raw: string, max: number): Promise<Gate> {
  if (caller.anonymous) return { status: 'guest' };
  const room = await roomOf(deps, typed);
  if (!room) return { status: 'gone' };
  if (isOut(room, uid)) return { status: 'refused' };
  const box = await memberOf(deps, room, uid);
  if (!box) return { status: 'nodoll' };
  if (room.chatOff) return { status: 'off' };
  const text = tidyText(raw, max);
  if (text === null) return { status: 'refused' };
  const pace = paceOf(box, text, deps.now());
  if (pace) return { status: pace };
  return { room, box, text };
}
// 連投・同じ言葉
function paceOf(box: MailboxDoc, text: string, now: number): 'fast' | 'same' | null {
  if ((box.sayAt ?? -Infinity) + CHAT_GAP_MS > now) return 'fast';
  if (box.same && box.same.text === text && box.same.n >= SAME_MAX) return 'same';
  return null;
}
// コメントを、ひろばにいる ほかの子に知らせる: まだ見ていない の印を付けて、見ていない子には送る（見るまで 1 回だけ。pushIfQuiet の決まり）。
// 書いた子を うけとらない にしている子には、印も付けない。失敗は記録だけ（コメントは、もう送れている）
const tellChat = (deps: CoreDeps, room: RoomDoc, from: string, at: number) => tellRoom(deps, room, from, (box) => (box.chatNew === undefined ? { ...box, chatNew: at } : null));
async function tellRoom(deps: CoreDeps, room: RoomDoc, from: string, mark: (box: MailboxDoc) => MailboxDoc | null): Promise<void> {
  const failed = (error: unknown) => console.warn('chat-tell-failed', error);
  const tell = async (box: MailboxDoc) => {
    if (mark(box)) await deps.store.changeMailbox(room.id, box.uid, (now) => (now?.in ? mark(now) : null));
    if ((box.lookAt ?? -Infinity) + LOOK_MS <= deps.now()) await pushIfQuiet(deps, box.uid);
  };
  try {
    const boxes = await deps.store.listMailboxesIn(room.id, TELL_MAX);
    const others = boxes.filter((box) => box.uid !== from && !isOut(room, box.uid) && !box.muted?.includes(from));
    await Promise.all(others.map((box) => tell(box).catch(failed)));
  } catch (error) {
    failed(error);
  }
}
// 知らせ終えるのを待つのは TELL_WAIT_MS まで（通知の送り先が遅くても、もとの操作を待たせない。送るのは、そのまま続く）
async function notLong(telling: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([telling, new Promise<void>((resolve) => (timer = setTimeout(resolve, TELL_WAIT_MS)))]);
  clearTimeout(timer);
}
// ドールを出した・出し直した（from = その子）、背景が変わった（from = 作った子）と、ひろばにいる ほかの子に知らせる（v0.103.0）。
// 印は、いつも新しい時刻にする（読んでいる途中で変わった分を、見たことにしないように）
export const tellShow = (deps: CoreDeps, room: RoomDoc, from: string, at: number): Promise<void> => notLong(tellRoom(deps, room, from, (box) => ({ ...box, showNew: Math.max(box.showNew ?? 0, at) })));
const paced = (box: MailboxDoc, text: string, now: number): MailboxDoc => ({ ...box, sayAt: now, at: now, same: { text, n: box.same?.text === text ? box.same.n + 1 : 1 } });

export async function chatSend(deps: CoreDeps, uid: string, caller: Caller, input: { room: string; text: string }): Promise<WireTalk> {
  const ok = await gate(deps, uid, caller, input.room, input.text, CHAT_MAX);
  if ('status' in ok) return ok;
  const { room, text } = ok;
  if (await overLimit(deps, 'chat', uid, CHAT_PER_DAY)) return { status: 'limit' };
  const now = deps.now();
  // 同時に 2 つ送っても、片方だけ通す
  let pace: 'fast' | 'same' | 'nodoll' | null = null;
  await deps.store.changeMailbox(room.id, uid, (box) => {
    pace = !box || !box.in ? 'nodoll' : paceOf(box, text, now);
    return box && !pace ? paced(box, text, now) : null;
  });
  if (pace) return { status: pace };
  const id = await deps.store.addChat({ room: room.id, uid, text, at: now });
  // さいごの言葉（吹き出し）は、別にも覚える（一覧からあふれても、次を書くまで残るように。v0.112.0）
  await deps.store.changeMailbox(room.id, uid, (box) => (box?.in && (box.said?.at ?? 0) <= now ? { ...box, said: { id, text, at: now } } : null)).catch(() => undefined);
  // 聞く印（chatAt）は、いつも前より大きく（同時に送っても・時計が戻っても、戻らない。聞く側は、これが進んだときだけ、記録を読む）
  let count = 0;
  try {
    await deps.store.updateRoom(room.id, (r) => ({ ...r, chatAt: Math.max((r.chatAt ?? 0) + 1, now), chatN: (count = (r.chatN ?? 0) + 1) }));
  } catch {
    // 書いている間に、ひろばが消えた: 言葉だけを残さない（日数の掃除は、もう無い）。ほかの失敗なら、言葉は残す
    if (!(await deps.store.getRoom(room.id).catch(() => room))) {
      await deps.store.deleteChat(room.id, id);
      return { status: 'gone' };
    }
  }
  if (count % PRUNE_EVERY === 0) await deps.store.pruneChat(room.id, CHAT_LOG_MAX, PRUNE_EVERY * 5).catch(() => undefined);
  await notLong(tellChat(deps, room, uid, now));
  return { status: 'ok' };
}

const linesOf = async (deps: CoreDeps, room: RoomDoc, uid: string, docs: ChatDoc[]): Promise<WireChatLine[]> => {
  const names = await nicksOf(deps, docs.map((doc) => doc.uid));
  return docs.map((doc) => {
    const name = names.get(doc.uid);
    return { id: doc.id, pid: pidOf(room, doc.uid), text: doc.text, at: doc.at, ...(doc.uid === uid ? { mine: true as const } : {}), ...(name ? { name } : {}) };
  });
};
const heard = (box: MailboxDoc, docs: ChatDoc[]) => (box.muted?.length ? docs.filter((doc) => !box.muted!.includes(doc.uid)) : docs);

// さいごの言葉のうち、一覧からあふれた分（docs に無い物）
export async function saidOut(deps: CoreDeps, room: RoomDoc, docs: ChatDoc[]): Promise<ChatDoc[]> {
  const have = new Set(docs.map((doc) => doc.uid));
  const boxes = await deps.store.listMailboxesIn(room.id, OLD_DOLLS_MAX);
  return boxes.flatMap((b) => (b.said && !have.has(b.uid) ? [{ room: room.id, uid: b.uid, ...b.said }] : []));
}
// さいきんの言葉（CHAT_LOG_MAX 件。日数では消えない。v0.112.0）と、あふれた子の さいごの言葉。読めない人には、空
export async function chatLog(deps: CoreDeps, uid: string, typed: string): Promise<{ lines: WireChatLine[] }> {
  const room = await roomOf(deps, typed);
  const box = room ? await memberOf(deps, room, uid) : null;
  if (!room || !box) return { lines: [] };
  const recent = await deps.store.listChat(room.id, 0, CHAT_LOG_MAX);
  const docs = [...(await saidOut(deps, room, recent)), ...recent].sort((a, b) => a.at - b.at);
  return { lines: await linesOf(deps, room, uid, heard(box, docs)) };
}

// 聞く（plazaPulse から。chatSince を付けて聞いたときだけ）: 読める人にだけ、新しい言葉と、読んでいない おてがみ の数
export async function talkPulse(deps: CoreDeps, uid: string, room: RoomDoc, chatSince: number): Promise<Pick<WirePlazaPulse, 'chat' | 'mail' | 'chatOff' | 'chatAt' | 'news'>> {
  if (isOut(room, uid)) return {};
  const box = await deps.store.getMailbox(room.id, uid);
  if (!box?.in) return {};
  // 見たことにするのは、この返事（と、これまでの返事）に入る分まで
  await lookRoom(deps, box, room.chatAt ?? 0);
  const mail = Object.values(box.unread ?? {}).reduce((sum, n) => sum + n, 0);
  // 開いてから、ドール・背景が変わった（アプリが読み直すと、plazaView が印を消す）
  const news = box.showNew !== undefined ? { news: true as const } : {};
  if (room.chatOff) return { chat: [], mail, chatOff: true, chatAt: room.chatAt ?? 0, ...news };
  // chatAt = 次に聞くときの chatSince（うけとらない相手の言葉だけ・消された言葉だけのときも、進む）。
  // 読むときは、少し前から（書きこみの遅れで、取りこぼさないように。端末は、同じ id を 1 回だけ出す）
  const chatAt = room.chatAt ?? 0;
  const docs = chatAt > chatSince ? await deps.store.listChat(room.id, chatSince - CHAT_OVERLAP_MS, PULSE_CHAT_MAX) : [];
  return { chat: await linesOf(deps, room, uid, heard(box, docs)), mail, chatAt, ...news };
}

// さいごの言葉を忘れる（id があれば、その言葉のときだけ）
async function dropSaid(deps: CoreDeps, roomId: string, uid: string, id?: string): Promise<void> {
  await deps.store.changeMailbox(roomId, uid, (now) => {
    if (!now?.said || (id !== undefined && now.said.id !== id)) return null;
    const next = { ...now };
    delete next.said;
    return next;
  });
}
// 作った子: 1 件を消す
export async function chatRemove(deps: CoreDeps, uid: string, input: { room: string; id: string }): Promise<void> {
  const room = await ownRoom(deps, uid);
  if (!room || room.id !== roomCode(input.room)) return;
  // 先に、さいごの言葉のほう（吹き出しに戻って来ないように）
  const by = (await deps.store.getChat(room.id, input.id))?.uid ?? (await deps.store.listMailboxesIn(room.id, OLD_DOLLS_MAX)).find((b) => b.said?.id === input.id)?.uid;
  if (by) await dropSaid(deps, room.id, by, input.id);
  await deps.store.deleteChat(room.id, input.id);
}

// ── おてがみ（2 人だけ）──
export async function mailSend(deps: CoreDeps, uid: string, caller: Caller, input: { room: string; to: string; text: string }): Promise<WireTalk> {
  const ok = await gate(deps, uid, caller, input.room, input.text, MAIL_MAX);
  if ('status' in ok) return ok;
  const { room, text } = ok;
  const to = await uidOfPid(deps, room, input.to);
  if (to === uid) return { status: 'refused' };
  const target = to === null || isOut(room, to) ? null : await deps.store.getMailbox(room.id, to);
  if (to === null || !target?.in) return { status: 'away' };
  const waiting = (box: MailboxDoc) => (box.ahead?.[to] ?? 0) >= MAIL_AHEAD;
  if (waiting(ok.box)) return { status: 'wait' };
  if (await overLimit(deps, 'mail', uid, MAIL_PER_DAY)) return { status: 'limit' };
  const now = deps.now();
  let stop: 'fast' | 'same' | 'nodoll' | 'wait' | null = null;
  await deps.store.changeMailbox(room.id, uid, (box) => {
    stop = !box || !box.in ? 'nodoll' : (paceOf(box, text, now) ?? (waiting(box) ? 'wait' : null));
    if (!box || stop) return null;
    const ahead = box.ahead?.[to] ?? 0;
    return { ...paced(box, text, now), last: { ...box.last, [to]: { text, at: now, mine: true } }, ahead: { ...box.ahead, [to]: ahead < 0 ? -1 : ahead + 1 } };
  });
  if (stop) return { status: stop };
  // うけとらない にされていたら、相手には届けない（送った側には、送れたように見える）
  const hid = target.muted?.includes(uid) === true;
  await deps.store.addMail({ room: room.id, pair: pairOf(uid, to), from: uid, to, text, at: now, ...(hid ? { hid: true as const } : {}) });
  if (!hid) {
    await deps.store.changeMailbox(room.id, to, (box) =>
      box ? { ...box, at: now, unread: { ...box.unread, [uid]: (box.unread?.[uid] ?? 0) + 1 }, last: { ...box.last, [uid]: { text, at: now, mine: false } }, ahead: { ...box.ahead, [uid]: -1 } } : null,
    );
    await pushIfQuiet(deps, to);
  }
  return { status: 'ok' };
}

const hereOf = async (deps: CoreDeps, room: RoomDoc, uid: string) => !isOut(room, uid) && (await deps.store.getMailbox(room.id, uid))?.in === true;

// やりとりのある相手の一覧（新しい順）。ドールを下げたあとも、読める
export async function mailList(deps: CoreDeps, uid: string, typed: string): Promise<{ threads: WireMailThread[] }> {
  const room = await roomOf(deps, typed);
  const box = room ? await deps.store.getMailbox(room.id, uid) : null;
  if (!room || !box) return { threads: [] };
  const rows = Object.entries(box.last ?? {}).sort((a, b) => b[1].at - a[1].at).slice(0, THREADS_MAX);
  const names = await nicksOf(deps, rows.map(([other]) => other));
  const threads = await Promise.all(
    rows.map(async ([other, last]) => {
      const name = names.get(other);
      return { pid: pidOf(room, other), last, unread: box.unread?.[other] ?? 0, here: await hereOf(deps, room, other), ...(name ? { name } : {}) };
    }),
  );
  return { threads };
}

// その相手との さいごの MAIL_READ_MAX 通。読んだ印を付ける
export async function mailRead(deps: CoreDeps, uid: string, input: { room: string; with: string }): Promise<{ lines: WireMailLine[]; here: boolean }> {
  const room = await roomOf(deps, input.room);
  const box = room ? await deps.store.getMailbox(room.id, uid) : null;
  const other = room && box ? await uidOfPid(deps, room, input.with) : null;
  if (!room || !box || other === null || other === uid) return { lines: [], here: false };
  const docs = await deps.store.listMail(room.id, pairOf(uid, other), MAIL_READ_MAX);
  if (box.unread?.[other]) {
    await deps.store.changeMailbox(room.id, uid, (now) => {
      if (!now?.unread?.[other]) return null;
      const unread = { ...now.unread };
      delete unread[other];
      return { ...now, unread };
    });
  }
  const lines = docs.filter((doc) => !(doc.hid && doc.to === uid)).map((doc) => ({ text: doc.text, at: doc.at, mine: doc.from === uid }));
  return { lines, here: await hereOf(deps, room, other) };
}

// ── うけとらない・つうほう ──
export async function plazaMute(deps: CoreDeps, uid: string, input: { room: string; pid: string }): Promise<void> {
  const room = await roomOf(deps, input.room);
  if (!room || !(await deps.store.getMailbox(room.id, uid))) return;
  const other = await uidOfPid(deps, room, input.pid);
  if (other === null || other === uid) return;
  const muted = await deps.store.changeUserMuted(uid, (now) => [...now.filter((id) => id !== other), other].slice(-MUTE_MAX));
  // 写しを、その人の mailbox へ。まず、いまの ひろば（ほかの ひろば を探せなくても、ここでは効くように）
  await deps.store.changeMailbox(room.id, uid, (now) => (now ? { ...now, muted } : null));
  const boxes = await deps.store.listMailboxesOf(uid, 50);
  for (const box of boxes) if (box.room !== room.id) await deps.store.changeMailbox(box.room, uid, (now) => (now ? { ...now, muted } : null));
}

export async function plazaReport(deps: CoreDeps, uid: string, caller: Caller, input: { room: string; chat?: string; mail?: string; doll?: string; pid?: string }): Promise<WireReport> {
  const room = await roomOf(deps, input.room);
  if (!room) return { status: 'refused' };
  const member = (await deps.store.getMailbox(room.id, uid)) !== null;
  const mailWith = async (other: string) => (await deps.store.listMail(room.id, pairOf(uid, other), REPORT_LINES)).map((doc) => ({ from: doc.from, text: doc.text, at: doc.at }));
  let about: string;
  let lines: { from: string; text: string; at: number }[];
  let kind: ReportDoc['kind'];
  let moved = false;
  if (input.doll !== undefined) {
    // ドール（v0.111.0）: その ひろば を見ている人なら、だれでも（ドールを出していない子・ゲストも）。
    // 見ている間に出し直していたら（key が変わる）、その人の印（pid）で探す
    const doll = await deps.store.findPlazaByKey(input.doll, room.id);
    const other = doll?.uid ?? (input.pid !== undefined ? await uidOfPid(deps, room, input.pid) : null);
    if (other === null || other === uid) return { status: 'refused' };
    about = other;
    moved = !doll;
    const chat = await deps.store.listChat(room.id, 0, CHAT_LOG_MAX);
    const last = (await deps.store.getMailbox(room.id, other))?.said;
    const mine = chat.filter((doc) => doc.uid === other);
    const said = (mine.length === 0 && last ? [{ uid: other, ...last }] : mine).map((doc) => ({ from: doc.uid, text: doc.text, at: doc.at }));
    lines = [...said, ...(member ? await mailWith(other) : [])].sort((a, b) => a.at - b.at).slice(-REPORT_LINES);
    kind = 'doll';
  } else if (!member) return { status: 'refused' };
  else if (input.chat !== undefined) {
    const doc = (await deps.store.getChat(room.id, input.chat)) ?? (await saidOut(deps, room, [])).find((d) => d.id === input.chat);
    if (!doc) return { status: 'refused' };
    about = doc.uid;
    lines = [{ from: doc.uid, text: doc.text, at: doc.at }];
    kind = 'chat';
  } else if (input.mail !== undefined) {
    const other = await uidOfPid(deps, room, input.mail);
    if (other === null || other === uid) return { status: 'refused' };
    about = other;
    lines = await mailWith(other);
    if (lines.length === 0) return { status: 'refused' };
    kind = 'mail';
  } else return { status: 'refused' };
  if (await overLimit(deps, 'report', uid, reportsPerDay(caller))) return { status: 'limit' };
  // そのときの ドールの絵（みんなに見えている絵と、大きい絵。別々に送れるので、両方）・なまえ・背景も写す
  const doll = await deps.store.getPlaza(about, room.id);
  const nick = await nickOf(deps, about);
  await fileReport(
    deps,
    { at: deps.now(), by: uid, about, room: room.id, kind, lines, ...(nick ? { nick } : {}), ...(kind === 'doll' && doll ? { target: heartKey(doll) } : {}), ...(moved ? { moved: true as const } : {}) },
    { ...(doll ? { doll: plazaPath(about, room.id), ...(doll.big ? { dollBig: plazaBigPath(about, room.id) } : {}) } : {}), ...(room.bg ? { background: roomStagePath(room.id) } : {}) },
  );
  return { status: 'ok' };
}

// ── 作った子: おはなし の入り切り・ひろばから出す ──
export async function roomChat(deps: CoreDeps, uid: string, on: boolean): Promise<void> {
  const room = await ownRoom(deps, uid);
  if (!room) return;
  await deps.store.updateRoom(room.id, (r) => {
    const next = { ...r };
    if (on) delete next.chatOff;
    else next.chatOff = true;
    return next;
  });
}

export async function roomOut(deps: CoreDeps, uid: string, pid: string): Promise<void> {
  const room = await ownRoom(deps, uid);
  if (!room) return;
  const target = await uidOfPid(deps, room, pid);
  if (target === null || target === uid) return;
  // 先に印（出し直せない）→ ドール → チャット
  await deps.store.updateRoom(room.id, (r) => ({ ...r, out: [...(r.out ?? []).filter((id) => id !== target), target].slice(-OUT_MAX) }));
  await plazaLeave(deps, target, room.id);
  await deps.store.deleteChatBy(room.id, target);
  await dropSaid(deps, room.id, target);
}

// ── ドールへのハート: 贈る人も、その ひろば にドールを出していること。自分には贈れない ──
export async function giveHeart(deps: CoreDeps, uid: string, key: string, room: string): Promise<void> {
  if (!(await deps.store.getPlaza(uid, room))) return;
  let target: PlazaDoc | null = await deps.store.findPlazaByKey(key, room);
  // 古い記録（key が書かれていないドール）
  if (!target) target = (await deps.store.listPlaza(OLD_DOLLS_MAX, undefined, room)).find((doc) => heartKey(doc) === key) ?? null;
  if (!target || target.uid === uid) return;
  if (await overLimit(deps, 'heartGive', uid, GIVE_PER_DAY)) return;
  if (await deps.store.heartPlaza(target.uid, deps.now(), HEART_GAP_MS, room, true)) await pushIfQuiet(deps, target.uid);
}

// ── 掃除（毎時の sweep から）。返り値は、消した数 ──
const SWEEP_MAX = 300;
export async function chatSweep(deps: CoreDeps): Promise<number> {
  const now = deps.now();
  const mails = await deps.store.listMailBefore(now - MAIL_DAYS * DAY_MS, SWEEP_MAX);
  for (const doc of mails) await deps.store.deleteMail(doc.room, doc.id);
  const boxes = await deps.store.listMailboxesIdleBefore(now - MAIL_DAYS * DAY_MS, SWEEP_MAX);
  for (const box of boxes) await deps.store.deleteMailbox(box.room, box.uid);
  const reports = await deps.store.listReportsBefore(now - REPORT_DAYS * DAY_MS, SWEEP_MAX);
  for (const doc of reports) await dropReport(deps, doc.id);
  return mails.length + boxes.length + reports.length;
}

// 作者が消す（plazaRemove から）: その人のチャット（出ていった ひろば の分も）と、おてがみ のやりとり（相手の側の一覧・数も）。通報の写しは残す
export async function forgetTalker(deps: CoreDeps, uid: string): Promise<void> {
  for (const doc of await deps.store.listChatOf(uid, 500)) await deps.store.deleteChat(doc.room, doc.id);
  for (const box of await deps.store.listMailboxesOf(uid, 50)) {
    const others = new Set([...Object.keys(box.last ?? {}), ...Object.keys(box.unread ?? {}), ...Object.keys(box.ahead ?? {})]);
    for (const other of others) {
      await deps.store.deleteMailPair(box.room, pairOf(uid, other));
      await deps.store.changeMailbox(box.room, other, (now) => {
        if (!now) return null;
        const next = { ...now, unread: { ...now.unread }, last: { ...now.last }, ahead: { ...now.ahead } };
        delete next.unread[uid];
        delete next.last[uid];
        delete next.ahead[uid];
        return next;
      });
    }
    await deps.store.deleteMailbox(box.room, uid);
  }
}
