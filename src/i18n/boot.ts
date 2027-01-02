/**
 * 画面を描く前に、言葉を決める。英語なら辞書を読む（日本語の端末は、読まない・待たない）。
 * 辞書を読めなかったら（つながっていない など）、日本語で開く = 白い画面にしない
 */
import { type Lang, deviceLang, setCurrentLang } from './lang';
import { setDictionary } from './t';

export const TITLE: Record<Lang, string> = { ja: 'きせかえアプリ', en: 'Kisekae Dress-Up' };

export function startLang(load = () => import('./en'), wanted: Lang = deviceLang()): Promise<void> | null {
  if (wanted === 'ja') return null;
  return load().then(
    ({ EN }) => {
      setDictionary(EN);
      setCurrentLang('en');
      document.documentElement.lang = 'en';
      document.title = TITLE.en;
    },
    () => undefined,
  );
}
