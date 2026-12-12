/**
 * 端末が覚える フレンドひろば（v0.91.0）: 入ったことのある ひろば の あいことば（新しい順。ROOMS_MAX 個まで）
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
