/**
 * コラボの窓（v0.80.0）: 「コラボ」のリンク（?collab=…）を開いた人（さそわれた側）に出す。
 * さそった人の写真 → 自分のアルバムから 1〜2 枚選ぶ →「つくる」。チケットは使わない（さそった人が 1 枚）。
 * できた写真は、2 人のアルバムに届く（いつもの「届いた」の演出）。さそった人のことは、出さない。ひらがな中心
 */
import { useEffect, useRef, useState } from 'react';
import { BackendError, isGroupItem, isPoseItem } from '../cloud/backend';
import type { CollabView, MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { COLLAB_MAX_EACH } from '../cloud/wire';
import type { CollabStatus } from '../cloud/wire';

export interface CollabJoinProps {
  code: string;
  session: CloudSession;
  library: Library;
  onClose: () => void;
  onLogin?: () => void; // ログインしていない人に出す「ログイン」（無ければ、出さない）
}

export const COLLAB_JOIN_TEXT = {
  unknown: 'よめない リンクだよ',
  self: 'じぶんの リンクだよ。ともだちに おくってね',
  used: 'この コラボは もう つかわれたよ',
  gone: 'この コラボは もう できないよ',
  'no-tickets': 'あいての チケットが たりないよ。あいてに つたえてね',
  'full-mine': 'アルバムが いっぱいだよ',
  'full-theirs': 'あいての アルバムが いっぱいだよ',
  pick: 'しゃしんを えらびなおしてね',
  limit: 'きょうは もう できないよ。あした また ためしてね',
  empty: 'しゃしんが まだ ないよ。さきに しゃしんを とってね',
  old: 'コラボは まだ つかえません（サーバーが ふるい はんです）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
};
// もう、このリンクでは進めない断り（文と「とじる」だけにする）
const FINAL: ReadonlySet<CollabStatus> = new Set<CollabStatus>(['unknown', 'self', 'used', 'gone']);
const errorText = (error: unknown): string => {
  const code = error instanceof BackendError ? error.code : '';
  return code === 'old-server' ? COLLAB_JOIN_TEXT.old : code === 'offline' ? COLLAB_JOIN_TEXT.offline : COLLAB_JOIN_TEXT.other;
};

export function CollabJoin({ code, session, library, onClose, onLogin }: CollabJoinProps) {
  const backend = session.backend;
  const [view, setView] = useState<CollabView | null>(null);
  const [mine, setMine] = useState<MyItem[]>([]); // 自分の、選べる写真（新しい順）
  const [picked, setPicked] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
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
        if (!(await backend.canCollab())) throw new BackendError('old-server', '');
        const next = await backend.collabView(code);
        // つないだあとの控え（サーバーと合わせてある）から、自分の写真を読む
        const all = next.status === 'ok' ? await library.all() : [];
        if (!on) return;
        setMine(all.filter((item) => isPoseItem(item) && !isGroupItem(item)).sort((a, b) => b.order - a.order));
        setView(next);
      } catch (error) {
        if (on) setProblem(errorText(error));
      }
    })();
    return () => {
      on = false;
    };
  }, [backend, session, library, code, attempt]);

  const chosen = picked.filter((id) => mine.some((item) => item.id === id));
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < COLLAB_MAX_EACH ? [...chosen, id] : chosen);

  const make = async () => {
    if (busyRef.current || chosen.length < 1) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await backend.collabJoin(code, chosen);
      if (!alive.current) return;
      if (answer.status === 'ok') {
        // ここからは、いつもの「作りかけ → 届いた」
        session.track(answer.jobId);
        setDone(true);
      } else if (FINAL.has(answer.status)) {
        setView({ status: answer.status });
      } else {
        setProblem(COLLAB_JOIN_TEXT[answer.status]);
      }
    } catch (error) {
      if (alive.current) setProblem(errorText(error));
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const theirs = view?.photos && (
    <div className="collab-photos" data-testid="collab-join-photos">
      {view.photos.map((photo, index) => (
        <span key={index} className="collab-photo">
          <BlobImage blob={photo} alt="" />
        </span>
      ))}
    </div>
  );

  let body;
  if (done) {
    body = (
      <div data-testid="collab-join-done">
        <p className="trade-big">つくっているよ！ できたら アルバムに とどくよ</p>
        <button type="button" className="trade-btn" onClick={onClose} data-testid="collab-join-close-ok">
          とじる
        </button>
      </div>
    );
  } else if (!view) {
    body = problem ? (
      <>
        <p className="trade-big" data-testid="collab-join-message">
          {problem}
        </p>
        <button type="button" className="trade-btn plain" onClick={() => (setProblem(null), setAttempt((n) => n + 1))} data-testid="collab-join-retry">
          もういちど
        </button>
      </>
    ) : (
      <p className="trade-big">よみこみちゅう…</p>
    );
  } else if (view.status !== 'ok') {
    body = (
      <>
        <p className="trade-big" data-testid="collab-join-message">
          {COLLAB_JOIN_TEXT[view.status]}
        </p>
        <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-join-ok">
          とじる
        </button>
      </>
    );
  } else if (mine.length === 0) {
    body = (
      <>
        {theirs}
        <p className="trade-big" data-testid="collab-join-empty">
          {COLLAB_JOIN_TEXT.empty}
        </p>
        <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-join-ok">
          とじる
        </button>
      </>
    );
  } else {
    body = (
      <>
        {theirs}
        <p className="trade-big" data-testid="collab-join-ask">
          いっしょに うつる しゃしんを えらんでね
        </p>
        <div className="collab-picks" role="group" aria-label="じぶんの しゃしん">
          {mine.map((item) => (
            <button
              key={item.id}
              type="button"
              className="collab-pick"
              onClick={() => toggle(item.id)}
              disabled={busy || (chosen.length >= COLLAB_MAX_EACH && !chosen.includes(item.id))}
              aria-pressed={chosen.includes(item.id)}
              data-testid="collab-join-pick"
              data-item={item.id}
            >
              <BlobImage blob={item.files[item.item.thumb]} alt="" />
              {chosen.includes(item.id) && <span className="collab-pick-number">{chosen.indexOf(item.id) + 1}</span>}
            </button>
          ))}
        </div>
        {problem && (
          <p className="trade-message" role="alert" data-testid="collab-join-message">
            {problem}
          </p>
        )}
        {onLogin && (
          <p className="share-guest" data-testid="collab-join-guest">
            ログインして いないよ。この ブラウザの アルバムにだけ はいるよ
            <button type="button" onClick={onLogin} disabled={busy} data-testid="collab-join-login">
              ログイン
            </button>
          </p>
        )}
        <div className="trade-row">
          <button type="button" className="trade-btn plain" onClick={onClose} disabled={busy} data-testid="collab-join-no">
            やめる
          </button>
          <button type="button" className="trade-btn" onClick={() => void make()} disabled={busy || chosen.length < 1} data-testid="collab-join-make">
            {busy ? 'おくっているよ…' : 'つくる（チケットは つかわないよ）'}
          </button>
        </div>
      </>
    );
  }

  return (
    <div className="trade-overlay share-overlay" data-testid="collab-join">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🤝</span> コラボしゃしんの おさそい
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label="とじる" data-testid="collab-join-close">
            ✕
          </button>
        </header>
        <div className="trade-body">{body}</div>
      </div>
    </div>
  );
}
