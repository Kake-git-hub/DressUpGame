/**
 * クローゼット: 自分の服（作った服。あとの段階で、届けてもらった服・交換でもらった服も）の一覧と、直す画面。
 * 子どもも使う画面なので、ひらがな中心。
 *
 * 見るだけなら、つながっていなくてもよい（端末の控えから出す）。直す・消すは、サーバーにつながっているときだけ。
 */
import type { ShopArt } from '../appStudio/OrderShow';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { makingSlots } from '../cloud/making';
import { MakingTile } from '../components/MakingRing';
import { isPoseItem } from '../cloud/backend';
import type { MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import type { ManifestCategory } from '../content/manifest';
import type { ClothingItemData, DollData } from '../types';
import { isFaceLabel } from '../pipeline/recolor';
import { ClosetItem } from './ClosetItem';
import { mergeInfo } from './mergeInfo';
import { FitEditor } from '../components/FitEditor';
import type { Layout } from '../components/layout';
import type { ItemFit } from '../engine/fit';
import { closetDolls, closetGroups, moveTargets, reordered } from './closetView';
import { useReorder } from './useReorder';
import type { ReorderDrop } from './useReorder';
import { t } from '../i18n/t';

export interface ClosetProps {
  session: CloudSession;
  library: Library;
  dolls: DollData[]; // ゲームに出ているドール
  categoriesByDoll: Record<string, ManifestCategory[]>;
  currentDollId: string;
  onClose: () => void;
  onLibraryChanged: () => void | Promise<void>; // 端末の控えを変えた（ゲームのメニューに重ね直す）
  // はじめの位置を決める画面に使う: ゲームの服（自分の服を重ねたもの）と、画面の配置
  clothing?: ClothingItemData[];
  layout?: Layout;
  // リメイク（v0.71.0）: 頼む前に、保護者の確認を出すか。チケットを切ったあとの OK（クローゼットを閉じて、ホームへ。無ければ、閉じるだけ）
  askAdult?: boolean;
  onOrdered?: () => void;
  art?: ShopArt; // リメイクの注文の演出の絵（洋服屋の店員とお店。index.tsx が渡す）
}

// 交換の画面（「こうかん」を押したときに読み込む。カメラの部品もここに入る）
const TradeRoot = lazy(() => import('../trade'));
// くばる の画面（「くばる」を押したときに読み込む）
const ShareGive = lazy(() => import('../share').then((m) => ({ default: m.ShareGive })));

const NO_CATEGORIES: ManifestCategory[] = [];

export function Closet({ session, library, dolls, categoriesByDoll, currentDollId, onClose, onLibraryChanged, clothing, layout, askAdult = false, onOrdered, art }: ClosetProps) {
  // リメイク: サーバーが使えるか（つながったら聞く）
  // null = 確かめている途中、'unknown' = 確かめられなかった（服を開き直すと、もう一度確かめる）
  const [remakeReady, setRemakeReady] = useState<boolean | null | 'unknown'>(null);
  // はじめの位置: サーバーが使えるか（つながったら聞く）と、決めている服
  const [fitReady, setFitReady] = useState<boolean | null>(null);
  const [fitting, setFitting] = useState<MyItem | null>(null);
  // しゅるい（カテゴリ）を変える: サーバーが使えるか（つながったら聞く）
  const [categoryReady, setCategoryReady] = useState<boolean | null>(null);
  // べつのドールへ移す（v0.76.0）: サーバーが使えるか（つながったら聞く）
  const [moveReady, setMoveReady] = useState<boolean | null>(null);
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [items, setItems] = useState<MyItem[] | null>(null);
  const [chosenDoll, setChosenDoll] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // くばる・こうかん（v0.77.0）: 服 1 点の画面のボタンから開く。その服を持つ
  const [trading, setTrading] = useState<MyItem | null>(null);
  const [sharing, setSharing] = useState<MyItem | null>(null);
  const [shareReady, setShareReady] = useState<boolean | null>(null);

  const reload = useCallback(async () => setItems(await library.all()), [library]);
  // 開いている間は、進み具合をこまめに聞く。開いたときに、つなぐ（まだなら）
  useEffect(() => {
    session.setFast(true);
    void session.connect();
    return () => session.setFast(false);
  }, [session]);
  // 服が届いた・ほかの端末で変わった（つなぎ役が控えを書き換えた）ときも、読み直す
  const stamp = `${state.jobs.map((job) => `${job.id}:${job.done}`).join(',')}|${state.newItemIds.join(',')}|${state.status}`;
  useEffect(() => {
    let alive = true;
    void library.all().then((all) => {
      if (alive) setItems(all);
    });
    return () => {
      alive = false;
    };
  }, [library, stamp]);

  // 作りかけの服・背景（v0.58.0）: できたら入る組の先頭に、進み具合の円を出す。まだ 1 点も無いドール・カテゴリも、タブと組を出す
  const making = useMemo(() => makingSlots(state.jobs).filter((slot) => slot.kind !== 'photo'), [state.jobs]);
  const tabs = useMemo(() => closetDolls(items ?? [], dolls, currentDollId, making.map((slot) => slot.dollId)), [items, dolls, currentDollId, making]);
  const dollId = tabs.some((doll) => doll.id === chosenDoll) ? chosenDoll! : (tabs[0]?.id ?? '');
  const comingHere = useMemo(() => making.filter((slot) => slot.dollId === dollId), [making, dollId]);
  const groups = useMemo(() => closetGroups(items ?? [], dollId, categoriesByDoll[dollId] ?? NO_CATEGORIES, comingHere.map((slot) => slot.categoryId)), [items, dollId, categoriesByDoll, comingHere]);
  const open = openId ? (items?.find((item) => item.id === openId) ?? null) : null;
  const faceOf = (item: MyItem) => isFaceLabel(categoriesByDoll[item.dollId]?.find((category) => category.id === item.item.category)?.label);
  const online = state.status === 'ready';

  useEffect(() => {
    if (!online || fitReady !== null) return;
    let alive = true;
    session.backend.canFit().then(
      (ok) => alive && setFitReady(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [online, fitReady, session]);
  useEffect(() => {
    if (!online || categoryReady !== null) return;
    let alive = true;
    session.backend.canChangeCategory().then(
      (ok) => alive && setCategoryReady(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [online, categoryReady, session]);
  useEffect(() => {
    if (!online || moveReady !== null) return;
    let alive = true;
    session.backend.canMoveDoll().then(
      (ok) => alive && setMoveReady(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [online, moveReady, session]);
  useEffect(() => {
    if (!online || shareReady !== null) return;
    let alive = true;
    session.backend.canShare().then(
      (ok) => alive && setShareReady(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [online, shareReady, session]);
  useEffect(() => {
    if (!online || remakeReady !== null) return;
    let alive = true;
    session.backend.canRemake().then(
      (ok) => alive && setRemakeReady(ok),
      (error) => {
        console.warn('リメイクが使えるかを、確かめられませんでした:', error);
        if (alive) setRemakeReady('unknown');
      },
    );
    return () => {
      alive = false;
    };
  }, [online, remakeReady, session]);

  // 決める画面に出す服（髪は、前髪とうしろがみ）
  const fitParts = (mine: MyItem): ClothingItemData[] => (clothing ?? []).filter((c) => c.id === mine.item.id || c.frontItemId === mine.item.id);
  const fitDoll = fitting ? dolls.find((doll) => doll.id === fitting.dollId) : undefined;
  const saveFit = async (fit: ItemFit) => {
    if (!fitting) return;
    const info = await session.backend.updateMyItem(fitting.id, { fit });
    await library.put(mergeInfo(fitting, info));
    await changed();
    setFitting(null);
  };

  const changed = async () => {
    await reload();
    await onLibraryChanged();
  };
  const show = (item: MyItem) => {
    if (reorder.wasDrag()) return; // ドラッグのあとのクリック
    session.markSeen(item.id);
    setOpenId(item.id);
  };
  // ドラッグでならびかえ（v0.77.0）: 同じ組の中で、はなした服の前・後ろへ。先に画面を並べ替えてから、サーバーへ送る
  const [orderError, setOrderError] = useState(false);
  const dropped = (drop: ReorderDrop) => {
    const group = groups.find((g) => (g.categoryId || 'other') === drop.group);
    const ids = group ? reordered(group.items.map((item) => item.id), drop.fromId, drop.toId, drop.after) : null;
    if (!group || !ids) return;
    const now = Date.now();
    const order = new Map(ids.map((id, i) => [id, now - i]));
    setItems((all) => all && all.map((item) => (order.has(item.id) ? { ...item, order: order.get(item.id)! } : item)));
    setOrderError(false);
    void (async () => {
      try {
        const infos = await session.backend.orderMyItems(ids);
        const byId = new Map(group.items.map((item) => [item.id, item]));
        for (const info of infos) {
          const target = byId.get(info.id);
          if (target) await library.put(mergeInfo(target, info));
        }
        await changed();
      } catch {
        setOrderError(true);
        await reload();
      }
    })();
  };
  const reorder = useReorder(online, dropped);

  return (
    <div className="closet-overlay" data-testid="closet" data-reorder-scroll>
      <div className="closet-panel">
        <header className="closet-header">
          <h2>
            <span aria-hidden="true">👗</span>{' '}{t('クローゼット')}
          </h2>
          <button type="button" className="closet-close" onClick={onClose} aria-label={t('ホームへ')} data-testid="closet-close">
            🏠
          </button>
        </header>

        {state.status === 'problem' && (
          <p className="closet-note" data-testid="closet-offline">
            {t('いまは サーバーに つながっていないよ。みることは できるよ')}
          </p>
        )}

        {orderError && (
          <p className="closet-note" role="alert" data-testid="closet-order-error">
            {t('ならびを かえられなかったよ。もういちど ためしてね')}
          </p>
        )}

        {tabs.length > 1 && (
          <div className="closet-dolls" role="tablist">
            {tabs.map((doll) => (
              <button key={doll.id} type="button" role="tab" aria-selected={doll.id === dollId} className={doll.usable ? '' : 'unusable'} onClick={() => setChosenDoll(doll.id)} data-testid="closet-doll">
                {t(doll.name)}
              </button>
            ))}
          </div>
        )}
        {tabs.length === 1 && !tabs[0].usable && (
          <p className="closet-note" data-testid="closet-unusable">
            {t('{name}の ふくです（きることは できません。けすことは できます）', { name: tabs[0].name })}
          </p>
        )}

        {items === null ? (
          <p className="closet-empty">{t('よみこみちゅう…')}</p>
        ) : tabs.length === 0 ? (
          <p className="closet-empty" data-testid="closet-empty">
            {t('まだ ふくが ないよ。「つくる」で つくれるよ')}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.categoryId || 'other'} className="closet-group" data-testid="closet-group" data-category={group.categoryId}>
              <h3>{t(group.label)}</h3>
              <div className="closet-grid">
                {comingHere
                  .filter((slot) => slot.categoryId === group.categoryId)
                  .map((slot) => (
                    <div key={slot.key} className="closet-item closet-making-item" data-testid="closet-making">
                      <MakingTile slot={slot} className="closet-thumb" />
                      <span className="closet-name">{t(slot.name)}</span>
                    </div>
                  ))}
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`closet-item${reorder.draggingId === item.id ? ' dragging' : ''}${reorder.target?.id === item.id ? (reorder.target.after ? ' drop-after' : ' drop-before') : ''}`}
                    onClick={() => show(item)}
                    onPointerDown={reorder.onPointerDown}
                    data-reorder-id={item.id}
                    data-reorder-group={group.categoryId || 'other'}
                    data-testid="closet-item"
                    data-new={state.newItemIds.includes(item.id) ? 'true' : undefined} data-hue={item.hue}>
                    <span className="closet-thumb">
                      <BlobImage blob={item.files[item.item.thumb]} alt="" hue={item.hue} keepSkin={isFaceLabel(group.label)} dollId={item.dollId} />
                    </span>
                    {state.newItemIds.includes(item.id) && (
                      <span className="closet-new" data-testid="closet-new">
                        NEW
                      </span>
                    )}
                    <span className="closet-name">{t(item.item.name)}</span>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      {trading && (
        <Suspense fallback={null}>
          <TradeRoot session={session} library={library} dolls={dolls} categoriesByDoll={categoriesByDoll} offer={trading} onClose={() => setTrading(null)} onLibraryChanged={changed} />
        </Suspense>
      )}
      {sharing && (
        <Suspense fallback={null}>
          <ShareGive item={sharing} backend={session.backend} face={faceOf(sharing)} onClose={() => setSharing(null)} />
        </Suspense>
      )}

      {open && (
        <ClosetItem
          key={open.id}
          item={open}
          doll={dolls.find((doll) => doll.id === open.dollId) ?? null}
          face={faceOf(open)}
          online={online}
          backend={session.backend}
          library={library}
          onChanged={changed}
          onGone={() => {
            // ほかの端末で消されていた: 閉じて、サーバーの一覧に合わせ直す
            setOpenId(null);
            void session.refresh().then(reload);
          }}
          onClose={() => {
            setOpenId(null);
            // 確かめられなかったら、次に服を開いたときに、もう一度
            setRemakeReady((ready) => (ready === 'unknown' ? null : ready));
          }}
          fitReady={fitReady}
          categories={categoriesByDoll[open.dollId]}
          categoryReady={categoryReady}
          moveTo={moveTargets(open, dolls, categoriesByDoll)}
          moveReady={moveReady}
          onMoved={setChosenDoll}
          // 服の画面は閉じる（まだ保存していない色を、先に送るため）
          onShare={online && shareReady === true && !isPoseItem(open) ? () => (setOpenId(null), setSharing(open)) : undefined}
          onTrade={online && !isPoseItem(open) ? () => (setOpenId(null), setTrading(open)) : undefined}
          remake={{
            ready: remakeReady,
            user: state.user,
            askAdult,
            art,
            track: (jobId) => session.track(jobId),
            refresh: () => void session.refresh(),
            onOrdered: () => {
              // チケットを切ったら、服の画面だけ閉じて、クローゼットに残る（v0.78.0。その前は、ホームへ）
              setOpenId(null);
              onOrdered?.();
            },
          }}
          onEditFit={layout && fitParts(open).length > 0 ? () => setFitting(open) : undefined}
        />
      )}

      {fitting && fitDoll && layout && (
        <FitEditor doll={fitDoll} parts={fitParts(fitting)} fit={fitting.fit} layout={layout} onSave={saveFit} onCancel={() => setFitting(null)} />
      )}
    </div>
  );
}
