/**
 * もらう（v0.77.0）: 「くばる」のリンク（?gift=…）を開いた人に出す窓。「〇〇を もらう？」→ クローゼットに NEW で入る。
 * 配った人は、なまえだけ出す（決めていれば。v0.89.0）。子どもも使う画面なので、ひらがな中心
 */
import { useEffect, useRef, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { ShareView } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import type { ManifestCategory } from '../content/manifest';
import { isFaceLabel } from '../pipeline/recolor';

export interface ShareTakeProps {
  code: string;
  session: CloudSession;
  categoriesByDoll: Record<string, ManifestCategory[]>;
  onClose: () => void;
  onLibraryChanged: () => void | Promise<void>;
  onOpenCloset?: () => void; // 「クローゼットで みる」（無ければ、出さない）
  onLogin?: () => void; // ログインしていない人に出す「ログイン」（無ければ、出さない。v0.77.1）
}

const TEXT = {
  unknown: 'よめない リンクだよ',
  self: 'じぶんの リンクだよ。ともだちに おくってね',
  taken: 'この ふくは もう もらったよ',
  full: 'もう みんなに くばりおわったよ',
  gone: 'この ふくは もう もらえないよ',
  limit: 'きょうは もう もらえないよ。あした また ためしてね',
  old: 'もらうのは まだ つかえないよ（サーバーが ふるい はんだよ）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
};
const errorText = (error: unknown): string => {
  const code = error instanceof BackendError ? error.code : '';
  return code === 'old-server' ? TEXT.old : code === 'offline' ? TEXT.offline : TEXT.other;
};

export function ShareTake({ code, session, categoriesByDoll, onClose, onLibraryChanged, onOpenCloset, onLogin }: ShareTakeProps) {
  const backend = session.backend;
  const [view, setView] = useState<ShareView | null>(null);
  const [problem, setProblem] = useState<string | null>(null); // 読めなかった・もらえなかった（もういちど、を出す）
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let on = true;
    void (async () => {
      try {
        await session.connect();
        if (!(await backend.canShare())) throw new BackendError('old-server', '');
        const next = await backend.shareView(code);
        if (on) setView(next);
      } catch (error) {
        if (on) setProblem(errorText(error));
      }
    })();
    return () => {
      on = false;
    };
  }, [backend, session, code, attempt]);

  const take = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await backend.shareTake(code);
      if (answer.status === 'ok') {
        session.markNew(answer.itemId);
        // 一覧は、取り直せなくても、あとで開いたときに合う
        await session
          .refresh()
          .then(() => onLibraryChanged())
          .catch(() => undefined);
        if (alive.current) setDone(true);
      } else if (alive.current) {
        const status = answer.status;
        if (status === 'limit') setProblem(TEXT.limit);
        else setView((cur) => ({ ...(cur ?? {}), status }));
      }
    } catch (error) {
      if (alive.current) setProblem(errorText(error));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const item = view?.item;
  const from = view?.from && (
    <p className="share-from" data-testid="share-take-from">
      <strong>{view.from}</strong> からの プレゼントだよ
    </p>
  );
  const face = !!item && isFaceLabel(categoriesByDoll[item.dollId]?.find((category) => category.id === item.categoryId)?.label);
  const card = item && (
    <div className="trade-received">
      <div className="trade-card">
        <span className="trade-thumb">
          <BlobImage blob={item.thumb} alt="" hue={item.hue} keepSkin={face} dollId={item.dollId} />
        </span>
        {done && <span className="trade-new">NEW</span>}
        <span className="trade-name">{item.name}</span>
      </div>
    </div>
  );

  let body;
  if (done) {
    body = (
      <div data-testid="share-take-done">
        <p className="trade-big">もらったよ！</p>
        {from}
        {card}
        {onOpenCloset && (
          <button type="button" className="trade-btn" onClick={onOpenCloset} data-testid="share-take-closet">
            クローゼットで みる
          </button>
        )}
      </div>
    );
  } else if (!view) {
    body = problem ? (
      <>
        <p className="trade-big" data-testid="share-take-message">
          {problem}
        </p>
        <button type="button" className="trade-btn plain" onClick={() => (setProblem(null), setAttempt((n) => n + 1))} data-testid="share-take-retry">
          もういちど
        </button>
      </>
    ) : (
      <p className="trade-big">よみこみちゅう…</p>
    );
  } else if (view.status !== 'ok') {
    body = (
      <>
        {card}
        <p className="trade-big" data-testid="share-take-message">
          {TEXT[view.status]}
        </p>
        <button type="button" className="trade-btn plain" onClick={onClose} data-testid="share-take-ok">
          とじる
        </button>
      </>
    );
  } else {
    body = (
      <>
        {from}
        {card}
        <p className="trade-big" data-testid="share-take-ask">
          {item?.name ?? 'この ふく'}を もらう？
        </p>
        {problem && (
          <p className="trade-message" role="alert" data-testid="share-take-message">
            {problem}
          </p>
        )}
        {onLogin && (
          <p className="share-guest" data-testid="share-take-guest">
            ログインして いないよ。この ブラウザにだけ はいるよ
            <button type="button" onClick={onLogin} disabled={busy} data-testid="share-take-login">
              ログイン
            </button>
          </p>
        )}
        <div className="trade-row">
          <button type="button" className="trade-btn plain" onClick={onClose} disabled={busy} data-testid="share-take-no">
            やめる
          </button>
          <button type="button" className="trade-btn" onClick={() => void take()} disabled={busy} data-testid="share-take-yes">
            {busy ? 'もらっているよ…' : 'もらう'}
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="trade-overlay share-overlay" data-testid="share-take">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🎁</span> ふくが とどいたよ
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label="とじる" data-testid="share-take-close">
            ✕
          </button>
        </header>
        <div className="trade-body">{body}</div>
      </div>
    </div>
  );
}
