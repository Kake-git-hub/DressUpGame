/**
 * ぶんせき（管理者だけ）: どの利用者（Google のアカウント）が、何回頼んで、画像の AI を何回呼んだか。チケットの残り・支払い。
 *
 * PC のスタジオ（合い鍵。adminApi.ts の op 'stats'）からも、同じ数を返す。
 * 読むだけ（何も書かない）。利用者・仕事・画像の数え・支払いを、全部読んで数える（数が多すぎるときは、上限まで）。
 * メールアドレスは、管理者が Google でログインしているときだけ返す（api.ts の op 'adminStats' が確かめる）。
 */
import type { StatsKind, WireStats, WireStatsAccount, WireStatsDay, WireStatsJob, WireStatsUser } from '../../src/cloud/wire.ts';
import { kindOf, summarizeAi } from './aiUsage.ts';
import { CloudError } from './store.ts';
import type { UserDoc } from './store.ts';
import { dayOf, signIn } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';
import { readWallet, usable } from './wallet.ts';

export const STATS_USERS_MAX = 3000;
export const STATS_JOBS_MAX = 5000;
export const STATS_PURCHASES_MAX = 2000;
export const STATS_DAYS = 14;
export const STATS_RECENT = 100;
import { FAILURES_SHOWN } from './failureLog.ts';
const DAY_MS = 86_400_000;

export { kindOf };

const emptyKinds = (): Record<StatsKind, number> => ({ clothes: 0, set: 0, face: 0, background: 0, pose: 0, group: 0, hunt: 0 });

export async function adminStats(deps: CoreDeps, uid: string): Promise<WireStats> {
  const me = await signIn(deps, uid);
  if (!me.admin) throw new CloudError('refused', 'ぶんせきを見られるのは、管理者だけです');
  return collectStats(deps);
}

// 数える中身（だれが見てよいかは、確かめない。呼ぶ側 = adminStats か、合い鍵を確かめた studioAdmin が確かめる）
export async function collectStats(deps: CoreDeps): Promise<WireStats> {
  const now = deps.now();
  const today = dayOf(now);
  const [users, jobs, usage, purchases, aiDays] = await Promise.all([
    deps.store.listAllUsers(STATS_USERS_MAX),
    deps.store.listAllJobs(STATS_JOBS_MAX),
    deps.store.listImageUsage(),
    deps.store.listPurchases(STATS_PURCHASES_MAX),
    // AI の使用量を読めなくても、ほかの数は出す
    deps.store.listAiUsage().catch(() => []),
  ]);
  // できなかった記録を読めなくても、ほかの数は出す
  const failures = await deps.store.listFailures(FAILURES_SHOWN).catch(() => []);
  const truncated = users.length >= STATS_USERS_MAX || jobs.length >= STATS_JOBS_MAX || purchases.length >= STATS_PURCHASES_MAX;
  const accounts = deps.accounts ? await deps.accounts(users.map((u) => u.uid)).catch(() => new Map<string, WireStatsAccount>()) : new Map<string, WireStatsAccount>();
  const codeOf = new Map(users.map((u) => [u.uid, u.user.userCode]));

  // 最近 14 日（古い順）
  const dayList: string[] = [];
  for (let i = STATS_DAYS - 1; i >= 0; i--) dayList.push(dayOf(now - i * DAY_MS));
  const weekDays = new Set(dayList.slice(-7));
  const days = new Map<string, WireStatsDay & { who: Set<string> }>(dayList.map((day) => [day, { day, jobs: 0, images: 0, users: 0, who: new Set<string>() }]));

  // 画像の呼び出し（`{日付}` = 全体、`{日付}:{uid}` = その人）
  const images = new Map<string, { all: number; today: number }>();
  let imagesAll = 0;
  let imagesToday = 0;
  let imagesWeek = 0;
  for (const { key, count } of usage) {
    const cut = key.indexOf(':');
    if (cut < 0) {
      imagesAll += count;
      if (key === today) imagesToday += count;
      if (weekDays.has(key)) imagesWeek += count;
      const d = days.get(key);
      if (d) d.images += count;
      continue;
    }
    const owner = key.slice(cut + 1);
    const mine = images.get(owner) ?? { all: 0, today: 0 };
    mine.all += count;
    if (key.slice(0, cut) === today) mine.today += count;
    images.set(owner, mine);
  }

  // 利用者ごと
  const rows = new Map<string, WireStatsUser>();
  const rowOf = (owner: string, user: UserDoc | null): WireStatsUser => {
    let row = rows.get(owner);
    if (row) return row;
    const wallet = user ? readWallet(user, now) : { free: 0, lots: [] };
    const tickets = usable(wallet, now);
    const free = Math.max(0, Math.min(tickets, wallet.free));
    const movedTo = user?.movedTo ? codeOf.get(user.movedTo) ?? '?' : undefined;
    row = {
      userCode: user?.userCode ?? '?',
      account: accounts.get(owner) ?? { kind: 'unknown' },
      admin: !!user && deps.adminCodes.includes(user.userCode),
      createdAt: user?.createdAt ?? 0,
      lastAt: null,
      ...(movedTo ? { movedTo } : {}),
      tickets,
      free,
      bought: tickets - free,
      jobs: 0,
      parts: 0,
      kept: 0,
      failed: 0,
      ticketsUsed: 0,
      images: images.get(owner)?.all ?? 0,
      imagesToday: images.get(owner)?.today ?? 0,
      kinds: emptyKinds(),
      purchases: 0,
      paid: 0,
    };
    rows.set(owner, row);
    return row;
  };
  for (const { uid: owner, user } of users) rowOf(owner, user);

  const recent: WireStatsJob[] = [];
  let open = 0;
  for (const { uid: owner, job } of jobs) {
    // コラボの写しの仕事（さそわれた人の側）は、頼みではないので、数えない
    if (job.mirror) continue;
    // 利用者の文書を読めなかった人（上限を超えた）の仕事も、数える（利用者コードは「?」）
    const row = rowOf(owner, null);
    const kind = kindOf(job);
    const kept = job.candidates.filter((c) => c.status === 'kept').length;
    const failed = job.candidates.filter((c) => c.status === 'failed').length;
    const parts = job.candidates.filter((c) => c.status !== 'discarded').length;
    row.jobs += 1;
    row.parts += parts;
    row.kept += kept;
    row.failed += failed;
    row.ticketsUsed += job.free ? 0 : Math.max(0, job.tickets);
    row.kinds[kind] += 1;
    row.lastAt = Math.max(row.lastAt ?? 0, job.createdAt);
    if (!job.done) open += 1;
    const d = days.get(dayOf(job.createdAt));
    if (d) {
      d.jobs += 1;
      d.who.add(owner);
    }
    recent.push({ userCode: row.userCode, createdAt: job.createdAt, kind, theme: String(job.theme ?? '').slice(0, 80), parts, kept, failed, done: job.done, tickets: job.free ? 0 : job.tickets, free: !!job.free });
  }

  let paidCount = 0;
  let paidYen = 0;
  for (const p of purchases) {
    if (p.status !== 'paid') continue;
    paidCount += 1;
    paidYen += Number(p.price) || 0;
    const row = rows.get(p.uid);
    if (row) {
      row.purchases += 1;
      row.paid += Number(p.price) || 0;
    }
  }

  const list = [...rows.values()].sort((a, b) => b.images - a.images || b.jobs - a.jobs || (b.lastAt ?? 0) - (a.lastAt ?? 0) || b.createdAt - a.createdAt);
  const sum = (pick: (u: WireStatsUser) => number) => list.reduce((n, u) => n + pick(u), 0);
  return {
    at: now,
    today,
    limits: { perDay: deps.limits.perDay, perUserDay: deps.limits.perUserDay ?? null },
    totals: {
      users: list.length,
      google: list.filter((u) => u.account.kind === 'google').length,
      apple: list.filter((u) => u.account.kind === 'apple').length,
      anonymous: list.filter((u) => u.account.kind === 'anonymous').length,
      moved: list.filter((u) => u.movedTo).length,
      activeUsers: list.filter((u) => u.jobs > 0).length,
      tickets: sum((u) => u.tickets),
      free: sum((u) => u.free),
      bought: sum((u) => u.bought),
      jobs: sum((u) => u.jobs),
      jobsToday: days.get(today)?.jobs ?? 0,
      parts: sum((u) => u.parts),
      kept: sum((u) => u.kept),
      failed: sum((u) => u.failed),
      ticketsUsed: sum((u) => u.ticketsUsed),
      images: imagesAll,
      imagesToday,
      imagesWeek,
      purchases: paidCount,
      paid: paidYen,
      open,
    },
    days: dayList.map((day) => {
      const d = days.get(day)!;
      return { day, jobs: d.jobs, images: d.images, users: d.who.size };
    }),
    users: list,
    recent: recent
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, STATS_RECENT),
    truncated,
    ai: summarizeAi(aiDays),
    failures: failures.map(({ uid: who, ...rest }) => ({ ...rest, userCode: codeOf.get(who) ?? '' })),
  };
}
