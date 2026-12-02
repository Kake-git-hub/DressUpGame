/**
 * PC のスタジオからの呼び出しの受け口（管理者の合い鍵で守る。関数 studioAdmin の中身）
 *
 * 読むだけ（何も書かない）。利用者の一覧と、利用者が作った服・背景・写真の一覧と絵（copy は、服 1 点をまるごと）を返す。
 * 合い鍵の確かめは、関数の側（functions/src/index.ts）。ここは、確かめたあとに呼ばれる。
 */
import type { WireStatsAccount } from '../../src/cloud/wire.ts';
import { BACKGROUND_CATEGORY, POSE_CATEGORY } from '../../src/cloud/wire.ts';
import { CloudError } from './store.ts';
import type { ItemDoc } from './store.ts';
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
  movedTo?: string; // ほかの利用者（アカウント）へ移した先の利用者コード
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
const kindOfItem = (item: ItemDoc): AdminItemKind => (item.item.category === BACKGROUND_CATEGORY ? 'background' : item.item.category === POSE_CATEGORY ? 'photo' : 'clothes');
const IMAGE_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

async function uidOfCode(deps: CoreDeps, userCode: unknown): Promise<string> {
  const uid = await deps.store.findUidByCode(str(userCode, 40).trim().toUpperCase().replace(/[\s-]/g, ''));
  if (!uid) throw refused('この利用者コードの利用者は、いません');
  return uid;
}

export async function handleAdmin(deps: CoreDeps, data: unknown): Promise<unknown> {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  switch (d.op) {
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
          ...(movedTo ? { movedTo } : {}),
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
    default:
      throw refused();
  }
}
