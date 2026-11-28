/**
 * ポーズの画面（遊ぶ画面のカメラのボタンから開く）: 着せたドールを、AI がポーズをつけて描き直す。
 * 「そのまま」は、いままでの保存（つなぎ役にも、保護者の確認にも触れない）。ポーズを選んだときに、初めてつなぎ役を頼む。
 * チケットは 1 枚で 1 枚の絵。頼んだあとは、この画面を閉じても、サーバーが最後まで作る（できた絵は「つくる」と同じ知らせで届く）。
 * 説明の文は置かない（絵とボタンだけ）。
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { BackendError } from '../cloud/backend';
import type { CloudSession, SessionState } from '../cloud/session';
import { POSE_TEXT_MAX } from '../cloud/wire';
import type { PoseId } from '../cloud/wire';
import { AdultGate } from '../appStudio/AdultGate';
import { AS_IS, POSE_TILES } from './poses';

export interface PoseScreenProps {
  session: CloudSession | null; // null = つなぎ役を、まだ用意していない
  onNeedSession: () => void; // ポーズ・おまかせ・じゆうに のタイルを選んだとき（何度呼ばれてもよい）
  dollId: string;
  dressed: boolean; // ドレスかトップスを着ている
  askAdult: boolean; // 頼む前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  takePicture: () => Promise<string | null>; // 送る絵（縮めたあとの PNG の base64）
  onSaveAsIs: () => void; // いままでの保存
  onOpenStudio: () => void; // チケットを買う・ログイン（「つくる」へ）
  onClose: () => void;
}

const NO_STATE: SessionState = { status: 'idle', user: null, problem: null, problemCode: null, jobs: [], arrivals: [], newItemIds: [], storeFailed: false, welcome: null };
const noSubscribe = () => () => undefined;
const getNoState = () => NO_STATE;
const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));

export function PoseScreen({ session, onNeedSession, dollId, dressed, askAdult, takePicture, onSaveAsIs, onOpenStudio, onClose }: PoseScreenProps) {
  const state = useSyncExternalStore(session ? session.subscribe : noSubscribe, session ? session.getState : getNoState);
  const [chosen, setChosen] = useState<PoseId | null>(null);
  const [text, setText] = useState('');
  const [canPose, setCanPose] = useState<boolean | null>(null); // null = まだ聞いていない
  const [guest, setGuest] = useState(false);
  const [gate, setGate] = useState(false);
  const [busy, setBusy] = useState(false);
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
    session.backend.account.prepare().then(
      (info) => alive && setGuest(info.kind === 'guest'),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, chosen, ready]);

  const choose = (id: PoseId) => {
    setChosen(id);
    setError(null);
    onNeedSession();
  };
  const isCustom = chosen === 'custom';
  const poseText = text.trim();
  const canMake = Boolean(
    chosen && dressed && session && ready && user && canPose === true && (user.admin || user.tickets >= 1) && (!isCustom || (poseText.length >= 1 && poseText.length <= POSE_TEXT_MAX)) && !busy,
  );

  const order = async () => {
    if (!session || !chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      const picture = await takePicture();
      if (!picture) {
        setError('しゃしんを とれませんでした');
        return;
      }
      const { jobId } = await session.backend.startJob({ dollId, theme: '', styleId: '', target: { kind: 'pose', poseId: chosen }, picture, ...(isCustom ? { poseText } : {}) });
      // ここからは、閉じても、サーバーが最後まで作る
      session.track(jobId);
      onClose();
    } catch (e) {
      // サーバーが理由つきで断ったときだけ、「チケットは使っていない」と言い切れる。返事が届かなかったときは、聞き直す
      if (e instanceof BackendError && e.code === 'old-server') setCanPose(false);
      if (!(e instanceof BackendError) || e.uncertain) void session.refresh();
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const make = () => {
    if (!canMake) return;
    if (askAdult) setGate(true);
    else void order();
  };

  const ticketText = user ? (user.admin ? `管理者（制限なし）・🎫 のこり ${user.tickets} 枚` : `🎫 のこり ${user.tickets} 枚`) : '';
  return (
    <div className="studio-screen" data-testid="pose-screen">
      <div className="studio-panel pose-panel">
        <header className="studio-header">
          <h2>📷 ポーズ</h2>
          {user && (
            <button type="button" className="studio-tickets studio-tickets-link" onClick={onOpenStudio} data-testid="pose-tickets">
              {ticketText}
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="とじる" data-testid="pose-close">
            ✕
          </button>
        </header>

        <div className="studio-tiles pose-tiles">
          <button type="button" className="studio-tile" onClick={() => { onSaveAsIs(); onClose(); }} data-testid="pose-asis">
            <span className="studio-tile-emoji" aria-hidden="true">{AS_IS.emoji}</span>
            <span>{AS_IS.label}</span>
          </button>
          {POSE_TILES.map((tile) => (
            <button type="button" key={tile.id} className="studio-tile" aria-pressed={chosen === tile.id} disabled={!dressed} onClick={() => choose(tile.id)} data-testid="pose-tile" data-pose={tile.id}>
              <span className="studio-tile-emoji" aria-hidden="true">{tile.emoji}</span>
              <span>{tile.label}</span>
            </button>
          ))}
        </div>

        {isCustom && (
          <input className="pose-text" value={text} maxLength={POSE_TEXT_MAX} onChange={(e) => setText(e.target.value)} placeholder="例: ねこの まねを して にゃー" aria-label="ポーズ" data-testid="pose-text" />
        )}

        {chosen && state.problem && (
          <span className="studio-error" data-testid="pose-problem">
            {state.problem}
          </span>
        )}
        {canPose === false && (
          <span className="studio-error" data-testid="pose-old">
            まだ つかえません
          </span>
        )}
        {error && (
          <span className="studio-error" data-testid="pose-error">
            {error}
          </span>
        )}

        <div className="studio-row pose-actions">
          {chosen && ready && guest && (
            <button type="button" onClick={onOpenStudio} data-testid="pose-login">
              Google で ログイン
            </button>
          )}
          <button type="button" className="primary" onClick={make} disabled={!canMake} data-testid="pose-make">
            🎫 1 つくる
          </button>
        </div>
      </div>

      {gate && (
        <AdultGate
          onCancel={() => setGate(false)}
          onPass={() => {
            setGate(false);
            void order();
          }}
        />
      )}
    </div>
  );
}
