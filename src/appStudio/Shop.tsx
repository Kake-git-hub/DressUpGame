/**
 * チケットを買う: パックを選ぶ → 最終確認 → 支払いのページへ（同じ画面のまま移る）
 *
 * サブスク（毎月チケットが届く。plan）も、同じ道を通る。最終確認に、自動で続くこと・毎月の代金・やめ方を足す。
 * 最終確認は、特定商取引法 12 条の 6（最終確認画面）の項目をすべて出す。この画面を通さずに、支払いへは進めない。
 * 同意の印を付けるまで「支払いへ進む」は押せない。保護者の確認（AdultGate）は、呼ぶ側が毎回済ませ、通った時刻を adultAt で渡す。
 * 文言は仮（作者の了承を得てから売り始める）。カード・金額・支払いの番号は、きろくに書かない。
 */
import { CloseX } from '../components/CloseX';
import { useEffect, useMemo, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { StudioBackend } from '../cloud/backend';
import { addMonthsJst, formatJstDate, LOT_MONTHS } from '../cloud/expiry';
import type { WireShop } from '../cloud/wire';
import { diag } from '../services/diag';
import { rememberSession } from './payReturn';
import { inLang, t, tx } from '../i18n/t';
import './shop.css';
import { legalHref, LEGAL } from './legal';
import { lang } from '../i18n/lang';

export type Pack = WireShop['packs'][number];

export interface ShopProps {
  backend: StudioBackend;
  packs: Pack[];
  plan?: Pack; // 申し込めるサブスク（毎月 tickets 枚・税込 price 円）。無ければ出さない
  adultAt: number; // 保護者の確認を通った時刻
  onClose: () => void;
  onLogin?: () => void; // ログインが要るとき、ログインの欄へ案内する
  go?: (url: string) => void; // 支払いのページへ移る（既定は location.assign）
}

// 断られたときの文（サーバーの理由 → 画面の文）
const REFUSED: Record<string, string> = inLang({
  login: 'ログインすると かえます',
  closed: 'いまは、チケットを かえません',
  pack: 'このパックは、いまは かえません。もどって えらびなおしてね',
  subscribed: 'もう サブスクに もうしこんでいます。「チケット」の画面を ひらきなおしてね',
  limit: 'きょうは、これいじょう お支払いの ページを つくれません。あしたに なってから ためしてね',
});
const FAILED = '支払いの ページを ひらけませんでした。インターネットを たしかめて、もう一度 ためしてね';
const yen = (n: number) => t('{n} 円', { n: n.toLocaleString('ja-JP') });
const perTicket = (p: Pack) => t('1 枚 {round}', { round: yen(Math.round(p.price / p.tickets)) });

export function Shop({ backend, packs, plan, adultAt, onClose, onLogin, go = (url) => window.location.assign(url) }: ShopProps) {
  const [pack, setPack] = useState<Pack | null>(null); // 選んだもの（パックか、サブスク）
  const [monthly, setMonthly] = useState(false); // 選んだのは、サブスク
  const [agreed, setAgreed] = useState<number | null>(null); // 同意の印を付けた時刻
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; login: boolean } | null>(null);
  // 有効期限: 買った日から 6 か月（日本時間）。最終確認を出した時刻から数える
  const until = useMemo(() => formatJstDate(addMonthsJst(Date.now(), LOT_MONTHS)), [pack]); // eslint-disable-line react-hooks/exhaustive-deps

  // 支払いのページから「もどる」で戻ると、ページが（bfcache から）そのまま出される。押せなくなったままにしない
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  const choose = (chosen: Pack, sub: boolean) => {
    setPack(chosen);
    setMonthly(sub);
  };
  const pay = async () => {
    if (!pack || agreed === null || busy) return;
    const op = monthly ? 'subscribe' : 'checkout';
    setBusy(true);
    setMessage(null);
    try {
      const made = await (monthly ? backend.subscribe(pack.id, adultAt, agreed) : backend.checkout(pack.id, adultAt, agreed));
      diag.note('pay', op, 'ok');
      rememberSession(made.session);
      go(made.url);
    } catch (error) {
      const reason = error instanceof BackendError ? error.payRefusal : undefined;
      diag.note('pay', op, reason ? `refused reason=${reason}` : 'failed');
      setMessage({ text: reason && REFUSED[reason] ? REFUSED[reason] : reason === 'other' ? REFUSED.closed : t(FAILED), login: reason === 'login' });
      setBusy(false);
    }
  };

  return (
    <div className="shop-overlay" data-testid="shop">
      <div className="studio-panel shop-panel">
        <CloseX onClick={onClose} testId="shop-close" />
        {!pack ? (
          <>
            <h2>{t('🎫 チケットを買う')}</h2>
            <p className="studio-note">{t('チケット 1 枚で、服を 1 点 作れます。どれに しますか？')}</p>
            <div className="shop-packs">
              {packs.map((p) => (
                <button key={p.id} type="button" className="shop-pack" onClick={() => choose(p, false)} data-testid={`shop-pack-${p.id}`}>
                  {tx('<b>{tickets} 枚</b>', { tickets: p.tickets })}
                  <span>{yen(p.price)}</span>
                  <small>{perTicket(p)}</small>
                </button>
              ))}
            </div>
            {plan && (
              <>
                <h3>{t('まいつき とどく（サブスク）')}</h3>
                <div className="shop-packs">
                  <button type="button" className="shop-pack shop-plan" onClick={() => choose(plan, true)} data-testid="shop-plan">
                    {tx('<b>毎月 {tickets} 枚</b>', { tickets: plan.tickets })}
                    <span>{t('月 {price}', { price: yen(plan.price) })}</span>
                    <small>{perTicket(plan)}</small>
                  </button>
                </div>
                <p className="studio-hint">{t('自動で つづきます。いつでも やめられます。')}</p>
              </>
            )}
          </>
        ) : (
          <>
            <h2>{t('ごちゅうもんの 内容')}</h2>
            <p className="studio-hint">{t('支払いへ進む前に、よく読んでください。')}</p>
            <dl className="shop-confirm" data-testid="shop-confirm">
              <dt>{t('ご購入')}</dt>
              <dd>{monthly ? t('サブスク: 毎月 チケット {tickets} 枚（服 {tickets2} 点ぶん）', { tickets: pack.tickets, tickets2: pack.tickets }) : t('チケット {tickets} 枚（服 {tickets2} 点ぶん）', { tickets: pack.tickets, tickets2: pack.tickets })}</dd>
              <dt>{t('代金')}</dt>
              <dd>{monthly ? t('税込 月 {price}（1 年 つづけると {n}）', { price: yen(pack.price), n: yen(pack.price * 12) }) : t('税込 {price}', { price: yen(pack.price) })}</dd>
              <dt>{t('支払い')}</dt>
              <dd>
                {t('クレジットカードなど（Stripe のページで入力します）。')}{lang() === 'en' && ' '}
                {monthly ? t('1 回めは、その場で確定します。2 回めからは、毎月 同じ日ごろに、自動で支払います（月の長さで、数日 早まることがあります。つぎの日は、「チケット」の画面に 出ます）') : t('支払いは、その場で確定します')}
              </dd>
              {monthly && (
                <>
                  <dt>{t('つづく期間')}</dt>
                  <dd>{t('期間の決まりは ありません。やめるまで、毎月 自動で つづきます')}</dd>
                  <dt>{t('やめ方')}</dt>
                  <dd>{t('「🎫 チケット」の画面の「サブスクをやめる」から、いつでも やめられます。つぎの支払いから 止まります（日割りの 返金は ありません）。とどいた チケットは、期限まで 使えます')}</dd>
                </>
              )}
              <dt>{t('お渡し')}</dt>
              <dd>{monthly ? t('1 回めの支払いのあと、すぐに {tickets} 枚。そのあとは、毎月の支払いのたびに {tickets2} 枚', { tickets: pack.tickets, tickets2: pack.tickets }) : t('支払いのあと、すぐに使えます')}</dd>
              <dt>{t('有効期限')}</dt>
              <dd data-testid="shop-until">{monthly ? t('とどいた日から 6 か月（1 回めの分は {until}まで）。過ぎると使えません。あまった分は、つぎの月も使えます', { until }) : t('買った日から 6 か月（{until}まで）。過ぎると使えません', { until })}</dd>
              <dt>{t('返品・返金')}</dt>
              <dd>{t('買ったあとの 返品・返金はできません。服が できあがらなかった（「つくれなかったよ」と出た）ときだけ、その分の チケットは 自動で戻ります。服は AI が作るので、毎回ちがいます。できあがった服が 思っていたものと ちがっても、チケットは 戻りません。不具合のときは、ご連絡ください')}</dd>
            </dl>
            <p className="shop-links">
              {LEGAL.map((l, i) => (
                <span key={l.id}>
                  {i > 0 && ' ・ '}
                  <a href={legalHref(l.href)} target="_blank" rel="noopener noreferrer" data-testid={`shop-link-${l.id}`}>
                    {l.label}
                  </a>
                </span>
              ))}
            </p>
            <label className="studio-check">
              <input type="checkbox" checked={agreed !== null} onChange={(e) => setAgreed(e.target.checked ? Date.now() : null)} data-testid="shop-agree" />{' '}{t('上の内容と利用規約に同意します')}
            </label>
            {message && (
              <p className="studio-error" data-testid="shop-message">
                {message.text}
              </p>
            )}
            <div className="studio-row">
              <button
                type="button"
                onClick={() => {
                  setPack(null);
                  setAgreed(null);
                  setMessage(null);
                }}
                disabled={busy}
                data-testid="shop-back"
              >
                {t('もどる')}
              </button>
              {message?.login && onLogin ? (
                <button type="button" className="primary" onClick={onLogin} data-testid="shop-login">
                  {t('ログインへ')}
                </button>
              ) : (
                <button type="button" className="primary" onClick={() => void pay()} disabled={agreed === null || busy} data-testid="shop-pay">
                  {busy ? t('ひらいています…') : t('支払いへ進む')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
