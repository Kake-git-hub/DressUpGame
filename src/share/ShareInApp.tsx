/**
 * もらう（アプリの中のブラウザで開いたとき。v0.77.1）: LINE・インスタなどの中のブラウザは、いつものブラウザと保存が別で、
 * ここで もらっても、いつものクローゼットに入らない。いつものブラウザで開いてもらう（サーバーには、つながない）
 */
import { useState } from 'react';
import { copyText } from '../home/share';
import { externalUrl } from './shareLink';

export interface ShareInAppProps {
  app: string; // どのアプリの中か（LINE・Instagram など）
  url: string; // 配るリンク
  onHere: () => void; // このまま、ここで もらう
  onClose: () => void;
  words?: { icon: string; title: string; body: string; here: string }; // 文を替える（コラボ。無ければ、くばる の文）
}
const GIFT_WORDS = { icon: '🎁', title: 'ふくが とどいたよ', body: 'で もらうと、いつもの クローゼットに はいらないよ。', here: 'このまま ここで もらう' };

export function ShareInApp({ app, url, onHere, onClose, words = GIFT_WORDS }: ShareInAppProps) {
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => setNote((await copyText(url)) ? 'コピーしたよ。いつもの ブラウザに はりつけてね' : 'コピーできなかったよ');
  return (
    <div className="trade-overlay share-overlay" data-testid="share-inapp">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">{words.icon}</span> {words.title}
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label="とじる" data-testid="share-inapp-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          <p className="trade-big">いつもの ブラウザで ひらいてね</p>
          <p className="trade-small">
            ここ（{app} の なか）{words.body}
            <br />
            おとなの ひとに きいてね
          </p>
          <div className="trade-row">
            <a className="trade-btn share-link-btn" href={externalUrl(url, navigator.userAgent)} target="_blank" rel="noopener noreferrer" data-testid="share-inapp-open">
              ブラウザで ひらく
            </a>
            <button type="button" className="trade-btn plain" onClick={() => void copy()} data-testid="share-inapp-copy">
              リンクを コピー
            </button>
          </div>
          {note && (
            <p className="trade-ok" role="status" data-testid="share-inapp-note">
              {note}
            </p>
          )}
          <p className="trade-small share-adult">
            ひらかないときは、がめんの みぎうえ（または みぎした）の「…」や きょうゆうの ボタンから「ブラウザで開く」「Safari で開く」を えらんでね
          </p>
          <button type="button" className="share-here" onClick={onHere} data-testid="share-inapp-here">
            {words.here}
          </button>
        </div>
      </div>
    </div>
  );
}
