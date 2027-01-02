/**
 * 「といあわせ・ようぼう」の窓（v0.112.0）: ホームのいちばん下の吹き出しから開く。作者に届くだけで、アプリの中での返事は無い。
 * メールアドレスの欄は、ログインのアドレスが分からない人（ログインしていない・Apple だけ）にだけ出す（書かなくてもいい）。使うときだけ読み込む。
 */
import { useEffect, useState } from 'react';
import { baseHref } from '../appStudio/legal';
import type { StudioBackend } from '../cloud/backend';
import { INQUIRY_MAX } from '../cloud/wire';
import { CloseX } from '../components/CloseX';
import { APP_VERSION } from '../version';
import { inLang, t } from '../i18n/t';
import './home.css';
import './inquiry.css';

export interface InquiryAskProps {
  backend: Pick<StudioBackend, 'sendInquiry' | 'account'>;
  onClose: () => void;
}

const SAID = inLang({ limit: 'きょうは もう おくれないよ。ログインすると、なんかいでも おくれるよ', mail: 'メールアドレスを もういちど たしかめてね', refused: 'おくれなかったよ。みじかくして、ためしてね' });

export function InquiryAsk({ backend, onClose }: InquiryAskProps) {
  const [text, setText] = useState('');
  const [mail, setMail] = useState('');
  const [known, setKnown] = useState<boolean | null>(null); // ログインのメールアドレスが分かる人か（null = まだ分からない）
  const [step, setStep] = useState<'write' | 'busy' | 'sent'>('write');
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false); // つながらない・サーバーが古い: メールの道も出す
  useEffect(() => {
    let alive = true;
    backend.account.prepare().then(
      (info) => alive && setKnown(info.kind === 'user' && info.email !== ''),
      () => alive && setKnown(false),
    );
    return () => {
      alive = false;
    };
  }, [backend]);

  const length = [...text.trim()].length;
  const send = async () => {
    if (step !== 'write' || length === 0 || length > INQUIRY_MAX) return;
    setStep('busy');
    setError(null);
    setFailed(false);
    try {
      const typed = mail.trim();
      const status = await backend.sendInquiry({ text: text.trim(), ...(known !== true && typed ? { mail: typed } : {}), version: APP_VERSION, device: navigator.userAgent });
      if (status === 'ok') return setStep('sent');
      setError(t(SAID[status]));
    } catch {
      setError(t('うまく おくれなかったよ。すこし まってから、ためしてね'));
      setFailed(true);
    }
    setStep('write');
  };

  return (
    <div className="home-share-overlay home-notice-overlay" role="dialog" aria-modal="true" aria-label={t('といあわせ・ようぼう')} data-testid="inquiry">
      <form
        className="home-share-panel nick-panel inquiry-panel"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <CloseX onClick={onClose} testId="inquiry-close" disabled={step === 'busy'} />
        <h2 className="nick-title">{t('💬 といあわせ・ようぼう')}</h2>
        {step === 'sent' ? (
          <>
            <p className="nick-text" role="status" data-testid="inquiry-sent">
              {t('おくったよ。ありがとう！')}
            </p>
            <div className="home-share-actions">
              <button type="button" className="primary" onClick={onClose} data-testid="inquiry-done">
                {t('とじる')}
              </button>
            </div>
          </>
        ) : (
          <>
            <textarea className="inquiry-text" value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder={t('こまったこと・ほしいものを かいてね')} aria-label={t('といあわせ・ようぼう')} data-testid="inquiry-text" />
            <p className={length > INQUIRY_MAX ? 'nick-count over' : 'nick-count'}>
              {t('{max} もじ まで（{n}）', { max: INQUIRY_MAX, n: length })}
            </p>
            {known === false && (
              <label className="inquiry-mail">
                {t('おへんじが ほしいときの メールアドレス（かかなくても いいよ）')}
                <input type="email" value={mail} onChange={(event) => setMail(event.target.value)} maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false} data-testid="inquiry-mail" />
              </label>
            )}
            <p className="inquiry-note" data-testid="inquiry-note">
              {known === false ? t('アプリを つくった ひとに とどくよ。おへんじは、ひつような ときだけ、かいてくれた メールアドレスに おくるよ。') : t('アプリを つくった ひとに とどくよ。おへんじは、ひつような ときだけ、ログインしている メールアドレスに おくるよ。')}
            </p>
            <p className="inquiry-note">{t('なまえ・じゅうしょ・でんわばんごうは かかないでね。アプリの ばんごうと、たんまつの しゅるいも いっしょに とどくよ。')}</p>
            {error && (
              <p className="nick-error" role="alert" data-testid="inquiry-error">
                {error}
              </p>
            )}
            {failed && (
              <a className="inquiry-contact" href={baseHref('legal/privacy.html#contact')} target="_blank" rel="noopener noreferrer" data-testid="inquiry-contact">
                {t('メールで おくる')}
              </a>
            )}
            <div className="home-share-actions">
              <button type="submit" className="primary" disabled={step === 'busy' || length === 0 || length > INQUIRY_MAX} data-testid="inquiry-send">
                {step === 'busy' ? t('おくっているよ…') : t('おくる')}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

export default InquiryAsk;
