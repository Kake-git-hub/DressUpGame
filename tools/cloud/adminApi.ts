/**
 * PC のスタジオからの呼び出しの受け口（管理者の合い鍵で守る。関数 studioAdmin の中身）
 *
 * 読む操作: 利用者の一覧と、利用者が作った服・背景・写真の一覧と絵（copy は、服 1 点をまるごと）を返す。stats は、ぶんせきの数（analytics.ts）。
 * 書く操作は 3 つだけ: move（利用者の服 1 点を、ほかの利用者へ移す）・give（PC のスタジオの服・背景 1 点を、利用者の持ち物にする）・
 * tickets（利用者に、チケットを配る。v0.78.0。アプリの「チケットを配る」と同じ: 配った分（無料・期限なし）に足す。減らす操作は無い）。
 * 合い鍵の確かめは、関数の側（functions/src/index.ts）。ここは、確かめたあとに呼ばれる。
 */
import { plazaRemove, roomList, roomLook, roomRemove } from './plaza.ts';
import { createHash } from 'node:crypto';
import type { ManifestImage, ManifestItem } from '../../src/content/manifest.ts';
import { shownDolls } from '../../src/content/manifest.ts';
import type { WireStatsAccount } from '../../src/cloud/wire.ts';
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from '../../src/cloud/wire.ts';
import { collectStats } from './analytics.ts';
import { dropReport, reportPicture } from './report.ts';
import { CloudError } from './store.ts';
import type { ItemDoc } from './store.ts';
import { grantTickets, inLiveTrade, itemPrefix, movable } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

export const ADMIN_USERS_MAX = 3000;
export const ADMIN_JOBS_MAX = 5000;
// 合い鍵の短さの下限（短い鍵は、設定してあっても使わない）
export const ADMIN_KEY_MIN = 10;

export interface AdminUser {
  userCode: string;
  account: WireStatsAccount;
  createdAt: number;
  lastAt: number | null; // 最後に頼んだ時刻（頼んだことが無ければ null）
  made: number; // 作った点数（仕事の記録から。消した・交換した分も含む）
  tickets: number; // チケットの残り（v0.78.0）
  movedTo?: string; // ほかの利用者（アカウント）へ移した先の利用者コード
  plazaBlocked?: true; // ひろばに出せない（作者が、投稿を消した）
}
export type AdminItemKind = 'clothes' | 'background' | 'photo';
export interface AdminItem {
  id: string;
  dollId: string;
  name: string;
  kind: AdminItemKind;
  category: string; // カテゴリの ID（背景・写真は、その印）
  createdAt: number;
  set?: string; // セットの名前
  notes: string[];
}

const refused = (message = '呼び出しの形が正しくありません') => new CloudError('refused', message);
const str = (value: unknown, max = 200): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw refused();
  return value;
};
const num = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw refused();
  return value;
};
const kindOfItem = (item: ItemDoc): AdminItemKind => (item.item.category === BACKGROUND_CATEGORY ? 'background' : item.item.category === POSE_CATEGORY ? 'photo' : 'clothes');
const IMAGE_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

export const ADMIN_REPORT_PAGE = 30;
// uid → 利用者コード（同じ人は、1 回だけ読む）
async function codesOf(deps: CoreDeps, uids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(uids)];
  const users = await Promise.all(unique.map((uid) => deps.store.getUser(uid)));
  return new Map(unique.flatMap((uid, i) => (users[i] ? [[uid, users[i].userCode] as [string, string]] : [])));
}
async function uidOfCode(deps: CoreDeps, userCode: unknown): Promise<string> {
  const uid = await deps.store.findUidByCode(str(userCode, 40).trim().toUpperCase().replace(/[\s-]/g, ''));
  if (!uid) throw refused('この利用者コードの利用者は、いません');
  return uid;
}

const code = (value: unknown) => str(value, 40).trim().toUpperCase().replace(/[\s-]/g, '');

// 移す・渡す先の利用者。ほかのアカウントへ移した人には、入れない（次のログインで、そのアカウントへ流れてしまう。はじめから、そのアカウントへ）
async function receiver(deps: CoreDeps, userCode: unknown): Promise<string> {
  const uid = await uidOfCode(deps, userCode);
  const user = await deps.store.getUser(uid);
  if (user?.movedTo) {
    const to = (await deps.store.getUser(user.movedTo))?.userCode;
    throw refused(`この利用者は、ほかのアカウント${to ? `（${to}）` : ''}へ移っています。${to ? `${to} へ` : 'そのアカウントへ'}移してください`);
  }
  return uid;
}

// give で受け取る服の形を確かめて、絵の名前を集める
const GIVE_FILE_MAX = 12;
const GIVE_BYTES_MAX = 8 * 1024 * 1024;
function givenImage(value: unknown): ManifestImage {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const box = (typeof v.box === 'object' && v.box !== null ? v.box : {}) as Record<string, unknown>;
  const num = (x: unknown): number => {
    if (typeof x !== 'number' || !Number.isFinite(x)) throw refused();
    return x;
  };
  return { file: str(v.file, 300), canvasW: num(v.canvasW), canvasH: num(v.canvasH), box: { x: num(box.x), y: num(box.y), w: num(box.w), h: num(box.h) } };
}

export async function handleAdmin(deps: CoreDeps, data: unknown): Promise<unknown> {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  switch (d.op) {
    case 'stats':
      // ぶんせき（アプリの管理者の「ぶんせき」と同じ数。メールアドレスも入る）
      return { stats: await collectStats(deps) };
    case 'users': {
      const [users, jobs] = await Promise.all([deps.store.listAllUsers(ADMIN_USERS_MAX), deps.store.listAllJobs(ADMIN_JOBS_MAX)]);
      const accounts = deps.accounts ? await deps.accounts(users.map((u) => u.uid)).catch(() => new Map<string, WireStatsAccount>()) : new Map<string, WireStatsAccount>();
      const codeOf = new Map(users.map((u) => [u.uid, u.user.userCode]));
      const made = new Map<string, { made: number; lastAt: number }>();
      for (const { uid, job } of jobs) {
        const row = made.get(uid) ?? { made: 0, lastAt: 0 };
        row.made += job.candidates.filter((c) => c.status === 'kept').length;
        row.lastAt = Math.max(row.lastAt, job.createdAt);
        made.set(uid, row);
      }
      const list = users.map(({ uid, user }): AdminUser => {
        const movedTo = user.movedTo ? codeOf.get(user.movedTo) ?? '?' : undefined;
        return {
          userCode: user.userCode,
          account: accounts.get(uid) ?? { kind: 'unknown' },
          createdAt: user.createdAt,
          lastAt: made.get(uid)?.lastAt ?? null,
          made: made.get(uid)?.made ?? 0,
          tickets: user.tickets,
          ...(movedTo ? { movedTo } : {}),
          ...(user.plazaBlocked ? { plazaBlocked: true as const } : {}),
        };
      });
      // 最近使った人から（頼んだことが無い人は、作った日の新しい順で、あと）
      list.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || b.createdAt - a.createdAt);
      return { users: list, truncated: users.length >= ADMIN_USERS_MAX || jobs.length >= ADMIN_JOBS_MAX };
    }
    case 'items': {
      const uid = await uidOfCode(deps, d.userCode);
      const items = (await deps.store.listItems(uid)).map(
        (item): AdminItem => ({
          id: item.id,
          dollId: item.dollId,
          name: item.item.name,
          kind: kindOfItem(item),
          category: item.item.category,
          createdAt: item.createdAt,
          ...(item.set ? { set: item.set.name } : {}),
          notes: item.notes ?? [],
        }),
      );
      // 新しい順
      items.sort((a, b) => b.createdAt - a.createdAt);
      return { items };
    }
    case 'image': {
      // 服 1 点の絵（thumb = サムネイル、full = 絵そのもの）。base64 で返す
      const uid = await uidOfCode(deps, d.userCode);
      const item = await deps.store.getItem(uid, str(d.id, 100));
      if (!item) throw refused('この服は見つかりません');
      const name = d.size === 'full' ? item.item.image.file : item.item.thumb;
      const path = item.paths[name];
      const bytes = path ? await deps.files.get(path) : null;
      if (!bytes) throw new CloudError('unknown', 'この服の絵が見つかりません');
      return { type: IMAGE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/webp', data: bytes.toString('base64') };
    }
    case 'copy': {
      // 服 1 点を、まるごと（一覧の項目と、絵のファイル全部）。PC のスタジオが、配信する素材に写すために使う
      const uid = await uidOfCode(deps, d.userCode);
      const item = await deps.store.getItem(uid, str(d.id, 100));
      if (!item) throw refused('この服は見つかりません');
      const files: Record<string, string> = {};
      for (const [name, path] of Object.entries(item.paths)) {
        const bytes = await deps.files.get(path);
        if (!bytes) throw new CloudError('unknown', 'この服の絵が見つかりません');
        files[name] = bytes.toString('base64');
      }
      return { dollId: item.dollId, kind: kindOfItem(item), item: item.item, hue: item.hue ?? 0, files };
    }
    case 'plazaRemove':
      // 出しているドールと 作った ひろば を消して、その利用者を、ひろばに出せなくする
      await plazaRemove(deps, await uidOfCode(deps, d.userCode));
      return { ok: true };
    case 'plazaUnblock':
      await deps.store.setPlazaBlocked(await uidOfCode(deps, d.userCode), false);
      return { ok: true };
    // ── フレンドひろば（v0.92.0）──
    case 'rooms': {
      // フレンドひろば の一覧（新しい順。1 回に ADMIN_ROOM_PAGE 件）。code = あいことば
      const { rooms, more } = await roomList(deps, d.before === undefined ? undefined : num(d.before));
      const owners = await Promise.all(rooms.map((room) => deps.store.getUser(room.uid)));
      return { rooms: rooms.map((room, i) => ({ code: room.id, userCode: owners[i]?.userCode ?? '?', createdAt: room.createdAt, lastAt: room.lastAt, background: !!room.bg })), more };
    }
    case 'roomLook': {
      const look = await roomLook(deps, str(d.code, 40));
      if (!look) throw refused('この あいことば の ひろば は、ありません');
      const users = await Promise.all(look.dolls.map((doll) => deps.store.getUser(doll.uid)));
      const codes = await codesOf(deps, look.chat.map((line) => line.uid));
      return { ...(look.background ? { background: look.background } : {}), dolls: look.dolls.map(({ createdAt, picture }, i) => ({ userCode: users[i]?.userCode ?? '?', createdAt, picture })), chat: look.chat.map(({ uid, text, at }) => ({ userCode: codes.get(uid) ?? '?', text, at })) };
    }
    // つうほう（v0.96.0）: 新しい順に ADMIN_REPORT_PAGE 件。lines = そのときの言葉の写し。before = 前の回の、最後の通報の時刻
    case 'reports': {
      const docs = await deps.store.listReports(ADMIN_REPORT_PAGE + 1, d.before === undefined ? undefined : num(d.before));
      const page = docs.slice(0, ADMIN_REPORT_PAGE);
      const codes = await codesOf(deps, page.flatMap((r) => [r.by, r.about, ...r.lines.map((l) => l.from)]));
      const code = (uid: string) => codes.get(uid) ?? '?';
      return { reports: page.map((r) => ({ id: r.id, at: r.at, room: r.room, kind: r.kind, byCode: code(r.by), aboutCode: code(r.about), lines: r.lines.map((l) => ({ fromCode: code(l.from), text: l.text, at: l.at })), ...(r.pics ? { pics: r.pics } : {}), ...(r.nick ? { nick: r.nick } : {}), ...(r.name ? { name: r.name } : {}), ...(r.theme ? { theme: r.theme } : {}), ...(r.moved ? { moved: true } : {}), ...(r.own ? { own: true } : {}) })), more: docs.length > ADMIN_REPORT_PAGE };
    }
    case 'reportDone':
      await dropReport(deps, str(d.id, 100));
      return { ok: true };
    case 'reportPic': {
      // 通報の絵の写し（v0.111.0）
      const pic = await reportPicture(deps, str(d.id, 100), str(d.name, 20));
      if (!pic) throw refused('この絵の写しは、ありません');
      return { type: pic.type, data: pic.data.toString('base64') };
    }
    // といあわせ・ようぼう（v0.112.0）: 新しい順。account = いまのログインの方法とメールアドレス（返事を書くため。ここで引くだけで、残さない）
    case 'inquiries': {
      const docs = await deps.store.listInquiries(ADMIN_REPORT_PAGE + 1, d.before === undefined ? undefined : num(d.before));
      const page = docs.slice(0, ADMIN_REPORT_PAGE);
      const uids = [...new Set(page.map((q) => q.by))];
      const codes = await codesOf(deps, uids);
      const accounts = deps.accounts && uids.length > 0 ? await deps.accounts(uids).catch(() => new Map<string, WireStatsAccount>()) : new Map<string, WireStatsAccount>();
      return { inquiries: page.map(({ by, ...q }) => ({ ...q, byCode: codes.get(by) ?? '?', account: accounts.get(by) ?? { kind: 'unknown' } })), more: docs.length > ADMIN_REPORT_PAGE };
    }
    case 'inquiryDone':
      await deps.store.deleteInquiry(str(d.id, 100));
      return { ok: true };
    case 'roomRemove':
      // ひろばを消して、作った人を、ひろばに出せなく（作れなく）する
      if (!(await roomRemove(deps, str(d.code, 40)))) throw refused('この あいことば の ひろば は、ありません');
      return { ok: true };
    case 'move': {
      // 利用者の服・背景・写真 1 点を、ほかの利用者へ移す（絵のファイルは、動かさない。服が、置き場のパスを持っている）
      const from = await uidOfCode(deps, d.userCode);
      const itemId = str(d.id, 100);
      if (code(d.toCode) === code(d.userCode)) throw refused('移す先が、同じ利用者です');
      const to = await receiver(deps, d.toCode);
      if (to === from) throw refused('移す先が、同じ利用者です');
      const item = await deps.store.getItem(from, itemId);
      if (!item) throw refused('この服は見つかりません（もう移した・消したのかもしれません）');
      if (!(await movable(deps, from, item))) throw refused('この服は、まだ作っている途中です。できあがってから移してください');
      if (await inLiveTrade(deps, from, itemId)) throw refused('この服は、いま交換に出ています。交換が終わってから移してください');
      if (await deps.store.getItem(to, itemId)) throw refused('移す先の利用者が、もう同じ服を持っています');
      if (!(await deps.store.moveItem(from, to, itemId))) throw refused('この服は見つかりません（もう移した・消したのかもしれません）');
      // アプリの交換と同じ: セットの印を外して、移した先で、いちばん前に並べる
      const now = deps.now();
      await deps.store
        .updateItem(to, itemId, (cur) => {
          const next = { ...cur, order: now, updatedAt: now };
          delete next.set;
          return next;
        })
        .catch(() => undefined);
      return { id: itemId, name: item.item.name, toCode: code(d.toCode) };
    }
    case 'give': {
      // PC のスタジオの服・背景 1 点を、利用者の持ち物にする。絵は、作り直さずに、そのまま置く。
      // 服の ID は、絵の中身から決める（同じ絵を、同じ人にもう一度渡しても、増えない）
      const to = await receiver(deps, d.userCode);
      const dollId = str(d.dollId, 200);
      // ゲームに出ていないドール（隠した・一覧に無い）の服・背景は、受け取らない。その人のクローゼットで「いまは つかえない ドール」になり、使えない
      const receiverCode = (await deps.store.getUser(to))?.userCode ?? null;
      if (!shownDolls(await deps.content.manifest(), receiverCode).some((doll) => doll.id === dollId)) throw refused('ゲームに出ていないドールの服・背景は、渡せません。ゲームに出ているドールを選んでください');
      const src = (typeof d.item === 'object' && d.item !== null ? d.item : {}) as Record<string, unknown>;
      const given = (typeof d.files === 'object' && d.files !== null ? d.files : {}) as Record<string, unknown>;
      const picked: ManifestItem = {
        id: '',
        name: str(src.name, 100),
        category: str(src.category, 200),
        image: givenImage(src.image),
        thumb: str(src.thumb, 300),
        ...(typeof src.layer === 'number' && Number.isFinite(src.layer) ? { layer: src.layer } : {}),
        ...(typeof src.overlap === 'boolean' ? { overlap: src.overlap } : {}),
        ...(src.hide ? { hide: givenImage(src.hide) } : {}),
        ...(src.back ? { back: givenImage(src.back) } : {}),
        ...(src.backThumb ? { backThumb: str(src.backThumb, 300) } : {}),
        ...(src.under ? { under: givenImage(src.under) } : {}),
      };
      if (kindOfItem({ item: picked } as ItemDoc) === 'photo') throw refused();
      const names = [...new Set([picked.image.file, picked.thumb, picked.hide?.file, picked.back?.file, picked.backThumb, picked.under?.file].filter((x): x is string => !!x))];
      if (names.length > GIVE_FILE_MAX) throw refused();
      const data = new Map<string, Buffer>();
      let total = 0;
      for (const name of names) {
        const text = given[name];
        if (typeof text !== 'string' || !text || !IMAGE_TYPES[name.split('.').pop()?.toLowerCase() ?? '']) throw refused(`服の絵（${name}）がありません`);
        const bytes = Buffer.from(text, 'base64');
        total += bytes.length;
        if (bytes.length === 0 || total > GIVE_BYTES_MAX) throw refused('服の絵が大きすぎるか、空です');
        data.set(name, bytes);
      }
      const base = `my:pc-${createHash('sha256').update(dollId).update('\0').update(data.get(picked.image.file)!).digest('hex').slice(0, 20)}`;
      const had = (await deps.store.listItems(to)).find((item) => item.id === base || item.id.startsWith(`${base}-`));
      if (had) return { id: had.id, name: picked.name, already: true };
      // 番号は、渡すたびに変える。交換で手放した人にもう 1 回渡すと、同じ番号 = 同じ絵の場所になり、片方が消すと、もう片方の絵も消えてしまうため（v0.110.0）
      const itemId = `${base}-${deps.newId()}`;
      // 絵の名前は、`files/{番号}.{拡張子}` に付け直す（スタジオの素材フォルダの中の場所を、持ち込まない）
      const renamed = new Map<string, string>();
      const paths: Record<string, string> = {};
      for (const [index, name] of names.entries()) {
        const ext = name.split('.').pop()!.toLowerCase();
        const key = `files/${index}.${ext}`;
        renamed.set(name, key);
        paths[key] = `${itemPrefix(to, itemId)}${index}.${ext}`;
        await deps.files.put(paths[key], data.get(name)!, IMAGE_TYPES[ext]);
      }
      const re = (x: ManifestImage): ManifestImage => ({ ...x, file: renamed.get(x.file)! });
      const item: ManifestItem = {
        ...picked,
        id: itemId,
        image: re(picked.image),
        thumb: renamed.get(picked.thumb)!,
        ...(picked.hide ? { hide: re(picked.hide) } : {}),
        ...(picked.back ? { back: re(picked.back) } : {}),
        ...(picked.backThumb ? { backThumb: renamed.get(picked.backThumb)! } : {}),
        ...(picked.under ? { under: re(picked.under) } : {}),
      };
      const now = deps.now();
      await deps.store.putItem(to, { id: itemId, dollId, item, paths, createdAt: now, hue: 0, order: now, updatedAt: now });
      return { id: itemId, name: item.name, already: false };
    }
    case 'tickets':
      // 利用者に、チケットを配る（1〜GIFT_MAX 枚。ほかのアカウントへ移った人なら、移った先に入る）。返事は、入った先の利用者コードと、配ったあとの枚数
      return grantTickets(deps, { userCode: str(d.userCode, 40), count: d.count }, 'gift:studio');
    default:
      throw refused();
  }
}
