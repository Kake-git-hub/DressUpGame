/**
 * ぶんせき（管理者だけに出る。Google でログインした管理者の端末だけで開ける）。
 * どの利用者（Google のアカウント）が何回頼んで、画像の AI を何回呼んだか。チケットの残り・支払い・最近の頼み。
 * 中身はサーバーが数える（tools/cloud/analytics.ts）。この画面は読むだけ。数字を出す所は StatsView.tsx（PC のスタジオも使う）。
 */
import { CloseX } from '../components/CloseX';
import { useCallback, useEffect, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import type { WireStats } from '../cloud/wire';
import { StatsView } from './StatsView';
import './adminStats.css';

const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));

export function AdminStats({ session, onClose }: { session: CloudSession; onClose: () => void }) {
  const [stats, setStats] = useState<WireStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
        {stats && <StatsView stats={stats} />}
      </div>
    </div>
  );
}
