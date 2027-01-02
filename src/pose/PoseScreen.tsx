/**
 * ポーズの画面（遊ぶ画面のカメラのボタンから開く）: 着せたドールを、AI がポーズをつけて描き直す。
 * 「そのまま」（v0.56.0 から）: AI を使わず、チケットも使わずに、いまの絵をアルバムに入れる（つなぎ役を頼む。保護者の確認は無い）。
 *   つながらない・サーバーが古い・つなぎ役が来ないときは、いままでどおり、端末に保存して閉じる（onSaveAsIs）。アルバムがいっぱいなら、その文を出す。
 * ポーズを選んだときも、つなぎ役を頼む（開いただけでは、頼まない）。
 * チケットは 1 枚で 1 枚の絵。頼んだあとは、「つくる」と同じ注文の演出（OrderShow を、写真屋さんの語と絵で）→ チケットを切る → OK でこの画面ごと閉じて、アルバムへ（v0.78.0。その前は、ホームへ。onOrdered）。
 * 閉じても、サーバーが最後まで作る（できた絵は「つくる」と同じ知らせで届く）。
 * 説明の文は置かない（絵とボタンだけ）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BackendError } from '../cloud/backend';
import type { CloudSession, SessionState } from '../cloud/session';
import { DEFAULT_PHOTO_LOOK, POSE_TEXT_MAX } from '../cloud/wire';
import type { PhotoLookId, PoseId } from '../cloud/wire';
import { AdultGate } from '../appStudio/AdultGate';
import { OrderShow } from '../appStudio/OrderShow';
import { PHOTO_SHOP } from '../appStudio/shopWords';
import type { OrderPhase, ShopArt } from '../appStudio/OrderShow';
import { AS_IS, POSE_TILES } from './poses';
import { LOOK_TILES, LOOK_TITLE } from './looks';
import { t } from '../i18n/t';

export interface PoseScreenProps {
  session: CloudSession | null; // null = つなぎ役を、まだ用意していない
  onNeedSession: () => void; // ポーズ・おまかせ・じゆうに のタイルを選んだとき（何度呼ばれてもよい）
  dollId: string;
  dressed: boolean; // ドレスかトップスを着ている
  askAdult: boolean; // 頼む前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  takePicture: () => Promise<string | null>; // 送る絵（縮めたあとの PNG の base64）
  onSaveAsIs: () => void; // 端末への保存（アルバムに入れられないときの道）
  onOpenAlbum?: () => void; // 「そのまま」をアルバムに入れたあとの「アルバムで みる」
  onLogin: () => void; // ログイン（ホームのアカウントの窓へ）
  albumLabel?: string; // 「アルバムで みる」の代わりの文（コラボの途中は「コラボに もどる」。v0.107.0）
  onClose: () => void;
  onOrdered?: () => void; // チケットを切ったあとの OK（アルバムへ。v0.78.0。無ければ onClose）
  art?: ShopArt; // 注文の演出の絵（写真屋さんとスタジオ）。無ければ、図形と絵文字
}

// 注文の演出を、少なくともこの間は出す（返事が速くても、見えるように。「つくる」と同じ）
const ORDER_MIN_MS = 1500;
// 「そのまま」: つなぎ役が、これだけ待っても来ない・つながらないときは、端末に保存する
export const ASIS_WAIT_MS = 10_000;

const NO_STATE: SessionState = { status: 'idle', user: null, problem: null, problemCode: null, jobs: [], arrivals: [], newItemIds: [], storeFailed: false, welcome: null };
const noSubscribe = () => () => undefined;
const getNoState = () => NO_STATE;
const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));

export function PoseScreen({ session, onNeedSession, dollId, dressed, askAdult, takePicture, onSaveAsIs, onOpenAlbum, albumLabel = t('アルバムで みる'), onLogin, onClose, onOrdered, art }: PoseScreenProps) {
  const state = useSyncExternalStore(session ? session.subscribe : noSubscribe, session ? session.getState : getNoState);
  const [chosen, setChosen] = useState<PoseId | null>(null);
  const [text, setText] = useState('');
  const [canPose, setCanPose] = useState<boolean | null>(null); // null = まだ聞いていない
  const [look, setLook] = useState<PhotoLookId>(DEFAULT_PHOTO_LOOK); // 写真の画風（v0.64.0）
  const [canLook, setCanLook] = useState(false); // 画風を知っているサーバーか（聞くまでは、出さない・送らない）
  const [guest, setGuest] = useState(false);
  const [gate, setGate] = useState(false);
  const [phase, setPhase] = useState<OrderPhase | null>(null); // 注文の演出（null = 出していない）
  const [lines, setLines] = useState<string[]>([]); // 伝票に書く内容
  const ordering = useRef(false); // 2 回続けて押されても、注文は 1 回
  const [error, setError] = useState<string | null>(null);
  const ready = state.status === 'ready';
  const { user } = state;

  // ポーズを選んだら、つなぐ（つなぎ役が来てから）
  useEffect(() => {
    if (session && chosen) void session.connect();
  }, [session, chosen]);
  // つながったら、ポーズを作れるサーバーか・ログインしているかを聞く
  useEffect(() => {
    if (!session || !chosen || !ready) return;
    let alive = true;
    session.backend.canPose().then(
      (ok) => alive && setCanPose(ok),
      () => undefined,
    );
    session.backend.canPhotoLook().then(
      (ok) => alive && setCanLook(ok),
      () => undefined,
    );
    session.backend.account.prepare().then(
      (info) => alive && setGuest(info.kind === 'guest'),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, chosen, ready]);

  // ── そのまま: アルバムに入れる。saving = つないで、送っている間。done = 入った ──
  const [asIs, setAsIs] = useState<'idle' | 'saving' | 'done'>('idle');
  const asIsRun = useRef(false); // 送り始めた（2 回送らない・待ち時間切れで端末に保存しない）
  const asIsTried = useRef(false); // 押してから、つなぎ始めたのを見た（押す前からの「つながらない」で、すぐあきらめない）
  const toDevice = useRef(() => undefined as void);
  toDevice.current = () => {
    onSaveAsIs();
    onClose();
  };
  const pressAsIs = () => {
    if (asIs !== 'idle' || phase !== null) return;
    setError(null);
    asIsTried.current = false;
    setAsIs('saving');
    onNeedSession();
  };
  useEffect(() => {
    if (asIs === 'saving' && session) void session.connect();
  }, [asIs, session]);
  useEffect(() => {
    if (asIs !== 'saving' || asIsRun.current) return;
    if (state.status === 'connecting') asIsTried.current = true;
    // つなごうとして、つながらない: 端末に保存する
    if (state.status === 'problem' && asIsTried.current) return toDevice.current();
    if (!session || !ready) return;
    asIsRun.current = true;
    void (async () => {
      try {
        if (!(await session.backend.canSavePhoto())) return toDevice.current();
        const picture = await takePicture().catch(() => null);
        if (!picture) {
          setError(t('しゃしんを とれなかったよ'));
          setAsIs('idle');
          return;
        }
        const item = await session.backend.savePhoto({ dollId, picture });
        await session.refresh().catch(() => undefined); // 端末の控えに取り込む
        session.markNew(item.id); // 取り込んだあとに付ける（控えに無い服の印は、合わせるときに消されるため）
        setAsIs('done');
      } catch (e) {
        // サーバーが理由つきで断った（アルバムがいっぱい、など）: その文を出す。ほかは、端末に保存する
        if (e instanceof BackendError && e.code === 'refused' && !e.uncertain) {
          setError(e.message);
          setAsIs('idle');
        } else toDevice.current();
      } finally {
        asIsRun.current = false;
      }
    })();
  }, [asIs, session, ready, state.status, dollId, takePicture]);
  useEffect(() => {
    if (asIs !== 'saving') return;
    const timer = setTimeout(() => !asIsRun.current && toDevice.current(), ASIS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [asIs]);

  const choose = (id: PoseId) => {
    setChosen(id);
    setError(null);
    onNeedSession();
  };
  const isCustom = chosen === 'custom';
  const poseText = text.trim();
  const canMake = Boolean(
    chosen && dressed && session && ready && user && canPose === true && (user.admin || user.tickets >= 1) && (!isCustom || (poseText.length >= 1 && poseText.length <= POSE_TEXT_MAX)) && phase === null,
  );

  const order = async () => {
    if (!session || !chosen || ordering.current) return;
    ordering.current = true;
    setError(null);
    // 伝票: ポーズの呼び名 1 行（「じゆうに」は、書いた文）
    setLines([isCustom ? poseText : (t(POSE_TILES.find((tile) => tile.id === chosen)?.label ?? ''))]);
    setPhase({ kind: 'ordering' });
    const started = Date.now();
    const shown = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, ORDER_MIN_MS - (Date.now() - started))));
    let picture: string | null;
    try {
      picture = await takePicture();
    } catch {
      picture = null;
    }
    if (!picture) {
      // 頼む前の失敗: 演出を閉じて、この画面にもどる（チケットは使っていない）
      setError((now) => now ?? t('しゃしんを とれなかったよ'));
      setPhase(null);
      ordering.current = false;
      return;
    }
    try {
      const { jobId, cost } = await session.backend.startJob({ dollId, theme: '', styleId: '', target: { kind: 'pose', poseId: chosen, ...(canLook && look !== 'same' ? { look } : {}) }, picture, ...(isCustom ? { poseText } : {}) });
      // ここからは、閉じても、サーバーが最後まで作る
      session.track(jobId);
      await shown();
      const after = session.getState().user;
      setPhase({ kind: 'ticket', cost, left: after?.tickets ?? 0, admin: after?.admin ?? false });
    } catch (e) {
      // サーバーが理由つきで断ったときだけ、「チケットは使っていない」と言い切れる。返事が届かなかったときは、聞き直す
      if (e instanceof BackendError && e.code === 'old-server') setCanPose(false);
      const unsure = !(e instanceof BackendError) || e.uncertain;
      if (unsure) void session.refresh();
      await shown();
      setPhase({ kind: unsure ? 'unsure' : 'refused', message: messageOf(e) });
    } finally {
      ordering.current = false;
    }
  };
  const make = () => {
    if (!canMake) return;
    if (askAdult) setGate(true);
    else void order();
  };

  const ticketText = user ? (user.admin ? t('管理者（制限なし）・🎫 のこり {tickets} まい', { tickets: user.tickets }) : t('🎫 のこり {tickets} まい', { tickets: user.tickets })) : '';
  return (
    <div className="studio-screen" data-testid="pose-screen">
      <div className="studio-panel pose-panel" inert={phase !== null || asIs !== 'idle'}>
        <header className="studio-header">
          <h2>{t('📷 しゃしん')}</h2>
          {user && (
            <span className="studio-tickets" data-testid="pose-tickets">
              {ticketText}
            </span>
          )}
          <button type="button" onClick={onClose} aria-label={t('とじる')} data-testid="pose-close">
            ✕
          </button>
        </header>

        <section className="studio-wizard" data-testid="pose-wizard">
          {/* 2 つの かたまり（v0.86.0）: 上 = そのまま とる（むりょう・押すと すぐ）、下 = ポーズを つくる（チケット 1 まい） */}
          <div className="pose-group pose-group-free">
            <button type="button" className="pose-asis-button" onClick={pressAsIs} data-testid="pose-asis" data-saving={asIs === 'saving' ? 'true' : undefined}>
              <span className="pose-asis-button-emoji" aria-hidden="true">{AS_IS.emoji}</span>
              <span>{t('{label} とる', { label: AS_IS.label })}</span>
              <i>{t('むりょう')}</i>
            </button>
          </div>

          <div className="pose-group pose-group-make">
            <p className="pose-group-title" data-testid="pose-make-title">
              <span aria-hidden="true">✨</span>{' '}{t('ポーズを つくる')}{' '}<i>{t('🎫 1 まい')}</i>
            </p>
            <div className="studio-tiles pose-tiles">
              {POSE_TILES.map((tile) => (
                <button type="button" key={tile.id} className="studio-tile" aria-pressed={chosen === tile.id} disabled={!dressed} onClick={() => choose(tile.id)} data-testid="pose-tile" data-pose={tile.id}>
                  <span className="studio-tile-emoji" aria-hidden="true">{tile.emoji}</span>
                  <span>{t(tile.label)}</span>
                </button>
              ))}
            </div>

            {isCustom && (
              <input className="studio-theme-input pose-text" value={text} maxLength={POSE_TEXT_MAX} onChange={(e) => setText(e.target.value)} placeholder={t('れい: ねこの まねを して にゃー')} aria-label={t('ポーズ')} data-testid="pose-text" />
            )}

            {chosen && canLook && asIs === 'idle' && (
              <div className="pose-looks" data-testid="pose-looks">
                <p className="pose-looks-title">{t(LOOK_TITLE)}</p>
                <div className="pose-look-tiles" role="group" aria-label={t(LOOK_TITLE)}>
                  {LOOK_TILES.map((tile) => (
                    <button type="button" key={tile.id} className="pose-look-tile" aria-pressed={look === tile.id} onClick={() => setLook(tile.id)} data-testid="pose-look" data-look={tile.id}>
                      <span className="pose-look-emoji" aria-hidden="true">{tile.emoji}</span>
                      <span>{t(tile.label)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {chosen && state.problem && (
              <span className="studio-error" data-testid="pose-problem">
                {state.problem}
              </span>
            )}
            {canPose === false && (
              <span className="studio-error" data-testid="pose-old">
                {t('まだ つかえないよ')}
              </span>
            )}
            {error && (
              <span className="studio-error" data-testid="pose-error">
                {error}
              </span>
            )}

            <div className="studio-row studio-nav pose-actions">
              {chosen && ready && guest && (
                <button type="button" onClick={onLogin} data-testid="pose-login">
                  {t('ログイン')}
                </button>
              )}
              <button type="button" className="primary pose-make" onClick={make} disabled={!canMake} data-testid="pose-make">
                {t('✨ つくる（チケット 1 まい）')}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* そのまま: アルバムに入れている間・入ったあと */}
      {asIs !== 'idle' && (
        <div className="pose-asis-cover" data-testid="pose-asis-cover" data-state={asIs}>
          {asIs === 'saving' ? (
            <div className="pose-asis-card" aria-busy="true">
              <span className="pose-asis-emoji" aria-hidden="true">📷</span>
            </div>
          ) : (
            <div className="pose-asis-card" data-testid="pose-asis-done">
              <span className="pose-asis-emoji" aria-hidden="true">📷</span>
              <strong>{t('アルバムに いれたよ！')}</strong>
              <div className="studio-row pose-asis-row">
                {onOpenAlbum && (
                  <button type="button" className="primary" onClick={onOpenAlbum} data-testid="pose-asis-album">
                    {albumLabel}
                  </button>
                )}
                <button type="button" onClick={onClose} data-testid="pose-asis-ok">
                  OK
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {gate && (
        <AdultGate
          onCancel={() => setGate(false)}
          onPass={() => {
            setGate(false);
            void order();
          }}
        />
      )}

      {phase && <OrderShow phase={phase} lines={lines} art={art} words={PHOTO_SHOP} onDone={() => (phase.kind === 'ticket' ? (onOrdered ?? onClose)() : setPhase(null))} />}
    </div>
  );
}
