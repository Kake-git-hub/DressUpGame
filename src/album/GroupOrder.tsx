/**
 * 集合写真を頼む帯（アルバムで、写真を選んでいる間、下に出る）: 選んだ写真（1 枚 = 1 人、2〜4 枚）を、AI が 1 枚の集合写真に描く。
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
import { GROUP_MAX, GROUP_MIN } from '../cloud/wire';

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
    session.backend.account.prepare().then(
      (info) => alive && setGuest(info.kind === 'guest'),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [session, ready]);

  const enough = picked.length >= GROUP_MIN && picked.length <= GROUP_MAX;
  const canMake = Boolean(enough && ready && user && canGroup === true && (user.admin || user.tickets >= 1) && phase === null);

  const order = async () => {
    if (ordering.current) return;
    ordering.current = true;
    const itemIds = [...picked];
    setLines([`しゅうごうしゃしん（${itemIds.length}にん）`]);
    setPhase({ kind: 'ordering' });
    const started = Date.now();
    const shown = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, ORDER_MIN_MS - (Date.now() - started))));
    try {
      const { jobId, cost } = await session.backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'group', itemIds } });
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
  const make = () => {
    if (!canMake) return;
    if (askAdult) setGate(true);
    else void order();
  };

  const ticketText = user ? (user.admin ? `管理者（制限なし）・🎫 のこり ${user.tickets} 枚` : `🎫 のこり ${user.tickets} 枚`) : '';
  return (
    <>
      <div className="album-group-bar" data-testid="album-group-bar" inert={phase !== null}>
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
