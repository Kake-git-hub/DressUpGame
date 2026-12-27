/**
 * なまえ（v0.103.0）: ログインした人が決める、ひろば と コラボ に出す名前（利用者の nick）。
 * Google の名前・メールアドレス・uid は、いままでどおり ほかの人へ返さない。言葉の中身では断らない（形だけ ととのえる）
 */
import { NICK_MAX } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { tidyText } from './plazaWords.ts';
import { signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

export async function setNick(deps: CoreDeps, uid: string, caller: Caller, raw: string): Promise<{ status: 'ok' | 'guest' | 'refused' }> {
  if (caller.anonymous) return { status: 'guest' };
  const nick = tidyText(raw, NICK_MAX);
  if (nick === null) return { status: 'refused' };
  await signIn(deps, uid);
  // ログインしている印も付ける（返事の user に、nick が入るように）
  await deps.store.markUser(uid, { named: true });
  await deps.store.setUserNick(uid, nick);
  return { status: 'ok' };
}

// uid → なまえ（決めていない人は、入らない）。読めなくても、もとの op を止めない（名前が出ないだけ）
export async function nicksOf(deps: CoreDeps, uids: Iterable<string>): Promise<Map<string, string>> {
  const rows = await Promise.all(
    [...new Set(uids)].map(async (uid) => {
      const user = await deps.store.getUser(uid).catch(() => null);
      return [uid, user?.nick ?? ''] as const;
    }),
  );
  return new Map(rows.filter(([, nick]) => nick !== ''));
}
export const nickOf = async (deps: CoreDeps, uid: string): Promise<string | undefined> => (await nicksOf(deps, [uid])).get(uid);
