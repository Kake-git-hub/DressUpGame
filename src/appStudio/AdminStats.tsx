/**
 * ぶんせき（管理者だけに出る。Google でログインした管理者の端末だけで開ける）。
 * どの利用者（Google のアカウント）が何回頼んで、画像の AI を何回呼んだか。チケットの残り・支払い・最近の頼み。
 * 中身はサーバーが数える（tools/cloud/analytics.ts）。この画面は読むだけ。
 */
import { CloseX } from '../components/CloseX';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import type { StatsKind, WireFailure, WireStats, WireStatsAi, WireStatsAiStep, WireStatsDay, WireStatsUser } from '../cloud/wire';
import './adminStats.css';

const KIND_LABEL: Record<StatsKind, string> = { clothes: 'ふく', set: 'セット', face: 'かお（写真）', background: 'はいけい', pose: 'ポーズ', group: 'しゅうごう', hunt: 'さがしもの' };
const KINDS: StatsKind[] = ['clothes', 'set', 'face', 'background', 'pose', 'group', 'hunt'];
const STEP_LABEL: Record<WireStatsAiStep, string> = { plan: '企画（文）', draw: '描く（絵）', check: '点検（文）' };
const usd = (v: number) => `$${v.toFixed(v >= 10 ? 2 : 4)}`;
type SortKey = 'images' | 'jobs' | 'tickets' | 'lastAt' | 'createdAt' | 'paid';
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'images', label: '画像の呼び出し' },
  { key: 'jobs', label: '頼んだ回数' },
  { key: 'tickets', label: 'チケットの残り' },
  { key: 'lastAt', label: '最後に頼んだ' },
  { key: 'createdAt', label: 'はじめた日' },
  { key: 'paid', label: '払った金額' },
];

const jst = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const jstDay = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' });
const when = (at: number | null) => (at ? jst.format(at) : '—');
const n = (v: number) => v.toLocaleString('ja-JP');
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));

function accountLabel(u: WireStatsUser): string {
  if (u.account.email) return u.account.email;
  if (u.account.kind === 'anonymous') return '匿名（ログインなし）';
  if (u.account.kind === 'other') return 'ほかのログイン';
  return '（調べられませんでした）';
}

// AI の使用量: 種類ごとの「1 点あたり」と、種類 × 段階のトークン
function AiUsage({ ai }: { ai: WireStatsAi }) {
  if (!ai.from) {
    return (
      <p className="studio-hint" data-testid="stats-ai-empty">
        AI の使用量は、まだ数えていません（サーバーを載せ直したあとに作った分から、数えます）。
      </p>
    );
  }
  const kinds = KINDS.filter((k) => ai.pieces[k] > 0 || ai.rows.some((r) => r.kind === k));
  return (
    <>
      <p className="studio-hint" data-testid="stats-ai-from">
        {ai.from} から数えた分。料金は めやす（合計 <b data-testid="stats-ai-usd">{usd(ai.usd)}</b>）。請求の金額は、Google AI Studio で確かめてください。
      </p>
      <div className="stats-table-wrap">
        <table className="stats-table stats-ai" data-testid="stats-ai-kinds">
          <thead>
            <tr>
              <th>種類</th>
              <th>作った点数</th>
              <th>1 点あたりの絵の呼び出し</th>
              <th>絵の失敗</th>
              <th>1 点あたりの料金</th>
              <th>料金</th>
            </tr>
          </thead>
          <tbody>
            {kinds.map((k) => {
              const rows = ai.rows.filter((r) => r.kind === k);
              const draw = rows.find((r) => r.step === 'draw');
              const cost = rows.reduce((sum, r) => sum + r.usd, 0);
              const pieces = ai.pieces[k];
              return (
                <tr key={k} data-testid="stats-ai-kind" data-kind={k}>
                  <td>{KIND_LABEL[k]}</td>
                  <td>{n(pieces)}</td>
                  <td>{pieces > 0 && draw ? (draw.calls / pieces).toFixed(2) : '—'}</td>
                  <td>{draw ? `${n(draw.failed)} / ${n(draw.calls)}` : '—'}</td>
                  <td>{pieces > 0 ? usd(cost / pieces) : '—'}</td>
                  <td>{usd(cost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details className="stats-days">
        <summary>トークンの内訳（種類 × 段階）</summary>
        <table data-testid="stats-ai-rows">
          <thead>
            <tr>
              <th>種類・段階</th>
              <th>呼び出し</th>
              <th>失敗</th>
              <th>入力</th>
              <th>出力（うち絵）</th>
              <th>考えた分</th>
              <th>料金</th>
            </tr>
          </thead>
          <tbody>
            {ai.rows.map((r) => (
              <tr key={`${r.kind}-${r.step}`} data-testid="stats-ai-row">
                <td>
                  {KIND_LABEL[r.kind]}・{STEP_LABEL[r.step]}
                </td>
                <td>{n(r.calls)}</td>
                <td>{n(r.failed)}</td>
                <td>{n(r.input)}</td>
                <td>
                  {n(r.output)}
                  {r.image > 0 && <span className="stats-dim">（{n(r.image)}）</span>}
                </td>
                <td>{n(r.thought)}</td>
                <td>{usd(r.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

function Tile({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId: string }) {
  return (
    <div className="stats-tile" data-testid={testId}>
      <span className="stats-tile-label">{label}</span>
      <b className="stats-tile-value">{value}</b>
      {sub && <span className="stats-tile-sub">{sub}</span>}
    </div>
  );
}

// 1 本の系列の棒グラフ（日ごと）。ふれると、その日の数が出る
function DayBars({ days, pick, title, testId }: { days: WireStatsDay[]; pick: (d: WireStatsDay) => number; title: string; testId: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(pick));
  const W = 560;
  const H = 120;
  const gap = 4;
  const bw = (W - gap * (days.length - 1)) / days.length;
  const shown = hover ?? days.length - 1;
  return (
    <figure className="stats-chart" data-testid={testId}>
      <figcaption>
        <span>{title}</span>
        <span className="stats-chart-readout" data-testid={`${testId}-readout`}>
          {shortDay(days[shown].day)}: <b>{n(pick(days[shown]))}</b>
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`${title}（14 日）`} onMouseLeave={() => setHover(null)}>
        <line x1={0} x2={W} y1={H} y2={H} className="stats-axis" />
        {days.map((d, i) => {
          const v = pick(d);
          const h = v === 0 ? 0 : Math.max(3, (v / max) * (H - 8));
          const x = i * (bw + gap);
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              {h > 0 && <path className={i === shown ? 'stats-bar on' : 'stats-bar'} d={`M${x},${H} V${H - h + 4} q0,-4 4,-4 h${bw - 8} q4,0 4,4 V${H} Z`} />}
              {(i % 2 === 1 || i === days.length - 1) && (
                <text x={x + bw / 2} y={H + 14} className="stats-tick">
                  {shortDay(d.day)}
                </text>
              )}
              <title>{`${d.day}: ${v}`}</title>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

// できなかった品目の記録: どの頼み（ポーズの おまかせ の番号など）が多いか、と、1 件ずつの頼みの文・理由。
// 「ぜんぶ コピー」で、JSON を そのまま 持ち出せる（調べもの用）
const failureLabel = (f: WireFailure): string => {
  if (f.pose) return `${f.name}${f.pose.id === 'random' ? ` #${f.pose.variant ?? 0}` : ''}${f.pose.look ? `（${f.pose.look}）` : ''}`;
  if (f.group) return `${f.name}${f.group.pose?.id === 'random' ? ` #${f.group.pose.variant ?? 0}` : ''}${f.group.look ? `（${f.group.look}）` : ''}`;
  return f.name;
};
function Failures({ failures, labelOf }: { failures: WireFailure[]; labelOf: (userCode: string) => string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const json = useMemo(() => JSON.stringify(failures, null, 2), [failures]);
  const href = useMemo(() => `data:application/json;charset=utf-8,${encodeURIComponent(json)}`, [json]);
  // 多い順: 種類 + 頼み（ポーズは、おまかせの番号まで）
  const groups = useMemo(() => {
    const count = new Map<string, number>();
    for (const f of failures) {
      const key = `${KIND_LABEL[f.kind]}・${f.stage === 'plan' ? '企画' : failureLabel(f)}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]);
  }, [failures]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied('コピーしました');
    } catch {
      setCopied('コピーできませんでした（「ファイルに ほぞん」を つかってください）');
    }
  };
  if (failures.length === 0) {
    return (
      <p className="studio-hint" data-testid="stats-failures-empty">
        まだ ありません（サーバーを載せ直したあとに できなかった分から、ためます）。
      </p>
    );
  }
  return (
    <>
      <div className="studio-row">
        <button type="button" onClick={() => void copy()} data-testid="stats-failures-copy">
          ぜんぶ コピー（JSON）
        </button>
        <a className="stats-download" href={href} download="failures.json" data-testid="stats-failures-download">
          ファイルに ほぞん
        </a>
        {copied && (
          <span className="studio-hint" role="status">
            {copied}
          </span>
        )}
      </div>
      <p className="studio-hint" data-testid="stats-failures-groups">
        新しい順に {failures.length} 件。多いもの: {groups.slice(0, 8).map(([key, count]) => `${key} ×${count}`).join(' ／ ')}
      </p>
      <ul className="stats-recent stats-failures" data-testid="stats-failures">
        {failures.map((f) => (
          <li key={f.id} data-testid="stats-failure">
            <details>
              <summary>
                <span className="stats-dim">{when(f.at)}</span> <b>{KIND_LABEL[f.kind]}</b> {f.stage === 'plan' ? '企画' : failureLabel(f)}
                {f.theme ? `「${f.theme}」` : ''} <span className="stats-email">{labelOf(f.userCode)}</span>
                <span className="stats-failure-error">{f.error}</span>
              </summary>
              {f.description && <p className="stats-dim">説明: {f.description}</p>}
              {f.pose?.text && <p className="stats-dim">じゆうに: {f.pose.text}</p>}
              <ol className="stats-calls">
                {f.calls.map((call, i) => (
                  <li key={i}>
                    <b>
                      {call.step === 'draw' ? '描く' : '文'}（絵 {call.images} 枚）: {call.ok ? '返事あり' : call.blocked ? '内容の決まりで断られた' : '失敗'}
                    </b>
                    {call.error && <div className="stats-failure-error">{call.error}</div>}
                    {call.reply && <pre>{call.reply}</pre>}
                    <pre>{call.prompt}</pre>
                  </li>
                ))}
              </ol>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

export function AdminStats({ session, onClose }: { session: CloudSession; onClose: () => void }) {
  const [stats, setStats] = useState<WireStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('images');
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setStats(await session.backend.adminStats());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }, [session]);
  useEffect(() => {
    void load();
  }, [load]);

  const users = useMemo(() => {
    if (!stats) return [];
    const q = query.trim().toLowerCase();
    const list = stats.users.filter((u) => !q || accountLabel(u).toLowerCase().includes(q) || u.userCode.toLowerCase().includes(q) || (u.account.name ?? '').toLowerCase().includes(q));
    const value = (u: WireStatsUser) => (sort === 'lastAt' ? (u.lastAt ?? 0) : u[sort]);
    return [...list].sort((a, b) => value(b) - value(a));
  }, [stats, query, sort]);
  const recent = useMemo(() => (stats ? stats.recent.filter((j) => !picked || j.userCode === picked) : []), [stats, picked]);
  const codeLabel = useMemo(() => new Map((stats?.users ?? []).map((u) => [u.userCode, accountLabel(u)])), [stats]);

  const t = stats?.totals;
  return (
    <div className="shop-overlay stats-overlay" data-testid="admin-stats">
      <div className="studio-panel stats-panel">
        <CloseX onClick={onClose} testId="stats-close" />
        <div className="stats-head">
          <h2>📊 ぶんせき</h2>
          <div className="studio-row">
            <button type="button" onClick={() => void load()} disabled={busy} data-testid="stats-reload">
              {busy ? 'よみこみ中…' : 'よみなおす'}
            </button>
          </div>
        </div>
        {error && (
          <p className="studio-error" role="status" data-testid="stats-error">
            {error}
          </p>
        )}
        {!stats && !error && <p className="studio-hint">よみこみ中…</p>}
        {stats && t && (
          <>
            <p className="studio-hint" data-testid="stats-at">
              {when(stats.at)} の時点。日ごとの数は UTC の日付（朝 9 時に切り替わる）。
              {stats.truncated && <b> 数が多いので、一部だけを数えています。</b>}
            </p>

            <div className="stats-tiles">
              <Tile testId="stats-users" label="利用者" value={n(t.users)} sub={`Google ${n(t.google)} ・ 匿名 ${n(t.anonymous)}${t.moved ? ` ・ 合わせた ${n(t.moved)}` : ''}`} />
              <Tile testId="stats-jobs" label="頼んだ回数" value={n(t.jobs)} sub={`今日 ${n(t.jobsToday)} ・ 頼んだ人 ${n(t.activeUsers)}`} />
              <Tile testId="stats-images" label="画像の呼び出し" value={n(t.images)} sub={`今日 ${n(t.imagesToday)} / 上限 ${n(stats.limits.perDay)} ・ 7 日 ${n(t.imagesWeek)}`} />
              <Tile testId="stats-tickets" label="チケットの残り（みんな）" value={n(t.tickets)} sub={`無料 ${n(t.free)} ・ 買った ${n(t.bought)}`} />
              <Tile testId="stats-used" label="使ったチケット" value={n(t.ticketsUsed)} sub={`できた ${n(t.kept)} ・ できなかった ${n(t.failed)}`} />
              <Tile testId="stats-paid" label="支払い" value={`${n(t.paid)} 円`} sub={`${n(t.purchases)} 回${t.open ? ` ・ 作っている途中 ${n(t.open)}` : ''}`} />
            </div>

            <div className="stats-charts">
              <DayBars testId="stats-chart-jobs" title="頼んだ回数（日ごと）" days={stats.days} pick={(d) => d.jobs} />
              <DayBars testId="stats-chart-images" title="画像の呼び出し（日ごと）" days={stats.days} pick={(d) => d.images} />
            </div>
            <details className="stats-days">
              <summary>日ごとの表</summary>
              <table>
                <thead>
                  <tr>
                    <th>日</th>
                    <th>頼んだ回数</th>
                    <th>画像の呼び出し</th>
                    <th>頼んだ人</th>
                  </tr>
                </thead>
                <tbody>
                  {[...stats.days].reverse().map((d) => (
                    <tr key={d.day}>
                      <td>{d.day}</td>
                      <td>{n(d.jobs)}</td>
                      <td>{n(d.images)}</td>
                      <td>{n(d.users)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>

            {stats.ai && (
              <>
                <h3>AI の使用量</h3>
                <AiUsage ai={stats.ai} />
              </>
            )}

            <h3>利用者ごと</h3>
            <div className="studio-row stats-filters">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="メール・コードでさがす" aria-label="利用者をさがす" data-testid="stats-search" />
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="ならべかた" data-testid="stats-sort">
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}の多い順
                  </option>
                ))}
              </select>
            </div>
            <div className="stats-table-wrap">
              <table className="stats-table" data-testid="stats-user-table">
                <thead>
                  <tr>
                    <th>アカウント</th>
                    <th>頼んだ</th>
                    <th>画像（今日）</th>
                    <th>できた / だめ</th>
                    <th>チケット残り</th>
                    <th>使った</th>
                    <th>支払い</th>
                    <th>最後</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.userCode} data-testid="stats-user" data-code={u.userCode} aria-selected={picked === u.userCode} onClick={() => setPicked(picked === u.userCode ? null : u.userCode)}>
                      <td className="stats-who">
                        <span className="stats-email">{accountLabel(u)}</span>
                        <span className="stats-code">
                          {u.userCode}
                          {u.admin && <em> 管理者</em>}
                          {u.movedTo && <em> → {u.movedTo} に合わせた</em>}
                          {u.account.name && ` ・ ${u.account.name}`}
                        </span>
                        {u.jobs > 0 && <span className="stats-kinds">{KINDS.filter((k) => u.kinds[k] > 0).map((k) => `${KIND_LABEL[k]} ${u.kinds[k]}`).join(' ・ ')}</span>}
                      </td>
                      <td data-testid="stats-user-jobs">{n(u.jobs)}</td>
                      <td data-testid="stats-user-images">
                        {n(u.images)}
                        <span className="stats-dim">（{n(u.imagesToday)}）</span>
                      </td>
                      <td>
                        {n(u.kept)} / {n(u.failed)}
                      </td>
                      <td data-testid="stats-user-tickets">
                        {n(u.tickets)}
                        {u.bought > 0 && <span className="stats-dim">（買った {n(u.bought)}）</span>}
                      </td>
                      <td>{n(u.ticketsUsed)}</td>
                      <td>{u.purchases ? `${n(u.paid)} 円（${u.purchases} 回）` : '—'}</td>
                      <td className="stats-dim">{when(u.lastAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {users.length === 0 && <p className="studio-hint">見つかりません</p>}
            </div>

            <h3>
              最近の頼み
              {picked && (
                <button type="button" className="stats-unpick" onClick={() => setPicked(null)} data-testid="stats-unpick">
                  {codeLabel.get(picked) ?? picked} だけ ✕
                </button>
              )}
            </h3>
            <ul className="stats-recent" data-testid="stats-recent">
              {recent.map((j, i) => (
                <li key={`${j.userCode}-${j.createdAt}-${i}`} data-testid="stats-job">
                  <span className="stats-dim">{when(j.createdAt)}</span>
                  <span className="stats-email">{codeLabel.get(j.userCode) ?? j.userCode}</span>
                  <span>
                    {KIND_LABEL[j.kind]}「{j.theme || '—'}」
                  </span>
                  <span className="stats-dim">
                    {j.done ? `できた ${j.kept}${j.failed ? ` ・ だめ ${j.failed}` : ''}` : '作っている途中'} ・ {j.free ? '管理者' : `🎫 ${j.tickets}`}
                  </span>
                </li>
              ))}
              {recent.length === 0 && <li className="studio-hint">まだ ありません</li>}
            </ul>
            <h3>つくれなかったもの</h3>
            {stats.failures ? (
              <Failures failures={stats.failures} labelOf={(code) => codeLabel.get(code) ?? code} />
            ) : (
              <p className="studio-hint" data-testid="stats-failures-old">
                サーバーが古い版です（載せ直すと、できなかった頼みの文を ためます）。
              </p>
            )}
            <p className="studio-hint">はじめた日の早い利用者: {stats.users.length ? jstDay.format(Math.min(...stats.users.map((u) => u.createdAt || stats.at))) : '—'}</p>
          </>
        )}
      </div>
    </div>
  );
}
