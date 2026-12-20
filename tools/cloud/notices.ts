// 新着の知らせ（v0.97.0）: 「まだ見ていない」を数える・知らせの宛先（端末ごとの通知の宛先）
import type { WireNotices } from '../../src/cloud/wire.ts';
import type { CoreDeps } from './studioCore.ts';

const ROOMS_MAX = 10;

/** まだ見ていない もの。おてがみ・ハート・コラボ・服や写真ができた（さがしもの = hunt は、数えない） */
export async function noticesOf(deps: CoreDeps, uid: string): Promise<WireNotices> {
  const { store } = deps;
  const user = await store.getUser(uid);
  const boxes = await store.listMailboxesOf(uid, 50);
  const plazaRooms = user?.plazaRooms ?? [];
  const mail = boxes.some((box) => Object.values(box.unread ?? {}).reduce((sum, n) => sum + n, 0) > 0);
  const plazas = [await store.getPlaza(uid), ...(await Promise.all(plazaRooms.map((room) => store.getPlaza(uid, room))))];
  const hearts = plazas.some((plaza) => plaza !== null && (plaza.hearts ?? 0) > (plaza.heartsSeen ?? plaza.hearts ?? 0));
  const collabDoc = user?.collab ? await store.getCollab(user.collab) : null;
  // その仕事の結果を、もう見ていれば（ack）、コラボも見た（古い記録・この版より前に見た分が、ずっと残らないように）
  const joined = collabDoc?.status === 'joined' && !collabDoc.joinedSeen ? collabDoc.joined : undefined;
  const collabJob = joined ? await store.getJob(joined.owner, joined.jobId) : null;
  const collab = collabJob !== null && !collabJob.seen;
  const arrivals = (await store.listJobs(uid)).some((job) => job.done && !job.seen && !job.hunt);
  // ひろば は、あるかを一度に確かめ、ある分の先頭 ROOMS_MAX 個（順は、おてがみ の箱 → plazaRooms）
  const candidates = [...new Set([...boxes.map((box) => box.room), ...plazaRooms])];
  const found = await Promise.all(candidates.map((id) => store.getRoom(id)));
  const rooms = candidates.filter((_, i) => found[i] !== null).slice(0, ROOMS_MAX);
  return { mail, hearts, collab, arrivals, rooms };
}

const anyOf = (n: WireNotices) => n.mail || n.hearts || n.collab || n.arrivals;

/**
 * 知らせを送る（おてがみ・ハート・コラボ・仕事の終わり から）: 送った印が無く、まだ見ていない が 1 つ以上あるときだけ。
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
    const gone = await push(uid, targets);
    for (const deviceId of gone) await store.deletePushTarget(uid, deviceId);
    await store.setUserPushed(uid, true);
  } catch (error) {
    console.warn('push-failed', error);
  }
}

/** そのドールを出している ひろば を見た: heartsSeen を hearts に（失敗は飲み込む） */
export async function markHeartsSeen(deps: CoreDeps, uid: string, room?: string): Promise<void> {
  await deps.store.seeHearts(uid, room).catch(() => undefined);
}

/** op 'notices'。全部 false なら「送った」印を外す（次の知らせが、また送れる） */
export async function noticesCall(deps: CoreDeps, uid: string): Promise<WireNotices> {
  const notices = await noticesOf(deps, uid);
  if (!anyOf(notices)) await deps.store.setUserPushed(uid, false);
  return notices;
}

export async function pushOn(deps: CoreDeps, uid: string, input: { deviceId: string; token: string }): Promise<void> {
  await deps.store.putPushTarget(uid, { deviceId: input.deviceId, token: input.token, createdAt: deps.now() });
}

export async function pushOff(deps: CoreDeps, uid: string, deviceId: string): Promise<void> {
  await deps.store.deletePushTarget(uid, deviceId);
}

export async function pushState(deps: CoreDeps, uid: string, deviceId: string): Promise<{ on: boolean }> {
  return { on: (await deps.store.listPushTargets(uid)).some((target) => target.deviceId === deviceId) };
}
