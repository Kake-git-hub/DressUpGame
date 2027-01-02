/**
 * 着せ替えゲーム メインアプリケーション
 * Kids 2D Dress-Up Game - Main Application
 *
 * 横でも縦でも遊べる（配置は src/components/layout.ts）。
 * ドール・服・背景の画像は、別リポジトリ（DressUpGame-content）から配信されたものを読む。
 */
import { makePhotoSprite } from './plaza/sprite';
import { clearPlaza, readPlazaCode } from './plaza/plazaLink';
import type { PlazaStart } from './plaza';
import { forgetRoom, mergeRooms, postDests, readHosts, readRooms, rememberHosts, roomTitles } from './plaza/rooms';
import { useNotices } from './notify/useNotices';
import { defaultPush, pushOnHere } from './notify/push';
import { Component, Suspense, lazy, useCallback, useState, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { AvatarCanvas, DressUpMenu, ItemAdjustPanel, DragPreviewLayer, EquipFlash } from './components';
import type { AvatarCanvasHandle, DragPreviewHandle, PendingAdjust } from './components';
import { useDressUp } from './hooks/useDressUp';
import type { ItemAdjustment } from './hooks/useDressUp';
import { sheetsAbove } from './engine/layers';
import { adjustBaseId, adjustTargetId, partnerOf } from './engine/pairs';
import { stageUnit, toDollOffsets, toCanvasItem } from './engine/units';
import { computeLayout } from './components/layout';
import { Guide } from './guide/Guide';
import type { GuideStep } from './guide/Guide';
import { resetGuides, shouldShowGuide } from './guide/guideStore';
import type { GuideName } from './guide/guideStore';
import { mergeMyItems, openLibrary } from './cloud/library';
import { isPoseItem } from './cloud/backend';
import type { MyItem } from './cloud/backend';
import { homeDots } from './album/albumView';
import { makingSlots } from './cloud/making';
import type { MakingSlot } from './cloud/making';
import { savePicture } from './services/savePicture';
import { shrinkPicture } from './pose/picture';
import { wearsClothes } from './pose/poses';
import { bootsAtStart, markStudioUsed, readStudioMode, unlockByWord } from './appStudio/unlock';
import { clearPayReturn, readPayReturn } from './appStudio/payReturn';
import type { PayReturn } from './appStudio/payReturn';
import { clearGift, giftUrl, inAppBrowser, pendingGift, readGiftCode, rememberGift } from './share/shareLink';
import { clearCollab, collabUrl, invitedCode, pendingCollab, readCollabCode, rememberCollab } from './collab/collabLink';
import { PayNotice } from './appStudio/PayNotice';
import { clearReturn, hasReturn } from './cloud/googleRedirect';
import type { CloudSession, SessionState } from './cloud/session';
import { startsOnHome } from './home/homeMode';
import { isStandalone as standaloneOf } from './home/installHint';
import type { ContentSource, LoadedContent } from './content/loadContent';
import type { ManifestCategory } from './content/manifest';
import { loadContentSource, resolveContentUrl } from './content/loadContent';
import { readViewerCode, saveViewerCode } from './content/viewer';
import { cleanupLegacyData, deleteLegacyDatabase } from './content/legacyCleanup';
import { resolveStartState } from './content/startState';
import { contentUrlsForDoll, prefetchUrls, waitForServiceWorkerControl } from './content/prefetch';
import {
  clearDollTransform,
  saveCurrentDollId,
  loadCurrentDollId,
  saveCurrentBackgroundId,
  loadCurrentBackgroundId,
} from './services/stateStorage';
import { saveOutfit, loadOutfit, isOutfitFromBeforeHairParts, toSavedOutfit, fromSavedOutfit } from './services/outfitStorage';
import { newMySetId, pendingMySets, readMySets, removeMySet, saveMySet, subscribeMySets } from './cloud/mySets';
import { OUTFIT_ENTRIES_MAX } from './cloud/wire';
import { menuSets, overrideId, overrideName, userMenuSets } from './components/menuSets';
import type { MenuSet } from './components/menuSets';
import { SetSheet } from './components/SetSheet';
import { playDressUpSound } from './services/sound';
import type { ClothingItemData, DollData, BackgroundData, DollTransform, Position } from './types';
import { DEFAULT_DOLL_TRANSFORM } from './types';
import { APP_VERSION } from './version';
import { CloseX } from './components/CloseX';
import { diag, diagReport, reportIssueUrl } from './services/diag';
import { t } from './i18n/t';
import './App.css';


// 画面の大きさと、上下のあけておく高さ（時計や電池の表示の分・ホームの線の分）
interface Viewport {
  width: number;
  height: number;
  top: number;
  bottom: number;
}

// 上下のあきは CSS でしか分からないので、見えない目印を一瞬置いて測る
function readViewport(): Viewport {
  // visualViewportを優先使用（iPad Safari対応）
  const width = window.visualViewport?.width ?? window.innerWidth;
  const height = window.visualViewport?.height ?? window.innerHeight;
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:0;box-sizing:content-box;visibility:hidden;pointer-events:none;height:var(--top-inset,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const top = parseFloat(style.height) || 0;
  const bottom = parseFloat(style.paddingBottom) || 0;
  probe.remove();
  return { width, height, top, bottom };
}

// 旧方式（アプリ内取り込み）のデータを、状態を読む前に片付ける
cleanupLegacyData();

// アプリの中のスタジオ（服を作る画面）と、クローゼット。だれにでも、ホームにボタンを出す（?studio=0 で隠した端末を除く）。
// 画面そのものは、ボタンを押したときに読み込む（ゲームの最初の読み込みを重くしない）
// 支払いのページから戻ってきた（?pay=…）。「つくる」を出す端末では、「つくる」を開いて知らせる。
// 隠した端末（「つくる」は出さない）では、小さな知らせを出すだけ（PayNotice。裏側にはつながない）
const PAY_RETURN = readPayReturn(window.location.search);
const STUDIO_MODE = readStudioMode(window.location.search);
// 「くばる」のリンクを開いた（?gift=…。v0.77.0）: つないで、受け取りの窓を出す。「つくる」を隠した端末では、出さない
const GIFT_CODE = readGiftCode(window.location.search);
// 「コラボ」のリンクを開いた（?collab=…。v0.80.0）: 「くばる」と同じ扱いで、コラボの窓を出す
const COLLAB_CODE = readCollabCode(window.location.search);
// フレンドひろば の リンクを開いた（?plaza=あいことば。v0.92.0）: ホームの上に、その ひろば を開く
const PLAZA_CODE = STUDIO_MODE ? readPlazaCode(window.location.search) : null;
const ShareTake = lazy(() => import('./share').then((m) => ({ default: m.ShareTake })));
const ShareInApp = lazy(() => import('./share').then((m) => ({ default: m.ShareInApp })));
const CollabJoin = lazy(() => import('./collab').then((m) => ({ default: m.CollabJoin })));
// LINE・インスタなどの、アプリの中のブラウザか（ちがえば null）
const IN_APP = inAppBrowser(navigator.userAgent);
// にせの支払いページ（偽物の裏側のときだけ）
const FakePayPage = lazy(() => import('./appStudio/FakePayPage').then((m) => ({ default: m.FakePayPage })));
// 「つくる」を隠した端末は、Google の戻りを受け取らない。main.tsx が取り込んだ証明が、session に残らないように捨てる。
// main.tsx の取り込みは、この module を読み込んだあとに走るので、モジュールの中ではなく、最初の描画のあと（useEffect）に呼ぶ
const dropReturnWithoutStudio = (): void => {
  if (STUDIO_MODE) return;
  const pick = (get: () => Storage): Storage | null => {
    try {
      return get();
    } catch {
      return null;
    }
  };
  clearReturn({ session: pick(() => window.sessionStorage), local: pick(() => window.localStorage) });
};
// つなぎ役（サーバーとのやり取り）を、起動のときに用意するか。遊ぶだけの人には、つなぎ役も Firebase も読み込ませない:
// 用意するのは、前に「つくる」「クローゼット」を開いた端末・前の版で教えた端末・偽物の裏側・Google から戻って来たとき。
// ほかは、「つくる」「クローゼット」を開いたとき（支払いから戻ったときも）に用意する。
// main.tsx が戻りを取り込むのは、この module を読み込んだあとなので、モジュールの中ではなく、最初の描画のときに呼ぶ
const sessionAtStart = (): boolean => {
  if (!STUDIO_MODE) return false;
  if (bootsAtStart(STUDIO_MODE)) return true;
  // じぶんのセットの、まだ送れていない変更があれば、用意して送る
  if (pendingMySets() > 0) return true;
  // 新着の知らせをオンにした端末は、つないで、バッジを合わせる（v0.97.0）
  if (pushOnHere()) return true;
  try {
    return hasReturn(window.sessionStorage);
  } catch {
    return false;
  }
};
const StudioRoot = lazy(() => import('./appStudio'));
const ClosetRoot = lazy(() => import('./closet'));
const TicketsRoot = lazy(() => import('./appStudio/ticketsRoot'));
// アカウントの窓（ホームの「ログイン」／名前のボタン。ログイン・ログアウトは、ここだけ）
const AccountRoot = lazy(() => import('./appStudio/accountRoot'));
// ポーズの画面（カメラのボタンを押したときに読み込む）
const PoseRoot = lazy(() => import('./pose'));
const AlbumRoot = lazy(() => import('./album'));
const PlazaRoot = lazy(() => import('./plaza'));
// 服が届いた演出（届いたときに読み込む）
const RevealRoot = lazy(() => import('./reveal'));
// ホーム画面（あそぶ・つくる・クローゼット・ともだちにおしえる）。だれにでも、開いたときに出る
const START_ON_HOME = startsOnHome(window.location.search);
const HomeScreen = lazy(() => import('./home/HomeScreen'));
type HomeBlock = 'loading' | 'offline' | 'server';
// ログインの結果の知らせ（Google から戻って来たあとだけ。出すときに読み込む）
// なまえを決める札（ログインしているのに、まだ決めていない人にだけ。v0.103.0）
const NickAsk = lazy(() => import('./home/NickAsk'));
const PushAsk = lazy(() => import('./home/PushAsk'));
const InquiryAsk = lazy(() => import('./home/InquiryAsk'));
const LoginNotice = lazy(() => import('./home/LoginNotice'));
// 読み込み直しの前に置かれた知らせの文（キーは、cloud/account.ts の NOTICE_KEY と同じ。account.ts は、ここでは読み込まない）。
// 1 回だけ読んで消す（開発用の設定で 2 回描かれても、消えないように、モジュールで 1 回）
const STARTUP_NOTICE = ((): string | null => {
  if (!STUDIO_MODE) return null;
  try {
    const text = sessionStorage.getItem('dressup_login_notice');
    if (text !== null) sessionStorage.removeItem('dressup_login_notice');
    return text;
  } catch {
    return null;
  }
})();
// 「つくる」を開くときに、保護者（大人）の確認をするか。いまは開発中なので、しない（v0.32.0 の作者の指示）。
// 販売を始めるときに、ここを true にするかを決める（支払いの計画書）
const ASK_ADULT = false;
// 端末の中の「自分の服」（スタジオで作った服の控え）
const library = openLibrary();

// スタジオの画面を読み込めなかった（通信が切れた、など）とき、ゲームごと消えないようにする
class StudioBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="studio-loading" data-testid="studio-load-failed">
        <div className="studio-load-failed">
          <p>{t('がめんを よみこめなかったよ。インターネットに つながっているか たしかめて、もういちど ためしてね')}</p>
          <button onClick={this.props.onClose}>{t('とじる')}</button>
        </div>
      </div>
    );
  }
}

// 版数を続けて押した回数（ホーム画面のアプリで「つくる」を出すための入口）
const UNLOCK_TAPS = 5;
const UNLOCK_WINDOW_MS = 1500;

// 素材の置き場所
const CONTENT_URL = resolveContentUrl(window.location.search, window.location.href);
// 画面が出てから先読みを始めるまでの待ち時間（最初の表示を邪魔しない）
const PREFETCH_DELAY_MS = 3000;
// サービスワーカーの準備を待つ上限（初回は本体のダウンロードが終わるまでかかる）
const SERVICE_WORKER_WAIT_MS = 60_000;

type LoadState = 'loading' | 'ready' | 'error';

// つなぎ役の、いまの状態（つなぎ役がまだ無ければ null）
// きろく（あいことば「log」）に添える、端末と描画の状態
const isStandalone = (): boolean => standaloneOf(window);
function viewportText(): string {
  return `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio} screen ${window.screen.width}x${window.screen.height} html ${document.documentElement.offsetHeight}`;
}
// キャンバスに、絵が実際に描かれているか: 9×9 の点のうち、透明でない点の数（「0/81」なら、何も描かれていない）
function paintedShare(canvas: HTMLCanvasElement): string {
  try {
    const probe = document.createElement('canvas');
    probe.width = 9;
    probe.height = 9;
    const ctx = probe.getContext('2d');
    if (!ctx) return 'no 2d';
    ctx.drawImage(canvas, 0, 0, 9, 9);
    const data = ctx.getImageData(0, 0, 9, 9).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
    return `${painted}/81`;
  } catch (error) {
    return String(error);
  }
}
function readGl(): unknown {
  try {
    const canvas = document.querySelector<HTMLCanvasElement>('#avatar-canvas');
    if (!canvas) return 'no canvas';
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return { canvas: `${canvas.width}x${canvas.height}`, gl: 'none' };
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const rect = canvas.getBoundingClientRect();
    const style = getComputedStyle(canvas);
    return {
      canvas: `${canvas.width}x${canvas.height}`,
      rect: [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(','),
      style: `${style.display}/${style.visibility}/${style.opacity}`,
      painted: paintedShare(canvas),
      webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
      lost: gl.isContextLost(),
      error: gl.getError(),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
      renderer: info ? (gl.getParameter(info.UNMASKED_RENDERER_WEBGL) as string) : '',
    };
  } catch (error) {
    return String(error);
  }
}

const noSubscribe = () => () => undefined;
const noState = () => null;
function useSessionState(session: CloudSession | null): SessionState | null {
  return useSyncExternalStore(session ? session.subscribe : noSubscribe, session ? session.getState : noState);
}

function App() {
  // キャンバスへの参照
  const avatarCanvasRef = useRef<AvatarCanvasHandle>(null);

  // 配信された素材
  const [allDolls, setAllDolls] = useState<DollData[]>([]);
  const [allBackgrounds, setAllBackgrounds] = useState<BackgroundData[]>([]);
  // ゲームで使える背景（ひろば専用の背景は、ひろばの札だけに出す。v0.93.0）
  const gameBackgrounds = useMemo(() => allBackgrounds.filter((bg) => !bg.plazaOnly), [allBackgrounds]);
  const [allClothing, setAllClothing] = useState<ClothingItemData[]>([]);

  // 素材の読み込み状態（装備の復元と保存の開始条件でもある）
  const [loadState, setLoadState] = useState<LoadState>('loading');
  // 「もういちど」を押すたびに増やして、読み込みをやり直す
  const [loadAttempt, setLoadAttempt] = useState(0);

  // 現在のドールID・背景ID（保存から復元）
  const [currentDollId, setCurrentDollId] = useState<string>(() => loadCurrentDollId() ?? '');
  const [currentBackgroundId, setCurrentBackgroundId] = useState<string | null>(() => loadCurrentBackgroundId());

  // 現在のドール（0件ならnull）
  const currentDoll = useMemo(() => {
    if (allDolls.length === 0) return null;
    return allDolls.find(d => d.id === currentDollId) ?? allDolls[0];
  }, [currentDollId, allDolls]);

  // 画面の大きさから、配置（横・縦）を決める。
  // 横: キャンバスは画面いっぱい（メニューとボタンの分は描画側で差し引く）。縦: キャンバスは上の正方形、メニュー類は下
  const [viewport, setViewport] = useState<Viewport>(readViewport);
  const layout = useMemo(
    () => computeLayout(viewport.width, viewport.height, { top: viewport.top, bottom: viewport.bottom }),
    [viewport],
  );
  const canvasSize = layout.canvas;

  // ホーム画面を出している / ゲームの画面
  // 支払いから戻ったときは、「チケット」の画面を開いて始める（戻りの知らせは、閉じるまで）。
  // 「チケット」は、ホームの側の、ひとつの画面（遊ぶ画面には入らない）なので、このときもホームから始める
  const [payReturn, setPayReturn] = useState<PayReturn | null>(STUDIO_MODE && PAY_RETURN && PAY_RETURN.kind !== 'fake' ? PAY_RETURN : null);
  useEffect(() => {
    if (PAY_RETURN && PAY_RETURN.kind !== 'fake') clearPayReturn();
  }, []);
  // 「くばる」のリンクの印（受け取りの窓を閉じるまで）。読んだら、URL から消す（読み込み直しで、また出ないように）
  const [giftCode, setGiftCode] = useState<string | null>(STUDIO_MODE ? (GIFT_CODE ?? pendingGift()) : null);
  useEffect(() => {
    if (GIFT_CODE) clearGift();
  }, []);
  // 受け取りの窓を閉じたら、覚えた印（ログインで読み込み直しても もどるように、ログインを押したとき覚える）を忘れる
  useEffect(() => {
    if (!giftCode) rememberGift(null);
  }, [giftCode]);
  // アプリの中のブラウザでも「このまま ここで もらう」を選んだ
  const [giftHere, setGiftHere] = useState(false);
  // 「コラボ」のリンクの印（コラボの窓を閉じるまで）。扱いは、「くばる」の印と同じ
  const [collabCode, setCollabCode] = useState<string | null>(STUDIO_MODE ? (COLLAB_CODE ?? pendingCollab()) : null);
  useEffect(() => {
    if (COLLAB_CODE) clearCollab();
  }, []);
  useEffect(() => {
    if (!collabCode) rememberCollab(null);
  }, [collabCode]);
  const [collabHere, setCollabHere] = useState(false);
  const [onHome, setOnHome] = useState(START_ON_HOME || payReturn !== null || giftCode !== null || collabCode !== null || PLAZA_CODE !== null);
  // 服を作る画面・クローゼットを開いているか（どちらも、ホームから開き、閉じるとホームにもどる）
  const [studioOpen, setStudioOpen] = useState(false);
  // チケットの画面（残り・買う・利用者コード。ホームから開く）
  const [ticketsOpen, setTicketsOpen] = useState(payReturn !== null);
  const [closetOpen, setClosetOpen] = useState(false);
  // アカウントの窓（ホームのボタンから開く。ログイン・ログアウトは、この中だけ）
  const [accountOpen, setAccountOpen] = useState(false);
  const [inquiryOpen, setInquiryOpen] = useState(false); // といあわせ・ようぼう（v0.112.0）
  const [poseOpen, setPoseOpen] = useState(false);
  const [albumOpen, setAlbumOpen] = useState(false);
  // コラボの参加の途中（v0.107.0）: collabPlay = 「あそびに いって つくる」で遊ぶ画面へ来た（「コラボに もどる」を出す）。collabBack = もどって、アルバムの上に参加の窓を出す
  const [collabPlay, setCollabPlay] = useState(false);
  const [collabBack, setCollabBack] = useState(false);
  if (collabBack && !albumOpen) setCollabBack(false);
  const goCollabPlay = () => {
    setCollabCode(null);
    setAlbumOpen(false);
    setCollabPlay(true);
    setOnHome(false);
  };
  // アルバムを開く。コラボの途中なら、参加の窓まで もどる
  const openAlbumFromPlay = () => {
    setOnHome(true);
    setAlbumOpen(true);
    if (collabPlay) {
      setCollabPlay(false);
      if (invitedCode()) setCollabBack(true);
    }
  };
  const backLabel = collabPlay ? t('コラボに もどる') : undefined;
  // ひろば（v0.89.0）: 画面（ホームの上に重ねる）と、遊ぶ画面の「ひろばに だす」の札
  // v0.92.0: plazaStart = 開く場所（いりぐち・あいことばの ひろば）。plazaRooms = 出す先に選べる ひろば（端末が覚えている分）。plazaTarget = 選んだ出す先（null = じぶんの ひろば。v0.102.0）
  // plazaMine = 自分の作った ひろば の あいことば（undefined = まだ分からない、null = まだ作っていない）。plazaOld = サーバーが古くて、出せない
  const [plazaOpen, setPlazaOpen] = useState(PLAZA_CODE !== null);
  const [plazaStart, setPlazaStart] = useState<PlazaStart>(PLAZA_CODE ? { kind: 'room', code: PLAZA_CODE } : { kind: 'lobby' });
  const [plazaRooms, setPlazaRooms] = useState<string[]>([]);
  const [plazaTarget, setPlazaTarget] = useState<string | null>(null);
  const [plazaMine, setPlazaMine] = useState<string | null | undefined>(undefined);
  const [plazaOld, setPlazaOld] = useState(false);
  const [plazaGone, setPlazaGone] = useState(false);
  useEffect(() => {
    if (PLAZA_CODE) clearPlaza();
  }, []);
  const [plazaSheet, setPlazaSheet] = useState(false);
  const [plazaBusy, setPlazaBusy] = useState(false);
  const [plazaError, setPlazaError] = useState(false);
  // 出す写真（アルバムで選んだ 1 枚。v0.94.0）。plazaScene = その写真は、景色が写っていて切り抜けない
  const [plazaSource, setPlazaSource] = useState<{ dollId: string; picture: Blob } | null>(null);
  const [plazaScene, setPlazaScene] = useState(false);
  const [poseIds, setPoseIds] = useState<ReadonlySet<string>>(new Set()); // 端末の控えの、ポーズの絵の ID（ホームの印の分け方）
  const closeStudio = useCallback(() => {
    setStudioOpen(false);
    setOnHome(true);
  }, []);
  const closeTickets = useCallback(() => {
    setTicketsOpen(false);
    setPayReturn(null);
    setOnHome(true);
  }, []);
  const studioOpenRef = useRef(false);
  const commitPendingAdjustRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    studioOpenRef.current = studioOpen;
    // 閉じたら、その間に変わっていた画面の大きさに合わせ直す（「つくる」で文字を打っている間は、配置を変えないでいた）
    if (!studioOpen) window.dispatchEvent(new Event('resize'));
  }, [studioOpen]);

  // 画面サイズの変化（持ち替えを含む）に合わせる。CSS変数も同時に更新してレイアウト全体を制御
  useEffect(() => {
    const update = () => {
      // スタジオで文字を打っている間は、キーボードで画面が縮んでも、ゲームの配置を変えない
      if (studioOpenRef.current) return;
      // 調整画面を開いたまま画面の大きさが変わる（持ち替えなど）と、調整画面は新しい縮尺で開き直る。
      // その前に、まだ確定していない調整を覚えておく（消さない）
      commitPendingAdjustRef.current();
      const next = readViewport();
      // CSS変数に実際のビューポートサイズを設定
      document.documentElement.style.setProperty('--app-height', `${next.height}px`);
      document.documentElement.style.setProperty('--app-width', `${next.width}px`);
      setViewport((prev) =>
        prev.width === next.width && prev.height === next.height && prev.top === next.top && prev.bottom === next.bottom ? prev : next,
      );
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    // visualViewportのリサイズも監視（iPad Safariのアドレスバー表示/非表示）
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, []);

  // 現在のドールの素材を先読みして、オフラインでも遊べるようにする
  useEffect(() => {
    if (loadState !== 'ready' || !currentDoll) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      // キャッシュに入るよう、サービスワーカーの準備を待ってから始める
      await waitForServiceWorkerControl(SERVICE_WORKER_WAIT_MS);
      if (cancelled) return;
      await prefetchUrls(contentUrlsForDoll(CONTENT_URL, currentDoll, allClothing, gameBackgrounds));
      // 完了の目印（オフライン動作のテストが待ち合わせに使う）
      if (!cancelled) document.documentElement.dataset.prefetch = currentDoll.id;
    }, PREFETCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [loadState, currentDoll, allClothing, gameBackgrounds]);

  // 着せ替え状態管理フック（選べる服の絞り込みはメニュー側で行う）
  const { equipItem, unequipItemById, equippedItems, resetAll, updateItemAdjustment, restoreEquipped } = useDressUp();

  // 保存された装備（ID・調整値のみ）。素材の読み込み完了時に1回だけ復元する
  const savedOutfitRef = useRef<ReturnType<typeof loadOutfit> | null>(null);
  if (savedOutfitRef.current === null) {
    // 更新の前の保存は、位置の調整値が「横画面のキャンバスの px」。横にしたときの縮尺で、ドールの絵の px に直す
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    savedOutfitRef.current = loadOutfit(stageUnit(Math.min(vw, vh)));
  }

  // 公開の素材（自分の服を重ねる前）と、ドールごとのカテゴリ
  const publicContentRef = useRef<LoadedContent | null>(null);
  // 読み込んだ一覧（限定公開の服は、利用者コードが分かったときに、ここから出し直す）と、いま出している相手
  const contentSourceRef = useRef<ContentSource | null>(null);
  const viewerRef = useRef<string | null>(null);
  const [categoriesByDoll, setCategoriesByDoll] = useState<Record<string, ManifestCategory[]>>({});
  // 自分の服が増えた・減ったとき: 公開の素材に重ね直す
  const refreshMyItems = useCallback(async () => {
    const base = publicContentRef.current;
    if (!base) return;
    const mine = await library.all();
    setPoseIds(new Set(mine.filter(isPoseItem).map((item) => item.id)));
    const merged = await mergeMyItems(base, mine);
    setAllClothing(merged.clothing);
    // 自分の背景も、重ね直す（消した・交換で渡した背景を選んでいたら、背景なしで描く。下の currentBackground）
    setAllBackgrounds(merged.backgrounds);
  }, []);

  // Google から戻って来たあとの知らせの文（下の起動の中で、戻りを仕上げたら入る）
  const [loginNotice, setLoginNotice] = useState<string | null>(STARTUP_NOTICE);
  useEffect(dropReturnWithoutStudio, []);
  // つなぎ役（サーバーとのやり取り）。前に「つくる」「クローゼット」を開いた端末では、起動のときに読み込む。
  // はじめての端末では、「つくる」「クローゼット」を開いたときに読み込む（それまでは、Firebase も読み込まない）。
  // Google から戻って来ていたら、つなぎ役を画面に出す（= 裏でつなぎ始める）前に、戻りを受け取って仕上げる。
  // そのあと（戻りが無いときも）、合わせの途中の覚えがあれば、もう一度 adopt する
  // （古い利用者のまま始まった合わせが、入ったあとの利用者の服を、古い利用者コードで控えに入れないように）。
  // 入った場合は、控えを外して読み込み直す（その知らせは、読み込み直しのあとに出る）。
  // 開発用の設定（StrictMode）で 2 回走っても、証明を使うのは 1 回（completeRedirect と finishRedirect の守り）。
  // 1 回めが取り消されても、知らせの文は失わない（2 回めは、同じ受け取りの結果を受ける。取り消しに関わらず、文は入れる）
  const [session, setSession] = useState<CloudSession | null>(null);
  // 「ひろばに だす」の札: 自分の ひろば が もうあるかを聞く（まだなら「あたらしく つくる」と添える）。裏側が古ければ、出せないと知らせる
  useEffect(() => {
    if (!plazaSheet || !session) return;
    let alive = true;
    void (async () => {
      try {
        const can = await session.backend.canRoom();
        if (alive) setPlazaOld(!can);
        if (!can) return;
        const { code } = await session.backend.roomMine();
        if (alive) setPlazaMine(code);
      } catch {
        // 聞けなくても、出すことは ためせる（だめなら、そのときに知らせる）
      }
    })();
    return () => {
      alive = false;
    };
  }, [plazaSheet, session]);
  // 開いたことを覚える（次からは、起動のときに用意する。届いた知らせが、開かなくても出るように）
  useEffect(() => {
    if (STUDIO_MODE && (studioOpen || closetOpen || albumOpen || ticketsOpen || accountOpen || plazaOpen || plazaSheet)) markStudioUsed();
  }, [studioOpen, closetOpen, albumOpen, ticketsOpen, accountOpen, plazaOpen, plazaSheet]);
  // 1 回用意すると決めたら、閉じても、そのまま
  const [sessionAsked, setSessionAsked] = useState(() => sessionAtStart() || (STUDIO_MODE !== null && (giftCode !== null || collabCode !== null) && !IN_APP));
  // ホームを離れたら、アカウントの窓は閉じる（もどったときに、開いたままにしない）
  if (accountOpen && !onHome) setAccountOpen(false);
  if (inquiryOpen && (!onHome || studioOpen || closetOpen || albumOpen || ticketsOpen || accountOpen || plazaOpen)) setInquiryOpen(false);
  if (!sessionAsked && (studioOpen || closetOpen || albumOpen || ticketsOpen || accountOpen || inquiryOpen || plazaOpen || plazaSheet)) setSessionAsked(true);
  useEffect(() => {
    if (!STUDIO_MODE || !sessionAsked) return;
    let cancelled = false;
    void import('./cloud/boot')
      .then(async (boot) => {
        const made = boot.bootSession(STUDIO_MODE, library, refreshMyItems);
        let reloading = false;
        const reload = () => {
          reloading = true;
          window.location.reload();
        };
        if (boot.hasReturn(sessionStorage)) {
          try {
            const text = await boot.completeRedirect({ backend: made.backend, library, session: sessionStorage, local: localStorage, reload });
            if (text) setLoginNotice(text);
          } catch {
            // 中身（メールアドレスなど）が入りうるので、エラーは書き出さない。つなぎ役は、そのまま出す
          }
        }
        // 合わせの途中（アカウントには入ったが、adopt の返事が届かなかった）なら、つなぎ役を出す前に、もう一度 adopt する。
        // 読み込み直しが始まっていれば、やらない（直したあとの起動でやる）
        if (!reloading) {
          try {
            const text = await boot.resumeAdopt(boot.browserSettleDeps(made.backend, library, reload));
            if (text) setLoginNotice(text);
          } catch {
            // 合わせられなくても、つなぎ役は出す（覚えは残るので、次の起動でやり直す）
          }
        }
        if (!cancelled) setSession(made);
      })
      .catch((error: unknown) => console.error('つなぎ役を読み込めませんでした:', error));
    return () => {
      cancelled = true;
    };
  }, [refreshMyItems, sessionAsked]);
  // ログインしているアカウントの名前（右上に薄く出す。メールアドレスは出さない。空 = 名前が分からない）。null = ログインしていない。
  // アカウントの窓を閉じたときにも聞き直す（中でログインしたかもしれない）
  const [loginName, setLoginName] = useState<string | null>(null);
  const [guest, setGuest] = useState(false); // ログインしていないと分かった
  useEffect(() => {
    if (!session || accountOpen) return;
    let alive = true;
    session.backend.account
      .prepare()
      .then((info) => {
        if (!alive) return;
        setLoginName(info.kind === 'user' ? info.name.trim() : null);
        setGuest(info.kind !== 'user');
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [session, accountOpen]);
  // 前に「つくる」「クローゼット」を使った端末では、素材が読めたあと、裏でつなぐ（服を合わせ、作りかけの仕事を見る）。
  // ゲームの起動は待たせない。つながらなくても、何も出さない
  // 新着の知らせをオンにした端末も、つなぐ（バッジを合わせ、宛先を取り直すため。v0.97.0）
  useEffect(() => {
    if (!session || loadState !== 'ready') return;
    void import('./cloud/boot').then((boot) => {
      if (boot.usedBefore() || pushOnHere()) void session.connect();
    });
  }, [session, loadState]);

  const noticeLayer = loginNotice && (
    <Suspense fallback={null}>
      <LoginNotice message={loginNotice} onClose={() => setLoginNotice(null)} />
    </Suspense>
  );

  const cloud = useSessionState(session);
  // なまえ（v0.103.0）: ログインしているのに、まだ決めていない（空）なら、ホームで聞く。前からログインしている人にも、次に開いてつながったときに出る。
  // 端末で結び付けたすぐあとは、つなぎ役の利用者に まだ印が無いので、1 回だけ聞き直す（返事は onUser で届く）
  const nick = cloud?.user?.nick;
  // Apple からは名前を受け取らないので、決めた なまえ で代わりにする
  const accountName = loginName === null ? null : loginName || nick || t('ログイン中');
  // ほかの端末で、このアカウントを消した（v0.110.0）: この端末も片付けて、はじめの状態に戻す
  const accountGone = cloud?.problemCode === 'gone';
  useEffect(() => {
    if (!session || !accountGone) return;
    void import('./cloud/account').then((m) => m.leftElsewhere(m.browserSettleDeps(session.backend, library))).catch(() => undefined);
  }, [session, accountGone]);
  const nickAsked = useRef(false);
  const cloudOn = cloud?.status === 'ready';
  useEffect(() => {
    if (!session || !cloudOn || !accountName || nick !== undefined || nickAsked.current) return;
    nickAsked.current = true;
    void session.backend.signIn().catch(() => undefined);
  }, [session, cloudOn, accountName, nick]);
  const nickLayer = session && nick === '' && (
    <Suspense fallback={null}>
      <NickAsk backend={session.backend} onDone={() => undefined} />
    </Suspense>
  );
  // 新着の知らせ（v0.97.0）: まだ見ていない もの を聞き、アイコンのバッジを合わせる。
  // noticeNudge = 見た の操作（ひろば・アルバムを閉じた・届いた演出を閉じた・ひろばを読めた・おてがみ を読んだ・コラボの「あいてが選んだ」を見た）のあとに 1 足して、聞き直してもらう
  const [noticeNudge, setNoticeNudge] = useState(0);
  const nudgeNotices = useCallback(() => setNoticeNudge((n) => n + 1), []);
  const notices = useNotices(session, noticeNudge);
  // ホームの「クローゼット」の ●: 新しい服がある・作っている途中
  const dots = cloud ? homeDots(cloud.newItemIds, cloud.jobs, poseIds) : { closet: false, album: false };
  const closetDot = dots.closet;
  // アルバムの ● には、コラボ（あいてが選んだ）も入れる。ひろばの ● は、おてがみ か ハート か、ひろば の中のこと（コメント v0.101.0・ドールや背景が変わった v0.103.0）
  const albumDot = dots.album || notices?.collab === true;
  const plazaDot = notices?.mail === true || notices?.hearts === true || (notices?.chats.length ?? 0) > 0;
  // 別の端末で入った フレンドひろば を、端末の一覧に足す
  const noticeRooms = notices?.rooms.join(',') ?? '';
  useEffect(() => {
    if (noticeRooms) setPlazaRooms(mergeRooms(localStorage, noticeRooms.split(',')));
  }, [noticeRooms]);
  // ひろば を作った子の なまえ を覚える（一覧を、あいことばでなく「○○の ひろば」で出す。v0.103.1）
  const noticeHosts = notices?.hosts ? JSON.stringify(notices.hosts) : '';
  useEffect(() => {
    if (noticeHosts) rememberHosts(localStorage, JSON.parse(noticeHosts) as Record<string, string>);
  }, [noticeHosts]);
  // 知らせは、オンが基本（v0.104.0）: つながったら 1 回、宛先を入れる・取り直す。端末の許可を まだ聞いていなければ、ホームに札を出す
  const pushRefreshed = useRef(false);
  const [pushAsk, setPushAsk] = useState(false);
  const cloudReady = cloud?.status === 'ready';
  useEffect(() => {
    if (!session || !cloudReady || pushRefreshed.current) return;
    pushRefreshed.current = true;
    void defaultPush(session.backend).then((next) => setPushAsk(next === 'ask'));
  }, [session, cloudReady]);
  // なまえの札が出ている間は、待つ
  const pushLayer = session && pushAsk && nick !== '' && (
    <Suspense fallback={null}>
      <PushAsk backend={session.backend} onDone={() => setPushAsk(false)} />
    </Suspense>
  );

  // 配信された素材の一覧を読み込む
  useEffect(() => {
    let cancelled = false;
    // 端末の中の自分の服は、素材の取得と並べて読み始める（読めない・返事が無いときは、空として進む）
    const mine = library.all().catch(() => []);
    loadContentSource(CONTENT_URL)
      .then(async (source) => {
        // 限定公開の服は、この端末の利用者コード（前につないだときの覚え）の人に出す
        const viewer = viewerRef.current ?? readViewerCode();
        const publicContent = source.forViewer(viewer);
        // 自分の服を、公開の素材に重ねる（重ねられなければ、公開の素材だけで進む）
        const content = await mine.then((items) => mergeMyItems(publicContent, items)).catch(() => publicContent);
        void mine.then((items) => !cancelled && setPoseIds(new Set(items.filter(isPoseItem).map((item) => item.id))));
        if (cancelled) return;
        contentSourceRef.current = source;
        viewerRef.current = viewer;
        publicContentRef.current = publicContent;
        setCategoriesByDoll(publicContent.categories ?? {});
        setAllDolls(content.dolls);
        setAllBackgrounds(content.backgrounds);
        setAllClothing(content.clothing);
        // 保存されていたドール・背景・服装を、いまの素材と突き合わせて決める
        const start = resolveStartState(
          content,
          loadCurrentDollId(),
          loadCurrentBackgroundId(),
          savedOutfitRef.current ?? [],
          isOutfitFromBeforeHairParts(),
        );
        setCurrentDollId(start.dollId);
        saveCurrentDollId(start.dollId);
        setCurrentBackgroundId(start.backgroundId);
        saveCurrentBackgroundId(start.backgroundId);
        if (start.outfit.length > 0) restoreEquipped(start.outfit);
        setLoadState('ready');
        // 新しい素材が読めたので、旧方式の画像データベースを片付ける
        deleteLegacyDatabase();
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('素材の読み込みエラー:', error);
        setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt, restoreEquipped]);

  // つないで、利用者コードが分かった（変わった）とき: 覚えておき、限定公開の服・背景があれば、その人の分を出し直す
  const viewerCode = cloud?.user?.userCode ?? null;
  useEffect(() => {
    if (!viewerCode || loadState !== 'ready' || viewerCode === viewerRef.current) return;
    viewerRef.current = viewerCode;
    saveViewerCode(viewerCode);
    const source = contentSourceRef.current;
    if (!source?.limited) return;
    const next = source.forViewer(viewerCode);
    publicContentRef.current = next;
    setCategoriesByDoll(next.categories ?? {});
    setAllDolls(next.dolls);
    void refreshMyItems();
  }, [viewerCode, loadState, refreshMyItems]);

  const handleRetryLoad = useCallback(() => {
    setLoadState('loading');
    setLoadAttempt((n) => n + 1);
  }, []);

  // ホームのボタンを押せるか（v0.94.0）: 素材を読めていない・インターネットにつながっていない・サーバーにつながらない間は、押せなくする
  // （読めていないまま クローゼットを開くと、ドールが分からず、どの服も「いまは つかえない ドール」になっていた）
  const [netOnline, setNetOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setNetOnline(true);
    const off = () => setNetOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  // サーバーにつながらない（返事が無い・失敗した）。サーバーが古い・断られた ときは、開いた画面の中で わけを知らせるので、止めない
  const serverDown = cloud?.status === 'problem' && (cloud.problemCode === 'offline' || cloud.problemCode === 'unknown');
  const homeBlock: HomeBlock | null = loadState === 'loading' ? 'loading' : loadState === 'error' || !netOnline ? 'offline' : serverDown ? 'server' : null;
  const retryHome = () => {
    if (loadState === 'error') handleRetryLoad();
    if (session && session.getState().status === 'problem') void session.connect();
  };

  // 現在のドールの服だけ
  const filteredClothing = useMemo(() => {
    return allClothing.filter(item => !item.dollId || item.dollId === currentDoll?.id);
  }, [allClothing, currentDoll]);

  // 現在のドールの背景（共通の背景を含む）
  const filteredBackgrounds = useMemo(() => {
    return gameBackgrounds.filter(bg => !bg.dollId || bg.dollId === currentDoll?.id);
  }, [gameBackgrounds, currentDoll]);

  // 作っている途中の服・背景（v0.58.0）: メニューの、できたら入る所（そのカテゴリの先頭・背景の先頭）に、進み具合の円を出す
  const cloudJobs = cloud?.jobs;
  const menuMaking = useMemo(() => {
    const dollId = currentDoll?.id;
    const slots = dollId && cloudJobs ? makingSlots(cloudJobs).filter((slot) => slot.dollId === dollId && slot.kind !== 'photo') : [];
    const clothes: Record<string, MakingSlot[]> = {};
    const backgrounds: MakingSlot[] = [];
    for (const slot of slots) {
      if (slot.kind === 'background') {
        backgrounds.push(slot);
        continue;
      }
      // メニューのカテゴリは、カテゴリの名前でまとまっている
      const label = categoriesByDoll[slot.dollId]?.find((c) => c.id === slot.categoryId)?.label;
      if (label) (clothes[label] ??= []).push(slot);
    }
    return { clothes, backgrounds };
  }, [cloudJobs, currentDoll?.id, categoriesByDoll]);

  // 装備変更時に保存。
  // 復元直後の状態は保存しない: 欠けた（または空の）服装が保存済みデータを
  // 上書きしてしまうのを防ぐ。復元後に装備が変わったとき（＝ユーザーの操作）だけ保存する。
  const outfitBaselineRef = useRef<typeof equippedItems | null>(null);
  useEffect(() => {
    if (loadState !== 'ready') return;
    if (outfitBaselineRef.current === null) {
      outfitBaselineRef.current = equippedItems;
      return;
    }
    if (outfitBaselineRef.current === equippedItems) return;
    saveOutfit(equippedItems);
  }, [equippedItems, loadState]);

  // パフォーマンス最適化：描画安定後にレンダリングループを停止
  // 操作がなければTickerを停止してCPU/GPU負荷を削減
  useEffect(() => {
    avatarCanvasRef.current?.resumeRendering();
    const timer = setTimeout(() => {
      avatarCanvasRef.current?.pauseRendering();
    }, 1000);
    return () => clearTimeout(timer);
  }, [equippedItems]);

  // 服の位置の調整値は、状態では「ドールの絵の px」。描画と調整画面には「キャンバスの px」に直して渡す
  // （画面の大きさや向きが変わっても、ドールに対して同じ位置になる）
  const unit = stageUnit(canvasSize.height);
  const canvasItems = useMemo(() => equippedItems.map((item) => toCanvasItem(item, unit)), [equippedItems, unit]);

  // アイテム調整モード（adjustingItemId === null の場合はドール調整モード）
  const [isAdjustingItem, setIsAdjustingItem] = useState(false);
  // 操作ガイドを終えた・覚えを消したときに、出すガイドを決め直す
  const [guideTick, setGuideTick] = useState(0);
  const [adjustingItemId, setAdjustingItemId] = useState<string | null>(null);

  // 調整中のアイテム - nullの場合はドール調整
  const adjustingItem = useMemo(() => {
    if (adjustingItemId === null) return null;
    return canvasItems.find(item => item.id === adjustingItemId) ?? null;
  }, [adjustingItemId, canvasItems]);
  // 調整する服を選ぶ。対のうしろがみは、前髪を選ぶ（うしろがみは前髪と一緒に動き、重なりの一覧にも出さない）
  const selectAdjusting = useCallback((id: string) => setAdjustingItemId(adjustTargetId(equippedItems, id)), [equippedItems]);

  // 調整中の服より手前のもの（服・ドール）。調整画面が代わりに重ねて描くので、キャンバスには描かない。
  // 髪は、前髪とうしろがみが一緒に動くので、下にあるほう（うしろがみ）から上を、調整画面が描く
  const hiddenSheets = useMemo(() => {
    if (!isAdjustingItem || adjustingItemId === null) return undefined;
    const baseId = adjustBaseId(equippedItems, adjustingItemId);
    const above = sheetsAbove(equippedItems, baseId);
    return { items: [baseId, ...above.flatMap((s) => (s.kind === 'item' ? [s.item.id] : []))], doll: above.some((s) => s.kind === 'doll') };
  }, [isAdjustingItem, adjustingItemId, equippedItems]);

  // 調整ボタンクリックで調整モード開始
  const handleAdjustButtonClick = useCallback(() => {
    if (isAdjustingItem) return;

    // 何も着ていないときは、直すものが無い（ドールの位置・大きさの調整は、やめた。v0.88.0）
    if (equippedItems.length === 0) return;

    // 最後に着せたアイテム（最大equipOrder）を調整する
    const lastItem = equippedItems.reduce((latest, item) =>
      item.equipOrder > latest.equipOrder ? item : latest
    );
    selectAdjusting(lastItem.id);
    setIsAdjustingItem(true);
  }, [isAdjustingItem, equippedItems, selectAdjusting]);

  // アイテム調整値を更新
  const handleItemAdjust = useCallback((adjustment: ItemAdjustment) => {
    if (adjustingItemId) {
      updateItemAdjustment(adjustingItemId, toDollOffsets(adjustment, unit));
    }
  }, [adjustingItemId, updateItemAdjustment, unit]);

  // 調整画面の、まだ確定していない調整（調整画面が、変わるたびに知らせてくる）。値は、そのときの縮尺（unit）での px
  const pendingAdjustRef = useRef<{ id: string | null; unit: number; pending: PendingAdjust } | null>(null);
  const handlePendingAdjust = useCallback(
    (pending: PendingAdjust | null) => {
      pendingAdjustRef.current = pending ? { id: adjustingItemId, unit, pending } : null;
    },
    [adjustingItemId, unit],
  );
  // 覚えておいた調整を確定する（画面の大きさが変わる直前に呼ぶ）
  useEffect(() => {
    commitPendingAdjustRef.current = () => {
      const held = pendingAdjustRef.current;
      if (!held) return;
      if (held.pending.doll) setDollTransform(held.pending.doll);
      else if (held.pending.item && held.id) updateItemAdjustment(held.id, toDollOffsets(held.pending.item, held.unit));
    };
  });

  // 調整モード終了
  const handleAdjustClose = useCallback(() => {
    setIsAdjustingItem(false);
    setAdjustingItemId(null);
  }, []);

  // 調整画面の枠の × で、その服を脱がせる（髪は、前髪とうしろがみを一緒に）。調整は続け、いちばん手前の服に切り替える（服が無くなったら終える）
  const handleAdjustRemove = useCallback(
    (itemId: string) => {
      const partnerId = partnerOf(equippedItems, itemId)?.id;
      const rest = equippedItems.filter((item) => item.id !== itemId && item.id !== partnerId);
      unequipItemById(itemId);
      if (rest.length > 0) {
        setAdjustingItemId(adjustTargetId(rest, rest[rest.length - 1].id)); // equippedItems は重ね順（最後がいちばん手前）
      } else {
        setIsAdjustingItem(false);
        setAdjustingItemId(null);
      }
    },
    [equippedItems, unequipItemById],
  );

  // スクリーンショットを撮影して保存（Web Share API対応）
  const handleScreenshot = useCallback(async () => {
    if (!avatarCanvasRef.current) return;

    try {
      const dataUrl = await avatarCanvasRef.current.takeScreenshot();
      if (!dataUrl) return;

      // Data URL を Blob に変換
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      await savePicture(blob, `dressup-${Date.now()}.png`);
    } catch (error) {
      console.error('スクリーンショット保存エラー:', error);
    }
  }, []);

  // ホームへもどる・調整を始めるときは、ポーズの画面を閉じる
  useEffect(() => {
    if (onHome || isAdjustingItem) {
      setPoseOpen(false);
    }
  }, [onHome, isAdjustingItem]);

  // ドラッグ中プレビュー（再レンダリングなしで動かす）
  const dragPreviewRef = useRef<DragPreviewHandle>(null);
  const avatarSectionRef = useRef<HTMLElement>(null);

  // 着せた服を一瞬光らせる（同じ服を続けて着せても、もう一度光るように回数も持つ）
  const [flash, setFlash] = useState<{ ids: string[]; count: number } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 900);
    return () => clearTimeout(timer);
  }, [flash]);
  const flashItems = flash ? canvasItems.filter((item) => flash.ids.includes(item.id)) : [];

  // 服をドロップした時の処理（全アイテム通常装着）
  const handleItemDrop = useCallback(
    (item: ClothingItemData) => {
      // 髪なら、対のうしろがみも一緒に着せる
      equipItem(item, item.backItemId ? allClothing.find((c) => c.id === item.backItemId) : undefined);
      dragPreviewRef.current?.hide();
      setFlash((prev) => ({ ids: [item.id], count: (prev?.count ?? 0) + 1 }));
      playDressUpSound();
    },
    [equipItem, resetAll, allClothing]
  );

  // セットをドロップした時の処理: それまでの服を脱がせ、パーツを全部、重なりの小さい順に 1 点ずつ着せる。
  // 光るのは着せた全部、音は 1 回
  const handleSetDrop = useCallback(
    (parts: ClothingItemData[], set?: MenuSet) => {
      if (parts.length === 0) return;
      // じぶんのセット: それまでの服を脱がせて、覚えた位置・色・重なりで、丸ごと着せる（もう無い服は、とばす）
      if (set?.outfit) {
        const worn = fromSavedOutfit(set.outfit, allClothing);
        diag.note('set', `mine parts=${worn.length}`);
        restoreEquipped(worn);
        dragPreviewRef.current?.hide();
        setFlash((prev) => ({ ids: worn.map((item) => item.id), count: (prev?.count ?? 0) + 1 }));
        playDressUpSound();
        return;
      }
      // セットは、それまで着ていた服を全部脱がせてから着せる（前の服と重ねない）
      diag.note('set', `parts=${parts.length}`, parts.map((item) => item.type).join(','));
      resetAll();
      for (const item of parts) equipItem(item, item.backItemId ? allClothing.find((c) => c.id === item.backItemId) : undefined);
      dragPreviewRef.current?.hide();
      setFlash((prev) => ({ ids: parts.map((item) => item.id), count: (prev?.count ?? 0) + 1 }));
      playDressUpSound();
    },
    [equipItem, resetAll, allClothing, restoreEquipped]
  );

  // じぶんのセット（v0.71.0）: 端末の控え（すぐ出す）。変えたら、アカウントへ送る（つなぎ役が無ければ、用意する）
  const mySets = useSyncExternalStore(subscribeMySets, readMySets);
  const dollSets = useMemo(() => mySets.filter((set) => set.dollId === currentDoll?.id), [mySets, currentDoll]);
  const userSets = useMemo(() => userMenuSets(mySets, filteredClothing, currentDoll?.id ?? ''), [mySets, filteredClothing, currentDoll]);
  // もとからあるセット（つくった・もらった・公開のセット）と、その代わりに覚えたじぶんのセット（上書き。v0.72.4）
  const readySets = useMemo(() => {
    const mine = new Set(dollSets.map((set) => set.id));
    return menuSets(filteredClothing).map((set) => ({ id: set.id, name: set.name, overwritten: mine.has(overrideId(set.id)) }));
  }, [filteredClothing, dollSets]);
  const plainSets = useMemo(() => {
    const overrides = new Set(readySets.map((set) => overrideId(set.id)));
    return dollSets.filter((set) => !overrides.has(set.id));
  }, [dollSets, readySets]);
  const [setSheetOpen, setSetSheetOpen] = useState(false);
  const [setSheetError, setSetSheetError] = useState<string | null>(null);
  const openSetSheet = useCallback(() => {
    setSetSheetError(null);
    setSetSheetOpen(true);
  }, []);
  // 送れていない変更があれば、つなぎ役ができたとき・変えたときに送る
  useEffect(() => {
    if (session && pendingMySets() > 0) void session.syncSets();
  }, [session, mySets]);
  // いま着ている服を、セットとして覚える（id があれば上書き。名前は、上書きなら元のまま）
  const keepSet = useCallback(
    (id: string | null, name: string) => {
      if (!currentDoll) return;
      try {
        saveMySet({ id: id ?? newMySetId(), dollId: currentDoll.id, name, entries: toSavedOutfit(equippedItems).slice(0, OUTFIT_ENTRIES_MAX) });
        setSetSheetOpen(false);
        // アカウントへ送るために、つなぎ役を用意する（まだ無ければ）
        setSessionAsked(true);
      } catch (error) {
        setSetSheetError((error as Error).message);
      }
    },
    [currentDoll, equippedItems],
  );
  const dropSet = useCallback((id: string) => {
    removeMySet(id);
    setSessionAsked(true);
  }, []);

  // メニューで、着ている服のタイルをタップしたとき: 脱がせる（髪は、対のうしろがみも一緒に。セットは、パーツを全部）
  const handleMenuRemove = useCallback(
    (items: ClothingItemData[]) => {
      for (const item of items) unequipItemById(item.id);
    },
    [unequipItemById],
  );

  // アイテムドラッグ中のコールバック（全アイテム対象）
  const isPortrait = layout.orientation === 'portrait';
  const handleDragMove = useCallback((item: { thumbnailUrl?: string; imageUrl: string }, position: Position) => {
    const preview = dragPreviewRef.current;
    if (!preview || !avatarSectionRef.current) return;
    const inside = (rect: DOMRect) => position.x >= rect.left && position.x <= rect.right && position.y >= rect.top && position.y <= rect.bottom;
    // 横: ドラッグ位置が avatar-section 内のときだけ表示（メニューの中では、服そのものが動いて見える）。
    // 縦: 服の行を出たら表示（服そのものは行の外では見えないので、カテゴリの行の上を通るあいだも絵を出す）
    const row = isPortrait ? document.querySelector('.portrait-items') : null;
    const show = row ? !inside(row.getBoundingClientRect()) : inside(avatarSectionRef.current.getBoundingClientRect());
    if (show) preview.move(item.thumbnailUrl || item.imageUrl, position.x, position.y);
    else preview.hide();
  }, [isPortrait]);

  const handleDragEnd = useCallback(() => {
    dragPreviewRef.current?.hide();
  }, []);

  // 持ち替えたとき、ドラッグの途中だった絵が残らないようにする
  useEffect(() => {
    dragPreviewRef.current?.hide();
  }, [isPortrait]);

  // リセット
  const handleReset = useCallback(() => {
    resetAll();
    // 背景もクリア
    setCurrentBackgroundId(null);
    saveCurrentBackgroundId(null);
  }, [resetAll]);

  // ドール切り替え（保存も行う）
  const handleDollChange = useCallback(
    (dollId: string) => {
      setCurrentDollId(dollId);
      saveCurrentDollId(dollId);
      resetAll();
      // 前のドール専用の背景は外す（共通の背景はそのまま）
      const bg = gameBackgrounds.find((b) => b.id === currentBackgroundId);
      if (bg?.dollId && bg.dollId !== dollId) {
        setCurrentBackgroundId(null);
        saveCurrentBackgroundId(null);
      }
    },
    [resetAll, gameBackgrounds, currentBackgroundId]
  );

  // ドールの位置・大きさは、いつも はじめの値（背景の中央）。前に動かしていた端末の覚えは、消す（v0.88.1）
  const [dollTransform, setDollTransform] = useState<DollTransform>(() => {
    clearDollTransform();
    return DEFAULT_DOLL_TRANSFORM;
  });

  // 現在の背景
  const currentBackground = useMemo(() =>
    currentBackgroundId ? gameBackgrounds.find(bg => bg.id === currentBackgroundId) : null,
    [currentBackgroundId, gameBackgrounds]
  );

  // 背景切り替え（保存も行う）
  const handleBackgroundChange = useCallback((bgId: string | null) => {
    setCurrentBackgroundId(bgId);
    saveCurrentBackgroundId(bgId);
  }, []);

  // 版数（右上に小さく。読み込み中・失敗の画面にも出して、どの版で止まっているかが分かるようにする）
  // 版数を 5 回続けて押すと、あいことばを聞く（studio / fake / off）。合っていれば、読み込み直して、ホームの「つくる」「クローゼット」を出す・消す。
  // ホーム画面のアプリは Safari と保存が別なので、URL（?studio=…）では出せないため
  const badgeTaps = useRef<number[]>([]);
  const handleBadgeTap = () => {
    const now = Date.now();
    badgeTaps.current = [...badgeTaps.current.filter((t) => now - t < UNLOCK_WINDOW_MS), now];
    if (badgeTaps.current.length < UNLOCK_TAPS) return;
    badgeTaps.current = [];
    const word = window.prompt(t('あいことばを入れてください'));
    // 「log」: 端末の上で起きたことの覚え書きを出す（作者の端末でしか起きない不具合を調べるため）
    if ((word ?? '').trim().toLowerCase() === 'log') {
      setDiagText(diagReport(diag, { version: APP_VERSION, userAgent: navigator.userAgent, standalone: isStandalone(), viewport: viewportText(), gl: readGl() }));
      return;
    }
    if (unlockByWord(word)) window.location.reload();
  };
  const [diagText, setDiagText] = useState<string | null>(null);
  const [diagNote, setDiagNote] = useState('');
  const versionBadge = (
    <>
      <div className={`version-badge${onHome ? ' on-home' : ''}`} onClick={handleBadgeTap}>
        {accountName && (
          <span className="account-badge" data-testid="account-badge">
            👤 {accountName}
          </span>
        )}
        v{APP_VERSION}
      </div>
      {diagText !== null && (
        <div className="diag-panel" data-testid="diag-panel">
          {/* ほうこく: GitHub の「新しい Issue」が、きろく入りで開く。そこで「Submit new issue」を押すと、リポジトリに残る */}
          <div className="diag-report">
            <input type="text" value={diagNote} onChange={(e) => setDiagNote(e.target.value)} placeholder={t('なにが おきましたか？')} maxLength={200} />
            <a href={reportIssueUrl(diagText, diagNote, APP_VERSION)} target="_blank" rel="noopener noreferrer">
              {t('GitHub に ほうこくする')}
            </a>
          </div>
          <p className="diag-hint">{t('ひらいた GitHub の画面で「Submit new issue」（みどりのボタン）を おすと、ほうこくが のこります。')}</p>
          <div className="diag-buttons">
            <button type="button" onClick={() => void navigator.clipboard?.writeText(diagText).catch(() => undefined)}>
              {t('コピー')}
            </button>
            <button type="button" onClick={() => setDiagText(null)}>
              {t('とじる')}
            </button>
          </div>
          <pre>{diagText}</pre>
        </div>
      )}
    </>
  );

  // 服が届いた演出: 届いた仕事（結果を、まだ見ていない）が、どの画面の上にも出る。1 つずつ、古い順に。
  // 画面に指が触れている間（服をドラッグしている・調整している）は出さず、離れた直後に出す
  const [revealId, setRevealId] = useState<string | null>(null);
  const touches = useRef(new Set<number>()); // いま画面に触れている指（ポインターの ID）
  useEffect(() => {
    if (!session) return;
    const check = () => {
      const arrivals = session.getState().arrivals;
      // 出している演出は、その仕事を見るまで、そのまま。出していなければ、指が離れているときに、次の 1 つを出す
      setRevealId((current) => (current && arrivals.some((job) => job.id === current) ? current : touches.current.size === 0 ? (arrivals[0]?.id ?? null) : null));
    };
    const down = (e: PointerEvent) => {
      touches.current.add(e.pointerId);
    };
    const up = (e: PointerEvent) => {
      touches.current.delete(e.pointerId);
      // 離した操作（服を着せる、など）が済んでから
      setTimeout(check, 0);
    };
    // 「離した」の知らせが来ないことがある（右クリックのメニュー、ほかのアプリへの切り替え）。
    // 触れたままの扱いが残ると、演出がずっと出なくなるので、画面を離れたら、触れていないことにする
    const reset = () => {
      touches.current.clear();
      setTimeout(check, 0);
    };
    const unsubscribe = session.subscribe(check);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    check();
    return () => {
      unsubscribe();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [session]);
  const revealJob = revealId ? (cloud?.arrivals.find((job) => job.id === revealId) ?? null) : null;
  // 届いた服（そのドールの、メニューに入っている服）。重なりの小さい順（着せる順）
  const arrivedParts = useCallback(
    (dollId: string, itemIds: string[]) =>
      itemIds
        .flatMap((id) => allClothing.find((item) => item.id === id && item.dollId === dollId) ?? [])
        .sort((a, b) => (a.layerOrder ?? a.baseZIndex ?? 0) - (b.layerOrder ?? b.baseZIndex ?? 0)),
    [allClothing],
  );
  // 届いた背景（そのドールの、自分の背景。1 枚）
  const arrivedBackground = (dollId: string, itemIds: string[]) => (itemIds.length === 1 ? gameBackgrounds.find((bg) => bg.id === itemIds[0] && bg.dollId === dollId) : undefined);
  const closeReveal = () => {
    // 見た の印がサーバーに付いてから、知らせを聞き直す
    if (revealJob && session) void session.ack(revealJob.id).then(nudgeNotices);
  };
  const revealLayer = revealJob && session && (
    <Suspense fallback={null}>
      <RevealRoot
        key={revealJob.id}
        job={revealJob}
        library={library}
        dolls={allDolls}
        categoriesByDoll={categoriesByDoll}
        // 素材の読み込みが終わっていて、そのドールがゲームに出ていて、服がメニューに入っているときだけ
        canTryOn={(dollId, itemIds) => loadState === 'ready' && allDolls.some((doll) => doll.id === dollId) && (arrivedParts(dollId, itemIds).length === itemIds.length || arrivedBackground(dollId, itemIds) !== undefined)}
        onTryOn={(dollId, itemIds) => {
          const parts = arrivedParts(dollId, itemIds);
          const background = arrivedBackground(dollId, itemIds);
          closeReveal();
          if (background) {
            // 届いた背景を使う: ドールを替える → 背景を選ぶ → ゲームの画面へ
            if (currentDoll?.id !== dollId) handleDollChange(dollId);
            handleBackgroundChange(background.id);
            setStudioOpen(false);
            setTicketsOpen(false);
            setClosetOpen(false);
            setOnHome(false);
            return;
          }
          if (parts.length === 0) return;
          // ドールを替える（着ていた服は脱げる）→ 届いた服を着せる（セットは、全部）→ ゲームの画面へ
          if (currentDoll?.id !== dollId) handleDollChange(dollId);
          if (parts.length > 1) handleSetDrop(parts);
          else handleItemDrop(parts[0]);
          setStudioOpen(false);
          setTicketsOpen(false);
          setClosetOpen(false);
          setOnHome(false);
        }}
        onOpenCloset={() => {
          closeReveal();
          setStudioOpen(false);
          setTicketsOpen(false);
          setOnHome(true);
          setClosetOpen(true);
        }}
        onOpenAlbum={() => {
          closeReveal();
          setStudioOpen(false);
          setTicketsOpen(false);
          setClosetOpen(false);
          setPoseOpen(false);
          openAlbumFromPlay();
        }}
        albumLabel={backLabel}
        onClose={closeReveal}
      />
    </Suspense>
  );

  // ポーズの画面（遊ぶ画面のカメラのボタンから開く。開いただけ・「そのまま」では、つなぎ役を用意しない）
  const poseLayer = poseOpen && STUDIO_MODE && currentDoll && (
    <StudioBoundary onClose={() => setPoseOpen(false)}>
      <Suspense fallback={null}>
        <PoseRoot
          session={session}
          onNeedSession={() => {
            markStudioUsed();
            setSessionAsked(true);
          }}
          dollId={currentDoll.id}
          dressed={wearsClothes(equippedItems.map((item) => item.type))}
          askAdult={ASK_ADULT}
          takePicture={async () => {
            const dataUrl = await avatarCanvasRef.current?.takeScreenshot();
            return dataUrl ? shrinkPicture(dataUrl) : null;
          }}
          onSaveAsIs={() => void handleScreenshot()}
          onOpenAlbum={() => {
            setPoseOpen(false);
            openAlbumFromPlay();
          }}
          albumLabel={backLabel}
          onLogin={() => {
            setPoseOpen(false);
            setOnHome(true);
            setAccountOpen(true);
          }}
          onClose={() => setPoseOpen(false)}
          onOrdered={() => {
            // チケットを切ったら、できた写真が届く アルバムへ（v0.78.0。その前は、ホームへ）
            setPoseOpen(false);
            setOnHome(true);
            setAlbumOpen(true);
          }}
        />
      </Suspense>
    </StudioBoundary>
  );

  // クローゼット（ホームから開く。ホームの上に重ねる）
  const closetLayer = closetOpen && STUDIO_MODE && (
    <StudioBoundary onClose={() => setClosetOpen(false)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {session && loadState === 'ready' ? (
          <ClosetRoot
            session={session}
            library={library}
            dolls={allDolls}
            categoriesByDoll={categoriesByDoll}
            currentDollId={currentDoll?.id ?? ''}
            onClose={() => setClosetOpen(false)}
            onLibraryChanged={refreshMyItems}
            clothing={allClothing}
            layout={layout}
            askAdult={ASK_ADULT}
          />
        ) : (
          // 素材を読めていない間は、開かない（ドールが分からないと、どの服も「いまは つかえない ドール」になる）。閉じられる
          <div className="studio-loading">
            {loadState === 'error' ? t('インターネットに つないでね') : t('よみこみちゅう…')}
            <CloseX onClick={() => setClosetOpen(false)} testId="closet-loading-close" home />
          </div>
        )}
      </Suspense>
    </StudioBoundary>
  );

  // アルバムの「ひろばに だす」: その写真を出す先を選ぶ札を開く
  const openPlazaSheet = (item: MyItem) => {
    const picture = item.files[item.item.image.file];
    if (!picture) return;
    setPlazaSource({ dollId: item.dollId, picture });
    setPlazaError(false);
    setPlazaGone(false);
    setPlazaScene(false);
    // 出す先: じぶんの ひろば と、端末が覚えている ひろば
    setPlazaRooms(readRooms(localStorage));
    setPlazaSheet(true);
  };
  // アルバム（ホームから開く。ホームの上に重ねる）
  const albumLayer = albumOpen && STUDIO_MODE && (
    <StudioBoundary onClose={() => setAlbumOpen(false)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {session ? (
          <AlbumRoot
            key={collabBack ? 'collab' : 'album'}
            openInvited={collabBack}
            onCollabPlay={goCollabPlay}
            session={session}
            library={library}
            onClose={() => setAlbumOpen(false)}
            onLibraryChanged={refreshMyItems}
            askAdult={ASK_ADULT}
            onLogin={() => {
              setAlbumOpen(false);
              setOnHome(true);
              setAccountOpen(true);
            }}
            onPlaza={openPlazaSheet}
            onSeen={nudgeNotices}
          />
        ) : (
          <div className="studio-loading">{t('よみこみちゅう…')}</div>
        )}
      </Suspense>
    </StudioBoundary>
  );

  // ひろば・アルバムを閉じたら、知らせを聞き直す（中で、おてがみ・ハート・コラボを見たかもしれない）
  const wasOpen = useRef({ plaza: plazaOpen, album: albumOpen });
  useEffect(() => {
    const before = wasOpen.current;
    wasOpen.current = { plaza: plazaOpen, album: albumOpen };
    if ((before.plaza && !plazaOpen) || (before.album && !albumOpen)) nudgeNotices();
  }, [plazaOpen, albumOpen, nudgeNotices]);
  // ひろば（ホームから開く。「ひろばに だす」のあとも、ホームの上に重ねる）。背景は、裏側から取る（v0.92.0）
  // ひろばを開いている間は、仕事（ひろば用の背景）を、こまめに聞く（「つくる」・クローゼットと同じ）
  useEffect(() => {
    if (!plazaOpen || !session) return;
    session.setFast(true);
    return () => session.setFast(false);
  }, [plazaOpen, session]);
  const plazaChoices = allBackgrounds.filter((bg) => bg.isCustom).map((bg) => ({ id: bg.id, name: bg.name, thumbnailUrl: bg.thumbnailUrl ?? bg.imageUrl }));
  const plazaLayer = plazaOpen && STUDIO_MODE && (
    <StudioBoundary onClose={() => setPlazaOpen(false)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {session ? (
          <PlazaRoot
            backend={session.backend}
            start={plazaStart}
            newRooms={notices?.chats}
            onSeen={nudgeNotices}
            onClose={() => setPlazaOpen(false)}
            onLogin={() => {
              setPlazaOpen(false);
              setAccountOpen(true);
            }}
            backgrounds={plazaChoices}
            // ひろば用の背景を作る: 「つくる」と同じ画面（テーマ → え → かくにん。v0.93.0）。いまのドールの持ち物として作る
            maker={
              currentDoll
                ? (done) => (
                    <StudioRoot
                      session={session}
                      dolls={[currentDoll]}
                      categoriesByDoll={categoriesByDoll}
                      clothing={allClothing}
                      initialDollId={currentDoll.id}
                      onClose={() => done(null)}
                      onOrdered={(jobId) => done(jobId)}
                      plaza
                      skipGate={!ASK_ADULT}
                      demo={STUDIO_MODE === 'fake'}
                    />
                  )
                : undefined
            }
            // ひろば用の背景を作り始めた: つないで（まだなら）、できあがりを見張る
            onJob={(jobId) => void session.connect().then(() => session.track(jobId))}
          />
        ) : (
          // つなぎ役を待つ間も、閉じられる（つながらないときに、閉じ込めない）
          <div className="studio-loading">
            {t('よみこみちゅう…')}
            <CloseX onClick={() => setPlazaOpen(false)} testId="plaza-loading-close" home />
          </div>
        )}
      </Suspense>
    </StudioBoundary>
  );
  // 「ひろばに だす」（v0.94.0 から、アルバムの写真）: 写真のドールを切り抜いて送る。出せたら、ひろばを開く。
  // 出す先が じぶんの ひろば なら、切り抜けてから、その ひろば を開いてもらう（まだ無ければ、ここで作る。v0.102.0）
  const dests = postDests(plazaRooms, plazaMine, plazaTarget);
  const postToPlaza = async () => {
    if (!session || !plazaSource || plazaBusy) return;
    setPlazaBusy(true);
    setPlazaError(false);
    setPlazaGone(false);
    setPlazaScene(false);
    try {
      // 写真から、ドールを切り抜く（まわりが白い写真だけ。景色の写った写真は、出せない）
      const sprite = await makePhotoSprite(plazaSource.picture);
      if (sprite.status === 'scene') {
        setPlazaScene(true);
        return;
      }
      if (sprite.status !== 'ok') throw new Error('no picture');
      let room = dests.picked;
      if (room === null) {
        const opened = await session.backend.roomOpen();
        if (opened.status === 'guest') {
          setGuest(true); // ログインの案内に切り替わる
          return;
        }
        if (opened.status !== 'ok' || !opened.code) throw new Error(opened.status);
        room = opened.code;
        setPlazaMine(room);
      }
      const status = await session.backend.plazaPost({ dollId: plazaSource.dollId, picture: sprite.picture, ...(sprite.big ? { big: sprite.big } : {}), room });
      if (status === 'guest') {
        setGuest(true); // ログインの案内に切り替わる
        return;
      }
      if (status === 'gone') {
        // その ひろば は、もう無い: 忘れて、選び直してもらう
        forgetRoom(localStorage, room);
        setPlazaRooms(readRooms(localStorage));
        setPlazaGone(true);
        return;
      }
      if (status !== 'ok') throw new Error(status);
      setPlazaSheet(false);
      // アルバムは閉じる（ひろばの 🏠 で、ホームへ戻る）
      setAlbumOpen(false);
      setOnHome(true);
      setPlazaStart({ kind: 'room', code: room });
      setPlazaOpen(true);
    } catch {
      setPlazaError(true);
    } finally {
      setPlazaBusy(false);
    }
  };
  const plazaHosts = plazaSheet ? readHosts(localStorage) : {};
  const plazaSheetLayer = plazaSheet && STUDIO_MODE && (
    <div className="plaza-sheet-overlay plaza-sheet-top" onClick={() => !plazaBusy && setPlazaSheet(false)} data-testid="plaza-sheet">
      <div className="plaza-sheet close-x-host" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={() => setPlazaSheet(false)} testId="plaza-sheet-close" disabled={plazaBusy} />
        {plazaError && (
          <p className="plaza-sheet-error" data-testid="plaza-post-error">
            {t('うまく いかなかったよ')}
          </p>
        )}
        {plazaScene && (
          <p className="plaza-sheet-error" data-testid="plaza-post-scene">
            {t('この しゃしんは、はいけいが あるから だせないよ。はいけいの ない（しろい）しゃしんを えらんでね')}
          </p>
        )}
        {session && guest ? (
          <button
            type="button"
            className="plaza-sheet-button"
            onClick={() => {
              setPlazaSheet(false);
              setAlbumOpen(false);
              setOnHome(true);
              setAccountOpen(true);
            }}
            data-testid="plaza-login"
          >
            {t('ログイン')}
          </button>
        ) : plazaOld ? (
          <p className="plaza-sheet-error" data-testid="plaza-post-old">
            {t('いまは つかえないよ')}
          </p>
        ) : (
          <>
            {plazaGone && (
              <p className="plaza-sheet-error" data-testid="plaza-post-gone">
                {t('その ひろばは、もう ないよ')}
              </p>
            )}
            <div className="plaza-dests" role="group" aria-label={t('だす ばしょ')}>
              <button type="button" className="plaza-dest" aria-pressed={dests.picked === null} onClick={() => setPlazaTarget(null)} disabled={plazaBusy} data-testid="plaza-dest" data-room="">
                {t('🏡 じぶんの ひろば')}
                {plazaMine === null && <small>{t('あたらしく つくる')}</small>}
              </button>
              {roomTitles(dests.rooms, plazaHosts).map(({ code, title, mark }) => (
                <button type="button" className="plaza-dest" key={code} aria-pressed={dests.picked === code} onClick={() => setPlazaTarget(code)} disabled={plazaBusy} data-testid="plaza-dest" data-room={code}>
                  👭 {title}
                  {mark && <small>{mark}</small>}
                </button>
              ))}
            </div>
            <button type="button" className="plaza-sheet-button" onClick={() => void postToPlaza()} disabled={!session || !plazaSource || plazaBusy} data-testid="plaza-post">
              {t('⛲ ひろばに だす')}
            </button>
          </>
        )}
      </div>
    </div>
  );

  // 服を作る画面（ホームから開く、ひとつの画面。遊ぶ画面には入らない。開いたときに読み込む）。
  // 素材の読み込みが済むまでは「よみこみちゅう…」。読めなかったら、やり直すか、閉じる
  const studioLayer = studioOpen && STUDIO_MODE && (
    <StudioBoundary onClose={closeStudio}>
      <Suspense fallback={<div className="studio-loading studio-loading-screen">{t('よみこみちゅう…')}</div>}>
        {session && currentDoll ? (
          <StudioRoot
            session={session}
            dolls={allDolls}
            categoriesByDoll={categoriesByDoll}
            clothing={allClothing}
            backgrounds={gameBackgrounds}
            initialDollId={currentDoll.id}
            onClose={closeStudio}
            onOrdered={() => {
              // チケットを切ったら、できた服が届く クローゼットへ（v0.78.0。その前は、ホームへ）
              closeStudio();
              setClosetOpen(true);
            }}
            skipGate={!ASK_ADULT}
            demo={STUDIO_MODE === 'fake'}
          />
        ) : loadState === 'error' ? (
          <div className="status-screen studio-loading-screen" data-testid="studio-load-error">
            <p>{t('インターネットにつないでね')}</p>
            <button onClick={handleRetryLoad}>{t('もういちど')}</button>
            <CloseX onClick={closeStudio} testId="studio-load-close" home />
          </div>
        ) : (
          <div className="studio-loading studio-loading-screen">{t('よみこみちゅう…')}</div>
        )}
      </Suspense>
    </StudioBoundary>
  );
  // チケットの画面（ホームから開く、ひとつの画面。支払いから戻ったときも、ここ）
  const ticketsLayer = ticketsOpen && STUDIO_MODE && (
    <StudioBoundary onClose={closeTickets}>
      <Suspense fallback={<div className="studio-loading studio-loading-screen">{t('よみこみちゅう…')}</div>}>
        {session ? <TicketsRoot
            session={session}
            onClose={closeTickets}
            onLogin={() => {
              closeTickets();
              setAccountOpen(true);
            }}
            payReturn={payReturn}
          /> : <div className="studio-loading studio-loading-screen">{t('よみこみちゅう…')}</div>}
      </Suspense>
    </StudioBoundary>
  );
  // 「コラボ」のリンクの窓（ホームの上に重ねる。「くばる」の窓と同じ出し方。両方あるときは、くばる が先）
  const collabLayer = collabCode && !giftCode && STUDIO_MODE && !accountOpen && (
    <StudioBoundary onClose={() => setCollabCode(null)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {IN_APP && !collabHere ? (
          <ShareInApp
            app={IN_APP}
            url={collabUrl(window.location.origin, import.meta.env.BASE_URL, collabCode)}
            words={{ icon: '🤝', title: t('コラボしゃしんの おさそい'), body: t('だと、いつもの アルバムの しゃしんを つかえないよ。'), here: t('このまま ここで すすむ') }}
            onHere={() => {
              setCollabHere(true);
              setSessionAsked(true);
            }}
            onClose={() => setCollabCode(null)}
          />
        ) : session ? (
          <CollabJoin
            code={collabCode}
            session={session}
            library={library}
            onClose={() => setCollabCode(null)}
            onPlay={goCollabPlay}
            onLogin={
              guest
                ? () => {
                    rememberCollab(collabCode);
                    setAccountOpen(true);
                  }
                : undefined
            }
          />
        ) : (
          <div className="studio-loading">{t('よみこみちゅう…')}</div>
        )}
      </Suspense>
    </StudioBoundary>
  );
  // 「くばる」のリンクの、受け取りの窓（ホームの上に重ねる）
  // アカウントの窓を開いているあいだは、かくす（ログインのあと、もどる）
  const giftLayer = giftCode && STUDIO_MODE && !accountOpen && (
    <StudioBoundary onClose={() => setGiftCode(null)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {IN_APP && !giftHere ? (
          <ShareInApp
            app={IN_APP}
            url={giftUrl(window.location.origin, import.meta.env.BASE_URL, giftCode)}
            onHere={() => {
              setGiftHere(true);
              setSessionAsked(true);
            }}
            onClose={() => setGiftCode(null)}
          />
        ) : session ? (
          <ShareTake
            code={giftCode}
            session={session}
            categoriesByDoll={categoriesByDoll}
            onClose={() => setGiftCode(null)}
            onLibraryChanged={refreshMyItems}
            onLogin={
              guest
                ? () => {
                    rememberGift(giftCode);
                    setAccountOpen(true);
                  }
                : undefined
            }
            onOpenCloset={() => {
              setGiftCode(null);
              setClosetOpen(true);
            }}
          />
        ) : (
          <div className="studio-loading">{t('よみこみちゅう…')}</div>
        )}
      </Suspense>
    </StudioBoundary>
  );
  // アカウントの窓（ホームの上に重ねる。ホームにいるときだけ）
  const accountLayer = accountOpen && STUDIO_MODE && (
    <StudioBoundary onClose={() => setAccountOpen(false)}>
      <Suspense fallback={<div className="studio-loading">{t('よみこみちゅう…')}</div>}>
        {session ? <AccountRoot session={session} library={library} onClose={() => setAccountOpen(false)} /> : <div className="studio-loading">{t('よみこみちゅう…')}</div>}
      </Suspense>
    </StudioBoundary>
  );
  const inquiryLoading = (
    <div className="studio-loading">
      {t('よみこみちゅう…')}
      <CloseX onClick={() => setInquiryOpen(false)} testId="inquiry-loading-close" home />
    </div>
  );
  const inquiryLayer = inquiryOpen && STUDIO_MODE && (
    <StudioBoundary onClose={() => setInquiryOpen(false)}>
      <Suspense fallback={inquiryLoading}>{session ? <InquiryAsk backend={session.backend} onClose={() => setInquiryOpen(false)} /> : inquiryLoading}</Suspense>
    </StudioBoundary>
  );
  // 「つくる」の操作ガイド（はじめて開いたとき、1 回だけ。画面が出てから）
  const studioGuide = studioOpen && STUDIO_MODE && session && currentDoll && shouldShowGuide('studio') && (
    <Guide key="studio" name="studio" steps={guideSteps('studio', false)} onDone={() => setGuideTick((t) => t + 1)} />
  );

  // ホーム画面（読み込みは裏で続ける）
  if (onHome) {
    return (
      <div className="app">
        {versionBadge}
        {/* 「つくる」「チケット」を開いている間は、ホームのボタンは出さない（どちらも、ひとつの画面） */}
        {!studioLayer && !ticketsLayer && (
          <Suspense fallback={null}>
            <HomeScreen
              blocked={homeBlock}
              canPlay={loadState === 'ready'}
              onRetry={retryHome}
              onPlay={() => setOnHome(false)}
              // 「つくる」「クローゼット」は、だれにでも出す（?studio=0 で隠した端末を除く）。
              // 「つくる」は、ホームの側の、ひとつの画面として開く（遊ぶ画面には入らない。閉じると、ホーム）
              onCreate={STUDIO_MODE ? () => setStudioOpen(true) : undefined}
              onCloset={STUDIO_MODE ? () => setClosetOpen(true) : undefined}
              closetDot={closetDot}
              onAlbum={STUDIO_MODE ? () => setAlbumOpen(true) : undefined}
              albumDot={albumDot}
              plazaDot={plazaDot}
              onPlaza={
                STUDIO_MODE
                  ? () => {
                      setPlazaStart({ kind: 'lobby' });
                      setPlazaOpen(true);
                    }
                  : undefined
              }
              onTickets={STUDIO_MODE ? () => setTicketsOpen(true) : undefined}
              onAccount={STUDIO_MODE ? () => setAccountOpen(true) : undefined}
              accountName={accountName}
              onInquiry={STUDIO_MODE ? () => setInquiryOpen(true) : undefined}
              onGuideReset={() => {
                resetGuides();
                setGuideTick((t) => t + 1);
              }}
            />
          </Suspense>
        )}
        {closetLayer}
        {albumLayer}
        {plazaSheetLayer}
        {plazaLayer}
        {studioLayer}
        {ticketsLayer}
        {accountLayer}
        {inquiryLayer}
        {giftLayer}
        {collabLayer}
        {revealLayer}
        {nickLayer}
        {pushLayer}
        {noticeLayer}
        {studioGuide}
      </div>
    );
  }

  if (loadState !== 'ready') {
    return (
      <div className="app">
        {versionBadge}
        <div className="status-screen" data-testid="status-screen">
          {loadState === 'loading' ? (
            <p>{t('よみこみちゅう…')}</p>
          ) : (
            <>
              <p>{t('インターネットにつないでね')}</p>
              <button onClick={handleRetryLoad}>{t('もういちど')}</button>
            </>
          )}
        </div>
        {revealLayer}
        {noticeLayer}
      </div>
    );
  }

  const portrait = layout.orientation === 'portrait';

  // ボタン（横では画面の右、縦では下のボタンの行に置く）
  const screenshotButton = currentDoll && (
    <button className="screenshot-button" onClick={STUDIO_MODE ? () => setPoseOpen(true) : handleScreenshot} title={t('スクショ')} data-testid="screenshot-button">
      📷
    </button>
  );
  // リセットボタン（服を着ている場合のみ表示）
  const resetButton = equippedItems.length > 0 && (
    <button
      className="reset-button-fixed"
      onClick={() => {
        if (window.confirm(t('きている ふくを、ぜんぶ ぬぐ？'))) {
          handleReset();
        }
      }}
      title={t('リセット')}
    >
      🔄
    </button>
  );
  // 服を着ているときだけ出す（ドールそのものを動かすボタンは、やめた。v0.88.0）
  const adjustButton = currentDoll && equippedItems.length > 0 && (
    <button className="tool-button" onClick={handleAdjustButtonClick} title={t('ふくを なおす')} aria-label={t('ふくを なおす')} data-testid="adjust-button">
      👗
    </button>
  );
  // ホームにもどる
  const homeButton = (
    <button className="home-back-button" onClick={() => setOnHome(true)} title={t('ホーム')} aria-label={t('ホームへ')} data-testid="home-back-button">
      🏠
    </button>
  );

  // 操作ガイド（その場面になったとき、1 回だけ。いちどに 1 つ）
  // （「つくる」のガイドは、ホームの側で出す）
  const guideName: GuideName | null = isAdjustingItem
    ? adjustingItem && shouldShowGuide('adjust') ? 'adjust' : null
    : shouldShowGuide('play')
      ? 'play'
      : equippedItems.length > 0 && shouldShowGuide('worn')
        ? 'worn'
        : null;
  const guideLayer = guideName && (
    <Guide key={guideName} name={guideName} steps={guideSteps(guideName, portrait)} onDone={() => setGuideTick((t) => t + 1)} />
  );

  return (
    <div className="app" data-orientation={layout.orientation} data-phone={layout.phone} data-guide-tick={guideTick}>
      {versionBadge}

      <main className="app-main">
        {/* ドールが存在する場合のみ表示 */}
        {currentDoll && (
          <section
            ref={avatarSectionRef}
            className="avatar-section"
            // 縦: キャンバスは上のあきの下に、正方形の高さで置く（横は CSS のまま）。スマホの調整中は、画面のまん中へ
            style={portrait ? { top: isAdjustingItem ? layout.adjustTop : layout.canvas.top, height: layout.canvas.height } : undefined}
          >
            <AvatarCanvas
              ref={avatarCanvasRef}
              width={canvasSize.width}
              height={canvasSize.height}
              equippedItems={canvasItems}
              doll={currentDoll}
              backgroundImageUrl={currentBackground?.imageUrl}
              dollTransform={dollTransform}
              menuOffset={layout.menuOffset}
              rightOffset={layout.rightOffset}
              adjustingItemId={isAdjustingItem ? adjustingItemId : null}
              hidden={hiddenSheets}
            />
          </section>
        )}

        {/* コラボの さそいの途中: 写真を撮ったら（撮らなくても）、参加の窓に もどれる（v0.107.0） */}
        {collabPlay && !isAdjustingItem && (
          <button type="button" className="collab-back" onClick={openAlbumFromPlay} data-testid="collab-back">
            <span aria-hidden="true">🤝</span>{' '}{t('コラボに もどる')}
          </button>
        )}
        {/* 横: 右のボタンの列（ホーム・調整・写真・リセット）。上から下まで等間隔の 4 つの決まった場所に置く
            （リセットが出たり消えたりしても、ほかのボタンは動かない）。調整中は非表示 */}
        {/* 縦: ホームへの ✕ は、画面の右上（v0.58.0。横は、右の列のいちばん上） */}
        {portrait && !isAdjustingItem && <div className="play-close-portrait">{homeButton}</div>}
        {!portrait && !isAdjustingItem && currentDoll && (
          <div className="tool-buttons">
            {homeButton}
            {adjustButton}
            {screenshotButton}
            {resetButton}
          </div>
        )}

        {/* ドレスアップメニュー - アイテム調整中は非表示。縦では画面の下（カテゴリ → 服 → ボタンの行） */}
        {!isAdjustingItem && (
          <section className="palette-section" style={portrait ? { height: layout.menuHeight } : undefined}>
            <DressUpMenu
              items={filteredClothing}
              onItemDrop={handleItemDrop}
              onItemRemove={handleMenuRemove}
              equippedItems={equippedItems}
              dolls={allDolls}
              currentDollId={currentDoll?.id ?? ''}
              onDollChange={handleDollChange}
              dropTargetId="avatar-canvas"
              backgrounds={filteredBackgrounds}
              currentBackgroundId={currentBackgroundId}
              onBackgroundChange={handleBackgroundChange}
              onDragMove={handleDragMove}
              onDragEnd={handleDragEnd}
              // 縦では、背景も行の外で絵を出す（横は今までどおり、背景そのものが動いて見える）
              onBackgroundDragMove={portrait ? handleDragMove : undefined}
              onBackgroundDragEnd={handleDragEnd}
              layout={layout.orientation}
              itemRows={layout.itemRows}
              itemTile={layout.itemTile}
              onSetDrop={handleSetDrop}
              userSets={userSets}
              onSetAdd={STUDIO_MODE ? openSetSheet : undefined}
              setsOrder={currentDoll?.setsOrder}
              making={menuMaking}
            />
            {portrait && (
              <div className="portrait-tools" data-testid="portrait-tools">
                {adjustButton}
                {screenshotButton}
                    {resetButton}
              </div>
            )}
          </section>
        )}
      </main>

      {/* アイテム/ドール調整オーバーレイ（画面全体） */}
      {isAdjustingItem && (
        <ItemAdjustPanel
          // 縮尺が変わったら（画面の大きさが変わる持ち替えなど）、新しい縮尺で開き直す。
          // 縦と横では、正方形の一辺がたいてい違う（縦は、下のメニューの分だけ低い）。
          // 開き直す前に、確定していない調整は覚えておく（commitPendingAdjustRef）
          key={`${adjustingItemId ?? 'doll'}@${unit}`}
          item={adjustingItem}
          onAdjust={handleItemAdjust}
          onPending={handlePendingAdjust}
          onClose={handleAdjustClose}
          canvasWidth={canvasSize.width}
          canvasHeight={canvasSize.height}
          dollTransform={dollTransform}
          onDollTransformChange={setDollTransform}
          menuOffset={layout.menuOffset}
          rightOffset={layout.rightOffset}
          doll={currentDoll}
          equippedItems={canvasItems}
          onRemove={handleAdjustRemove}
          onSelect={selectAdjusting}
          onLayerChange={(id, layerAdjust) => updateItemAdjustment(id, { layerAdjust })}
          orientation={layout.orientation}
          canvasTop={layout.adjustTop}
        />
      )}

      {/* 着せた服を一瞬光らせる（セットは、着せた全部） */}
      {!isAdjustingItem &&
        flashItems.map((item) => (
          <EquipFlash
            key={`${flash!.count}:${item.id}`}
            item={item}
            dollTransform={dollTransform}
            canvasWidth={canvasSize.width}
            canvasHeight={canvasSize.height}
            menuOffset={layout.menuOffset}
            rightOffset={layout.rightOffset}
          />
        ))}

      {revealLayer}
      {poseLayer}
      {setSheetOpen && (
        <SetSheet
          sets={plainSets}
          ready={readySets}
          onOverwriteReady={(setId) => keepSet(overrideId(setId), overrideName(readySets.find((set) => set.id === setId)?.name ?? t('セット')))}
          onRestoreReady={(setId) => dropSet(overrideId(setId))}
          canSave={equippedItems.length > 0}
          defaultName={t('セット {n}', { n: plainSets.length + 1 })}
          error={setSheetError}
          onRegister={(name) => keepSet(null, name)}
          onOverwrite={(id) => keepSet(id, dollSets.find((set) => set.id === id)?.name ?? t('セット'))}
          onDelete={dropSet}
          onClose={() => setSetSheetOpen(false)}
        />
      )}
      {noticeLayer}

      {/* アイテムドラッグ中のプレビュー（サムネイル表示） */}
      <DragPreviewLayer ref={dragPreviewRef} aboveMenu={portrait} />
      {guideLayer}
    </div>
  );
}

// 操作ガイドの中身（場面ごと）。target は、いくつか書けば最初に見つかったもの（text も同じ順）
function guideSteps(name: GuideName, portrait: boolean): GuideStep[] {
  switch (name) {
    case 'play':
      return [
        { target: portrait ? '[data-testid="portrait-categories"]' : '.palette-section', text: t('ここから ふくを えらぼう') },
        { target: portrait ? '[data-testid="portrait-categories"]' : '.palette-section', text: t('ふくを タップするか、ドールまで ひっぱると きられるよ') },
      ];
    case 'worn':
      return [{ target: '[data-testid="adjust-button"]', text: t('ここを おすと、いちや おおきさを かえられるよ') }];
    case 'adjust':
      return [
        { target: '[data-testid="sticker-frame"]', text: t('ふくを なぞって うごかそう') },
        { target: '[data-testid="sticker-rotate"]', text: t('ひっぱって まわそう') },
        { target: '[data-testid="sticker-scale"]', text: t('ひっぱって おおきさを かえよう') },
        { target: '[data-testid="adjust-picker"]', text: t('かさなりの じゅんばん。▲で まえへ、▼で うしろへ') },
        { target: '[data-testid="adjust-reset"]', text: t('ぜんぶ もとに もどすよ') },
        { target: '.item-adjust-done-btn-small', text: t('おわったら ここを おしてね') },
      ];
    case 'studio':
      return [
        { target: '[data-testid="studio-step"]', text: t('えを タップして すすもう') },
        { target: '[data-testid="studio-tickets"]', text: t('ふく 1てんで、チケット 1まい つかうよ') },
      ];
  }
}

// にせの支払いページの戻り先（?pay=fake）では、ゲームを出さず、にせの支払いページだけを出す
function AppRoot() {
  if (PAY_RETURN?.kind === 'fake' && STUDIO_MODE === 'fake') {
    return (
      <Suspense fallback={null}>
        <FakePayPage session={PAY_RETURN.session} />
      </Suspense>
    );
  }
  return (
    <>
      <App />
      {/* 「つくる」を隠した端末に、支払いから戻ったとき */}
      {!STUDIO_MODE && (PAY_RETURN?.kind === 'done' || PAY_RETURN?.kind === 'cancel') && <PayNotice kind={PAY_RETURN.kind} />}
    </>
  );
}

export default AppRoot;
