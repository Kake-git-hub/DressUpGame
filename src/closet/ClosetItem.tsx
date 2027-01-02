/**
 * クローゼットの、服 1 点の画面: 名前・しゅるい（カテゴリ）・色をためす（その場で見るだけ。保存しない）・並び・消す・リメイク
 *
 * リメイク（v0.71.0）: この服をもとに、なおしたい所（コメント）を書いて、チケット 1 枚で、新しい 1 点を作ってもらう（もとの服は残る）。
 *
 * 直す・消すは、サーバーを先に変え、通ったら端末の控えを変える（通らなければ、何も変えずに知らせる）。
 */
import { OrderShow } from '../appStudio/OrderShow';
import type { ShopArt } from '../appStudio/OrderShow';
import { CloseX } from '../components/CloseX';
import { mergeInfo } from './mergeInfo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, HUE_MAX, HUE_MIN, NAME_MAX, isBackgroundItem, isPoseItem } from '../cloud/backend';
import type { MyItem, StudioBackend, StudioUser } from '../cloud/backend';
import { ReportPicture } from '../components/ReportPicture';
import { REMAKE_COMMENT_MAX } from '../cloud/wire';
import { AdultGate } from '../appStudio/AdultGate';
import { useItemLayers } from '../cloud/itemLayers';
import type { Library } from '../cloud/library';
import { BlobImage, Stage } from '../cloud/Stage';
import type { ManifestCategory } from '../content/manifest';
import type { DollData } from '../types';
import { t } from '../i18n/t';

interface Props {
  item: MyItem;
  doll: DollData | null; // null = ドールが、いまは使えない（服の絵だけを出す）
  face?: boolean; // 顔（かお）の服: 色を変えても、肌の色は変えない
  online: boolean; // サーバーにつながっている
  backend: StudioBackend;
  library: Library;
  onChanged: () => Promise<void>; // 端末の控えを変えた（一覧とメニューを読み直す）
  onGone: () => void; // この服が、もう無かった（ほかの端末で消された）
  onClose: () => void;
  // はじめの位置: 使えるか（null = 確かめ中、false = サーバーが古い）と、決める画面を開く
  fitReady?: boolean | null;
  onEditFit?: () => void;
  // しゅるい（カテゴリ）を変える（v0.70.0）: そのドールのカテゴリと、サーバーが使えるか（true のときだけ、欄を出す）。
  // 移した先に合わせた「入れ替え」（ドールの頭・手足の先を隠す）は、サーバーが自動で付け外しする（ここには、何も出さない）
  categories?: ManifestCategory[];
  categoryReady?: boolean | null;
  // べつのドールへ移す（v0.76.0）: 移せる先（closetView の moveTargets）・サーバーが使えるか・移したあと（クローゼットが、移した先のタブに切り替える）
  moveTo?: DollData[];
  moveReady?: boolean | null;
  onMoved?: (dollId: string) => void;
  // くばる・こうかん（v0.77.0）: 上のまんなかのボタン。無ければ、出さない
  onShare?: () => void;
  onTrade?: () => void;
  // リメイク（v0.71.0）。ready = サーバーが使えるか（true のときだけ、ボタンを出す）
  remake?: {
    ready: boolean | null | 'unknown';
    user: StudioUser | null; // チケットの残り
    askAdult: boolean; // 頼む前に、保護者の確認を毎回出すか（App の ASK_ADULT）
    art?: ShopArt; // 注文の演出の絵（洋服屋の店員とお店）。無ければ、図形と絵文字
    track: (jobId: string) => void; // 始めた仕事を、すぐ見はじめる
    refresh: () => void; // 返事が届かなかったとき: チケットと仕事を、聞き直す
    onOrdered: () => void; // チケットを切ったあとの OK（服の画面を閉じて、クローゼットに残る。v0.78.0）
  };
}

const NO_CATEGORIES: ManifestCategory[] = [];
const NO_DOLLS: DollData[] = [];
// スマホの縦画面では、欄が下に並ぶので、絵を小さめに（スクロールせずに収める）
const stageSize = () => Math.max(120, Math.min(260, Math.floor(Math.min(window.innerWidth * 0.5, window.innerHeight * (window.innerWidth <= 560 ? 0.27 : 0.36)))));


export function ClosetItem({ item, doll, face = false, online, backend, library, onChanged, onGone, onClose, fitReady = null, onEditFit, categories = NO_CATEGORIES, categoryReady = null, moveTo = NO_DOLLS, moveReady = null, onMoved, onShare, onTrade, remake }: Props) {
  const [name, setName] = useState(item.item.name);
  const [hue, setHue] = useState(item.hue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [more, setMore] = useState(false); // 「そのほか」を開いているか
  const hues = useMemo(() => ({ [item.id]: hue }), [item.id, hue]);
  const one = useMemo(() => [item], [item]);
  const layers = useItemLayers(one, hues, face);
  const [size] = useState(stageSize);
  // 背景: 絵だけを見せる（ドールに着せない）。色・ならび・はじめの位置は、無い
  const background = isBackgroundItem(item);

  // 失敗の扱い: 服がもう無ければ、知らせて閉じる。ほかは、理由を出す
  const failed = (e: unknown): boolean => {
    if (e instanceof BackendError && e.code === 'refused') {
      window.alert(t('この ふくは、もう ないよ（ほかの たんまつで けされたかも）'));
      onGone();
      return true;
    }
    setError(e instanceof Error ? e.message : String(e));
    return false;
  };
  // サーバーを変える → 通ったら、端末の控えを変える
  const apply = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (failed(e)) return;
    }
    setBusy(false);
  };
  const saveName = () => {
    const next = name.trim().slice(0, NAME_MAX).trim();
    if (!next || next === item.item.name) return setName(item.item.name);
    void apply(async () => {
      const info = await backend.updateMyItem(item.id, { name: next });
      await library.put(mergeInfo(latest.current, info));
      setName(info.item.name);
      await onChanged();
    });
  };

  // 色: その場で、色を変えて見てみるだけ（v0.83.0。保存しない。閉じると、もとの色。その前は、動かし終えると「はじめの色」として保存していた）
  const latest = useRef(item); // いちばん新しい服（名前を変えたあとの控えに、書くため）
  useEffect(() => {
    latest.current = item;
  }, [item]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // しゅるいを変える: サーバーが、隠す所を付け外しするので、絵ごと取り直す
  // （取り直せなくても、サーバーは変わっている。次に つながったとき、控えを合わせる）
  const changeCategory = (category: string) => {
    if (!category || category === item.item.category) return;
    void apply(async () => {
      await backend.updateMyItem(item.id, { category });
      await library.put(await backend.fetchMyItem(item.id));
      await onChanged();
    });
  };
  // べつのドールへ移す: サーバーが、隠す所を、移した先のドールの形に作り直すので、絵ごと取り直す
  const moveDoll = (dollId: string) => {
    if (!dollId || dollId === item.dollId) return;
    void apply(async () => {
      await backend.updateMyItem(item.id, { dollId });
      await library.put(await backend.fetchMyItem(item.id));
      await onChanged();
      onMoved?.(dollId);
    });
  };
  // はじめの位置を、もとにもどす
  const resetFit = () =>
    apply(async () => {
      const info = await backend.updateMyItem(item.id, { fit: null });
      await library.put(mergeInfo(latest.current, info));
      await onChanged();
    });
  const remove = () =>
    apply(async () => {
      await backend.deleteMyItem(item.id);
      await library.remove(item.id);
      await onChanged();
      onClose();
    });

  // リメイク: null = 出していない、write = コメントを書く札、gate = 保護者の確認、ordering = 頼んでいる、done = チケットを切った
  const [remaking, setRemaking] = useState<null | 'write' | 'gate' | 'ordering' | 'done'>(null);
  const [comment, setComment] = useState('');
  const [remakeError, setRemakeError] = useState<string | null>(null);
  const [remakeCost, setRemakeCost] = useState<{ cost: number; left: number; admin: boolean } | null>(null);
  const ordering = useRef(false); // 2 回続けて押されても、注文は 1 回
  const canPay = Boolean(remake?.user && (remake.user.admin || remake.user.tickets >= 1));
  const orderRemake = async () => {
    if (!remake || ordering.current) return;
    ordering.current = true;
    setRemaking('ordering');
    setRemakeError(null);
    try {
      const { jobId, cost } = await backend.startJob({ dollId: '', theme: '', styleId: '', target: { kind: 'remake', itemId: item.id, comment: comment.trim() } });
      // ここからは、閉じても、サーバーが最後まで作る
      remake.track(jobId);
      const after = remake.user;
      setRemakeCost({ cost, left: Math.max(0, (after?.tickets ?? 0) - (after?.admin ? 0 : cost)), admin: after?.admin ?? false });
      if (alive.current) setRemaking('done');
    } catch (e) {
      // 返事が届かなかったときは、頼めたかどうかを、聞き直す
      if (!(e instanceof BackendError) || e.uncertain) remake.refresh();
      if (alive.current) {
        setRemakeError(e instanceof Error ? e.message : String(e));
        setRemaking('write');
      }
    } finally {
      ordering.current = false;
    }
  };
  const canRemake = Boolean(remake && remake.ready === true && !background && !isPoseItem(item));

  const locked = busy || !online;
  const known = categories.some((category) => category.id === item.item.category);

  return (
    <div className="closet-sheet-backdrop" data-testid="closet-item-sheet" onClick={onClose}>
      <div className="closet-sheet" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={onClose} testId="closet-item-done" />
        {/* 上の段は、くばる・こうかん だけ（v0.85.0。けす は、「そのほか」の中へ） */}
        <div className="closet-sheet-top">
          <div className="closet-sheet-give">
            {onShare && (
              <button type="button" disabled={locked} onClick={onShare} data-testid="closet-share">
                <span aria-hidden="true">🎁</span>{' '}{t('くばる')}
              </button>
            )}
            {onTrade && (
              <button type="button" disabled={locked} onClick={onTrade} data-testid="closet-trade">
                <span aria-hidden="true">🔁</span>{' '}{t('こうかん')}
              </button>
            )}
          </div>
        </div>
        <div className="closet-sheet-stage">
          <Stage doll={background ? null : doll} layers={layers} size={size} testId="closet-stage" fit={background ? undefined : item.fit} />
        </div>
        <div className="closet-sheet-form">
          {!online && (
            <p className="closet-note" data-testid="closet-offline-note">
              {t('インターネットに つながっていないので、いまは なおせないよ')}
            </p>
          )}
          <label className="closet-field">
            <span>{t('なまえ')}</span>
            <input
              value={name}
              maxLength={NAME_MAX}
              disabled={locked}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              aria-label={t('なまえ')}
              data-testid="closet-name"
            />
          </label>
          {canRemake && (
            <div className="closet-field">
              <span>{t('リメイク')}</span>
              <div className="closet-row">
                <button type="button" disabled={locked} onClick={() => (setRemakeError(null), setRemaking('write'))} data-testid="closet-remake">
                  {t('✨ つくりなおす')}
                </button>
              </div>
            </div>
          )}
          {/* サーバーが古い・確かめられなかったときは、だまって消さずに、理由を出す */}
          {remake && !canRemake && !background && !isPoseItem(item) && online && remake.ready !== null && (
            <div className="closet-field">
              <span>{t('リメイク')}</span>
              <p className="closet-note" data-testid="closet-remake-old">
                {remake.ready === false ? t('リメイクは、まだ つかえないよ（サーバーが ふるい はんだよ）') : t('リメイクが つかえるか、たしかめられなかったよ。もういちど ひらいてね')}
              </p>
            </div>
          )}
          {/* あまり使わない操作（しゅるい・ドール・いろ・いち・けす）は、「そのほか」に畳む（v0.85.0） */}
          <button type="button" className="closet-more" aria-expanded={more} onClick={() => setMore((open) => !open)} data-testid="closet-more">
            <span aria-hidden="true">{more ? '▲' : '▼'}</span>{' '}{t('そのほか')}
          </button>
          {more && (
            <div className="closet-more-body" data-testid="closet-more-body">
              {!background && categoryReady === true && categories.length > 1 && (
                <label className="closet-field">
                  <span>{t('しゅるい')}</span>
                  <select className="closet-category" value={known ? item.item.category : ''} disabled={locked} onChange={(e) => changeCategory(e.target.value)} aria-label={t('しゅるい')} data-testid="closet-category">
                    {!known && <option value="">{t('そのほか')}</option>}
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {t(category.label)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {moveReady === true && online && moveTo.length > 0 && (
                <label className="closet-field">
                  <span>{t('ドール')}</span>
                  <select className="closet-category" value={item.dollId} disabled={locked} onChange={(e) => moveDoll(e.target.value)} aria-label={t('ドール')} data-testid="closet-doll-move">
                    <option value={item.dollId}>{doll?.name ?? t('いまの ドール')}</option>
                    {moveTo.map((target) => (
                      <option key={target.id} value={target.id}>
                        {t(target.name)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!background && (
                <>
                  <div className="closet-field">
                    <span>{t('いろを ためす')}</span>
                    <div className="closet-hue-row">
                      <input
                        type="range"
                        className="closet-hue"
                        min={HUE_MIN}
                        max={HUE_MAX}
                        step={1}
                        value={hue}
                        onChange={(e) => setHue(Number(e.target.value))}
                        aria-label={t('いろ')}
                        data-testid="closet-hue"
                      />
                      <button type="button" className="closet-hue-reset" disabled={hue === item.hue} onClick={() => setHue(item.hue)} aria-label={t('もとのいろ')} data-testid="closet-hue-reset">
                        {t('↺ もどす')}
                      </button>
                    </div>
                  </div>
                </>
              )}
              {onEditFit && doll && !background && (
                <div className="closet-field">
                  <span>{t('はじめの いち')}</span>
                  <div className="closet-row">
                    <button type="button" disabled={locked || fitReady !== true} onClick={onEditFit} data-testid="closet-fit">
                      {t('いちを きめる')}
                    </button>
                    {item.fit && (
                      <button type="button" disabled={locked || fitReady !== true} onClick={() => void resetFit()} data-testid="closet-fit-reset">
                        {t('もとに もどす')}
                      </button>
                    )}
                  </div>
                  {online && fitReady === false && (
                    <p className="closet-note" data-testid="closet-fit-old">
                      {t('いちを きめるのは、まだ つかえないよ（サーバーが ふるい はんだよ）')}
                    </p>
                  )}
                </div>
              )}
              <div className="closet-field">
                <div className="closet-row">
                  <button type="button" className="danger" disabled={locked} onClick={() => setConfirming(true)} data-testid="closet-delete">
                    <span aria-hidden="true">🗑</span>{' '}{t('けす')}
                  </button>
                </div>
              </div>
              <ReportPicture key={item.id} backend={backend} itemId={item.id} disabled={locked} />
            </div>
          )}
          {item.set && <p className="closet-set">{t('セット「{name}」', { name: t(item.set.name) })}</p>}
          {error && (
            <p className="closet-error" data-testid="closet-error">
              {error}
            </p>
          )}
        </div>

        {/* リメイクの札（保護者の確認の間は、隠す） */}
        {remake && (remaking === 'write' || remaking === 'ordering') && (
          <div className="closet-confirm closet-remake-card" data-testid="closet-remake-card">
            <div className="closet-confirm-thumb">
              <BlobImage blob={item.files[item.item.thumb]} alt="" hue={hue} keepSkin={face} dollId={item.dollId} />
            </div>
            <p className="closet-remake-title">{t('「{name}」を もとに、あたらしい ふくを つくるよ', { name: t(item.item.name) })}</p>
            <label className="closet-remake-comment">
              <span>{t('なおしたい ところ（かかなくても つくれるよ）')}</span>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={REMAKE_COMMENT_MAX}
                rows={3}
                disabled={remaking === 'ordering'}
                placeholder={t('れい: そでを みじかく。リボンを おおきく')}
                data-testid="closet-remake-comment"
              />
            </label>
            <p className="closet-remake-note">{t('もとの ふくは、そのまま のこるよ')}</p>
            {remake.user && (
              <p className="closet-remake-tickets" data-testid="closet-remake-tickets">
                {remake.user.admin ? t('管理者（制限なし）・🎫 のこり {tickets} まい', { tickets: remake.user.tickets }) : t('🎫 のこり {tickets} まい', { tickets: remake.user.tickets })}
              </p>
            )}
            {remakeError && (
              <p className="closet-error" data-testid="closet-remake-error">
                {remakeError}
              </p>
            )}
            <div className="closet-row">
              <button type="button" className="primary" disabled={remaking === 'ordering' || !online || !canPay} onClick={() => (remake.askAdult ? setRemaking('gate') : void orderRemake())} data-testid="closet-remake-go">
                {remaking === 'ordering' ? t('ちゅうもん しているよ…') : t('🎫 1 つくりなおす')}
              </button>
              <button type="button" disabled={remaking === 'ordering'} onClick={() => setRemaking(null)} data-testid="closet-remake-cancel">
                {t('やめる')}
              </button>
            </div>
          </div>
        )}
        {remake && remaking === 'gate' && <AdultGate onCancel={() => setRemaking('write')} onPass={() => void orderRemake()} />}
        {/* 注文の演出（「つくる」と同じ）: 注文を伝えている → チケットを切る → OK で、ホームへ */}
        {remake && (remaking === 'ordering' || remaking === 'done') && (
          <OrderShow
            phase={remaking === 'done' ? { kind: 'ticket', cost: remakeCost?.cost ?? 1, left: remakeCost?.left ?? 0, admin: remakeCost?.admin ?? false } : { kind: 'ordering' }}
            lines={[t('リメイク: {name}', { name: t(item.item.name) }), ...(comment.trim() ? [t('なおす ところ: {comment}', { comment: comment.trim() })] : [])]}
            art={remake.art}
            onDone={remake.onOrdered}
          />
        )}

        {confirming && (
          <div className="closet-confirm" data-testid="closet-confirm">
            <div className="closet-confirm-thumb">
              <BlobImage blob={item.files[item.item.thumb]} alt="" hue={hue} keepSkin={face} dollId={item.dollId} />
            </div>
            <p>
              {t('「{name}」を けす？', { name: t(item.item.name) })}
              <br />
              {t('（もとに もどせないよ）')}
            </p>
            <div className="closet-row">
              <button type="button" className="danger" disabled={locked} onClick={() => void remove()} data-testid="closet-delete-yes">
                {t('けす')}
              </button>
              <button type="button" onClick={() => setConfirming(false)} data-testid="closet-delete-no">
                {t('やめる')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
