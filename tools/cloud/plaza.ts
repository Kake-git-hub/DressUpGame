/**
 * ひろば（v0.89.0）: 着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める。
 *
 * - 絵は、端末が作る（背景なし・高さ PLAZA_SPRITE_HEIGHT まで）。サーバーは、形式と大きさだけ確かめる
 * - ほかの人へ返すのは、絵だけ（uid・名前・利用者コードは返さない）
 * - 出せるのは、匿名でない利用者だけ。見るのは、だれでも
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { BACKGROUND_CATEGORY, GAME_BG_HORIZON, PLAZA_BG_HORIZON, PLAZA_BIG_BYTES, PLAZA_BIG_HEIGHT, PLAZA_BIG_WIDTH, PLAZA_OTHERS_MAX, PLAZA_SPRITE_BYTES, PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH, ROOM_CODE_LENGTH } from '../../src/cloud/wire.ts';
import type { WirePlazaDoll, WirePlazaPost, WirePlazaPulse, WirePlazaStage, WirePlazaView, WireRoomBackground, WireRoomMine, WireRoomOpen } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { markHeartsSeen } from './notices.ts';
import { CloudError } from './store.ts';
import type { PlazaDoc, RoomDoc } from './store.ts';
import { byeRoom, forgetTalker, giveHeart, lookRoom, memberOf, pidOf, talkJoin, talkLeave, talkPulse } from './plazaChat.ts';
import { dayOf, signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

export const PLAZA_DAYS = 30; // この日数たった投稿は、掃除で消える
export const PLAZA_POST_PER_DAY = 20; // 1 人が 1 日に出せる回数
// room = フレンドひろば の あいことば（無ければ、みんなのひろば）
export const plazaPrefix = (uid: string, room?: string) => (room === undefined ? `plaza/${uid}/` : `${roomPrefix(room)}dolls/${uid}/`);
export const plazaPath = (uid: string, room?: string) => `${plazaPrefix(uid, room)}front`;
// 大きい絵（v0.95.0。ドールを押したときだけ取る）
export const plazaBigPath = (uid: string, room?: string) => `${plazaPrefix(uid, room)}big`;

// ── フレンドひろば（v0.92.0）: あいことばを知っている人だけが入れる ひろば。1 人 1 つ作れる ──
export const ROOM_OPEN_PER_DAY = 5; // 1 人が 1 日に作れる回数
export const ROOM_MISS_PER_DAY = 30; // 1 人が 1 日に、無い あいことば を打てる回数（当てずっぽうを止める）
export const PLAZA_ROOMS_MAX = 20; // 1 人が、ドールを出しておける フレンドひろば の数
export const STAGE_SIZE = 1024; // 背景の絵の、長い辺の上限
export const roomPrefix = (room: string) => `rooms/${room}/`;
const roomStagePath = (room: string) => `${roomPrefix(room)}background`;
const PUBLIC_STAGE_PATH = 'plaza-stage/background';
const DAYS_MS = PLAZA_DAYS * 24 * 60 * 60 * 1000;
// あいことば: まぎらわしい文字（I・O・0・1）を除いた 8 文字（利用者コードと同じ字）
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_RE = new RegExp(`^[${ROOM_CHARS}]{${ROOM_CODE_LENGTH}}$`);
// 打たれた あいことば を、決まった形にそろえる（小文字・空白・ハイフンは、気にしない）。形がちがえば null
export function roomCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, '');
  return ROOM_RE.test(code) ? code : null;
}
const random = (deps: CoreDeps) => Math.min(Math.max((deps.random ?? Math.random)(), 0), 0.999999);
const newRoomCode = (deps: CoreDeps) => Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CHARS[Math.floor(random(deps) * ROOM_CHARS.length)]).join('');
// 上限に達していたら true（数は増えない）
export async function overLimit(deps: CoreDeps, kind: string, uid: string, perDay: number): Promise<boolean> {
  try {
    await deps.store.countUse(kind, uid, dayOf(deps.now()), perDay);
    return false;
  } catch (e) {
    if (e instanceof CloudError && e.code === 'limit') return true;
    throw e;
  }
}
// あいことば から ひろば を引く。無ければ、打ちまちがいとして数える（上限をこえたら 'limit'）
async function findRoom(deps: CoreDeps, uid: string, typed: string): Promise<RoomDoc | 'gone' | 'limit'> {
  const code = roomCode(typed);
  const room = code ? await deps.store.getRoom(code) : null;
  if (room) return room;
  return (await overLimit(deps, 'roomMiss', uid, ROOM_MISS_PER_DAY)) ? 'limit' : 'gone';
}

export async function roomOpen(deps: CoreDeps, uid: string, caller: Caller): Promise<WireRoomOpen> {
  if (caller.anonymous) return { status: 'guest' };
  await signIn(deps, uid);
  const doc = await deps.store.getUser(uid);
  if (doc?.plazaBlocked) return { status: 'refused' };
  // もう作ってあれば、その あいことば
  if (doc?.room && (await deps.store.getRoom(doc.room))) return { status: 'ok', code: doc.room };
  if (await overLimit(deps, 'room', uid, ROOM_OPEN_PER_DAY)) return { status: 'limit' };
  const now = deps.now();
  for (let i = 0; i < 5; i++) {
    const id = newRoomCode(deps);
    if (!(await deps.store.createRoom({ id, uid, createdAt: now, lastAt: now }))) continue;
    // 同時に 2 回 頼まれても、ひろば は 1 つ: 先に決まっていた ひろば があれば、いま作った分は消す
    let held: string;
    try {
      held = await deps.store.claimUserRoom(uid, id);
    } catch (e) {
      await deps.store.deleteRoom(id).catch(() => undefined);
      throw e;
    }
    if (held !== id) await deps.store.deleteRoom(id);
    return { status: 'ok', code: held };
  }
  throw new CloudError('unknown', 'ひろばを作れませんでした。もう一度ためしてください');
}

async function myRoom(deps: CoreDeps, uid: string): Promise<RoomDoc | null> {
  const id = (await deps.store.getUser(uid))?.room;
  const room = id ? await deps.store.getRoom(id) : null;
  return room && room.uid === uid ? room : null;
}

export async function roomMine(deps: CoreDeps, uid: string): Promise<WireRoomMine> {
  const room = await myRoom(deps, uid);
  return room ? { code: room.id, background: !!room.bg } : { background: false };
}

// ひろばを消す: 記録（下のドールも）→ 絵（ドール・背景）→ 作った人の印
async function removeRoom(deps: CoreDeps, room: RoomDoc): Promise<void> {
  await deps.store.deleteRoom(room.id);
  await deps.files.removeAll(roomPrefix(room.id));
  const owner = await deps.store.getUser(room.uid);
  if (owner?.room === room.id) await deps.store.setUserRoom(room.uid, null);
}

export async function roomClose(deps: CoreDeps, uid: string): Promise<void> {
  const room = await myRoom(deps, uid);
  if (room) await removeRoom(deps, room);
}

// 絵を、背景の形（STAGE_SIZE までの WebP）にそろえる
const stagePicture = (data: Buffer) => sharp(data, { limitInputPixels: 50_000_000 }).rotate().flatten({ background: '#ffffff' }).resize(STAGE_SIZE, STAGE_SIZE, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();

// ひろばの背景を置く（horizon = 絵の高さに対する、地平線の位置）。ひろばが無ければ false
export async function setRoomBackground(deps: CoreDeps, roomId: string, data: Buffer, horizon: number): Promise<boolean> {
  if (!(await deps.store.getRoom(roomId))) return false;
  await deps.files.put(roomStagePath(roomId), await stagePicture(data), 'image/webp');
  try {
    await deps.store.updateRoom(roomId, (room) => ({ ...room, bg: { at: deps.now(), horizon } }));
  } catch (e) {
    // 絵を置く間に、ひろばが消えた
    if (!(e instanceof CloudError && e.code === 'refused')) throw e;
    await deps.files.removeAll(roomStagePath(roomId));
    return false;
  }
  return true;
}

// 作った人が、背景を選ぶ（itemId = 手持ちの「はいけい」。null = なし）
export async function roomBackground(deps: CoreDeps, uid: string, itemId: string | null): Promise<WireRoomBackground> {
  const room = await myRoom(deps, uid);
  if (!room) return { status: 'gone' };
  if (itemId === null) {
    await deps.store.updateRoom(room.id, (r) => {
      const rest = { ...r };
      delete rest.bg;
      return rest;
    });
    await deps.files.removeAll(roomStagePath(room.id));
    return { status: 'ok' };
  }
  const item = await deps.store.getItem(uid, itemId);
  if (!item || item.item.category !== BACKGROUND_CATEGORY) return { status: 'refused' };
  const data = await deps.files.get(item.paths[item.item.image.file] ?? '');
  if (!data) return { status: 'refused' };
  return { status: (await setRoomBackground(deps, room.id, data, item.item.plaza ? PLAZA_BG_HORIZON : GAME_BG_HORIZON)) ? 'ok' : 'gone' };
}

// みんなのひろばの背景（作者が置く。data = null で外す）
export async function setPlazaStagePicture(deps: CoreDeps, data: Buffer | null, horizon: number): Promise<void> {
  if (!data) {
    await deps.store.setPlazaStage(null);
    await deps.files.removeAll(PUBLIC_STAGE_PATH);
    return;
  }
  await deps.files.put(PUBLIC_STAGE_PATH, await stagePicture(data), 'image/webp');
  await deps.store.setPlazaStage({ at: deps.now(), horizon });
}

// 背景の絵（あいことばを知っている人だけ）
export async function plazaStage(deps: CoreDeps, uid: string, typed?: string): Promise<WirePlazaStage> {
  let path = PUBLIC_STAGE_PATH;
  if (typed !== undefined) {
    const room = await findRoom(deps, uid, typed);
    if (typeof room === 'string' || !room.bg) return {};
    path = roomStagePath(room.id);
  } else if (!(await deps.store.getPlazaStage())) return {};
  const data = await deps.files.get(path);
  return data ? { picture: `data:image/webp;base64,${data.toString('base64')}` } : {};
}

// 利用者の「ドールを出している ひろば」の印を外す
const unmarkRoom = (deps: CoreDeps, uid: string, room: string) => deps.store.changeUserPlazaRooms(uid, (now) => now.filter((id) => id !== room));
// 印を足す（PLAZA_ROOMS_MAX 個まで）。足せた（もう入っていた）ら true。
// 上限のときは、もう無い ひろば の印を外してから、もう一度だけ ためす（消えた ひろば の分で、ずっと出せなくならないように）
async function markRoom(deps: CoreDeps, uid: string, room: string): Promise<boolean> {
  const join = (now: string[]) => (now.includes(room) || now.length >= PLAZA_ROOMS_MAX ? now : [...now, room]);
  const first = await deps.store.changeUserPlazaRooms(uid, join);
  if (first.includes(room)) return true;
  const alive = await Promise.all(first.map((id) => deps.store.getRoom(id)));
  const dead = first.filter((_, i) => !alive[i]);
  if (dead.length === 0) return false;
  return (await deps.store.changeUserPlazaRooms(uid, (now) => join(now.filter((id) => !dead.includes(id))))).includes(room);
}

export async function plazaPost(deps: CoreDeps, uid: string, caller: Caller, input: { dollId: string; picture: string; big?: string; room?: string }): Promise<WirePlazaPost> {
  if (caller.anonymous) return { status: 'guest' };
  await signIn(deps, uid);
  const user = await deps.store.getUser(uid);
  if (user?.plazaBlocked) return { status: 'refused' };
  const picture = await readPicture(input.picture);
  if (!picture) return { status: 'refused' };
  if (await overLimit(deps, 'plaza', uid, PLAZA_POST_PER_DAY)) return { status: 'limit' };
  let room: string | undefined;
  let roomDoc: RoomDoc | null = null;
  if (input.room !== undefined) {
    const code = roomCode(input.room);
    roomDoc = code ? await deps.store.getRoom(code) : null;
    if (!code || !roomDoc) return { status: 'gone' };
    // 作った子が、ひろばから出した利用者（v0.96.0）
    if (roomDoc.out?.includes(uid)) return { status: 'refused' };
    // 印を、絵と記録より先に付ける（途中で止まっても、印の無いドールが残らない。作者が消すときに、たどれる）
    if (!(await markRoom(deps, uid, code))) return { status: 'limit' };
    room = code;
  }
  await deps.files.put(plazaPath(uid, room), picture.data, `image/${picture.type}`);
  // 大きい絵（あれば）。受け取れない絵は、大きい絵だけ捨てる。無いときは、前の大きい絵を消す
  const big = input.big === undefined ? null : await readPicture(input.big, BIG_LIMIT);
  if (big) await deps.files.put(plazaBigPath(uid, room), big.data, `image/${big.type}`);
  else await deps.files.removeAll(plazaBigPath(uid, room));
  // くじの数は、0 以上 1 未満
  const now = deps.now();
  const base: PlazaDoc = { uid, dollId: input.dollId, type: picture.type, createdAt: now, rand: random(deps) };
  // key（ハートの あて先）は、いつも書く。フレンドひろば では、pid（その人の印）も（v0.96.0）
  const doc: PlazaDoc = { ...base, key: heartKey(base), ...(roomDoc ? { pid: pidOf(roomDoc, uid) } : {}) };
  await deps.store.putPlaza(big ? { ...doc, big: big.type } : doc, room);
  if (roomDoc) await talkJoin(deps, roomDoc, uid);
  if (room !== undefined) {
    const id = room;
    try {
      await deps.store.updateRoom(id, (r) => ({ ...r, lastAt: now }));
    } catch (e) {
      // 出す間に、ひろばが消えた
      if (!(e instanceof CloudError && e.code === 'refused')) throw e;
      await plazaLeave(deps, uid, id);
      return { status: 'gone' };
    }
  }
  return { status: 'ok' };
}

// 記録 → 絵 の順に消す（途中で止まっても、絵の無い記録は残らない側へ）
export async function plazaLeave(deps: CoreDeps, uid: string, typed?: string): Promise<void> {
  const room = typed === undefined ? undefined : roomCode(typed);
  if (room === null) return;
  await deps.store.deletePlaza(uid, room);
  // 絵より先に「いない」にする（途中で止まっても、いない ひろば の知らせが来ないように。v0.101.0）
  if (room !== undefined) await talkLeave(deps, room, uid);
  await deps.files.removeAll(plazaPrefix(uid, room));
  if (room !== undefined) await unmarkRoom(deps, uid, room);
}

// ハートの あて先（v0.94.0）: その投稿だけの印。uid には戻せない。出し直すと変わる
export function heartKey(doc: Pick<PlazaDoc, 'uid' | 'createdAt' | 'rand'>): string {
  return createHash('sha256').update(`${doc.uid}:${doc.createdAt}:${doc.rand}`).digest('base64url').slice(0, 16);
}
async function dollOf(deps: CoreDeps, doc: PlazaDoc, room?: RoomDoc): Promise<WirePlazaDoll | null> {
  const data = await deps.files.get(plazaPath(doc.uid, room?.id));
  if (!data) return null;
  return { picture: `data:image/${doc.type};base64,${data.toString('base64')}`, key: heartKey(doc), ...(doc.big ? { big: true as const } : {}), ...(room ? { pid: pidOf(room, doc.uid) } : {}), ...(doc.hearts ? { hearts: doc.hearts } : {}) };
}

// 大きい絵（v0.95.0）: ドールを押したときに、1 枚だけ取る。key = plazaView の key（ひろばを見た人だけが知っている）。無ければ、空
export async function plazaBig(deps: CoreDeps, input: { key: string; room?: string }): Promise<WirePlazaStage> {
  let room: string | undefined;
  if (input.room !== undefined) {
    const code = roomCode(input.room);
    if (!code) return {};
    room = code;
  }
  const doc = await deps.store.findPlazaByKey(input.key, room);
  if (!doc?.big) return {};
  const data = await deps.files.get(plazaBigPath(doc.uid, room));
  return data ? { picture: `data:image/${doc.big};base64,${data.toString('base64')}` } : {};
}

// ── ハート（v0.94.0）: 押すと、自分のドールからハートが出る。同じ ひろば を見ている人は、数秒おきに聞いて、同じドールから出す ──
export const HEART_GAP_MS = 700; // 1 人が、これより短い間に出したハートは、書かない
export const HEART_WINDOW_MS = 15_000; // これより古いハートは、返さない
export const HEART_FIRST_MS = 4_000; // はじめて聞いたときに、さかのぼる長さ
export const HEART_MAX = 40; // 1 回に返す数
// heart = 自分のドールから出す（ドールを出していなければ、何もしない）。since = 前に聞いたときの時刻（これより新しいハートを返す）
// v0.96.0: heartTo = そのドール（key）に贈る。chatSince = フレンドひろば の言葉も聞く（これより新しい言葉。付けなければ、ひろば の記録は読まない）
// v0.101.0: bye = その ひろば を見るのをやめた（ほかは何もしない）
export async function plazaPulse(deps: CoreDeps, uid: string, input: { room?: string; heart?: boolean; heartTo?: string; since?: number; chatSince?: number; bye?: boolean }): Promise<WirePlazaPulse> {
  const now = deps.now();
  let room: string | undefined;
  if (input.room !== undefined) {
    const code = roomCode(input.room);
    if (!code) return { now, hearts: [] };
    room = code;
  }
  if (input.bye) {
    if (room !== undefined) await byeRoom(deps, room, uid);
    return { now, hearts: [] };
  }
  if (input.heart) await deps.store.heartPlaza(uid, now, HEART_GAP_MS, room);
  if (input.heartTo !== undefined) await giveHeart(deps, uid, input.heartTo, room);
  const asked = typeof input.since === 'number' && Number.isFinite(input.since) ? input.since : now - HEART_FIRST_MS;
  const docs = await deps.store.listPlazaHearts(Math.max(asked, now - HEART_WINDOW_MS), HEART_MAX, room);
  const hearts = docs.map((doc) => ({ key: heartKey(doc), at: doc.heartAt ?? 0, ...(doc.hearts ? { n: doc.hearts } : {}) }));
  // 見ている間に、自分のドールへ来たハートも、見たことにする（来たドールは、ここに入る。来ていなければ書かない）
  const mine = docs.find((doc) => doc.uid === uid);
  if (mine && mine.heartsSeen !== (mine.hearts ?? 0)) await markHeartsSeen(deps, uid, room);
  if (room === undefined || typeof input.chatSince !== 'number' || !Number.isFinite(input.chatSince)) return { now, hearts };
  const roomDoc = await deps.store.getRoom(room);
  return { now, hearts, ...(roomDoc ? await talkPulse(deps, uid, roomDoc, input.chatSince) : {}) };
}

// 自分の絵（あれば先頭）＋ ほかの子を、くじで PLAZA_OTHERS_MAX 体まで。typed = フレンドひろば の あいことば
export async function plazaView(deps: CoreDeps, uid: string, typed?: string): Promise<WirePlazaView> {
  let room: RoomDoc | undefined;
  if (typed !== undefined) {
    const found = await findRoom(deps, uid, typed);
    if (typeof found === 'string') return { status: found, dolls: [] };
    room = found;
  }
  const id = room?.id;
  const from = (deps.random ?? Math.random)();
  // 自分が混ざる分、1 つ多く読む。足りなければ、頭から足す
  const want = PLAZA_OTHERS_MAX + 1;
  const picked = await deps.store.pickPlaza(from, want, id);
  if (picked.length < want) picked.push(...(await deps.store.pickPlaza(0, want, id)));
  // フレンドひろば は、ここで古い分を外して消す（みんなのひろば は、毎時の掃除が消す）
  const tooOld = deps.now() - DAYS_MS;
  const fresh = (doc: PlazaDoc) => id === undefined || doc.createdAt >= tooOld;
  const expired = new Map<string, PlazaDoc>();
  const seen = new Set<string>([uid]);
  const others: PlazaDoc[] = [];
  for (const doc of picked) {
    if (!fresh(doc)) expired.set(doc.uid, doc);
    if (seen.has(doc.uid) || others.length >= PLAZA_OTHERS_MAX || !fresh(doc)) continue;
    seen.add(doc.uid);
    others.push(doc);
  }
  let mine = await deps.store.getPlaza(uid, id);
  if (mine && !fresh(mine)) {
    expired.set(uid, mine);
    mine = null;
  }
  for (const doc of expired.values()) await plazaLeave(deps, doc.uid, id).catch(() => undefined);
  // 自分のドールを出している ひろば を開いた = そのドールへのハートを見た
  if (mine && mine.heartsSeen !== (mine.hearts ?? 0)) await markHeartsSeen(deps, uid, id);
  const mineDoll = mine ? await dollOf(deps, mine, room) : null;
  const dolls = (await Promise.all(others.map((doc) => dollOf(deps, doc, room)))).filter((d): d is WirePlazaDoll => d !== null);
  const stage = room ? room.bg : await deps.store.getPlazaStage();
  // 作った人 = その ひろば が、自分の ひろば（とじる・はいけい が効く物）のとき
  const owner = room !== undefined && room.uid === uid && (await deps.store.getUser(uid))?.room === room.id;
  // 言葉（v0.96.0。フレンドひろば だけ）: talk = 読める・送れる人（自分のドールがある）。古い記録の mailbox は、ここで作る
  const member = room !== undefined && mine !== null ? await memberOf(deps, room, uid) : null;
  const talk = member !== null;
  // 開いた = いままでのコメントを見た（アプリは、このあと さいきんの言葉を全部読む）
  if (member) await lookRoom(deps, member, Infinity);
  // box = ドールを下げた子・出された子に、前の おてがみ がある（読む・しらせる ために、✉ を出す）
  const left = room !== undefined && !talk && uid !== '' ? await deps.store.getMailbox(room.id, uid) : null;
  const box = left !== null;
  // ドールが無いのに「いる」のまま（下げる・出す 途中で止まった）なら、ここで直す（知らせが来つづけ、● も消せなくなるため。v0.101.0）。
  // 読んでいる間に べつの端末でドールを出したかもしれないので、もう一度 確かめてから
  if (room !== undefined && left?.in && (room.out?.includes(uid) || !(await deps.store.getPlaza(uid, room.id)))) await talkLeave(deps, room.id, uid).catch(() => undefined);
  const words = room ? { ...(talk ? { talk: true as const } : {}), ...(box ? { box: true as const } : {}), ...(room.chatOff ? { chatOff: true as const } : {}), ...(room.out?.includes(uid) ? { out: true as const } : {}) } : {};
  return { dolls: mineDoll ? [{ ...mineDoll, mine: true }, ...dolls] : dolls, ...(owner ? { owner: true as const } : {}), ...(stage ? { stage: { at: stage.at, horizon: stage.horizon } } : {}), now: deps.now(), ...words };
}

// 古い投稿を消す（毎時の sweep から）。返り値は、消した数
const SWEEP_PLAZA_MAX = 100;
export async function plazaSweep(deps: CoreDeps): Promise<number> {
  const old = await deps.store.listPlazaBefore(deps.now() - DAYS_MS, SWEEP_PLAZA_MAX);
  for (const doc of old) await plazaLeave(deps, doc.uid);
  return old.length;
}

// だれも出さないまま PLAZA_DAYS 日たった フレンドひろば を消す（毎時の sweep から）。返り値は、消した数
const SWEEP_ROOM_MAX = 50;
export async function roomSweep(deps: CoreDeps): Promise<number> {
  const idle = await deps.store.listRoomsIdleBefore(deps.now() - DAYS_MS, SWEEP_ROOM_MAX);
  for (const room of idle) await removeRoom(deps, room);
  return idle.length;
}

// 作者が消す: その利用者を、ひろばに出せなくしてから、投稿（みんなのひろば・入っている フレンドひろば）と、作った ひろば を消す
export async function plazaRemove(deps: CoreDeps, uid: string): Promise<void> {
  await deps.store.setPlazaBlocked(uid, true);
  await plazaLeave(deps, uid);
  const user = await deps.store.getUser(uid);
  for (const room of user?.plazaRooms ?? []) await plazaLeave(deps, uid, room);
  await roomClose(deps, uid);
  await forgetTalker(deps, uid);
}



const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// data URL を、形式と中身に分ける。受け取れない絵は null。
// 絵として開けること・形式が合うこと・縦横が上限の中であること・動く絵でないこと、も確かめる
// （小さなファイルでも、開くと巨大な絵だと、見た人の端末が止まるため）
const SMALL_LIMIT = { bytes: PLAZA_SPRITE_BYTES, width: PLAZA_SPRITE_WIDTH, height: PLAZA_SPRITE_HEIGHT };
const BIG_LIMIT = { bytes: PLAZA_BIG_BYTES, width: PLAZA_BIG_WIDTH, height: PLAZA_BIG_HEIGHT };
async function readPicture(picture: string, limit = SMALL_LIMIT): Promise<{ type: PlazaDoc['type']; data: Buffer } | null> {
  const match = /^data:image\/(webp|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(picture);
  if (!match) return null;
  const type = match[1] as PlazaDoc['type'];
  const data = Buffer.from(match[2], 'base64');
  if (data.length === 0 || data.length > limit.bytes) return null;
  const ok = type === 'png' ? data.subarray(0, 8).equals(PNG_HEAD) : data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) return null;
  try {
    const meta = await sharp(data).metadata();
    if (meta.format !== type || (meta.pages ?? 1) > 1) return null;
    if (!meta.width || !meta.height || meta.width > limit.width || meta.height > limit.height) return null;
  } catch {
    return null;
  }
  return { type, data };
}

// PC のスタジオの一覧（新しい順）。絵の無い記録は、出さない
// 1 回に返すのは ADMIN_PLAZA_PAGE 件（絵が入るので、返事が大きくなりすぎないように）。before = この時刻より古い投稿から。more = まだ古い投稿がある
export const ADMIN_PLAZA_PAGE = 30;
export async function plazaList(deps: CoreDeps, before?: number): Promise<{ posts: { uid: string; dollId: string; createdAt: number; picture: string }[]; more: boolean }> {
  const docs = await deps.store.listPlaza(ADMIN_PLAZA_PAGE + 1, before);
  const page = docs.slice(0, ADMIN_PLAZA_PAGE);
  const rows = await Promise.all(page.map(async (doc) => ({ doc, doll: await dollOf(deps, doc) })));
  return { posts: rows.flatMap(({ doc, doll }) => (doll ? [{ uid: doc.uid, dollId: doc.dollId, createdAt: doc.createdAt, picture: doll.picture }] : [])), more: docs.length > ADMIN_PLAZA_PAGE };
}

// ── 作者（PC のスタジオ）の、フレンドひろば と、みんなのひろばの背景（v0.92.0）──
export const ADMIN_ROOM_PAGE = 20;
export const ADMIN_ROOM_DOLLS = 30;
// フレンドひろば の一覧（新しい順）。before = この時刻より古い ひろば から
export async function roomList(deps: CoreDeps, before?: number): Promise<{ rooms: RoomDoc[]; more: boolean }> {
  const docs = await deps.store.listRooms(ADMIN_ROOM_PAGE + 1, before);
  return { rooms: docs.slice(0, ADMIN_ROOM_PAGE), more: docs.length > ADMIN_ROOM_PAGE };
}
// ひろばの中（背景の絵と、新しい順のドール）。無ければ null
// chat = さいきんの チャット（v0.96.0。古い順）
export const ADMIN_ROOM_CHAT = 100;
export async function roomLook(deps: CoreDeps, typed: string): Promise<{ background?: string; dolls: { uid: string; createdAt: number; picture: string }[]; chat: { uid: string; text: string; at: number }[] } | null> {
  const code = roomCode(typed);
  const room = code ? await deps.store.getRoom(code) : null;
  if (!room) return null;
  const stage = room.bg ? await deps.files.get(roomStagePath(room.id)) : null;
  const docs = await deps.store.listPlaza(ADMIN_ROOM_DOLLS, undefined, room.id);
  const rows = await Promise.all(docs.map(async (doc) => ({ doc, doll: await dollOf(deps, doc, room) })));
  const chat = (await deps.store.listChat(room.id, 0, ADMIN_ROOM_CHAT)).map((line) => ({ uid: line.uid, text: line.text, at: line.at }));
  return { ...(stage ? { background: `data:image/webp;base64,${stage.toString('base64')}` } : {}), dolls: rows.flatMap(({ doc, doll }) => (doll ? [{ uid: doc.uid, createdAt: doc.createdAt, picture: doll.picture }] : [])), chat };
}
// 作者が ひろば を消す: 作った人を止めて（作り直せないように）、その人の投稿と ひろば を消す。無ければ false
export async function roomRemove(deps: CoreDeps, typed: string): Promise<boolean> {
  const code = roomCode(typed);
  const room = code ? await deps.store.getRoom(code) : null;
  if (!room) return false;
  await plazaRemove(deps, room.uid).catch(() => undefined);
  // 作った人の記録が無い・印がずれている ときも、ひろばは消す
  if (await deps.store.getRoom(room.id)) await removeRoom(deps, room);
  return true;
}
// みんなのひろばの背景（いまの印と絵）
export async function publicStage(deps: CoreDeps): Promise<{ stage?: { at: number; horizon: number }; picture?: string }> {
  const stage = await deps.store.getPlazaStage();
  if (!stage) return {};
  const data = await deps.files.get(PUBLIC_STAGE_PATH);
  return { stage, ...(data ? { picture: `data:image/webp;base64,${data.toString('base64')}` } : {}) };
}
