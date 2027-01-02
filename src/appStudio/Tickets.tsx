/**
 * チケットの画面（ホームの「チケット」から開く、ひとつの画面。閉じるとホームにもどる）。
 *
 * チケットの残り・期限、買う入口（ログインの案内 → 保護者の確認 → パックを選ぶ → 最終確認）、
 * 支払いから戻ったときの知らせ、利用者コード（コピーできる）を、ここにまとめる。
 * ログイン・ログアウトの欄は、ここには置かない（ホームのアカウントのボタンから。v0.75.0）。
 * サブスク（毎月チケットが届く）を申し込んでいれば、その様子と「サブスクをやめる」も、ここに出す。
 * 管理者には、「チケットを配る」「ぶんせき」「といあわせ・ようぼう」も、ここに出す。
 * 「つくる」・ポーズ・アルバムからは、買う画面へは移らない（残りの枚数を出すだけ）。
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatJstDate } from '../cloud/expiry';
import type { CloudSession } from '../cloud/session';
import { copyText } from '../home/share';
import { AdminInquiries } from './AdminInquiries';
import { AdminStats } from './AdminStats';
import { GiftTickets } from './GiftTickets';
import { AdultGate } from './AdultGate';
import type { PayReturn } from './payReturn';
import { Shop } from './Shop';
import { SubSection } from './SubSection';
import { RETURN_TEXT, usePay } from './usePay';
import { t, tx } from '../i18n/t';
import './shop.css';

export interface TicketsProps {
  session: CloudSession;
  onClose: () => void;
  onLogin?: () => void; // ログインの案内から、ホームのアカウントの窓へ（この画面には、ログイン・ログアウトの欄は無い）
  payReturn?: PayReturn | null; // 支払いのページから戻ってきたとき（?pay=done / cancel）
  copy?: (text: string) => Promise<boolean>; // 利用者コードをコピーする（既定は、端末のクリップボード）
}

type CopyState = 'idle' | 'copied' | 'failed';

export function Tickets({ session, onClose, onLogin, payReturn = null, copy = copyText }: TicketsProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { user } = state;
  // 支払い: 買うボタン・戻りの確かめ・お知らせ。保護者の確認は、買うたびに毎回（通った時刻を、最終確認のあと checkout に渡す）
  const pay = usePay(session, payReturn);
  const [buying, setBuying] = useState<'login' | 'gate' | 'shop' | null>(null);
  const [adultAt, setAdultAt] = useState(0);
  const [statsOpen, setStatsOpen] = useState(false); // ぶんせき（管理者だけ）
  const [inquiriesOpen, setInquiriesOpen] = useState(false); // 届いた といあわせ（管理者だけ）
  const [copied, setCopied] = useState<CopyState>('idle');

  // 開いている間は、残りをこまめに聞く。開いたときに、つなぐ（まだなら）
  useEffect(() => {
    session.setFast(true);
    void session.connect();
    return () => session.setFast(false);
  }, [session]);

  // 買う: ログインしていなければ、保護者の確認の前に、ログインの案内（口が用意できないときは、そのまま進む。断られたら Shop が案内する）
  const startBuying = async () => {
    const info = await session.backend.account.prepare().catch(() => null);
    setBuying(info?.kind === 'guest' ? 'login' : 'gate');
  };
  const goLogin = () => {
    setBuying(null);
    // ログインは、ホームのアカウントの窓で（この画面を閉じて、そこへ）
    onLogin?.();
  };
  const copyCode = () => {
    if (!user) return;
    void copy(user.userCode).then(
      (ok) => setCopied(ok ? 'copied' : 'failed'),
      () => setCopied('failed'),
    );
  };

  const problem =
    state.status === 'problem' ? (state.problemCode === 'offline' ? t('{n}（インターネットに つながっているか たしかめて、ひらきなおしてね）', { n: state.problem ?? '' }) : (state.problem ?? t('うまく いかなかったよ'))) : null;
  // 申し込めるサブスク（もう申し込んでいれば、出さない。1 人 1 つ）
  const plan = pay.shop?.sub ? undefined : pay.shop?.plan;
  const canBuy = Boolean(pay.shop?.open && (pay.shop.packs.length > 0 || plan));

  return (
    <div className="studio-screen" data-testid="tickets-screen">
      <div className="studio-panel">
        <header className="studio-header">
          <h2>{t('🎫 チケット')}</h2>
          <button type="button" onClick={onClose} aria-label={t('ホームへ')} data-testid="tickets-close">
            🏠
          </button>
        </header>

        {pay.returned && (
          <p className="shop-banner" data-testid="pay-return" data-status={pay.returned.status}>
            <span>{pay.returned.status === 'paid' ? t('チケットが {added} 枚 ふえました', { added: pay.returned.added }) : RETURN_TEXT[pay.returned.status]}</span>
          </p>
        )}
        {pay.notices.map((n) => (
          <p key={n.id} className="shop-banner" data-testid="pay-notice">
            <span>{n.text}</span>
            <button type="button" onClick={() => pay.dismiss(n.id)} data-testid="pay-notice-ok">
              OK
            </button>
          </p>
        ))}

        {problem ? (
          <p className="studio-error" data-testid="tickets-problem">
            {problem}
          </p>
        ) : !user ? (
          <p className="studio-hint">{t('じゅんびしているよ…')}</p>
        ) : (
          <>
            <section className="tickets-left">
              <p className="tickets-count" data-testid="tickets-count">
                {tx('のこり <b>{tickets}</b> まい', { tickets: user.tickets })}
              </p>
              {user.admin && <p className="studio-hint">{t('管理者（制限なし）')}</p>}
              {user.lots.length > 0 && (
                <ul className="shop-lots tickets-lots" data-testid="tickets-lots">
                  {user.lots.map((lot) => (
                    <li key={lot.expiresAt}>
                      {t('うち {left} まいは {expiresAt}まで', { left: lot.left, expiresAt: formatJstDate(lot.expiresAt) })}
                    </li>
                  ))}
                </ul>
              )}
              {canBuy && (
                <button type="button" className="primary tickets-buy" onClick={() => void startBuying()} data-testid="tickets-buy">
                  {t('チケットを買う')}
                </button>
              )}
              {pay.shop && !canBuy && !pay.shop.sub && (
                <p className="studio-hint" data-testid="tickets-closed">
                  {t('いまは、チケットを 買えません')}
                </p>
              )}
            </section>

            {pay.shop?.sub && <SubSection sub={pay.shop.sub} onCancel={pay.cancelSub} />}

            <section className="tickets-code">
              <h3>{t('利用者コード')}</h3>
              <div className="studio-row">
                <b className="tickets-code-text" data-testid="tickets-user-code">
                  {user.userCode}
                </b>
                <button type="button" onClick={copyCode} data-testid="tickets-code-copy">
                  {t('コピー')}
                </button>
              </div>
              {copied !== 'idle' && (
                <p className="studio-hint" role="status" data-testid="tickets-code-status">
                  {copied === 'copied' ? t('コピーしたよ') : t('コピーできなかったよ。コードを ながおしして、コピーしてね')}
                </p>
              )}
            </section>

            {user.admin && <GiftTickets session={session} />}
            {user.admin && (
              <button type="button" onClick={() => setStatsOpen(true)} data-testid="stats-open">
                {t('📊 ぶんせき（管理者だけ）')}
              </button>
            )}
            {user.admin && (
              <button type="button" onClick={() => setInquiriesOpen(true)} data-testid="admin-inquiries-open">
                {t('💬 といあわせ・ようぼう（管理者だけ）')}
              </button>
            )}
          </>
        )}
      </div>

      {inquiriesOpen && <AdminInquiries session={session} onClose={() => setInquiriesOpen(false)} />}
      {statsOpen && <AdminStats session={session} onClose={() => setStatsOpen(false)} />}

      {buying === 'login' && (
        <div className="shop-overlay" data-testid="shop-login-guide">
          <div className="studio-panel shop-panel">
            <h2>{t('🎫 チケットを買う')}</h2>
            <p data-testid="shop-login-message">{t('ログインすると かえます')}</p>
            <div className="studio-row">
              <button type="button" onClick={() => setBuying(null)} data-testid="shop-login-cancel">
                {t('やめる')}
              </button>
              <button type="button" className="primary" onClick={goLogin} data-testid="shop-login-go">
                {t('ログインへ')}
              </button>
            </div>
          </div>
        </div>
      )}
      {buying === 'gate' && (
        <AdultGate
          onCancel={() => setBuying(null)}
          onPass={() => {
            setAdultAt(Date.now());
            setBuying('shop');
          }}
        />
      )}
      {buying === 'shop' && pay.shop && <Shop backend={session.backend} packs={pay.shop.packs} plan={plan} adultAt={adultAt} onClose={() => setBuying(null)} onLogin={goLogin} />}
    </div>
  );
}
