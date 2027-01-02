/**
 * 端末が覚える フレンドひろば（v0.92.0）: 入ったことのある ひろば の あいことば（新しい順。ROOMS_MAX 個まで）
 */
import { showCode, tidyCode } from './plazaLink';
import { t } from '../i18n/core';

export const ROOMS_MAX = 10;
export const FRIEND_ROOM = 'ともだちの ひろば'; // 作った子の なまえ が分からないときの名前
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

// ひろば を作った子の なまえ（v0.103.0。入ったときに覚える。一覧で「○○の ひろば」と出す）
const HOST_KEY = 'dressup_plaza_hosts';
export function readHosts(storage: Pick<Storage, 'getItem'>): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(storage.getItem(HOST_KEY) ?? '{}');
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((row): row is [string, string] => typeof row[1] === 'string' && row[1] !== ''));
  } catch {
    return {};
  }
}
// 覚えるのは、端末の一覧にある ひろば の分だけ（一覧から外れた分は、ここで落とす）
export function rememberHost(storage: Pick<Storage, 'getItem' | 'setItem'>, typed: string, host: string): void {
  const code = tidyCode(typed);
  if (code) rememberHosts(storage, { [code]: host });
}
// 知らせ（notices の hosts）で分かった分を、まとめて覚える（v0.103.1。まだ開いていない ひろば も、名前で出せるように）
export function rememberHosts(storage: Pick<Storage, 'getItem' | 'setItem'>, hosts: Record<string, string>): void {
  const keep = new Set([...readRooms(storage), ...Object.keys(hosts)]);
  const next = Object.fromEntries(Object.entries({ ...readHosts(storage), ...hosts }).filter(([room]) => keep.has(room)));
  try {
    storage.setItem(HOST_KEY, JSON.stringify(next));
  } catch {
    // 覚えられなくても、動く
  }
}

// 一覧に出す名前（v0.103.1）: 「○○の ひろば」。なまえを知らなければ「ともだちの ひろば」。あいことばは、出さない。
// 同じ名前が 2 つ以上あるときだけ、見分けられるように、あいことばを mark に入れる
export function roomTitles(codes: string[], hosts: Record<string, string>): { code: string; title: string; mark?: string }[] {
  const titleOf = (code: string) => (hosts[code] ? t('{n}の ひろば', { n: hosts[code] }) : t(FRIEND_ROOM));
  return codes.map((code) => {
    const title = titleOf(code);
    return { code, title, ...(codes.some((other) => other !== code && titleOf(other) === title) ? { mark: showCode(code) } : {}) };
  });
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
