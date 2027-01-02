/**
 * もらう（アプリの中のブラウザで開いたとき。v0.77.1）: LINE・インスタなどの中のブラウザは、いつものブラウザと保存が別で、
 * ここで もらっても、いつものクローゼットに入らない。いつものブラウザで開いてもらう（サーバーには、つながない）
 */
import { useState } from 'react';
import { copyText } from '../home/share';
import { externalUrl } from './shareLink';
import { inLang, t } from '../i18n/t';

export interface ShareInAppProps {
  app: string; // どのアプリの中か（LINE・Instagram など）
  url: string; // 配るリンク
  onHere: () => void; // このまま、ここで もらう
  onClose: () => void;
  words?: { icon: string; title: string; body: string; here: string }; // 文を替える（コラボ。無ければ、くばる の文）
}
const GIFT_WORDS = inLang({ icon: '🎁', title: 'ふくが とどいたよ', body: 'で もらうと、いつもの クローゼットに はいらないよ。', here: 'このまま ここで もらう' });

export function ShareInApp({ app, url, onHere, onClose, words = GIFT_WORDS }: ShareInAppProps) {
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => setNote((await copyText(url)) ? t('コピーしたよ。いつもの ブラウザに はりつけてね') : t('コピーできなかったよ'));
  return (
    <div className="trade-overlay share-overlay" data-testid="share-inapp">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">{words.icon}</span> {words.title}
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label={t('とじる')} data-testid="share-inapp-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          <p className="trade-big">{t('いつもの ブラウザで ひらいてね')}</p>
          <p className="trade-small">
            {t('ここ（{app} の なか）{body}', { app, body: words.body })}
            <br />
            {t('おとなの ひとに きいてね')}
          </p>
          <div className="trade-row">
            <a className="trade-btn share-link-btn" href={externalUrl(url, navigator.userAgent)} target="_blank" rel="noopener noreferrer" data-testid="share-inapp-open">
              {t('ブラウザで ひらく')}
            </a>
            <button type="button" className="trade-btn plain" onClick={() => void copy()} data-testid="share-inapp-copy">
              {t('リンクを コピー')}
            </button>
          </div>
          {note && (
            <p className="trade-ok" role="status" data-testid="share-inapp-note">
              {note}
            </p>
          )}
          <p className="trade-small share-adult">
            {t('ひらかないときは、がめんの みぎうえ（または みぎした）の「…」や きょうゆうの ボタンから「ブラウザで開く」「Safari で開く」を えらんでね')}
          </p>
          <button type="button" className="share-here" onClick={onHere} data-testid="share-inapp-here">
            {words.here}
          </button>
        </div>
      </div>
    </div>
  );
}
