/**
 * 「おしらせを うけとろう」の札（v0.104.0）: 知らせは、オンが基本。端末の許可の確認は、押したその場でしか出せないので、まだ聞いていない端末で、ホームに 1 回出す。
 * 「うけとらない」を押したら覚えて、もう出さない（アカウントの窓で、いつでもオンにできる）。使うときだけ読み込む。
 */
import { useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { enablePush, markPushOff, markPushOn } from '../notify/push';
import './home.css';

export function PushAsk({ backend, onDone }: { backend: StudioBackend; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // 押したその場で enablePush を呼ぶ（iPhone は、間をおくと許可の確認が出ない）
  const take = () => {
    const started = enablePush(backend);
    setBusy(true);
    void started.then(
      (result) => {
        if (result === 'enabled') {
          markPushOn(true);
          return onDone();
        }
        setBusy(false);
        setProblem(result === 'denied' ? 'たんまつの せっていで、つうちを オンに してね' : 'この たんまつでは つかえないよ');
      },
      () => {
        setBusy(false);
        setProblem('サーバーに つながらないよ。すこし まってから、ためしてね');
      },
    );
  };
  const refuse = () => {
    markPushOff(true);
    onDone();
  };

  return (
    <div className="home-share-overlay home-notice-overlay" role="dialog" aria-modal="true" aria-label="おしらせ" data-testid="push-ask">
      <div className="home-share-panel nick-panel">
        <h2 className="nick-title">🔔 おしらせを うけとろう</h2>
        <p className="nick-text">{problem ?? 'ひろばの コメントや、ふくが できたことを、つうちで しらせるよ。つぎに でる かくにんで「きょか」を おしてね'}</p>
        <div className="home-share-actions">
          {problem ? (
            <button type="button" className="primary" onClick={onDone} data-testid="push-ask-close">
              とじる
            </button>
          ) : (
            <>
              <button type="button" className="primary" onClick={take} disabled={busy} data-testid="push-ask-yes">
                うけとる
              </button>
              <button type="button" onClick={refuse} disabled={busy} data-testid="push-ask-no">
                うけとらない
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default PushAsk;
