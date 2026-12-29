// 新着の知らせ（v0.97.0）: 「まだ見ていない」を数える・知らせの宛先（端末ごとの通知の宛先）
import { nicksOf } from './nick.ts';
import type { WireNotices, WirePushTest } from '../../src/cloud/wire.ts';
import type { JobDoc, UserDoc } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

const ROOMS_MAX = 10;

/**
 * 結果をまだ見ていない（ack で片づく）仕事か。openJobs（アプリが ack できる仕事を返す）と同じ決まり。
 * 前の版の仕事（v なし）は seen を見ないので、入らない（入れると、アプリが ack できず、印がずっと残る）
 */
export function unseenJob(job: Pick<JobDoc, 'v' | 'seen'>): boolean {
  return job.v === 2 && !job.seen;
}

/** まだ見ていない、できた仕事（知らせの arrivals）。さがしもの（hunt）は数えない */
export function unseenArrival(job: JobDoc): boolean {
  return job.done && unseenJob(job) && !job.hunt;
}

/** まだ見ていない もの。おてがみ・コメント・ドールや背景の変わったこと・ハート・コラボ・服や写真ができた（さがしもの = hunt は、数えない） */
export async function noticesOf(deps: CoreDeps, uid: string): Promise<WireNotices> {
  return (await noticesWithUser(deps, uid)).notices;
}

// noticesOf と、そのとき読んだ利用者（noticesCall が、印を外すかを見る。読み直さない）
async function noticesWithUser(deps: CoreDeps, uid: string): Promise<{ notices: WireNotices; user: UserDoc | null; owners: Map<string, string> }> {
  const { store } = deps;
  const user = await store.getUser(uid);
  const boxes = await store.listMailboxesOf(uid, 50);
  const plazaRooms = user?.plazaRooms ?? [];
  const mail = boxes.some((box) => Object.values(box.unread ?? {}).reduce((sum, n) => sum + n, 0) > 0);
  const plazas = await Promise.all(plazaRooms.map((room) => store.getPlaza(uid, room)));
  const hearts = plazas.some((plaza) => plaza !== null && (plaza.hearts ?? 0) > (plaza.heartsSeen ?? plaza.hearts ?? 0));
  const collabDoc = user?.collab ? await store.getCollab(user.collab) : null;
  // その仕事の結果を、もう見ていれば（ack）、コラボも見た（古い記録・この版より前に見た分が、ずっと残らないように）
  const joined = collabDoc?.status === 'joined' && !collabDoc.joinedSeen ? collabDoc.joined : undefined;
  const collabJob = joined ? await store.getJob(joined.owner, joined.jobId) : null;
  const collab = collabJob !== null && !collabJob.seen;
  const arrivals = (await store.listJobs(uid)).some(unseenArrival);
  // まだ見ていない コメント か、ドール・背景の変わったこと のある ひろば（ドールを下げた ひろば の分は、数えない）
  const news = boxes.filter((box) => box.in && (box.chatNew !== undefined || box.showNew !== undefined)).map((box) => box.room);
  // ひろば は、あるかを一度に確かめ、ある分の先頭 ROOMS_MAX 個（順は、コメントの来た ひろば → おてがみ の箱 → plazaRooms）
  const candidates = [...new Set([...news, ...boxes.map((box) => box.room), ...plazaRooms])];
  const found = await Promise.all(candidates.map((id) => store.getRoom(id)));
  const alive = candidates.filter((_, i) => found[i] !== null);
  return { notices: { mail, hearts, collab, arrivals, rooms: alive.slice(0, ROOMS_MAX), chats: alive.filter((room) => news.includes(room)) }, user, owners: new Map(found.flatMap((room) => (room ? [[room.id, room.uid] as const] : []))) };
}

const anyOf = (n: WireNotices) => n.mail || n.hearts || n.collab || n.arrivals || n.chats.length > 0;

/**
 * 知らせを送る（おてがみ・コメント・ハート・コラボ・仕事の終わり から）: 送った印が無く、まだ見ていない が 1 つ以上あるときだけ。
 * もう届かない宛先は消し、送ったら印を立てる。失敗は全部飲み込む（もとの op を止めない）
 */
export async function pushIfQuiet(deps: CoreDeps, uid: string): Promise<void> {
  const { push, store } = deps;
  if (!push) return;
  try {
    const targets = await store.listPushTargets(uid);
    if (targets.length === 0) return;
    if ((await store.getUser(uid))?.pushed) return;
    if (!anyOf(await noticesOf(deps, uid))) return;
    const { sent, gone } = await push(uid, targets);
    for (const deviceId of gone) await store.deletePushTarget(uid, deviceId);
    // 1 つも届けられなかったら、印を立てない（立てると、全部見るまで、次の知らせも出なくなる。v0.103.2）
    if (sent > 0) await store.setUserPushed(uid, true);
  } catch (error) {
    console.warn('push-failed', error);
  }
}

/** そのドールを出している ひろば を見た: heartsSeen を hearts に（失敗は飲み込む） */
export async function markHeartsSeen(deps: CoreDeps, uid: string, room?: string): Promise<void> {
  await deps.store.seeHearts(uid, room).catch(() => undefined);
}

/**
 * op 'notices'。全部 false なら「送った」印を外す（次の知らせが、また送れる）。
 * 印が立っているときだけ書く（つなぐ・戻る たびに呼ばれるので、変わらないのに 利用者の記録を書かない）
 */
export async function noticesCall(deps: CoreDeps, uid: string): Promise<WireNotices> {
  const { notices, user, owners } = await noticesWithUser(deps, uid);
  if (!anyOf(notices) && user?.pushed) await deps.store.setUserPushed(uid, false);
  // 一覧に「○○の ひろば」と出すための なまえ（返すのは、この人がもう知っている ひろば の分だけ。v0.103.1）
  const rooms = [...new Set([...notices.rooms, ...notices.chats])];
  const names = await nicksOf(deps, rooms.map((room) => owners.get(room)!));
  const hosts = Object.fromEntries(rooms.flatMap((room) => (names.has(owners.get(room)!) ? [[room, names.get(owners.get(room)!)!]] : [])));
  return { ...notices, ...(Object.keys(hosts).length > 0 ? { hosts } : {}) };
}

export async function pushOn(deps: CoreDeps, uid: string, input: { deviceId: string; token: string }): Promise<void> {
  const before = (await deps.store.listPushTargets(uid)).find((t) => t.deviceId === input.deviceId);
  // 新しい宛先（オンにし直した・入れ替わった）には、まだ何も届いていない: 「送った」印を外して、次の知らせから出るように（v0.103.2）
  if (before?.token !== input.token && (await deps.store.getUser(uid))?.pushed) await deps.store.setUserPushed(uid, false);
  await deps.store.putPushTarget(uid, { deviceId: input.deviceId, token: input.token, createdAt: deps.now() });
}

/** ためしに、この端末へ 1 件送る（v0.103.2。印 pushed は見ない・立てない）。none = 宛先が無い（もう届かない宛先は消す）、failed = 送れなかった（error = わけ） */
export async function pushTest(deps: CoreDeps, uid: string, deviceId: string): Promise<WirePushTest> {
  const target = (await deps.store.listPushTargets(uid)).find((t) => t.deviceId === deviceId);
  if (!target) return { status: 'none' };
  if (!deps.push) return { status: 'failed', error: 'no-push' };
  const { sent, gone, error } = await deps.push(uid, [target]);
  if (sent > 0) return { status: 'sent' };
  if (gone.length > 0) {
    await deps.store.deletePushTarget(uid, deviceId);
    return { status: 'none' };
  }
  return { status: 'failed', error: error ?? 'unknown' };
}

export async function pushOff(deps: CoreDeps, uid: string, deviceId: string): Promise<void> {
  await deps.store.deletePushTarget(uid, deviceId);
}

export async function pushState(deps: CoreDeps, uid: string, deviceId: string): Promise<{ on: boolean }> {
  return { on: (await deps.store.listPushTargets(uid)).some((target) => target.deviceId === deviceId) };
}
