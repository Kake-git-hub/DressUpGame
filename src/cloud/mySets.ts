/**
 * じぶんのセット（着ている服と位置を、名前を付けて覚える。v0.71.0）の、端末の控え。
 *
 * セットは、アカウント（サーバーの利用者）に覚える。端末には、控え（すぐメニューに出す・オフラインでも着られる）と、
 * まだ送れていない変更の列を持つ:
 *   - 登録・上書き・消すは、まず控えに書いて、列に入れる
 *   - つながったら（syncMySets）、列を順に送り、列が空になったら、サーバーの一覧で控えを入れ替える
 *   - サーバーが古い・つながらないときは、列に残す（次につないだとき）
 * このファイルは軽い（Firebase を読まない）。ゲームの最初の読み込みに入る。
 */
import { BackendError } from './backend';
import { byOutfitOrder, normalizeOutfit, OUTFIT_FULL, OUTFIT_ID_PREFIX, OUTFIT_MAX } from './wire';
import type { UserOutfit } from './wire';
import { t } from '../i18n/core';

export const MY_SETS_KEY = 'dressup_my_sets';
export type MySetDraft = Omit<UserOutfit, 'updatedAt'>;
type Op = { op: 'save'; outfit: MySetDraft } | { op: 'delete'; id: string };
interface Saved {
  list: UserOutfit[];
  queue: Op[];
}
type Store = Pick<Storage, 'getItem' | 'setItem'>;
// セットを聞く・変える口（StudioBackend の一部）
export interface MySetsSource {
  canOutfits(): Promise<boolean>;
  listOutfits(): Promise<UserOutfit[]>;
  saveOutfit(outfit: MySetDraft): Promise<UserOutfit[]>;
  deleteOutfit(id: string): Promise<UserOutfit[]>;
}

const defaultStore = (): Store | null => (typeof localStorage !== 'undefined' ? localStorage : null);
const listeners = new Set<() => void>();
let cache: { raw: string | null; saved: Saved } | null = null;

function parse(raw: string | null): Saved {
  try {
    const value = JSON.parse(raw ?? 'null') as { list?: unknown; queue?: unknown } | null;
    if (typeof value !== 'object' || value === null) return { list: [], queue: [] };
    const list = (Array.isArray(value.list) ? value.list : []).flatMap((entry): UserOutfit[] => {
      const outfit = normalizeOutfit(entry);
      const at = (entry as { updatedAt?: unknown } | null)?.updatedAt;
      return outfit ? [{ ...outfit, updatedAt: typeof at === 'number' && Number.isFinite(at) ? at : 0 }] : [];
    });
    const queue = (Array.isArray(value.queue) ? value.queue : []).flatMap((entry): Op[] => {
      const op = entry as { op?: unknown; id?: unknown; outfit?: unknown } | null;
      if (op?.op === 'delete' && typeof op.id === 'string') return [{ op: 'delete', id: op.id }];
      const outfit = op?.op === 'save' ? normalizeOutfit(op.outfit) : null;
      return outfit ? [{ op: 'save', outfit }] : [];
    });
    return { list, queue };
  } catch {
    return { list: [], queue: [] };
  }
}
// 同じ文字列なら、同じ中身を返す（useSyncExternalStore が、変わっていないと分かるように）
function read(storage: Store | null): Saved {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(MY_SETS_KEY) ?? null;
  } catch {
    raw = null;
  }
  if (!cache || cache.raw !== raw) cache = { raw, saved: parse(raw) };
  return cache.saved;
}
function write(storage: Store | null, saved: Saved): void {
  const sorted: Saved = { list: [...saved.list].sort(byOutfitOrder), queue: saved.queue };
  const raw = JSON.stringify(sorted);
  try {
    storage?.setItem(MY_SETS_KEY, raw);
  } catch {
    // 保存できない端末: この読み込みの間だけ覚える
  }
  cache = { raw: storage ? safeGet(storage) : raw, saved: sorted };
  if (cache.raw !== raw) cache = { raw: cache.raw, saved: parse(cache.raw) };
  listeners.forEach((listener) => listener());
}
function safeGet(storage: Store): string | null {
  try {
    return storage.getItem(MY_SETS_KEY);
  } catch {
    return null;
  }
}

// 控えのセット（新しい順）。中身が変わるまでは、同じ配列を返す
export const readMySets = (storage: Store | null = defaultStore()): UserOutfit[] => read(storage).list;
// まだ送れていない変更の数
export const pendingMySets = (storage: Store | null = defaultStore()): number => read(storage).queue.length;
export function subscribeMySets(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const newMySetId = (random: () => number = Math.random, now: number = Date.now()): string => `${OUTFIT_ID_PREFIX}${now.toString(36)}${Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0')}`;

// 登録・上書き（同じ ID は上書き）。形が違う・新しく足すのに上限なら Error（何も書かない）
export function saveMySet(draft: MySetDraft, now: number = Date.now(), storage: Store | null = defaultStore()): UserOutfit {
  const outfit = normalizeOutfit(draft);
  if (!outfit) throw new Error(t('セットを つくれなかったよ'));
  const saved = read(storage);
  const rest = saved.list.filter((o) => o.id !== outfit.id);
  if (rest.length === saved.list.length && saved.list.length >= OUTFIT_MAX) throw new Error(t(OUTFIT_FULL));
  const made: UserOutfit = { ...outfit, updatedAt: now };
  write(storage, { list: [...rest, made], queue: [...saved.queue.filter((op) => (op.op === 'save' ? op.outfit.id : op.id) !== outfit.id), { op: 'save', outfit }] });
  return made;
}
export function removeMySet(id: string, storage: Store | null = defaultStore()): void {
  const saved = read(storage);
  write(storage, { list: saved.list.filter((o) => o.id !== id), queue: [...saved.queue.filter((op) => (op.op === 'save' ? op.outfit.id : op.id) !== id), { op: 'delete', id }] });
}

export type MySetsSync = 'synced' | 'old-server' | 'failed';
let syncing: Promise<MySetsSync> | null = null;
/**
 * 列を送って、サーバーの一覧で控えを入れ替える。同時には 1 つだけ（重ねて呼ぶと、同じ結果を待つ）。
 * サーバーが理由つきで断った変更（上限など）は、列から外す（何度送っても同じ）。つながらない・分からない失敗は、列に残して、やめる
 */
export function syncMySets(backend: MySetsSource, storage: Store | null = defaultStore()): Promise<MySetsSync> {
  syncing ??= (async (): Promise<MySetsSync> => {
    try {
      if (!(await backend.canOutfits())) return 'old-server';
      let latest: UserOutfit[] | null = null;
      for (;;) {
        const op = read(storage).queue[0];
        if (!op) break;
        try {
          latest = op.op === 'save' ? await backend.saveOutfit(op.outfit) : await backend.deleteOutfit(op.id);
        } catch (error) {
          if (!(error instanceof BackendError && error.code === 'refused' && !error.uncertain)) return 'failed';
          latest = null;
        }
        // 送っている間に、同じセットがまた変えられていたら、列には新しい変更が入っている（先頭は、もう別のもの）: 送った分だけ外す
        const now = read(storage);
        if (now.queue[0] && JSON.stringify(now.queue[0]) === JSON.stringify(op)) write(storage, { list: now.list, queue: now.queue.slice(1) });
      }
      const list = latest ?? (await backend.listOutfits());
      // 聞いている間に、また変えられていたら、入れ替えない（次の回で）
      const now = read(storage);
      if (now.queue.length === 0 && JSON.stringify(now.list) !== JSON.stringify([...list].sort(byOutfitOrder))) write(storage, { list, queue: [] });
      return 'synced';
    } catch {
      return 'failed';
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

// テスト用: 覚えている控えを捨てる
export function resetMySetsCache(): void {
  cache = null;
}
