/**
 * 端末が覚える フレンドひろば（v0.92.0）: 入ったことのある ひろば の あいことば（新しい順。ROOMS_MAX 個まで）
 */
import { tidyCode } from './plazaLink';

export const ROOMS_MAX = 10;
const KEY = 'dressup_plaza_rooms';

export function readRooms(storage: Pick<Storage, 'getItem'>): string[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const codes = saved.map((code) => (typeof code === 'string' ? tidyCode(code) : null)).filter((code): code is string => code !== null);
    return [...new Set(codes)].slice(0, ROOMS_MAX);
  } catch {
    return [];
  }
}

function write(storage: Pick<Storage, 'setItem'>, codes: string[]): void {
  try {
    storage.setItem(KEY, JSON.stringify(codes.slice(0, ROOMS_MAX)));
  } catch {
    // 覚えられなくても、動く
  }
}

// 先頭に足す（もう覚えていれば、先頭へ動かす）
export function rememberRoom(storage: Pick<Storage, 'getItem' | 'setItem'>, typed: string): void {
  const code = tidyCode(typed);
  if (!code) return;
  write(storage, [code, ...readRooms(storage).filter((c) => c !== code)]);
}

export function forgetRoom(storage: Pick<Storage, 'getItem' | 'setItem'>, typed: string): void {
  const code = tidyCode(typed);
  write(storage, readRooms(storage).filter((c) => c !== code));
}

// 別の端末で入った ひろば（新着の知らせの rooms。v0.97.0）を、端末の一覧の後ろに足す（ある分・形のちがう分は足さない。ROOMS_MAX 個まで）。
// 返り値は、足したあとの一覧。足す分が無ければ、書かない
export function mergeRooms(storage: Pick<Storage, 'getItem' | 'setItem'>, codes: string[]): string[] {
  const mine = readRooms(storage);
  const fresh = codes.map((typed) => tidyCode(typed)).filter((code): code is string => code !== null && !mine.includes(code));
  const merged = [...new Set([...mine, ...fresh])].slice(0, ROOMS_MAX);
  if (merged.length !== mine.length) write(storage, merged);
  return merged;
}

// 「ひろばに だす」の出す先（v0.102.0）: rooms = 端末の一覧から、自分の作った ひろば（mine）を除いた分（「じぶんの ひろば」は、いつも別に出す）。
// picked = 選んでいる出す先（null = じぶんの ひろば。一覧に無い ひろば を選んでいたら、null に戻す）
export function postDests(rooms: string[], mine: string | null | undefined, picked: string | null): { rooms: string[]; picked: string | null } {
  const others = rooms.filter((code) => code !== mine);
  return { rooms: others, picked: picked !== null && others.includes(picked) ? picked : null };
}
