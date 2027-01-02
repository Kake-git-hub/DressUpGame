import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatsView } from '../appStudio/StatsView';
import type { WireStats, WireStatsAi } from '../cloud/wire';

const noKinds = { clothes: 0, set: 0, face: 0, background: 0, pose: 0, group: 0, hunt: 0 };
const days = Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, jobs: 0, images: 0, users: 0 }));
const stats = (ai: WireStatsAi | undefined): WireStats =>
  ({
    at: Date.UTC(2026, 11, 10),
    today: '2026-12-10',
    limits: { perDay: 100, perUserDay: 30 },
    totals: { users: 0, google: 0, anonymous: 0, moved: 0, activeUsers: 0, tickets: 0, free: 0, bought: 0, jobs: 0, jobsToday: 0, parts: 0, kept: 0, failed: 0, ticketsUsed: 0, images: 0, imagesToday: 0, imagesWeek: 0, purchases: 0, paid: 0, open: 0 },
    days,
    users: [],
    recent: [],
    truncated: false,
    ai,
    failures: [],
  }) as WireStats;
const ai = (over: Partial<WireStatsAi>): WireStatsAi => ({
  from: '2026-12-01',
  pieces: { ...noKinds, clothes: 2 },
  rows: [{ kind: 'clothes', step: 'draw', calls: 3, failed: 0, input: 100, output: 100, image: 100, thought: 0, usd: 0.1 }],
  usd: 0.1,
  ...over,
});

describe('ぶんせきの表示（StatsView）', () => {
  it('AI の日ごとの料金: 新しい日が上', () => {
    render(<StatsView stats={stats(ai({ days: [{ day: '2026-12-01', calls: 5, images: 1, usd: 0.0344 }, { day: '2026-12-02', calls: 2, images: 2, usd: 12.5 }] }))} />);
    const rows = screen.getAllByTestId('stats-ai-day');
    expect(rows.map((r) => r.getAttribute('data-day'))).toEqual(['2026-12-02', '2026-12-01']);
    expect(rows[0].textContent).toContain('$12.50');
    expect(rows[1].textContent).toContain('$0.0344');
  });
  it('利用者の数: Apple の人がいれば Apple の数も。古いサーバー（apple が無い）・0 人なら、出さない', () => {
    const base = stats(undefined);
    const shown = (apple?: number) => {
      const { unmount } = render(<StatsView stats={{ ...base, totals: { ...base.totals, users: 3, google: 1, anonymous: 1, ...(apple === undefined ? {} : { apple }) } }} />);
      const text = screen.getByTestId('stats-users').textContent ?? '';
      unmount();
      return text;
    };
    expect(shown(1)).toContain('Google 1 ・ Apple 1 ・ 匿名 1');
    expect(shown()).not.toContain('Apple');
    expect(shown(0)).not.toContain('Apple');
  });
  it('つくれなかったもの: 頼んだときに断った分（stage = start。v0.82.0）は、「ことわった」と、だれの頼みか・理由が出る', () => {
    const base = stats(undefined);
    const user = { userCode: 'ABCD1234', account: { kind: 'google', email: 'someone@example.com' }, admin: false, createdAt: 0, lastAt: null, tickets: 0, free: 0, bought: 0, jobs: 0, parts: 0, kept: 0, failed: 0, ticketsUsed: 0, images: 0, imagesToday: 0, kinds: noKinds };
    const failure = { id: 'start-1', at: Date.UTC(2026, 11, 10), userCode: 'ABCD1234', jobId: '', kind: 'group', stage: 'start', name: 'しゅうごうしゃしん', categoryId: '', theme: '', styleId: '', group: { count: 2 }, error: '[refused] しゃしんを えらびなおしてください', calls: [] };
    render(<StatsView stats={{ ...base, users: [user], failures: [failure] } as unknown as WireStats} />);
    const row = screen.getByTestId('stats-failure').textContent ?? '';
    for (const part of ['ことわった', 'しゅうごうしゃしん', 'someone@example.com', '[refused] しゃしんを えらびなおしてください']) expect(row).toContain(part);
    expect(screen.getByTestId('stats-failures-groups').textContent).toContain('ことわった: [refused] しゃしんを えらびなおしてください ×1');
  });
  it('古いサーバーの返事（days が無い）・呼び出しの無い返事（days が空）では、日ごとの表だけ出さない', () => {
    const { unmount } = render(<StatsView stats={stats(ai({}))} />);
    expect(screen.getByTestId('stats-ai-kinds')).toBeTruthy();
    expect(screen.queryByTestId('stats-ai-days')).toBeNull();
    unmount();
    render(<StatsView stats={stats(ai({ days: [] }))} />);
    expect(screen.queryByTestId('stats-ai-days')).toBeNull();
  });
  it('まだ数えていない（from が null）: 「まだ数えていません」だけ。AI の使用量の無い返事でも、ほかの数は出る', () => {
    const { unmount } = render(<StatsView stats={stats(ai({ from: null, rows: [], usd: 0, days: [] }))} />);
    expect(screen.getByTestId('stats-ai-empty')).toBeTruthy();
    expect(screen.queryByTestId('stats-ai-days')).toBeNull();
    unmount();
    render(<StatsView stats={stats(undefined)} />);
    expect(screen.getByTestId('stats-users')).toBeTruthy();
    expect(screen.queryByTestId('stats-ai-empty')).toBeNull();
  });
});
