/**
 * 「なまえを きめてね」の札（v0.103.0）: ログインしているのに、まだ なまえ（ひろば・コラボに出る名前）を決めていない人に、ホームで出す。
 * 決めるまで閉じられない。アカウントの窓の「なまえを かえる」からも使う（onClose があるので、やめられる）。使うときだけ読み込む。
 */
import { useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { NICK_MAX } from '../cloud/wire';
import { CloseX } from '../components/CloseX';
import { t } from '../i18n/t';
import './home.css';

export interface NickAskProps {
  backend: StudioBackend;
  now?: string; // いまの なまえ（変えるとき）
  onDone: () => void;
  onClose?: () => void; // 無ければ、決めるまで閉じられない
}

export function NickAsk({ backend, now = '', onDone, onClose }: NickAskProps) {
  const [typed, setTyped] = useState(now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nick = typed.trim();
  const tooLong = [...nick].length > NICK_MAX;

  const save = async () => {
    if (busy || nick === '' || tooLong) return;
    setBusy(true);
    setError(null);
    try {
      const status = await backend.setNick(nick);
      if (status === 'ok') return onDone();
      setError(status === 'guest' ? t('ログインしてから、ためしてね') : t('この なまえは つかえないよ'));
    } catch {
      setError(t('うまく いかなかったよ。もういちど ためしてね'));
    }
    setBusy(false);
  };

  return (
    <div className="home-share-overlay home-notice-overlay" role="dialog" aria-modal="true" aria-label={t('なまえを きめる')} data-testid="nick-ask">
      <form
        className="home-share-panel nick-panel"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {onClose && <CloseX onClick={onClose} testId="nick-close" disabled={busy} />}
        <h2 className="nick-title">{onClose ? t('なまえを かえる') : t('なまえを きめてね')}</h2>
        <p className="nick-text">{t('ひろばや コラボで、ともだちに みえるよ。ほんとうの なまえじゃなくて いいよ')}</p>
        <input className="nick-input" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" placeholder={t('なまえ')} aria-label={t('なまえ')} data-testid="nick-input" />
        <p className={tooLong ? 'nick-count over' : 'nick-count'} data-testid="nick-count">
          {t('{max} もじ まで（{n}）', { max: NICK_MAX, n: [...nick].length })}
        </p>
        {error && (
          <p className="nick-error" role="alert" data-testid="nick-error">
            {error}
          </p>
        )}
        <div className="home-share-actions">
          <button type="submit" className="primary" disabled={busy || nick === '' || tooLong} data-testid="nick-save">
            {busy ? t('おくっているよ…') : t('これに する')}
          </button>
        </div>
      </form>
    </div>
  );
}

export default NickAsk;
