/**
 * コラボの窓（v0.80.0）: さそわれた側に出す。v0.90.0 から、アルバムの「コラボ」→「コードを いれる」（code = null。はじめに、数字 4 けたを入れる段）。
 * 古いリンク（?collab=…）を開いた人にも出す（code = その印）。
 * さそった人の写真（大きく）と お題 → 自分のアルバムから 1〜2 枚選ぶ →「つくる」。チケットは使わない（さそった人が 1 枚）。
 * 入れたコードは、「つくる」か「さんかしない」まで覚えておく（とじても のこる。v0.107.0）。「あそびに いって つくる」で、新しい写真を撮ってから もどれる
 * できた写真は、2 人のアルバムに届く（いつもの「届いた」の演出）。さそった人のことは、その人が決めた なまえ だけ出す（v0.103.0）。ひらがな中心
 */
import { useEffect, useRef, useState } from 'react';
import { BackendError, isGroupItem, isPoseItem } from '../cloud/backend';
import { isMine } from '../album/albumView';
import type { CollabView, MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { COLLAB_MAX_EACH, GROUP_POSE_NAMES, PHOTO_LOOK_NAMES } from '../cloud/wire';
import type { CollabStatus } from '../cloud/wire';
import { cleanShortCode, COLLAB_SHORT_LENGTH, forgetInvited, looksLikePlaza, rememberInvited } from './collabLink';
import { COLLAB_JOIN_TEXT } from './collabText';
import { t, tx } from '../i18n/t';

export interface CollabJoinProps {
  code: string | null; // null = コードを入れる段から
  session: CloudSession;
  library: Library;
  onClose: () => void;
  onPlay?: () => void; // 「あそびに いって つくる」（遊ぶ画面へ。無ければ、出さない。v0.107.0）
  onLogin?: () => void; // ログインしていない人に出す「ログイン」（無ければ、出さない）
}

// もう、このリンクでは進めない断り（文と「とじる」だけにする）
const FINAL: ReadonlySet<CollabStatus> = new Set<CollabStatus>(['unknown', 'self', 'used', 'gone']);
const errorText = (error: unknown): string => {
  const code = error instanceof BackendError ? error.code : '';
  return code === 'old-server' ? COLLAB_JOIN_TEXT.old : code === 'offline' ? COLLAB_JOIN_TEXT.offline : COLLAB_JOIN_TEXT.other;
};

export function CollabJoin({ code: given, session, library, onClose, onPlay, onLogin }: CollabJoinProps) {
  const backend = session.backend;
  const [code, setCode] = useState<string | null>(given); // 見ているコード（null = 入れる段）
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const [plazaCode, setPlazaCode] = useState(false); // ひろばの あいことば を貼った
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
    if (code === null) return;
    let on = true;
    void (async () => {
      try {
        await session.connect();
        if (!(await backend.canCollab())) throw new BackendError('old-server', '');
        // 手で入れたコードは、新しいサーバーでだけ（古いサーバーは、どのコードも「知らない」と答える）
        if (given === null && !(await backend.canCollabCode())) throw new BackendError('old-server', '');
        const next = await backend.collabView(code);
        // つないだあとの控え（サーバーと合わせてある）から、自分の写真を読む
        const all = next.status === 'ok' ? await library.all() : [];
        if (!on) return;
        const userCode = session.getState().user?.userCode ?? null;
        // 手で入れたコードが違ったら、入れる段にもどす
        if (next.status === 'unknown' && given === null) {
          setCode(null);
          setWrong(true);
          return;
        }
        if (next.status === 'ok') rememberInvited(next.code ?? code);
        else if (FINAL.has(next.status)) forgetInvited(code);
        setMine(all.filter((item) => isPoseItem(item) && !isGroupItem(item) && isMine(item, userCode)).sort((a, b) => b.order - a.order));
        setView(next);
      } catch (error) {
        if (on) setProblem(errorText(error));
      }
    })();
    return () => {
      on = false;
    };
  }, [backend, session, library, code, given, attempt]);

  const chosen = picked.filter((id) => mine.some((item) => item.id === id));
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < COLLAB_MAX_EACH ? [...chosen, id] : chosen);

  const make = async () => {
    if (busyRef.current || chosen.length < 1 || code === null) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const long = view?.code ?? code; // 参加は、長い印で
      const answer = await backend.collabJoin(long, chosen);
      if (answer.status === 'ok' || FINAL.has(answer.status)) forgetInvited(long);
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

  const go = () => {
    if (typed.length !== COLLAB_SHORT_LENGTH) return;
    setWrong(false);
    setProblem(null);
    setCode(typed);
  };
  // さんかしない: 覚えたコードを忘れて、とじる（さそった人には、何も送らない。コードは、まだ使える）
  const decline = () => {
    if (code !== null) forgetInvited(view?.code ?? code);
    onClose();
  };
  const declineButton = (
    <button type="button" className="collab-revoke" onClick={decline} disabled={busy} data-testid="collab-join-decline">
      {t('さんかしない')}
    </button>
  );
  const playButton = onPlay && (
    <button type="button" className="trade-btn plain" onClick={onPlay} disabled={busy} data-testid="collab-join-play">
      <span aria-hidden="true">👗</span>{' '}{t('あそびに いって つくる')}
    </button>
  );
  const style = view?.style;
  const theirs = view?.photos && (
    <>
      {view.hidePhotos && (
        <p className="collab-hidden" data-testid="collab-join-hidden">
          <span aria-hidden="true">❓</span>
          {t('あいての しゃしんは ひみつ')}
        </p>
      )}
      {view.photos.length > 0 && <div className="collab-photos big" data-testid="collab-join-photos" data-count={view.photos.length}>
        {view.photos.map((photo, index) => (
          <span key={index} className="collab-photo">
            <BlobImage blob={photo} alt={t('あいての しゃしん')} />
          </span>
        ))}
      </div>}
      {view.secret && (
        <p className="collab-style" data-testid="collab-join-secret">
          <span>
            {tx('おだい: <b>ひみつ</b>（できてからの おたのしみ）')}
          </span>
        </p>
      )}
      {style && (
        <p className="collab-style" data-testid="collab-join-style">
          <span>
            {t('おだい:')}{' '}<b>{style.pose === 'custom' ? style.poseText : t(GROUP_POSE_NAMES[style.pose])}</b>
          </span>
          {style.look && (
            <span>
              {tx('えの ふんいき: <b>{n}</b>', { n: t(PHOTO_LOOK_NAMES[style.look]) })}
            </span>
          )}
        </p>
      )}
    </>
  );

  let body;
  if (code === null) {
    body = (
      <form
        className="collab-enter"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <p className="trade-big">{t('コラボコードを いれてね')}</p>
        <input
          className="collab-code-input"
          value={typed}
          onChange={(event) => {
            const plaza = looksLikePlaza(event.target.value);
            setWrong(false);
            setPlazaCode(plaza);
            setTyped(plaza ? '' : cleanShortCode(event.target.value));
          }}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="go"
          placeholder="0000"
          aria-label={t('コラボコード（すうじ 4 けた）')}
          autoFocus
          data-testid="collab-code-input"
        />
        {plazaCode && (
          <p className="trade-message" role="alert" data-testid="collab-code-plaza">
            {t('これは ひろばの あいことばだよ。「ひろば」に いれてね')}
          </p>
        )}
        {wrong && (
          <p className="trade-message" role="alert" data-testid="collab-code-wrong">
            {COLLAB_JOIN_TEXT.unknown}
          </p>
        )}
        <div className="trade-row">
          <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-code-no">
            {t('やめる')}
          </button>
          <button type="submit" className="trade-btn" disabled={typed.length !== COLLAB_SHORT_LENGTH} data-testid="collab-code-go">
            {t('すすむ')}
          </button>
        </div>
      </form>
    );
  } else if (done) {
    body = (
      <div data-testid="collab-join-done">
        <p className="trade-big">{t('つくっているよ！ できたら アルバムに とどくよ')}</p>
        <button type="button" className="trade-btn" onClick={onClose} data-testid="collab-join-close-ok">
          {t('とじる')}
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
          {t('もういちど')}
        </button>
      </>
    ) : (
      <p className="trade-big">{t('よみこみちゅう…')}</p>
    );
  } else if (view.status !== 'ok') {
    body = (
      <>
        <p className="trade-big" data-testid="collab-join-message">
          {COLLAB_JOIN_TEXT[view.status]}
        </p>
        <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-join-ok">
          {t('とじる')}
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
        <div className="trade-row">
          <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-join-ok">
            {t('あとで')}
          </button>
          {playButton}
        </div>
        {declineButton}
      </>
    );
  } else {
    body = (
      <>
        {theirs}
        <p className="trade-big" data-testid="collab-join-ask">
          {t('いっしょに うつる しゃしんを えらんでね')}
        </p>
        <div className="collab-picks" role="group" aria-label={t('じぶんの しゃしん')}>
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
        {playButton}
        {problem && (
          <p className="trade-message" role="alert" data-testid="collab-join-message">
            {problem}
          </p>
        )}
        {onLogin && (
          <p className="share-guest" data-testid="collab-join-guest">
            {t('ログインして いないよ。この ブラウザの アルバムにだけ はいるよ')}
            <button type="button" onClick={onLogin} disabled={busy} data-testid="collab-join-login">
              {t('ログイン')}
            </button>
          </p>
        )}
        <div className="trade-row">
          <button type="button" className="trade-btn plain" onClick={onClose} disabled={busy} data-testid="collab-join-no">
            {t('あとで')}
          </button>
          <button type="button" className="trade-btn" onClick={() => void make()} disabled={busy || chosen.length < 1} data-testid="collab-join-make">
            {busy ? t('おくっているよ…') : t('つくる（チケットは つかわないよ）')}
          </button>
        </div>
        {declineButton}
      </>
    );
  }

  return (
    <div className="trade-overlay share-overlay" data-testid="collab-join">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🤝</span> {code === null ? t('コラボ') : view?.name ? t('{name}からの おさそい', { name: view.name }) : t('コラボしゃしんの おさそい')}
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label={t('とじる')} data-testid="collab-join-close">
            ✕
          </button>
        </header>
        <div className="trade-body">{body}</div>
      </div>
    </div>
  );
}
