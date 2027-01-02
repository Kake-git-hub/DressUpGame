/**
 * アカウントの窓（ホームの「ログイン」／名前のボタンを押したときに読み込む。ゲームの最初の読み込みには入れない）。
 *
 * ログイン・ログアウトの欄（Account）は、ここにだけ置く（v0.75.0）。
 * 「つくる」「チケット」など、ほかの画面には置かない（まちがえてログアウトを押さないように）。
 * いちばん下に、規約・お問い合わせと「アカウントを消す」（v0.110.0。ゲストは「この端末で作ったものを消す」）。
 */
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { useEffect, useState } from 'react';
import { browserSettleDeps, leftElsewhere } from '../cloud/account';
import { BackendError } from '../cloud/backend';
import { Account } from './Account';
import { LeaveAccount } from './LeaveAccount';
import { legalHref, LEGAL } from './legal';
import { t } from '../i18n/t';
import './appStudio.css';
import './shop.css';

export interface AccountRootProps {
  session: CloudSession;
  library: Library; // 端末の中の自分の服（ログアウトのとき、このアカウントの服を外す）
  onClose: () => void;
}

export default function AccountRoot({ session, library, onClose }: AccountRootProps) {
  const [leaving, setLeaving] = useState(false); // 「アカウントを消す」の画面
  const [can, setCan] = useState(false); // サーバーが、消せる版か
  const [guest, setGuest] = useState(true);
  useEffect(() => {
    let alive = true;
    void Promise.all([session.backend.canLeave(), session.backend.account.prepare()]).then(
      ([ok, info]) => {
        if (!alive) return;
        setCan(ok);
        setGuest(info.kind !== 'user');
      },
      // ほかの端末で消してあった: この端末も片付ける（つないでいない端末では、ここで初めて分かる）
      (error: unknown) => {
        if (error instanceof BackendError && error.code === 'gone') void leftElsewhere(browserSettleDeps(session.backend, library)).catch(() => undefined);
      },
    );
    return () => {
      alive = false;
    };
  }, [session, library, leaving]);
  return (
    <div className="shop-overlay account-overlay" role="dialog" aria-modal="true" data-testid="account-dialog">
      <div className="studio-panel shop-panel">
        <header className="studio-header">
          <h2>{t('👤 アカウント')}</h2>
          <button type="button" onClick={onClose} aria-label={t('とじる')} data-testid="account-close">
            ✕
          </button>
        </header>
        {leaving ? (
          <LeaveAccount session={session} library={library} onClose={() => setLeaving(false)} />
        ) : (
          <>
            <Account session={session} library={library} />
            <div className="studio-account-foot">
              {LEGAL.filter((l) => l.id !== 'tokushoho')
                .reverse()
                .map((l) => (
                  <a key={l.id} href={legalHref(l.href)} target="_blank" rel="noopener noreferrer" data-testid={`account-link-${l.id}`}>
                    {l.label}
                  </a>
                ))}
              <a href={legalHref('legal/privacy.html#contact')} target="_blank" rel="noopener noreferrer" data-testid="account-link-contact">
                {t('お問い合わせ')}
              </a>
              {can && (
                <button type="button" className="studio-account-leave" onClick={() => setLeaving(true)} data-testid="account-leave">
                  {guest ? t('この端末で作ったものを消す') : t('アカウントを消す')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
