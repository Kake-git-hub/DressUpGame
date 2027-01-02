/**
 * 画面を描く前に、言葉を決める。英語なら辞書を読む（日本語の端末は、読まない・待たない）。
 * 辞書を読めなかったら（つながっていない など）、日本語で開く = 白い画面にしない
 */
import { deviceLang } from './device';
import { type Lang, setCurrentLang } from './lang';
import { type Dict, setDictionary } from './t';

export const TITLE: Record<Lang, string> = { ja: 'きせかえアプリ', en: 'Kisekae Dress-Up' };

// これより長くかかるときは、日本語で開く（あとから届いても、とちゅうでは変えない）
const WAIT_MS = 10_000;

// 開いたときの幕の文（辞書を読む前に出るので、ここに持つ）
const CURTAIN: Record<Lang, { loading: string; updating: string }> = {
  ja: { loading: 'よみこみちゅう…', updating: 'あたらしく しているよ…' },
  en: { loading: 'Loading…', updating: 'Updating…' },
};
export const curtainText = (updating: boolean, wanted: Lang = deviceLang()): string => CURTAIN[wanted][updating ? 'updating' : 'loading'];

export function startLang(load: () => Promise<{ EN: Dict }> = () => import('./en'), wanted: Lang = deviceLang()): Promise<void> | null {
  if (wanted === 'ja') return null;
  let late = false;
  const timeout = new Promise<void>((resolve) => setTimeout(() => ((late = true), resolve()), WAIT_MS));
  const ready = load().then(
    ({ EN }) => {
      if (late) return;
      setDictionary(EN);
      setCurrentLang('en');
      document.documentElement.lang = 'en';
      document.title = TITLE.en;
      // ホーム画面に追加したときの名前
      document.querySelector('link[rel="manifest"]')?.setAttribute('href', `${import.meta.env.BASE_URL}manifest.en.webmanifest`);
      document.querySelector('meta[name="description"]')?.setAttribute('content', 'Make clothes and dress up your dolls');
    },
    () => undefined,
  );
  return Promise.race([ready, timeout]);
}
