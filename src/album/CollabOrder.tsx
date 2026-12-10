/**
 * コラボをさそう帯（v0.80.0。アルバムで、自分の写真を 1〜2 枚選んでいる間、下に出る）。
 * 「リンクを つくる」→ ポーズと画風の札（集合写真と同じ）→ リンクを作る（collabOpen）。チケットは、ここでは引かない
 * （あいてが しゃしんを えらんだ時に、1 枚）。できたら、onOpened（Album が、さそう画面 = CollabInvite を出す）
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AdultGate } from '../appStudio/AdultGate';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { COLLAB_MAX_EACH, DEFAULT_PHOTO_LOOK, POSE_TEXT_MAX } from '../cloud/wire';
import type { GroupPoseId, PhotoLookId } from '../cloud/wire';
import { DEFAULT_GROUP_POSE } from './groupStyles';
import { GroupStyleSheet } from './GroupStyleSheet';

export interface CollabOrderProps {
  session: CloudSession;
  picked: string[]; // 選んだ写真の ID（選んだ順）
  askAdult: boolean; // 作る前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  onLogin?: () => void;
  onCancel: () => void;
  onOpened: (code: string, itemIds: string[]) => void;
}

export const COLLAB_ORDER_TEXT = {
  note: 'あいてが しゃしんを えらんだら、🎫 1 まい つかうよ',
  pick: 'しゃしんを えらびなおしてね',
  'no-tickets': 'チケットが たりないよ',
  limit: 'きょうは もう つくれないよ。あした また ためしてね',
  old: 'コラボは まだ つかえません（サーバーが ふるい はんです）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
};

export function CollabOrder({ session, picked, askAdult, onLogin, onCancel, onOpened }: CollabOrderProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [canStyle, setCanStyle] = useState<boolean | null>(null);
  const [canLook, setCanLook] = useState(false);
  const [guest, setGuest] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [pose, setPose] = useState<GroupPoseId>(DEFAULT_GROUP_POSE);
  const [poseText, setPoseText] = useState('');
  const [look, setLook] = useState<PhotoLookId>(DEFAULT_PHOTO_LOOK);
  const [gate, setGate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const opening = useRef(false); // 2 回続けて押されても、作るのは 1 回
  const ready = state.status === 'ready';
  const { user } = state;

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    session.backend.canGroupStyle().then(
      (ok) => alive && setCanStyle(ok),
      () => alive && setCanStyle(false),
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
  }, [session, ready]);

  const enough = picked.length >= 1 && picked.length <= COLLAB_MAX_EACH;
  const canMake = Boolean(enough && ready && user && canStyle !== null && (user.admin || user.tickets >= 1) && !busy);
  const said = poseText.trim();
  const styleReady = pose !== 'custom' || (said.length >= 1 && said.length <= POSE_TEXT_MAX);

  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    setProblem(null);
    const itemIds = [...picked];
    const style = { ...(canStyle ? { pose, ...(pose === 'custom' ? { poseText: said } : {}) } : {}), ...(canLook && look !== 'same' ? { look } : {}) };
    try {
      const answer = await session.backend.collabOpen({ itemIds, ...style });
      if (answer.status === 'ok') return onOpened(answer.code, itemIds);
      setChoosing(false);
      setProblem(COLLAB_ORDER_TEXT[answer.status]);
    } catch (e) {
      const code = e instanceof BackendError ? e.code : '';
      setChoosing(false);
      setProblem(code === 'old-server' ? COLLAB_ORDER_TEXT.old : code === 'offline' ? COLLAB_ORDER_TEXT.offline : COLLAB_ORDER_TEXT.other);
    } finally {
      opening.current = false;
      setBusy(false);
    }
  };
  const make = () => {
    if (!canMake) return;
    if (!choosing) return setChoosing(true);
    if (!styleReady) return;
    if (askAdult) setGate(true);
    else void open();
  };

  const ticketText = user ? (user.admin ? `管理者（制限なし）・🎫 のこり ${user.tickets} 枚` : `🎫 のこり ${user.tickets} 枚`) : '';
  return (
    <>
      <div className="album-group-bar" data-testid="album-collab-bar" inert={choosing}>
        <div className="album-group-info">
          <span className="album-group-count" data-testid="album-collab-count">
            <span aria-hidden="true">🤝</span> {picked.length} / {COLLAB_MAX_EACH}
          </span>
          {user && (
            <span className="album-group-tickets" data-testid="album-collab-tickets">
              {ticketText}
            </span>
          )}
          {(problem ?? state.problem) && (
            <span className="album-error" role="alert" data-testid="album-collab-problem">
              {problem ?? state.problem}
            </span>
          )}
        </div>
        <div className="album-actions">
          {ready && guest && onLogin && (
            <button type="button" onClick={onLogin} data-testid="album-collab-login">
              Google で ログイン
            </button>
          )}
          <button type="button" className="primary" onClick={make} disabled={!canMake} data-testid="album-collab-make">
            🤝 リンクを つくる
          </button>
          <button type="button" onClick={onCancel} data-testid="album-collab-cancel">
            やめる
          </button>
        </div>
      </div>

      {choosing && !gate && (
        <GroupStyleSheet
          prefix="album-collab"
          pose={pose}
          poseText={poseText}
          look={look}
          canLook={canLook}
          onPose={setPose}
          onPoseText={setPoseText}
          onLook={setLook}
          onBack={() => setChoosing(false)}
          onMake={make}
          canMake={canMake && styleReady}
          makeLabel="🤝 リンクを つくる"
          note={
            <p className="album-collab-note" data-testid="album-collab-note">
              {COLLAB_ORDER_TEXT.note}
            </p>
          }
        />
      )}

      {gate && (
        <AdultGate
          onCancel={() => setGate(false)}
          onPass={() => {
            setGate(false);
            void open();
          }}
        />
      )}
    </>
  );
}
