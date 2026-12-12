/**
 * ひろば（v0.89.0）: 着せ替えたドールの絵を 1 人 1 体だけ出して、みんなで眺める。
 *
 * - 絵は、端末が作る（背景なし・高さ PLAZA_SPRITE_HEIGHT まで）。サーバーは、形式と大きさだけ確かめる
 * - ほかの人へ返すのは、絵だけ（uid・名前・利用者コードは返さない）
 * - 出せるのは、匿名でない利用者だけ。見るのは、だれでも
 */
import sharp from 'sharp';
import { PLAZA_OTHERS_MAX, PLAZA_SPRITE_BYTES, PLAZA_SPRITE_HEIGHT, PLAZA_SPRITE_WIDTH } from '../../src/cloud/wire.ts';
import type { WirePlazaDoll, WirePlazaPost, WirePlazaView } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { CloudError } from './store.ts';
import type { PlazaDoc } from './store.ts';
import { dayOf, signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

export const PLAZA_DAYS = 30; // この日数たった投稿は、掃除で消える
export const PLAZA_POST_PER_DAY = 20; // 1 人が 1 日に出せる回数
export const plazaPrefix = (uid: string) => `plaza/${uid}/`;
export const plazaPath = (uid: string) => `${plazaPrefix(uid)}front`;

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// data URL を、形式と中身に分ける。受け取れない絵は null。
// 絵として開けること・形式が合うこと・縦横が上限の中であること・動く絵でないこと、も確かめる
// （小さなファイルでも、開くと巨大な絵だと、見た人の端末が止まるため）
async function readPicture(picture: string): Promise<{ type: PlazaDoc['type']; data: Buffer } | null> {
  const match = /^data:image\/(webp|png);base64,([A-Za-z0-9+/]+={0,2})$/.exec(picture);
  if (!match) return null;
  const type = match[1] as PlazaDoc['type'];
  const data = Buffer.from(match[2], 'base64');
  if (data.length === 0 || data.length > PLAZA_SPRITE_BYTES) return null;
  const ok = type === 'png' ? data.subarray(0, 8).equals(PNG_HEAD) : data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) return null;
  try {
    const meta = await sharp(data).metadata();
    if (meta.format !== type || (meta.pages ?? 1) > 1) return null;
    if (!meta.width || !meta.height || meta.width > PLAZA_SPRITE_WIDTH || meta.height > PLAZA_SPRITE_HEIGHT) return null;
  } catch {
    return null;
  }
  return { type, data };
}

export async function plazaPost(deps: CoreDeps, uid: string, caller: Caller, input: { dollId: string; picture: string }): Promise<WirePlazaPost> {
  if (caller.anonymous) return { status: 'guest' };
  await signIn(deps, uid);
  if ((await deps.store.getUser(uid))?.plazaBlocked) return { status: 'refused' };
  const picture = await readPicture(input.picture);
  if (!picture) return { status: 'refused' };
  try {
    await deps.store.countUse('plaza', uid, dayOf(deps.now()), PLAZA_POST_PER_DAY);
  } catch (e) {
    if (e instanceof CloudError && e.code === 'limit') return { status: 'limit' };
    throw e;
  }
  await deps.files.put(plazaPath(uid), picture.data, `image/${picture.type}`);
  // くじの数は、0 以上 1 未満
  const rand = Math.min(Math.max((deps.random ?? Math.random)(), 0), 0.999999);
  await deps.store.putPlaza({ uid, dollId: input.dollId, type: picture.type, createdAt: deps.now(), rand });
  return { status: 'ok' };
}

// 記録 → 絵 の順に消す（途中で止まっても、絵の無い記録は残らない側へ）
export async function plazaLeave(deps: CoreDeps, uid: string): Promise<void> {
  await deps.store.deletePlaza(uid);
  await deps.files.removeAll(plazaPrefix(uid));
}

async function dollOf(deps: CoreDeps, doc: PlazaDoc): Promise<WirePlazaDoll | null> {
  const data = await deps.files.get(plazaPath(doc.uid));
  return data ? { picture: `data:image/${doc.type};base64,${data.toString('base64')}` } : null;
}

// 自分の絵（あれば先頭）＋ ほかの子を、くじで PLAZA_OTHERS_MAX 体まで
export async function plazaView(deps: CoreDeps, uid: string): Promise<WirePlazaView> {
  const from = (deps.random ?? Math.random)();
  // 自分が混ざる分、1 つ多く読む。足りなければ、頭から足す
  const want = PLAZA_OTHERS_MAX + 1;
  const picked = await deps.store.pickPlaza(from, want);
  if (picked.length < want) picked.push(...(await deps.store.pickPlaza(0, want)));
  const seen = new Set<string>([uid]);
  const others: PlazaDoc[] = [];
  for (const doc of picked) {
    if (seen.has(doc.uid) || others.length >= PLAZA_OTHERS_MAX) continue;
    seen.add(doc.uid);
    others.push(doc);
  }
  const mine = await deps.store.getPlaza(uid);
  const mineDoll = mine ? await dollOf(deps, mine) : null;
  const dolls = (await Promise.all(others.map((doc) => dollOf(deps, doc)))).filter((d): d is WirePlazaDoll => d !== null);
  return { dolls: mineDoll ? [{ ...mineDoll, mine: true }, ...dolls] : dolls };
}

// 古い投稿を消す（毎時の sweep から）。返り値は、消した数
const SWEEP_PLAZA_MAX = 100;
export async function plazaSweep(deps: CoreDeps): Promise<number> {
  const old = await deps.store.listPlazaBefore(deps.now() - PLAZA_DAYS * 24 * 60 * 60 * 1000, SWEEP_PLAZA_MAX);
  for (const doc of old) await plazaLeave(deps, doc.uid);
  return old.length;
}

// 作者が消す: その利用者を、ひろばに出せなくしてから、投稿を消す（消しただけだと、すぐ出し直せるため）
export async function plazaRemove(deps: CoreDeps, uid: string): Promise<void> {
  await deps.store.setPlazaBlocked(uid, true);
  await plazaLeave(deps, uid);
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
