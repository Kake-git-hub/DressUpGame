/**
 * 「ぶんせき」のタブ: アプリの管理者の「ぶんせき」と同じ数字（利用者・チケット・支払い・AI の使用量・つくれなかったもの）。
 * アプリのサーバーに、合い鍵で聞く（tools/cloud/adminApi.ts の op 'stats'）。読むだけ。
 * PC のスタジオで作った分（このスタジオの生成）は、入っていない。
 */
import { useCallback, useEffect, useState } from 'react';
import { StatsView } from '../appStudio/StatsView';
import type { WireStats } from '../cloud/wire';
import { ApiError, api } from './api';
import type { Status } from './api';
import { CloudSetup } from './CloudPanel';

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function StatsPanel({ status }: { status: Status }) {
  const [stats, setStats] = useState<WireStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cloud = !!status.cloud;

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setStats((await api.cloudStats()).stats);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (cloud) void load();
  }, [cloud, load]);

  if (!cloud) return <CloudSetup testId="stats-setup" title="ぶんせき" lead="アプリの「ぶんせき」の数字を見るには、アプリのサーバーにつなぐ合い鍵の設定が要ります（「利用者の服」と同じ合い鍵です）。" />;

  return (
    <section className="studio-stats" data-testid="studio-stats">
      <div className="row">
        <h2>ぶんせき</h2>
        <button onClick={() => void load()} disabled={busy} data-testid="stats-reload">
          {busy ? '読み込み中…' : '読み直す'}
        </button>
      </div>
      <p className="hint">アプリの利用者が作った分です（アプリの チケット →「ぶんせき」と同じ数字）。この PC のスタジオで作った分は、入っていません。</p>
      {error && (
        <p className="error" role="status" data-testid="stats-error">
          {error}
        </p>
      )}
      {!stats && !error && <p className="hint">読み込み中…</p>}
      {stats && <StatsView stats={stats} />}
    </section>
  );
}
