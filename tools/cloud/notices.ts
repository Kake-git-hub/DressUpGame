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
  const collab = collabDoc !== null && collabDoc.status === 'joined' && !collabDoc.joinedSeen;
  const arrivals = (await store.listJobs(uid)).some((job) => job.done && !job.seen && !job.hunt);
  const rooms: string[] = [];
  for (const id of [...boxes.map((box) => box.room), ...plazaRooms]) {
    if (rooms.length >= ROOMS_MAX) break;
    if (rooms.includes(id)) continue;
    if ((await store.getRoom(id)) !== null) rooms.push(id);
  }
  return { mail, hearts, collab, arrivals, rooms };
}

/** op 'notices'。全部 false なら「送った」印を外す（次の知らせが、また送れる） */
export async function noticesCall(deps: CoreDeps, uid: string): Promise<WireNotices> {
  const notices = await noticesOf(deps, uid);
  if (!notices.mail && !notices.hearts && !notices.collab && !notices.arrivals) await deps.store.setUserPushed(uid, false);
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
