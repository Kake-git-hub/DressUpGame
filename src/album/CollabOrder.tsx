/**
 * コラボをさそう帯（v0.80.0。アルバムで、自分の写真を 1〜2 枚選んでいる間、下に出る）。
 * 「コードを つくる」→ ポーズと画風の札（集合写真と同じ）→ コードを作る（collabOpen）。チケットは、ここでは引かない
 * （あいてが しゃしんを えらんだ時に、1 枚）。できたら、onOpened（Album が、さそう画面 = CollabInvite を出す）
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AdultGate } from '../appStudio/AdultGate';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { COLLAB_MAX_EACH, DEFAULT_PHOTO_LOOK, POSE_TEXT_MAX } from '../cloud/wire';
import type { GroupPoseId, PhotoLookId, WireCollabStyle } from '../cloud/wire';
import { DEFAULT_GROUP_POSE, GROUP_POSE_TILES } from './groupStyles';
import { GroupStyleSheet } from './GroupStyleSheet';
import { COLLAB_ORDER_TEXT } from '../collab/collabText';
import { inLang, t } from '../i18n/t';

type ShowId = 'all' | 'style' | 'photo';
const SHOWS: { id: ShowId; emoji: string; label: string }[] = inLang([
  { id: 'all', emoji: '👀', label: 'ぜんぶ' },
  { id: 'style', emoji: '📝', label: 'おだいだけ' },
  { id: 'photo', emoji: '📷', label: 'しゃしんだけ' },
]);

export interface CollabOrderProps {
  session: CloudSession;
  picked: string[]; // 選んだ写真の ID（選んだ順）
  askAdult: boolean; // 作る前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  onLogin?: () => void;
  onCancel: () => void;
  // さそい直し（v0.96.9）: 作れなかったコラボの お題。あれば、はじめから その お題で、ポーズと画風の札を出す
  initial?: WireCollabStyle;
  onOpened: (code: string, short: string | undefined, itemIds: string[]) => void;
}


export function CollabOrder({ session, picked, askAdult, onLogin, onCancel, initial, onOpened }: CollabOrderProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [canStyle, setCanStyle] = useState<boolean | null>(null);
  const [canLook, setCanLook] = useState(false);
  const [canSecret, setCanSecret] = useState<boolean | null>(null); // お題を ひみつに できるサーバーか（null = まだ分からない）
  const [canHide, setCanHide] = useState<boolean | null>(null); // 写真を ひみつに できるサーバーか（同じ。v0.107.0）
  // あいてに見せるもの（はじめは、ぜんぶ）: style = お題だけ（写真は ひみつ）、photo = 写真だけ（お題は ひみつ）
  const [show, setShow] = useState<ShowId>(initial?.hidePhotos ? 'style' : initial?.secret ? 'photo' : 'all');
  const [guest, setGuest] = useState(false);
  const [choosing, setChoosing] = useState(!!initial);
  // 札に無いポーズ（前の版の friends など）は、はじめの おまかせ にする
  const [pose, setPose] = useState<GroupPoseId>(initial && GROUP_POSE_TILES.some((t) => t.id === initial.pose) ? initial.pose : DEFAULT_GROUP_POSE);
  const [poseText, setPoseText] = useState(initial?.poseText ?? '');
  const [look, setLook] = useState<PhotoLookId>(initial?.look ?? DEFAULT_PHOTO_LOOK);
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
    session.backend.canCollabSecret().then(
      (ok) => alive && setCanSecret(ok),
      () => alive && setCanSecret(false),
    );
    session.backend.canCollabHide().then(
      (ok) => alive && setCanHide(ok),
      () => alive && setCanHide(false),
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
  const canMake = Boolean(enough && ready && user && canStyle !== null && canSecret !== null && canHide !== null && (user.admin || user.tickets >= 1) && !busy);
  const said = poseText.trim();
  const styleReady = pose !== 'custom' || (said.length >= 1 && said.length <= POSE_TEXT_MAX);

  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setBusy(true);
    setProblem(null);
    const itemIds = [...picked];
    const style = { ...(canStyle ? { pose, ...(pose === 'custom' ? { poseText: said } : {}) } : {}), ...(canLook && look !== 'same' ? { look } : {}), ...(canSecret && show === 'photo' ? { secret: true as const } : {}), ...(canHide && show === 'style' ? { hidePhotos: true as const } : {}) };
    try {
      const answer = await session.backend.collabOpen({ itemIds, ...style });
      if (answer.status === 'ok') return onOpened(answer.code, answer.short, itemIds);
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

  const ticketText = user ? (user.admin ? t('管理者（制限なし）・🎫 のこり {tickets} まい', { tickets: user.tickets }) : t('🎫 のこり {tickets} まい', { tickets: user.tickets })) : '';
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
              {t('ログイン')}
            </button>
          )}
          <button type="button" className="primary" onClick={make} disabled={!canMake} data-testid="album-collab-make">
            {t('🤝 コードを つくる')}
          </button>
          <button type="button" onClick={onCancel} data-testid="album-collab-cancel">
            {t('やめる')}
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
          makeLabel={t('🤝 コードを つくる')}
          note={
            <>
              {canSecret && (
                <div className="album-collab-secret" role="group" aria-label={t('あいてに みせるもの')}>
                  <span>{t('あいてに みせるもの')}</span>
                  {SHOWS.filter((s) => s.id !== 'style' || canHide).map((s) => (
                    <button key={s.id} type="button" aria-pressed={show === s.id} onClick={() => setShow(s.id)} data-testid="album-collab-show" data-show={s.id}>
                      <span aria-hidden="true">{s.emoji}</span> {s.label}
                    </button>
                  ))}
                </div>
              )}
              <p className="album-collab-note" data-testid="album-collab-note">
                {COLLAB_ORDER_TEXT.note}
              </p>
            </>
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
