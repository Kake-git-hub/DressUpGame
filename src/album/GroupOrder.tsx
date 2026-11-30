/**
 * 集合写真を頼む帯（アルバムで、写真を選んでいる間、下に出る）: 選んだ写真（1 枚 = 1 人、2〜4 枚）を、AI が 1 枚の集合写真に描く。
 * ポーズとテーマ（v0.58.0。サーバーの版が GROUP_STYLE_API 以上のとき）: 帯の「つくる」で、ポーズ・テーマを選ぶ札が開き、札の「つくる」で頼む。
 *   はじめは「なかよく」「1まいめの ばしょ」（いままでの集合写真と同じ）。古いサーバーでは札を出さず、帯の「つくる」で、すぐ頼む。
 * チケットは 1 枚で 1 枚の絵。頼んだあとは、ポーズと同じ注文の演出（OrderShow を、写真屋さんの語と絵で）→ チケットを切る → OK で、選ぶのを終える。
 * 閉じても、サーバーが最後まで作る（できた絵は、ポーズと同じ知らせで届き、アルバムに入る）。説明の文は置かない。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AdultGate } from '../appStudio/AdultGate';
import { OrderShow } from '../appStudio/OrderShow';
import type { OrderPhase, ShopArt } from '../appStudio/OrderShow';
import { PHOTO_SHOP } from '../appStudio/shopWords';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { GROUP_MAX, GROUP_MIN, GROUP_POSE_NAMES, GROUP_THEME_NAMES, GROUP_THEME_TEXT_MAX, POSE_TEXT_MAX } from '../cloud/wire';
import type { GroupPoseId, GroupThemeId } from '../cloud/wire';
import { DEFAULT_GROUP_POSE, DEFAULT_GROUP_THEME, GROUP_POSE_TILES, GROUP_THEME_TILES } from './groupStyles';

export interface GroupOrderProps {
  session: CloudSession;
  picked: string[]; // 選んだ写真の ID（選んだ順）
  askAdult: boolean; // 頼む前に、保護者の確認を毎回出すか（App の ASK_ADULT）
  onOpenStudio?: () => void; // チケットを買う・ログイン（「つくる」へ）
  onCancel: () => void; // やめる
  onDone: () => void; // 頼み終えた（OK を押した）
  art?: ShopArt; // 注文の演出の絵（写真屋さんとスタジオ）
}

// 注文の演出を、少なくともこの間は出す（返事が速くても、見えるように。「つくる」と同じ）
const ORDER_MIN_MS = 1500;
const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));

export function GroupOrder({ session, picked, askAdult, onOpenStudio, onCancel, onDone, art }: GroupOrderProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [canGroup, setCanGroup] = useState<boolean | null>(null); // null = まだ聞いていない
  const [canStyle, setCanStyle] = useState<boolean | null>(null); // ポーズ・テーマを選べるサーバーか（null = まだ聞いていない）
  const [choosing, setChoosing] = useState(false); // ポーズ・テーマの札を出している
  const [pose, setPose] = useState<GroupPoseId>(DEFAULT_GROUP_POSE);
  const [poseText, setPoseText] = useState('');
  const [theme, setTheme] = useState<GroupThemeId>(DEFAULT_GROUP_THEME);
  const [themeText, setThemeText] = useState('');
  const [guest, setGuest] = useState(false);
  const [gate, setGate] = useState(false);
  const [phase, setPhase] = useState<OrderPhase | null>(null); // 注文の演出（null = 出していない）
  const [lines, setLines] = useState<string[]>([]); // 伝票に書く内容
  const ordering = useRef(false); // 2 回続けて押されても、注文は 1 回
  const ready = state.status === 'ready';
  const { user } = state;

  // つながったら、集合写真を作れるサーバーか・ログインしているかを聞く
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    session.backend.canGroup().then(
      (ok) => alive && setCanGroup(ok),
      () => undefined,
    );
    session.backend.canGroupStyle().then(
      (ok) => alive && setCanStyle(ok),
      () => alive && setCanStyle(false),
    );
    session.backend.account.prepare().then(
      (info) => alive && setGuest(info.kind === 'guest'),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, ready]);

  const enough = picked.length >= GROUP_MIN && picked.length <= GROUP_MAX;
  const canMake = Boolean(enough && ready && user && canGroup === true && canStyle !== null && (user.admin || user.tickets >= 1) && phase === null);
  const said = poseText.trim();
  const place = themeText.trim();
  const styleReady = (pose !== 'custom' || (said.length >= 1 && said.length <= POSE_TEXT_MAX)) && (theme !== 'custom' || (place.length >= 1 && place.length <= GROUP_THEME_TEXT_MAX));

  const order = async () => {
    if (ordering.current) return;
    ordering.current = true;
    const itemIds = [...picked];
    // ポーズ・テーマは、選べるサーバーのときだけ付ける（いままでと同じ「なかよく」「1まいめの ばしょ」も、付けて送る）
    const style = canStyle
      ? { pose, ...(pose === 'custom' ? { poseText: said } : {}), theme, ...(theme === 'custom' ? { themeText: place } : {}) }
      : {};
    setChoosing(false);
    setLines([
      `しゅうごうしゃしん（${itemIds.length}にん）`,
      ...(canStyle ? [pose === 'custom' ? said : GROUP_POSE_NAMES[pose], theme === 'custom' ? place : GROUP_THEME_NAMES[theme]] : []),
    ]);
    setPhase({ kind: 'ordering' });
    const started = Date.now();
    const shown = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, ORDER_MIN_MS - (Date.now() - started))));
    try {
      const { jobId, cost } = await session.backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds, ...style } });
      // ここからは、閉じても、サーバーが最後まで作る
      session.track(jobId);
      await shown();
      const after = session.getState().user;
      setPhase({ kind: 'ticket', cost, left: after?.tickets ?? 0, admin: after?.admin ?? false });
    } catch (e) {
      // サーバーが理由つきで断ったときだけ、「チケットは使っていない」と言い切れる。返事が届かなかったときは、聞き直す
      if (e instanceof BackendError && e.code === 'old-server') setCanGroup(false);
      const unsure = !(e instanceof BackendError) || e.uncertain;
      if (unsure) void session.refresh();
      await shown();
      setPhase({ kind: unsure ? 'unsure' : 'refused', message: messageOf(e) });
    } finally {
      ordering.current = false;
    }
  };
  // 帯の「つくる」: 選べるサーバーなら札を開く。札の「つくる」（または古いサーバーの帯の「つくる」）で頼む
  const make = () => {
    if (!canMake) return;
    if (canStyle && !choosing) return setChoosing(true);
    if (canStyle && !styleReady) return;
    if (askAdult) setGate(true);
    else void order();
  };

  const ticketText = user ? (user.admin ? `管理者（制限なし）・🎫 のこり ${user.tickets} 枚` : `🎫 のこり ${user.tickets} 枚`) : '';
  return (
    <>
      <div className="album-group-bar" data-testid="album-group-bar" inert={phase !== null || choosing}>
        <div className="album-group-info">
          <span className="album-group-count" data-testid="album-group-count">
            <span aria-hidden="true">👥</span> {picked.length} / {GROUP_MAX}
          </span>
          {user &&
            (onOpenStudio ? (
              <button type="button" className="album-group-tickets link" onClick={onOpenStudio} data-testid="album-group-tickets">
                {ticketText}
              </button>
            ) : (
              <span className="album-group-tickets" data-testid="album-group-tickets">
                {ticketText}
              </span>
            ))}
          {state.problem && (
            <span className="album-error" data-testid="album-group-problem">
              {state.problem}
            </span>
          )}
          {canGroup === false && (
            <span className="album-error" data-testid="album-group-old">
              まだ つかえません
            </span>
          )}
        </div>
        <div className="album-actions">
          {ready && guest && onOpenStudio && (
            <button type="button" onClick={onOpenStudio} data-testid="album-group-login">
              Google で ログイン
            </button>
          )}
          <button type="button" className="primary" onClick={make} disabled={!canMake} data-testid="album-group-make">
            🎫 1 つくる
          </button>
          <button type="button" onClick={onCancel} data-testid="album-group-cancel">
            やめる
          </button>
        </div>
      </div>

      {/* 保護者の確認の間は、札を隠す（確かめの窓が、札の下にならないように。選んだものは残る） */}
      {choosing && !gate && (
        <div className="album-confirm album-style" data-testid="album-group-style" inert={phase !== null}>
          <div className="album-confirm-card album-style-card">
            <h3 className="album-style-title">
              <span aria-hidden="true">🤸</span> ポーズ
            </h3>
            <div className="album-style-tiles" role="group" aria-label="ポーズ">
              {GROUP_POSE_TILES.map((tile) => (
                <button key={tile.id} type="button" className="album-style-tile" aria-pressed={pose === tile.id} onClick={() => setPose(tile.id)} data-testid="album-group-pose" data-pose={tile.id}>
                  <span className="album-style-emoji" aria-hidden="true">{tile.emoji}</span>
                  <span>{tile.label}</span>
                </button>
              ))}
            </div>
            {pose === 'custom' && (
              <input className="album-style-text" value={poseText} maxLength={POSE_TEXT_MAX} onChange={(e) => setPoseText(e.target.value)} placeholder="例: みんなで てを つないで ぐるっと わに" aria-label="ポーズ" data-testid="album-group-pose-text" />
            )}
            <h3 className="album-style-title">
              <span aria-hidden="true">🏞️</span> テーマ
            </h3>
            <div className="album-style-tiles" role="group" aria-label="テーマ">
              {GROUP_THEME_TILES.map((tile) => (
                <button key={tile.id} type="button" className="album-style-tile" aria-pressed={theme === tile.id} onClick={() => setTheme(tile.id)} data-testid="album-group-theme" data-theme={tile.id}>
                  <span className="album-style-emoji" aria-hidden="true">{tile.emoji}</span>
                  <span>{tile.label}</span>
                </button>
              ))}
            </div>
            {theme === 'custom' && (
              <input className="album-style-text" value={themeText} maxLength={GROUP_THEME_TEXT_MAX} onChange={(e) => setThemeText(e.target.value)} placeholder="例: ハロウィンの おばけやしき" aria-label="テーマ" data-testid="album-group-theme-text" />
            )}
            <div className="album-confirm-row">
              <button type="button" className="primary" onClick={make} disabled={!canMake || !styleReady} data-testid="album-group-style-make">
                🎫 1 つくる
              </button>
              <button type="button" onClick={() => setChoosing(false)} data-testid="album-group-style-back">
                もどる
              </button>
            </div>
          </div>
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

      {phase && <OrderShow phase={phase} lines={lines} art={art} words={PHOTO_SHOP} onDone={() => (phase.kind === 'ticket' ? onDone() : setPhase(null))} />}
    </>
  );
}
