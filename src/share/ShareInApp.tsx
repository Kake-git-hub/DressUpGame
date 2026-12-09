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
}

export function ShareInApp({ app, url, onHere, onClose }: ShareInAppProps) {
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => setNote((await copyText(url)) ? 'コピーしたよ。いつもの ブラウザに はりつけてね' : 'コピーできなかったよ');
  return (
    <div className="trade-overlay share-overlay" data-testid="share-inapp">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🎁</span> ふくが とどいたよ
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label="とじる" data-testid="share-inapp-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          <p className="trade-big">いつもの ブラウザで ひらいてね</p>
          <p className="trade-small">
            ここ（{app} の なか）で もらうと、いつもの クローゼットに はいらないよ。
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
            ひらかないときは、画面の右上（または右下）の「…」や共有のボタンから「ブラウザで開く」「Safari で開く」を選んでください。
          </p>
          <button type="button" className="share-here" onClick={onHere} data-testid="share-inapp-here">
            このまま ここで もらう
          </button>
        </div>
      </div>
    </div>
  );
}
