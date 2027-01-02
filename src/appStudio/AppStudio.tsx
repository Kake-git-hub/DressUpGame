/**
 * アプリの中のスタジオ（つくる）: 「何を作るか・テーマ・絵柄」を選んで、服を注文する。
 * 大人（保護者）が使う画面なので、入力の欄は漢字かな交じり。注文の演出は、子どもが横で見ていても分かる言葉。
 *
 * チケット・生成・保存は、サーバーが行う。「作る」の返事が返ったあとは、この画面を閉じても、アプリを閉じても、
 * サーバーが最後まで作り、できた服は自動でクローゼットに入る（届いた知らせは、つなぎ役 = session が出す）。
 *
 * チケットを切ったあとの OK で、この画面を閉じてホームにもどる（v0.67.0。同じ注文を、続けて作ってしまわないように）。
 * 遊ぶ画面の上に重ねる幕ではなく、ひとつの画面（ホームから開き、閉じるとホームにもどる）。
 * 説明の文は置かない（絵とボタンだけで進める）。チケットを買う・利用者コード・管理者の「配る」「ぶんせき」は、ホームの「チケット」の画面にある（ここからは移らない）。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { BACKGROUND_CATEGORY, BACKGROUND_LABEL, BackendError, POSE_CATEGORY, POSE_LABEL, SET_MAX, SET_MIN, THEME_MAX, ticketCost } from '../cloud/backend';
import type { StudioTarget } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import type { ManifestCategory } from '../content/manifest';
import { isBackHairCategory } from '../pipeline/hairSplit';
import { DEFAULT_STYLE_ID, STYLE_PRESETS, stylesFor } from '../studio/stylePresets';
import { ORIGAMI_STYLE_API, PHOTO_LOOK_API } from '../cloud/wire';
import { MAIN_COLORS, RAINBOW_COLOR, joinMainColors, toggleMainColor } from '../cloud/mainColors';
import type { BackgroundData, ClothingItemData, DollData } from '../types';
import { formatJstDate } from '../cloud/expiry';
import { rollDice, rollTheme } from './dice';
import { jobNotice } from './jobNotice';
import { OrderShow } from './OrderShow';
import type { OrderPhase, ShopArt } from './OrderShow';
import { usePay } from './usePay';
import { inLang, t, tm } from '../i18n/t';
import './shop.css';

interface Props {
  session: CloudSession;
  dolls: DollData[]; // ゲームに出ているドール
  categoriesByDoll: Record<string, ManifestCategory[]>;
  clothing?: ClothingItemData[]; // 服の一覧（カテゴリの絵に、先頭の服のサムネイルを使う）
  backgrounds?: BackgroundData[]; // 背景の一覧（「はいけい」の絵に、そのドールの先頭の背景のサムネイルを使う）
  initialDollId: string; // 最初に選んでおくドール（最後に遊んだドール）
  onClose: () => void;
  onOrdered?: (jobId: string) => void; // チケットを切ったあとの OK（クローゼットへ。v0.78.0。無ければ onClose）。jobId = 頼んだ仕事
  plaza?: boolean; // ひろばの背景を作る（v0.93.0）: 段は テーマ → え → かくにん。作る物は、ひろば用の背景に決まっている
  demo?: boolean; // 確認用（偽物の裏側）。絵は色の四角で、チケットもにせもの
  art?: ShopArt;
}

const SET = '__set';
const BG = BACKGROUND_CATEGORY;
// 注文の演出を出しておく、いちばん短い時間（返事が早くても、何が起きたかが分かるように）
const ORDER_MIN_MS = 1500;
const NO_CATEGORIES: ManifestCategory[] = [];
const NO_CLOTHING: ClothingItemData[] = [];
const NO_BACKGROUNDS: BackgroundData[] = [];
const clock = () => Date.now();
const isFaceLabel = (label: string) => /かお|顔|face|メイク|makeup/i.test(label);
const messageOf = (e: unknown) => (e instanceof BackendError || e instanceof Error ? e.message : String(e));
type Step = 'doll' | 'what' | 'theme' | 'style' | 'check';
// 段は 5 つ（v0.91.0。v0.86.0〜v0.90.0 は 3 つにしていたが、小学生に分かりにくかったので戻した）:
// どのこに → なにを → テーマ → え → かくにん。どの段も、毎回 通る（ドールが 1 人なら、「どのこに」は無くて 4 つ）
const ALL_STEPS: Step[] = ['doll', 'what', 'theme', 'style', 'check'];
const PLAZA_STEPS: Step[] = ['theme', 'style', 'check'];
const PLAZA_LABEL = 'ひろばの はいけい';
// 絵柄は、前に選んだものに印を付けておく（端末の保存。読めなければ、いつもの絵柄）。段は、毎回 出す
const STYLE_KEY = 'dressup_studio_style';
const readStyle = (): string => {
  try {
    const saved = window.localStorage.getItem(STYLE_KEY);
    return saved && STYLE_PRESETS.some((st) => st.id === saved) ? saved : DEFAULT_STYLE_ID;
  } catch {
    return DEFAULT_STYLE_ID;
  }
};
const saveStyle = (id: string) => {
  try {
    window.localStorage.setItem(STYLE_KEY, id);
  } catch {
    // 保存できなくても、そのまま使える
  }
};
const STEP_TITLE: Record<Step, string> = inLang({
  doll: 'どのこに つくる？',
  what: 'なにを つくる？',
  theme: 'どんな テーマ？',
  style: 'どんな えに する？',
  check: 'これで つくる？',
});
// テーマの例（タップで入る）
const THEME_IDEAS = inLang([
  { emoji: '🌊', word: 'うみ' },
  { emoji: '👑', word: 'おひめさま' },
  { emoji: '🍰', word: 'おかし' },
  { emoji: '🌸', word: 'さくら' },
  { emoji: '⭐', word: 'ほし' },
  { emoji: '❄️', word: 'ゆき' },
  { emoji: '🐰', word: 'うさぎ' },
  { emoji: '🎃', word: 'ハロウィン' },
  { emoji: '🎄', word: 'クリスマス' },
  { emoji: '🦄', word: 'ユニコーン' },
]);
const STYLE_EMOJI: Record<string, string> = { anime: '✨', manga: '✒️', real: '📷', pastel: '🦄', picturebook: '🎨', pop: '🍭', crayon: '🖍️', felt: '🧵', papercut: '✂️', clay: '🧸', pixel: '👾', origami: '🦢' };
// カテゴリの絵（そのカテゴリの先頭の服のサムネイル）。無ければ、名前の 1 文字め
function Thumb({ src, label }: { src: string | undefined; label: string }) {
  return src ? <img className="studio-thumb" src={src} alt="" draggable={false} /> : <span className="studio-thumb studio-thumb-none" aria-hidden="true">{label.slice(0, 1)}</span>;
}
const NOTICE = inLang({
  waiting: 'じゅんばんを まっているよ…',
  working: 'つくっているよ…（1 ぷんくらい）',
  crowded: 'こみあっているよ。できたら、クローゼットに はいるよ',
});

export function AppStudio({ session, dolls, categoriesByDoll, clothing = NO_CLOTHING, backgrounds = NO_BACKGROUNDS, initialDollId, onClose, onOrdered, plaza = false, demo = false, art }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { user } = state;
  const [dollId, setDollId] = useState(() => (dolls.some((d) => d.id === initialDollId) ? initialDollId : (dolls[0]?.id ?? '')));
  const doll = dolls.find((d) => d.id === dollId) ?? dolls[0];
  // うしろがみは、髪と一緒にできるので、選べない
  const targets = useMemo(
    () => [...(categoriesByDoll[doll?.id ?? ''] ?? NO_CATEGORIES)].filter((c) => !isBackHairCategory(c.label)).sort((a, b) => a.menuOrder - b.menuOrder),
    [categoriesByDoll, doll],
  );
  // セットに入れるものの、最初の選び方: かお以外（多すぎるときは、先頭から上限まで）
  const defaultSet = (list: ManifestCategory[]) => list.filter((c) => !isFaceLabel(c.label)).slice(0, SET_MAX).map((c) => c.id);
  const [target, setTarget] = useState<string>(() => targets[0]?.id ?? SET);
  const [setCats, setSetCats] = useState<string[]>(() => defaultSet(targets));
  const [theme, setTheme] = useState('');
  const [savedStyleId, setStyleId] = useState(readStyle);
  const [colorIds, setColorIds] = useState<string[]>([]); // メインカラー（空 = おまかせ。複数は 3 つまで。にじいろ は 1 つだけ。v0.83.0）
  // ひろばの背景は、だれの・なにを が決まっているので、テーマ から
  const steps = plaza ? PLAZA_STEPS : dolls.length > 1 ? ALL_STEPS : ALL_STEPS.slice(1);
  const [step, setStep] = useState<Step>(steps[0]);
  const stepIndex = Math.max(0, steps.indexOf(step));
  // カテゴリの ID → 先頭の服のサムネイル（公開の服を先に。自分の服しか無いカテゴリは、自分の服）
  const thumbs = useMemo(() => {
    const map: Record<string, string> = {};
    const idOf = new Map(targets.map((c) => [c.label, c.id]));
    const mine = (item: ClothingItemData) => item.id.startsWith('my:');
    for (const item of [...clothing.filter((i) => !mine(i)), ...clothing.filter(mine)]) {
      if (item.dollId && item.dollId !== doll?.id) continue;
      const id = idOf.get(item.type);
      if (id && !map[id] && (item.thumbnailUrl || item.imageUrl)) map[id] = item.thumbnailUrl || item.imageUrl;
    }
    return map;
  }, [clothing, targets, doll]);
  // 背景を作れるか（サーバーが古い版なら、「はいけい」を出さない。つながったら聞く）
  const [canBg, setCanBg] = useState(false);
  const [newStyles, setNewStyles] = useState(false); // 新しい絵柄を知っているサーバーか（聞くまでは、前からの 6 つ）
  const [origami, setOrigami] = useState(false); // 絵柄「おりがみ」（v0.73.0）を知っているサーバーか
  const styles = stylesFor(!newStyles ? PHOTO_LOOK_API - 1 : origami ? ORIGAMI_STYLE_API : ORIGAMI_STYLE_API - 1);
  // 覚えていた絵柄を、このサーバーが知らなければ、いつもの絵柄
  const styleId = styles.some((st) => st.id === savedStyleId) ? savedStyleId : DEFAULT_STYLE_ID;
  const [canColor, setCanColor] = useState(false); // メインカラーを知っているサーバーか（聞くまでは、出さない・送らない）
  const [canRainbow, setCanRainbow] = useState(false); // 「にじいろ」（v0.78.0）を知っているサーバーか
  const colors = canRainbow ? MAIN_COLORS : MAIN_COLORS.filter((c) => c.id !== RAINBOW_COLOR);
  const [canMulti, setCanMulti] = useState(false); // 色を複数（v0.83.0）選べるサーバーか（聞くまでは、1 つだけ）
  // 選んだ色（選んだ順）。色を出せないサーバーなら、空。複数を知らないサーバーなら、さいごに選んだ 1 つ
  const picked = !canColor ? [] : colorIds.flatMap((id) => colors.find((c) => c.id === id) ?? []).slice(canMulti ? 0 : -1);
  const colorLabel = picked.map((c) => c.label).join(t('・'));
  const ready = state.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    session.backend.canMakeBackground().then(
      (ok) => alive && setCanBg(ok),
      () => undefined,
    );
    // 新しい絵柄（v0.64.0）は、写真の画風と同じ版（16）から
    session.backend.canPhotoLook().then(
      (ok) => alive && setNewStyles(ok),
      () => undefined,
    );
    session.backend.canOrigamiStyle().then(
      (ok) => alive && setOrigami(ok),
      () => undefined,
    );
    session.backend.canMainColor().then(
      (ok) => alive && setCanColor(ok),
      () => undefined,
    );
    session.backend.canRainbowColor().then(
      (ok) => alive && setCanRainbow(ok),
      () => undefined,
    );
    session.backend.canMultiColor().then(
      (ok) => alive && setCanMulti(ok),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [ready, session]);
  // 「はいけい」の絵: そのドールで使える先頭の背景（公開の背景を先に）。無ければ、絵文字
  const bgThumb = useMemo(() => {
    const usable = backgrounds.filter((b) => !b.dollId || b.dollId === doll?.id);
    const first = [...usable.filter((b) => !b.isCustom), ...usable.filter((b) => b.isCustom)][0];
    return first ? first.thumbnailUrl || first.imageUrl : undefined;
  }, [backgrounds, doll]);
  const bgArt = bgThumb ? <img className="studio-thumb" src={bgThumb} alt="" draggable={false} /> : <span className="studio-tile-emoji" aria-hidden="true">🖼️</span>;
  const [phase, setPhase] = useState<OrderPhase | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [orderedJob, setOrderedJob] = useState<string | null>(null); // 頼めた仕事（OK で、呼び元へ渡す）
  // お知らせ（ようこそ・もうすぐ切れる・足された）。買うのは、ホームの「チケット」の画面
  const pay = usePay(session, null);
  const [moreLots, setMoreLots] = useState(false);
  // 「こみあっています」に切り替えるために、ときどき描き直す
  const [now, setNow] = useState(() => Date.now());

  // 開いている間は、進み具合をこまめに聞く。開いたときに、つなぐ（まだなら）
  useEffect(() => {
    session.setFast(true);
    void session.connect();
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => {
      session.setFast(false);
      clearInterval(tick);
    };
  }, [session]);

  // ドールを替えたら、カテゴリは先頭に、セットの印は付け直す
  const changeDoll = (id: string) => {
    setDollId(id);
    const next = [...(categoriesByDoll[id] ?? NO_CATEGORIES)].filter((c) => !isBackHairCategory(c.label)).sort((a, b) => a.menuOrder - b.menuOrder);
    setTarget(next[0]?.id ?? SET);
    setSetCats(defaultSet(next));
  };

  // 🎲 ぜんぶ おまかせ: なにを作るか・テーマ・色・絵柄をくじで決めて、さいごの段へ（セットは選ばない）
  const [rolled, setRolled] = useState(false);
  const roll = () => {
    const dice = rollDice({ targets: [...targets.map((c) => c.id), ...(canBg ? [BG] : [])], styles: styles.map((st) => st.id), colors: canColor ? colors.map((c) => c.id) : [] });
    if (!dice) return;
    setTarget(dice.target);
    setTheme(dice.theme);
    setStyleId(dice.styleId);
    setColorIds(dice.colorId ? [dice.colorId] : []);
    setRolled(true);
    setStep('check');
  };

  const isSet = !plaza && target === SET;
  const isBg = plaza || (target === BG && canBg);
  const chosen = targets.filter((c) => setCats.includes(c.id)).map((c) => c.id);
  const current: StudioTarget = plaza ? { kind: 'background', plaza: true } : isBg ? { kind: 'background' } : isSet ? { kind: 'set', categoryIds: chosen } : { kind: 'category', categoryId: target };
  const cost = ticketCost(current);
  const text = theme.trim();
  const problem =
    state.status === 'problem' ? (state.problemCode === 'offline' ? t('{n}（インターネットに つながっているか たしかめて、ひらきなおしてね）', { n: state.problem ?? '' }) : (state.problem ?? t('うまく いかなかったよ'))) : null;
  // 「作る」を押せない理由（押せるなら null）
  const blocked = !user
    ? t('じゅんびしているよ…')
    : !doll || (targets.length === 0 && !isBg)
      ? t('この ドールには、つくれる ものが ないよ')
      : !text
        ? t('テーマを いれてね')
        : isSet && (chosen.length < SET_MIN || chosen.length > SET_MAX)
          ? t('セットに いれる ものを {max}〜{max2} こ えらんでね（いま {n} こ）', { max: SET_MIN, max2: SET_MAX, n: chosen.length })
          : !user.admin && user.tickets < cost
            ? t('チケットが たりないよ（のこり {tickets} まい、いるのは {cost} まい）', { tickets: user.tickets, cost })
            : null;

  // この段から先へ進めない理由（進めるなら null）
  const stepBlocked =
    step === 'what'
      ? targets.length === 0 && !isBg
        ? t('この ドールには、つくれる ものが ないよ')
        : isSet && (chosen.length < SET_MIN || chosen.length > SET_MAX)
          ? t('セットに いれる ものを {max}〜{max2} こ えらんでね（いま {n} こ）', { max: SET_MIN, max2: SET_MAX, n: chosen.length })
          : null
      : step === 'theme' && !text
        ? t('テーマを いれてね')
        : null;
  const goNext = () => setStep((now) => steps[Math.min(steps.length - 1, steps.indexOf(now) + 1)] ?? now);
  const goBack = () => setStep((now) => steps[Math.max(0, steps.indexOf(now) - 1)] ?? now);

  const labelOf = (forDoll: string, id: string) => (id === BG ? t(BACKGROUND_LABEL) : id === POSE_CATEGORY ? t(POSE_LABEL) : t(categoriesByDoll[forDoll]?.find((c) => c.id === id)?.label ?? id));
  const make = async () => {
    if (blocked || phase || !doll) return;
    const style = t(STYLE_PRESETS.find((s) => s.id === styleId)?.label ?? '');
    setLines([`${plaza ? t(PLAZA_LABEL) : isSet ? t('セット（{n} てん）', { n: chosen.length }) : labelOf(doll.id, target)} ・ ${style}`, `${t('「{text}」', { text })}${picked.length ? ` ・ ${colorLabel}` : ''}`]);
    setPhase({ kind: 'ordering' });
    const started = clock();
    const shown = () => new Promise((resolve) => setTimeout(resolve, Math.max(0, ORDER_MIN_MS - (clock() - started))));
    try {
      const { jobId, cost: used } = await session.backend.startJob({ dollId: doll.id, theme: text, styleId, target: current, ...(picked.length ? { color: joinMainColors(picked.map((c) => c.id)) } : {}) });
      // ここからは、閉じても、サーバーが最後まで作る
      session.track(jobId);
      setOrderedJob(jobId);
      await shown();
      const after = session.getState().user;
      setPhase({ kind: 'ticket', cost: used, left: after?.tickets ?? 0, admin: after?.admin ?? false });
    } catch (e) {
      // サーバーが理由つきで断ったときだけ、「チケットは使っていない」と言い切れる。
      // 返事が届かなかったときは、サーバーでは注文できているかもしれない: そう伝えて、仕事とチケットを聞き直す
      const unsure = !(e instanceof BackendError) || e.uncertain;
      if (unsure) void session.refresh();
      await shown();
      setPhase({ kind: unsure ? 'unsure' : 'refused', message: messageOf(e) });
    }
  };

  // 作りかけの仕事（どのドールの分も）。終わった仕事は、ここには出さない（届いた知らせが出る）
  const making = state.jobs.filter((job) => !job.done);
  const dollName = (id: string) => t(dolls.find((d) => d.id === id)?.name ?? 'いまは えらべない ドール');
  const ticketText = user ? (user.admin ? t('管理者（制限なし）・🎫 のこり {tickets} まい', { tickets: user.tickets }) : t('🎫 のこり {tickets} まい', { tickets: user.tickets })) : '';

  return (
    <div className="studio-screen" data-testid="app-studio">
      <div className="studio-panel" inert={phase !== null}>
        <header className="studio-header">
          <h2>{plaza ? `⛲ ${t(PLAZA_LABEL)}` : t('✨ つくる')}</h2>
          {user && (
            <span className="studio-tickets" data-testid="studio-tickets">
              {ticketText}
            </span>
          )}
          <button type="button" onClick={onClose} aria-label={plaza ? t('ひろばへ もどる') : t('ホームへ')} data-testid="studio-close">
            {plaza ? '✕' : '🏠'}
          </button>
        </header>
        {user && user.lots.length > 0 && (
          <div className="shop-lots" data-testid="studio-lots">
            <span data-testid="studio-lot">
              {t('うち {left} まいは {expiresAt}まで', { left: user.lots[0].left, expiresAt: formatJstDate(user.lots[0].expiresAt) })}
            </span>
            {user.lots.length > 1 && (
              <>
                {' '}
                <button type="button" onClick={() => setMoreLots((v) => !v)} aria-expanded={moreLots} data-testid="studio-lots-more">
                  {t('ほか')}
                </button>
                {moreLots && (
                  <ul data-testid="studio-lots-list">
                    {user.lots.slice(1).map((lot) => (
                      <li key={lot.expiresAt}>
                        {t('うち {left} まいは {expiresAt}まで', { left: lot.left, expiresAt: formatJstDate(lot.expiresAt) })}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {pay.notices.map((n) => (
          <p key={n.id} className="shop-banner" data-testid="pay-notice">
            <span>{n.text}</span>
            <button type="button" onClick={() => pay.dismiss(n.id)} data-testid="pay-notice-ok">
              OK
            </button>
          </p>
        ))}

        {problem ? (
          <p className="studio-error" data-testid="studio-problem">
            {problem}
          </p>
        ) : (
          <>
            {demo && (
              <p className="studio-demo" data-testid="studio-demo">
                {t('確認用の画面です。絵は色の四角で、AI は使いません。チケットも、この端末の中だけのにせものです。')}
              </p>
            )}

            <section className="studio-wizard" data-testid="studio-step" data-step={step}>
              <ol className="studio-steps" aria-label={t('すすみぐあい')}>
                {steps.map((id, i) => (
                  <li key={id} data-on={i === stepIndex ? 'true' : undefined} data-done={i < stepIndex ? 'true' : undefined}>
                    <button type="button" onClick={() => i < stepIndex && setStep(id)} disabled={i >= stepIndex} aria-label={STEP_TITLE[id]}>
                      {i + 1}
                    </button>
                  </li>
                ))}
              </ol>
              <h3 className="studio-step-title">{STEP_TITLE[step]}</h3>

              {step === 'doll' && (
                <div className="studio-tiles" data-testid="studio-doll">
                  {dolls.map((d) => (
                    <button type="button" key={d.id} className="studio-tile studio-tile-doll" data-value={d.id} aria-pressed={d.id === doll?.id} aria-label={t(d.name)} onClick={() => { if (d.id !== doll?.id) changeDoll(d.id); goNext(); }}>
                      <img src={d.bodyImageUrl} alt="" draggable={false} />
                      <span>{t(d.name)}</span>
                    </button>
                  ))}
                </div>
              )}

              {step === 'what' && (
                <>
                  {(targets.length > 0 || canBg) && (
                    <button type="button" className="studio-dice" onClick={roll} data-testid="studio-dice">
                      <span aria-hidden="true">🎲</span>{' '}{t('ぜんぶ おまかせ')}
                    </button>
                  )}
                  <div className="studio-tiles" data-testid="studio-target">
                    {targets.map((c) => (
                      <button type="button" key={c.id} className="studio-tile" data-value={c.id} aria-pressed={target === c.id} aria-label={t(c.label)} onClick={() => { setTarget(c.id); goNext(); }}>
                        <Thumb src={thumbs[c.id]} label={t(c.label)} />
                        <span>{t(c.label)}</span>
                      </button>
                    ))}
                    {targets.length >= SET_MIN && (
                      <button type="button" className="studio-tile studio-tile-set" data-value={SET} aria-pressed={isSet} aria-label={t('セット')} onClick={() => setTarget(SET)}>
                        <span className="studio-tile-collage" aria-hidden="true">
                          {targets.filter((c) => thumbs[c.id]).slice(0, 4).map((c) => (
                            <img key={c.id} src={thumbs[c.id]} alt="" draggable={false} />
                          ))}
                        </span>
                        <span>{t('セット')}</span>
                      </button>
                    )}
                    {canBg && (
                      <button type="button" className="studio-tile studio-tile-bg" data-value={BG} aria-pressed={isBg} aria-label={t(BACKGROUND_LABEL)} onClick={() => { setTarget(BG); goNext(); }} data-testid="studio-target-bg">
                        {bgArt}
                        <span>{t(BACKGROUND_LABEL)}</span>
                      </button>
                    )}
                  </div>
                  {isSet && (
                    <div className="studio-set" data-testid="studio-set-categories">
                      <div className="studio-tiles studio-tiles-small">
                        {targets.map((c) => {
                          const on = setCats.includes(c.id);
                          return (
                            <button type="button" key={c.id} className="studio-tile" data-value={c.id} aria-pressed={on} aria-label={t(c.label)} onClick={() => setSetCats((list) => (on ? list.filter((x) => x !== c.id) : [...list, c.id]))}>
                              <Thumb src={thumbs[c.id]} label={t(c.label)} />
                              <span>{t(c.label)}</span>
                              {on && <i className="studio-tile-check" aria-hidden="true">✓</i>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {step === 'theme' && (
                <div className="studio-group">
                  <div className="studio-theme-row">
                    {/* 長いテーマも、せまい画面で全部読めるように 2 行。改行は入れない（1 つの文のまま頼む） */}
                    <textarea className="studio-theme-text" rows={2} value={theme} maxLength={THEME_MAX} onChange={(e) => setTheme(e.target.value.replace(/[\r\n]+/g, ''))} placeholder={t('れい: うみの おひめさま')} aria-label={t('テーマ')} data-testid="studio-theme" />
                    <button type="button" className="studio-theme-dice" onClick={() => setTheme(rollTheme(theme))} aria-label={t('テーマを おまかせ')} title={t('テーマを おまかせ')} data-testid="studio-theme-dice">
                      <span aria-hidden="true">🎲</span>
                    </button>
                  </div>
                  <div className="studio-ideas">
                    {THEME_IDEAS.map((idea) => (
                      <button type="button" key={idea.word} className="studio-idea" aria-pressed={text === idea.word} onClick={() => setTheme(idea.word)} data-testid="studio-theme-idea">
                        <span aria-hidden="true">{idea.emoji}</span>
                        {idea.word}
                      </button>
                    ))}
                  </div>
                  {canColor && (
                    <div className="studio-colors" role="group" aria-label={t('メインカラー')} data-testid="studio-colors">
                      {/* ことばは出さない: 色の丸だけ（v0.78.0）。はじめの 🎲 は、おまかせ（色を決めない） */}
                      <button type="button" className="studio-color studio-color-any" aria-pressed={picked.length === 0} aria-label={t('おまかせ')} title={t('おまかせ')} onClick={() => setColorIds([])} data-testid="studio-color" data-value="">
                        <i aria-hidden="true">🎲</i>
                      </button>
                      {colors.map((c) => (
                        <button type="button" key={c.id} className="studio-color" aria-pressed={picked.includes(c)} aria-label={t(c.label)} title={t(c.label)} onClick={() => setColorIds(toggleMainColor(picked.map((x) => x.id), c.id, canMulti))} data-testid="studio-color" data-value={c.id}>
                          <i style={{ background: c.css }} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {step === 'style' && (
                <div className="studio-tiles" data-testid="studio-style">
                  {styles.map((st) => (
                    <button type="button" key={st.id} className="studio-tile studio-tile-style" data-value={st.id} aria-pressed={styleId === st.id} aria-label={t(st.label)} onClick={() => { setStyleId(st.id); saveStyle(st.id); goNext(); }}>
                      <span className="studio-tile-emoji" data-style={st.id} aria-hidden="true">
                        {STYLE_EMOJI[st.id] ?? '🎨'}
                      </span>
                      <span>{t(st.label)}</span>
                    </button>
                  ))}
                </div>
              )}

              {step === 'check' && (
                <div className="studio-check-list" data-testid="studio-summary">
                  {!plaza && dolls.length > 1 && doll && (
                    <button type="button" className="studio-summary" onClick={() => setStep('doll')} data-testid="studio-summary-doll">
                      <img src={doll.bodyImageUrl} alt="" className="studio-summary-doll" />
                      <span>{t(doll.name)}</span>
                    </button>
                  )}
                  <button type="button" className="studio-summary" onClick={() => !plaza && setStep('what')} disabled={plaza}>
                    <span className="studio-summary-thumbs">
                      {plaza
                        ? <span className="studio-tile-emoji" aria-hidden="true">⛲</span>
                        : isBg
                        ? bgArt
                        : (isSet ? chosen : [target]).map((id) => <Thumb key={id} src={thumbs[id]} label={labelOf(doll?.id ?? '', id)} />)}
                    </span>
                    <span>{plaza ? t(PLAZA_LABEL) : isSet ? t('セット（{map}）', { map: chosen.map((id) => labelOf(doll?.id ?? '', id)).join(t('・')) }) : labelOf(doll?.id ?? '', target)}</span>
                  </button>
                  <button type="button" className="studio-summary" onClick={() => setStep('theme')}>
                    <span className="studio-tile-emoji" aria-hidden="true">💭</span>
                    <span>{t('「{text}」', { text })}</span>
                  </button>
                  {picked.length > 0 && (
                    <button type="button" className="studio-summary" onClick={() => setStep('theme')} data-testid="studio-summary-color">
                      <span className="studio-tile-emoji studio-color-dots" aria-hidden="true">
                        {picked.map((c) => (
                          <i key={c.id} className="studio-color-dot" style={{ background: c.css }} />
                        ))}
                      </span>
                      <span>{t('メインカラー: {colorLabel}', { colorLabel })}</span>
                    </button>
                  )}
                  <button type="button" className="studio-summary" onClick={() => setStep('style')} data-testid="studio-summary-style">
                    <span className="studio-tile-emoji" aria-hidden="true">{STYLE_EMOJI[styleId] ?? '🎨'}</span>
                    <span>{t(STYLE_PRESETS.find((st) => st.id === styleId)?.label ?? '')}</span>
                  </button>
                </div>
              )}

              <div className="studio-row studio-nav">
                {stepIndex > 0 && (
                  <button type="button" onClick={goBack} data-testid="studio-back">
                    {t('← もどる')}
                  </button>
                )}
                {step === 'check' && rolled && (
                  <button type="button" className="studio-dice-again" onClick={roll} data-testid="studio-dice-again">
                    <span aria-hidden="true">🎲</span>{' '}{t('もういちど')}
                  </button>
                )}
                {step === 'check' ? (
                  <button type="button" className="primary studio-make" onClick={() => void make()} disabled={phase !== null || blocked !== null} data-testid="studio-make">
                    {phase?.kind === 'ordering' ? t('じゅんびちゅう…') : t('✨ つくる（チケット {cost} まい）', { cost })}
                  </button>
                ) : (
                  // 「つぎへ」は、どの段にもある（絵を押しても進む。印の付いた ままで よければ、「つぎへ」）
                  <button type="button" className="primary" onClick={goNext} disabled={stepBlocked !== null} data-testid="studio-next">
                    {t('つぎへ →')}
                  </button>
                )}
              </div>
              {(step === 'check' ? blocked : stepBlocked) && (
                <span className="studio-hint" data-testid="studio-hint">
                  {step === 'check' ? blocked : stepBlocked}
                </span>
              )}
            </section>

            {making.length > 0 && (
              <section data-testid="studio-making">
                <h3>{t('つくっている もの')}</h3>
                <div className="studio-cards">
                  {making.map((job) => (
                    <div key={job.id} className="studio-candidate" data-testid="studio-job" data-notice={jobNotice(job, now)}>
                      <div className="studio-candidate-side">
                        <span className="studio-hint">
                          {dollName(job.dollId)}
                          {job.set ? t(' ・ セット「{name}」', { name: t(job.set.name) }) : ''}
                        </span>
                        <p data-testid="studio-job-notice">{NOTICE[jobNotice(job, now)]}</p>
                        <ul className="studio-parts">
                          {job.candidates.map((c) => (
                            <li key={c.index} data-status={c.status}>
                              {t('{label}「{name}」: ', { label: labelOf(job.dollId, c.categoryId), name: t(c.name) })}{c.status === 'kept' ? t('できたよ') : c.status === 'failed' ? (c.notes.map(tm).join(' ') || t('つくれなかったよ（チケットは もどしたよ）')) : c.status === 'working' ? t('つくっているよ') : t('じゅんばんまち')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

          </>
        )}
      </div>

      {phase && <OrderShow phase={phase} lines={lines} art={art} onDone={() => (phase.kind === 'ticket' ? (onOrdered && orderedJob ? onOrdered(orderedJob) : onClose()) : setPhase(null))} />}
    </div>
  );
}
