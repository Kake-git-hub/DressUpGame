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
import './shop.css';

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
const REFUSED: Record<string, string> = {
  login: 'Google で ログインすると かえます',
  closed: 'いまは、チケットを かえません',
  pack: 'このパックは、いまは かえません。もどって えらびなおしてね',
  subscribed: 'もう サブスクに もうしこんでいます。「チケット」の画面を ひらきなおしてね',
  limit: 'きょうは、これいじょう お支払いの ページを つくれません。あしたに なってから ためしてね',
};
const FAILED = '支払いの ページを ひらけませんでした。インターネットを たしかめて、もう一度 ためしてね';
const LEGAL = [
  { id: 'tokushoho', href: 'legal/tokushoho.html', label: '特定商取引法に基づく表記' },
  { id: 'terms', href: 'legal/terms.html', label: '利用規約' },
  { id: 'privacy', href: 'legal/privacy.html', label: 'プライバシーポリシー' },
];
const yen = (n: number) => `${n.toLocaleString('ja-JP')} 円`;
const perTicket = (p: Pack) => `1 枚 ${yen(Math.round(p.price / p.tickets))}`;
const baseHref = (path: string) => `${import.meta.env.BASE_URL}${path}`;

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
      setMessage({ text: reason && REFUSED[reason] ? REFUSED[reason] : reason === 'other' ? REFUSED.closed : FAILED, login: reason === 'login' });
      setBusy(false);
    }
  };

  return (
    <div className="shop-overlay" data-testid="shop">
      <div className="studio-panel shop-panel">
        <CloseX onClick={onClose} testId="shop-close" />
        {!pack ? (
          <>
            <h2>🎫 チケットを買う</h2>
            <p className="studio-note">チケット 1 枚で、服を 1 点 作れます。どれに しますか？</p>
            <div className="shop-packs">
              {packs.map((p) => (
                <button key={p.id} type="button" className="shop-pack" onClick={() => choose(p, false)} data-testid={`shop-pack-${p.id}`}>
                  <b>{p.tickets} 枚</b>
                  <span>{yen(p.price)}</span>
                  <small>{perTicket(p)}</small>
                </button>
              ))}
            </div>
            {plan && (
              <>
                <h3>まいつき とどく（サブスク）</h3>
                <div className="shop-packs">
                  <button type="button" className="shop-pack shop-plan" onClick={() => choose(plan, true)} data-testid="shop-plan">
                    <b>毎月 {plan.tickets} 枚</b>
                    <span>月 {yen(plan.price)}</span>
                    <small>{perTicket(plan)}</small>
                  </button>
                </div>
                <p className="studio-hint">自動で つづきます。いつでも やめられます。</p>
              </>
            )}
          </>
        ) : (
          <>
            <h2>ごちゅうもんの 内容</h2>
            <p className="studio-hint">支払いへ進む前に、よく読んでください。</p>
            <dl className="shop-confirm" data-testid="shop-confirm">
              <dt>ご購入</dt>
              <dd>{monthly ? `サブスク: 毎月 チケット ${pack.tickets} 枚（服 ${pack.tickets} 点ぶん）` : `チケット ${pack.tickets} 枚（服 ${pack.tickets} 点ぶん）`}</dd>
              <dt>代金</dt>
              <dd>{monthly ? `税込 月 ${yen(pack.price)}（1 年 つづけると ${yen(pack.price * 12)}）` : `税込 ${yen(pack.price)}`}</dd>
              <dt>支払い</dt>
              <dd>
                クレジットカードなど（Stripe のページで入力します）。
                {monthly ? '1 回めは、その場で確定します。2 回めからは、毎月 同じ日ごろに、自動で支払います（月の長さで、数日 早まることがあります。つぎの日は、「チケット」の画面に 出ます）' : '支払いは、その場で確定します'}
              </dd>
              {monthly && (
                <>
                  <dt>つづく期間</dt>
                  <dd>期間の決まりは ありません。やめるまで、毎月 自動で つづきます</dd>
                  <dt>やめ方</dt>
                  <dd>「🎫 チケット」の画面の「サブスクをやめる」から、いつでも やめられます。つぎの支払いから 止まります（日割りの 返金は ありません）。とどいた チケットは、期限まで 使えます</dd>
                </>
              )}
              <dt>お渡し</dt>
              <dd>{monthly ? `1 回めの支払いのあと、すぐに ${pack.tickets} 枚。そのあとは、毎月の支払いのたびに ${pack.tickets} 枚` : '支払いのあと、すぐに使えます'}</dd>
              <dt>有効期限</dt>
              <dd data-testid="shop-until">{monthly ? `とどいた日から 6 か月（1 回めの分は ${until}まで）。過ぎると使えません。あまった分は、つぎの月も使えます` : `買った日から 6 か月（${until}まで）。過ぎると使えません`}</dd>
              <dt>返品・返金</dt>
              <dd>買ったあとの 返品・返金はできません。服が できあがらなかった（「つくれなかったよ」と出た）ときだけ、その分の チケットは 自動で戻ります。服は AI が作るので、毎回ちがいます。できあがった服が 思っていたものと ちがっても、チケットは 戻りません。不具合のときは、ご連絡ください</dd>
            </dl>
            <p className="shop-links">
              {LEGAL.map((l, i) => (
                <span key={l.id}>
                  {i > 0 && ' ・ '}
                  <a href={baseHref(l.href)} target="_blank" rel="noopener noreferrer" data-testid={`shop-link-${l.id}`}>
                    {l.label}
                  </a>
                </span>
              ))}
            </p>
            <label className="studio-check">
              <input type="checkbox" checked={agreed !== null} onChange={(e) => setAgreed(e.target.checked ? Date.now() : null)} data-testid="shop-agree" /> 上の内容と利用規約に同意します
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
                もどる
              </button>
              {message?.login && onLogin ? (
                <button type="button" className="primary" onClick={onLogin} data-testid="shop-login">
                  ログインへ
                </button>
              ) : (
                <button type="button" className="primary" onClick={() => void pay()} disabled={agreed === null || busy} data-testid="shop-pay">
                  {busy ? 'ひらいています…' : '支払いへ進む'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
