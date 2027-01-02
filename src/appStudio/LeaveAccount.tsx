/**
 * アカウントを消す画面（アカウントの窓の中。v0.110.0）。大人向けの文。
 *
 * 1. サーバーに、消える物の本当の数を聞いて見せる。残る物も書く。聞けなければ、先へ進めない
 * 2. 大人の問い（漢数字の掛け算）に答えると「消す」が押せる。それ以上、難しくしない（Apple の決まり）
 * 3. Apple をつないでいる人は、Apple の画面へ 1 回移る（許可を取り消すため）。戻りは account.ts の completeRedirect が受け取って、消す
 * 4. 消えたら、account.ts の leaveAccount が端末も片付けて、読み込み直す
 */
import { useEffect, useRef, useState } from 'react';
import { browserSettleDeps, LEAVE_REFUSED, LEAVE_UNSURE, leaveAccount, loginMessages } from '../cloud/account';
import type { AccountInfo } from '../cloud/account';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import type { WireLeaveLook } from '../cloud/wire';
import { baseHref } from './legal';
import { gateQuestion } from './unlock';
import { t } from '../i18n/t';

const LOOK_FAILED = 'いまの数を聞けませんでした。インターネットを確かめて、もう一度ひらいてください';

interface Props {
  session: CloudSession;
  library: Library;
  onClose: () => void;
  reload?: () => void;
}

export function LeaveAccount({ session, library, onClose, reload = () => window.location.reload() }: Props) {
  const { backend } = session;
  const [look, setLook] = useState<WireLeaveLook | null>(null);
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [question, setQuestion] = useState(gateQuestion);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0); // 数を聞き直す
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    Promise.all([backend.leaveLook(), backend.account.prepare()]).then(
      ([next, now]) => {
        if (!alive) return;
        setLook(next);
        setInfo(now);
      },
      () => {
        if (alive) setMessage(LOOK_FAILED);
      },
    );
    return () => {
      alive = false;
    };
  }, [backend, round]);

  const guest = info?.kind !== 'user';
  const title = guest ? t('この端末で作ったものを消す') : t('アカウントを消す');
  const apple = info?.kind === 'user' && info.providers.includes('apple');
  const show = (text: string) => {
    if (!mounted.current) return;
    setBusy(false);
    setMessage(text);
  };

  const submit = () => {
    if (!look || busy) return;
    if (Number(answer.trim()) !== question.answer) {
      // まちがえたら、問いを替える
      setAnswer('');
      setQuestion(gateQuestion());
      setMessage(t('答えが違います。もう一度どうぞ。'));
      return;
    }
    setBusy(true);
    setMessage(null);
    if (apple) {
      // 画面が移れば、返らない。返ってきたら、移れなかった・戻るボタンで戻った
      void backend.account.startRedirect('leave', { provider: 'apple' }).then(
        (result) => show(loginMessages('apple')[result.outcome]),
        () => show(loginMessages('apple')['leave-failed']),
      );
      return;
    }
    void leaveAccount(browserSettleDeps(backend, library, reload), { bought: look.bought }).then(
      (refused) => {
        if (!refused) return; // 読み込み直すので、待ちのまま
        show(LEAVE_REFUSED[refused]);
        if (refused === 'paid' && mounted.current) {
          setAnswer('');
          setLook(null);
          setRound((n) => n + 1);
        }
      },
      () => show(LEAVE_UNSURE),
    );
  };

  return (
    <form
      className="studio-leave"
      data-testid="leave-account"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h3 data-testid="leave-title">{info ? title : t('消す')}</h3>
      {look && info && (
        <>
          <p>
            {t('消すと、')}<strong>{t('元に戻せません')}</strong>。
          </p>
          <section>
            <h4>{t('消えるもの')}</h4>
            <ul data-testid="leave-gone">
              <li>
                {t('作った服 {items} 点・写真 {photos} 枚', { items: look.items, photos: look.photos })}
              </li>
              <li>
                {t('チケット {tickets} 枚', { tickets: look.tickets })}{look.bought > 0 && t('（うち、買った分 {bought} 枚。返金はありません）', { bought: look.bought })}
              </li>
              <li>{t('ひろばのドール・コメント・おてがみ')}</li>
              {look.room && <li>{t('あなたが作った ひろば（あいことば {room}）。ほかの人のドールも、いっしょに消えます', { room: look.room })}</li>}
              {!guest && <li>{t('ログインの情報（名前・メールアドレス・番号）')}</li>}
            </ul>
          </section>
          {look.sub && (
            <section data-testid="leave-sub">
              <h4>{t('サブスク')}</h4>
              <ul>
                <li>{t('いますぐ止まり、つぎのお支払いはありません（日割りの返金もありません）')}</li>
              </ul>
            </section>
          )}
          <section>
            <h4>{t('残るもの')}</h4>
            <ul>
              <li>{t('お友だちに わたした服・いっしょの写真（お友だちのもの）')}</li>
              <li>{t('購入の記録（帳簿のため。名前やメールアドレスは入っていません）')}</li>
              <li>
                {t('くわしくは、')}
                <a href={baseHref('legal/privacy.html#delete')} target="_blank" rel="noopener noreferrer">
                  {t('プライバシーポリシー')}
                </a>
              </li>
            </ul>
          </section>
          {look.admin ? (
            <p className="studio-account-message">{LEAVE_REFUSED.admin}</p>
          ) : (
            <label className="studio-gate-question">
              <span data-testid="leave-question">{question.text}</span>
              <input inputMode="numeric" autoComplete="off" value={answer} onChange={(e) => setAnswer(e.target.value.replace(/[^0-9]/g, ''))} placeholder={t('数字で答える')} disabled={busy} data-testid="leave-answer" />
            </label>
          )}
          {apple && !look.admin && <p className="studio-hint">{t('「消す」を押すと、Apple の画面へ 1 回移ります。そこで確認すると、消えます。')}</p>}
        </>
      )}
      {!look && !message && <p className="studio-hint">{t('準備しています…')}</p>}
      {busy && <p className="studio-hint">{t('消しています。このまま、お待ちください…')}</p>}
      {message && (
        <p className="studio-account-message" role="status" data-testid="leave-message">
          {message}
        </p>
      )}
      <div className="studio-row">
        <button type="button" onClick={onClose} disabled={busy} data-testid="leave-cancel">
          {t('やめる')}
        </button>
        {look && !look.admin && (
          <button type="submit" className="studio-leave-yes" disabled={busy || !answer.trim()} data-testid="leave-yes">
            {t('消す')}
          </button>
        )}
      </div>
    </form>
  );
}
