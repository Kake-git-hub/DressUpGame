/**
 * 申し込んでいるサブスク（毎月チケットが届く）の様子と、「サブスクをやめる」。「チケット」の画面に出す
 *
 * やめるのは、確かめてから。ふつうは、次の支払いの日で終わる（ending）。支払いができていないとき（late）は、すぐ終わる。
 */
import { useState } from 'react';
import { formatJstDate } from '../cloud/expiry';
import type { WireSub } from '../cloud/wire';

export interface SubSectionProps {
  sub: WireSub;
  onCancel: () => Promise<void>; // 失敗したら、投げる
}

export function SubSection({ sub, onCancel }: SubSectionProps) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const day = formatJstDate(sub.nextAt);

  const stop = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onCancel();
      setAsking(false);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  return (
    <section className="tickets-sub" data-testid="sub-section" data-state={sub.state}>
      <h3>まいつきの チケット（サブスク）</h3>
      <p>
        まいつき <b>{sub.tickets}</b> まい（月 {sub.price.toLocaleString('ja-JP')} 円）
      </p>
      <p className="studio-hint" data-testid="sub-next">
        {sub.state === 'active' && `つぎは ${day}に お支払いを して、とどきます`}
        {sub.state === 'ending' && `${day}で おわります。もう お支払いは ありません。とどいた チケットは、期限まで つかえます`}
        {sub.state === 'late' && 'お支払いが できませんでした。お支払いが できるまで、チケットは とどきません。カードを かえるときは、「サブスクをやめる」を おしてから、もう一度 もうしこんでください'}
      </p>
      {sub.state !== 'ending' && !asking && (
        <button type="button" onClick={() => setAsking(true)} data-testid="sub-cancel">
          サブスクをやめる
        </button>
      )}
      {sub.state !== 'ending' && asking && (
        <div className="tickets-sub-confirm" data-testid="sub-confirm">
          <p>サブスクを やめますか？ {sub.state === 'late' ? 'いますぐ 止まります。' : `つぎの お支払い（${day}）から 止まります。`}とどいた チケットは、期限まで つかえます。</p>
          {failed && (
            <p className="studio-error" data-testid="sub-error">
              やめられませんでした。インターネットを たしかめて、もう一度 ためしてね
            </p>
          )}
          <div className="studio-row">
            <button type="button" onClick={() => setAsking(false)} disabled={busy} data-testid="sub-keep">
              つづける
            </button>
            <button type="button" onClick={() => void stop()} disabled={busy} data-testid="sub-stop">
              {busy ? 'やめています…' : 'やめる'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
