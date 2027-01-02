/**
 * ホーム画面（v0.112.0）: 大きな絵のボタン 6 つ（あそぶ・つくる・クローゼット・アルバム・ひろば・チケット。呼び名は aria-label）、
 * 小さな絵のボタン 2 つ（ログイン = ログイン中は名前・ともだちにおしえる。入れ替えは v0.112.1）、「つかいかた」、いちばん下に吹き出し「といあわせ・ようぼう」。
 * 「つくる」「クローゼット」「アルバム」は、だれにでも出す。?studio=0 で隠した端末には出さない（onCreate・onCloset・onAlbum が渡されたときだけ出す）。
 * ゲームの最初の読み込みには入れず、ホーム画面を出す端末でだけ読み込む（QR コードの部品も一緒）。
 */
import { CloseX } from '../components/CloseX';
import { useMemo, useState, type CSSProperties } from 'react';
import { copyText, qrSvg, shareUrl } from './share';
import { InstallHint } from './InstallHintView';
import { installPrompts, installStorage } from './installBoot';
import { isStandalone } from './installHint';
import playArt from '../assets/home/play.webp';
import createArt from '../assets/home/create.webp';
import closetArt from '../assets/home/closet.webp';
import albumArt from '../assets/home/album.webp';
import plazaArt from '../assets/home/plaza.webp';
import loginArt from '../assets/home/login.webp';
import ticketsArt from '../assets/home/tickets.webp';
import shareArt from '../assets/home/share.webp';
import { inLang, t, tx } from '../i18n/t';
import { chooseLang } from '../i18n/device';
import { lang } from '../i18n/lang';

const LANG_JA = '日本語'; // 英語の画面でも、日本語で出す
import './home.css';

export interface HomeScreenProps {
  onPlay: () => void;
  onCreate?: () => void; // 無ければ、「つくる」を出さない
  onCloset?: () => void; // 無ければ、「クローゼット」を出さない
  closetDot?: boolean; // 新しい服がある・作っている途中
  onAlbum?: () => void; // 無ければ、「アルバム」を出さない
  albumDot?: boolean; // 新しいポーズの絵がある・作っている途中
  onPlaza?: () => void; // 無ければ、「ひろば」を出さない（みんなのドールが歩き回る場所。v0.89.0）
  plazaDot?: boolean; // おてがみ・ハートが、まだ見ていない（新着の知らせ。v0.97.0）
  onTickets?: () => void; // 無ければ、「チケット」を出さない（チケットの残り・買う・利用者コード）
  onAccount?: () => void; // 無ければ、アカウントのボタンを出さない（ログイン・ログアウトは、このボタンの中だけ）
  accountName?: string | null; // ログインしている人の名前（null = ログインしていない）
  onGuideReset?: () => void; // 「つかいかた」: 操作ガイドを、また出す
  onInquiry?: () => void; // 無ければ、「といあわせ・ようぼう」を出さない（v0.112.0）
  // 遊べない間（v0.94.0）: ボタンを押せなくして、わけを出す。
  // loading = 素材を読んでいる ／ offline = インターネットにつながっていない・素材を読めなかった ／ server = サーバーにつながらない
  blocked?: 'loading' | 'offline' | 'server' | null;
  canPlay?: boolean; // 「あそぶ」は、素材が読めていれば押せる（つながっていなくても遊べる）
  onRetry?: () => void; // 「もういちど」
}

const BLOCK_TEXT = inLang({ loading: 'よみこみちゅう…', offline: 'インターネットに つないでね', server: 'サーバーに つながらないよ。すこし まってから、ためしてね' });

// ボタンいっぱいに敷く絵（作り方: tools/art/homeArt.ts）
const Art = ({ src }: { src: string }) => <img className="home-button-art" src={src} alt="" draggable={false} />;

// 絵の下の端に重ねる、名前の帯（v0.84.0。絵だけでは、何のボタンか分かりにくいため）
const Label = ({ children }: { children: string }) => (
  <span className="home-button-label" aria-hidden="true">
    {children}
  </span>
);

type CopyState = 'copying' | 'copied' | 'failed';

export default function HomeScreen({ onPlay, onCreate, onCloset, closetDot = false, onAlbum, albumDot = false, onPlaza, plazaDot = false, onTickets, onAccount, accountName = null, onGuideReset, onInquiry, blocked = null, canPlay = true, onRetry }: HomeScreenProps) {
  const off = blocked !== null; // サーバーを使うボタンは、押せない
  const other = lang() === 'en' ? 'ja' : 'en';
  const [guideAgain, setGuideAgain] = useState(false);
  const url = useMemo(() => shareUrl(window.location.origin, import.meta.env.BASE_URL), []);
  const [shareOpen, setShareOpen] = useState(false);
  const standalone = useMemo(() => isStandalone(window), []);
  const [copy, setCopy] = useState<CopyState>('copying');

  // 押したらすぐコピーする（ブラウザは、押した操作の中でないとコピーさせてくれないことがある）
  const openShare = () => {
    setShareOpen(true);
    setCopy('copying');
    void copyText(url).then((ok) => setCopy(ok ? 'copied' : 'failed'));
  };

  const buttons = 1 + [onCreate, onCloset, onAlbum, onPlaza, onTickets].filter(Boolean).length;
  // 縦は 2 列、横は 3 列。大きさは、画面の幅と、高さ ÷ 段の数の、小さいほうで決める（home.css）
  const grid = { '--cols-tall': Math.min(buttons, 2), '--rows-tall': Math.ceil(buttons / 2), '--cols-wide': Math.min(buttons, 3), '--rows-wide': Math.ceil(buttons / 3) } as CSSProperties;
  return (
    <div className="home-screen" data-testid="home-screen" data-blocked={blocked ?? undefined}>
      <h1 className="home-title">{t('きせかえアプリ')}</h1>
      <div className="home-main-buttons" style={grid} data-testid="home-main">
        <button className="home-button home-play" onClick={onPlay} disabled={!canPlay} data-testid="home-play" aria-label={t('あそぶ')}>
          <Art src={playArt} />
          <Label>{t('あそぶ')}</Label>
        </button>
        {onCreate && (
          <button className="home-button home-create" onClick={onCreate} disabled={off} data-testid="home-create" aria-label={t('つくる')}>
            <Art src={createArt} />
            <Label>{t('つくる')}</Label>
          </button>
        )}
        {onCloset && (
          <button className="home-button home-closet" onClick={onCloset} disabled={off} data-testid="home-closet" aria-label={t('クローゼット')}>
            <Art src={closetArt} />
            <Label>{t('クローゼット')}</Label>
            {closetDot && <span className="home-dot" data-testid="home-closet-dot" aria-label={t('あたらしい ふくが あるよ')} />}
          </button>
        )}
        {onAlbum && (
          <button className="home-button home-album" onClick={onAlbum} disabled={off} data-testid="home-album" aria-label={t('アルバム')}>
            <Art src={albumArt} />
            <Label>{t('アルバム')}</Label>
            {albumDot && <span className="home-dot" data-testid="home-album-dot" aria-label={t('あたらしい しゃしんが あるよ')} />}
          </button>
        )}
        {onPlaza && (
          <button className="home-button home-plaza" onClick={onPlaza} disabled={off} data-testid="home-plaza" aria-label={t('ひろば')}>
            <Art src={plazaArt} />
            <Label>{t('ひろば')}</Label>
            {plazaDot && <span className="home-dot" data-testid="home-plaza-dot" aria-label={t('あたらしい おしらせが あるよ')} />}
          </button>
        )}
        {onTickets && (
          <button className="home-button home-tickets" onClick={onTickets} disabled={off} data-testid="home-tickets" aria-label={t('チケット')}>
            <Art src={ticketsArt} />
            <Label>{t('チケット')}</Label>
          </button>
        )}
      </div>
      {blocked && (
        <div className="home-blocked" role="status" data-testid="home-blocked">
          <span>{t(BLOCK_TEXT[blocked])}</span>
          {blocked !== 'loading' && onRetry && (
            <button type="button" onClick={onRetry} data-testid="home-retry">
              {t('もういちど')}
            </button>
          )}
        </div>
      )}
      <div className="home-foot">
        <div className="home-small-buttons">
          {onAccount && (
            <button className="home-small-button" onClick={onAccount} disabled={off} data-testid="home-account" data-signed-in={accountName ? 'yes' : 'no'} aria-label={accountName ? t('アカウント（{accountName}）', { accountName }) : t('ログイン')}>
              <img src={loginArt} alt="" draggable={false} />
              <span className="home-small-name">{accountName ?? t('ログイン')}</span>
            </button>
          )}
          <button className="home-small-button" onClick={openShare} data-testid="home-share">
            <img src={shareArt} alt="" draggable={false} />
            <span>
              {tx('ともだちに<wbr>おしえる')}
            </span>
          </button>
        </div>
        <div className="home-words">
          {onGuideReset && (
          <button
            className="home-guide-button"
            onClick={() => {
              onGuideReset();
              setGuideAgain(true);
            }}
            data-testid="home-guide"
          >
            {guideAgain ? t('また だすよ') : t('つかいかた')}
          </button>
          )}
          {/* 画面の言葉。いまと ちがうほうの名前を、その言葉で出す */}
          <button type="button" className="home-guide-button" lang={other} onClick={() => chooseLang(other)} data-testid="lang-switch">
            <span aria-hidden="true">🌐</span> {other === 'en' ? 'English' : LANG_JA}
          </button>
        </div>
        {onInquiry && (
          <button className="home-inquiry-button" onClick={onInquiry} disabled={blocked === 'loading' || blocked === 'offline'} data-testid="home-inquiry">
            {t('💬 といあわせ・ようぼう')}
          </button>
        )}
      </div>

      {/* まだアプリとして開いていない端末に: ホーム画面への追加・ブックマークの案内（開いたときに 1 回） */}
      <InstallHint store={installPrompts} storage={installStorage} standalone={standalone} userAgent={navigator.userAgent} maxTouchPoints={navigator.maxTouchPoints} />

      {shareOpen && (
        <div className="home-share-overlay" onClick={() => setShareOpen(false)} data-testid="home-share-dialog">
          <div className="home-share-panel" onClick={(e) => e.stopPropagation()}>
            <CloseX onClick={() => setShareOpen(false)} testId="home-share-close" />
            <div className="home-share-qr" data-testid="home-share-qr" dangerouslySetInnerHTML={{ __html: qrSvg(url) }} />
            <p className="home-share-url" data-testid="home-share-url">
              {url}
            </p>
            <p className="home-share-note" data-testid="home-share-note">
              {t('ひらいた ともだちにも、「ホームがめんに ついか」の あんないが でるよ')}
            </p>
            <p className={`home-share-status ${copy}`} data-testid="home-share-status">
              {copy === 'copied' ? t('URL をコピーしたよ！') : copy === 'failed' ? t('コピーできなかったよ。QR コードをよみとってね') : t('コピーしているよ…')}
            </p>
            <div className="home-share-actions">
              {copy === 'failed' && (
                <button onClick={() => void copyText(url).then((ok) => setCopy(ok ? 'copied' : 'failed'))}>{t('もういちどコピー')}</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
