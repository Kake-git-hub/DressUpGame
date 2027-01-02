/**
 * 申し込んでいるサブスク（毎月チケットが届く）の様子と、「サブスクをやめる」。「チケット」の画面に出す
 *
 * やめるのは、確かめてから。ふつうは、次の支払いの日で終わる（ending）。支払いができていないとき（late）は、すぐ終わる。
 */
import { useState } from 'react';
import { formatJstDate } from '../cloud/expiry';
import type { WireSub } from '../cloud/wire';
import { t, tx } from '../i18n/t';
import { lang } from '../i18n/lang';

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
      <h3>{t('まいつきの チケット（サブスク）')}</h3>
      <p>
        {tx('まいつき <b>{tickets}</b> まい（月 {price} 円）', { tickets: sub.tickets, price: sub.price.toLocaleString('ja-JP') })}
      </p>
      <p className="studio-hint" data-testid="sub-next">
        {sub.state === 'active' && t('つぎは {day}に お支払いを して、とどきます', { day })}
        {sub.state === 'ending' && t('{day}で おわります。もう お支払いは ありません。とどいた チケットは、期限まで つかえます', { day })}
        {sub.state === 'late' && t('お支払いが できませんでした。お支払いが できるまで、チケットは とどきません。カードを かえるときは、「サブスクをやめる」を おしてから、もう一度 もうしこんでください')}
      </p>
      {sub.state !== 'ending' && !asking && (
        <button type="button" onClick={() => setAsking(true)} data-testid="sub-cancel">
          {t('サブスクをやめる')}
        </button>
      )}
      {sub.state !== 'ending' && asking && (
        <div className="tickets-sub-confirm" data-testid="sub-confirm">
          <p>{t('サブスクを やめますか？')}{' '}{sub.state === 'late' ? t('いますぐ 止まります。') : t('つぎの お支払い（{day}）から 止まります。', { day })}{lang() === 'en' && ' '}{t('とどいた チケットは、期限まで つかえます。')}</p>
          {failed && (
            <p className="studio-error" data-testid="sub-error">
              {t('やめられませんでした。インターネットを たしかめて、もう一度 ためしてね')}
            </p>
          )}
          <div className="studio-row">
            <button type="button" onClick={() => setAsking(false)} disabled={busy} data-testid="sub-keep">
              {t('つづける')}
            </button>
            <button type="button" onClick={() => void stop()} disabled={busy} data-testid="sub-stop">
              {busy ? t('やめています…') : t(lang() === 'en' ? 'サブスクをやめる' : 'やめる')}{/* 英語の Cancel は「もどる」とも読めるので、はっきり書く */}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
