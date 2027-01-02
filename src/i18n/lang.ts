/**
 * 画面の言葉（v0.114.0）。日本語の端末は日本語、ほかは英語。ホームの「🌐」で選んだら、端末が覚える。
 * 変えたときは、画面を読み込み直す（とちゅうの画面が、2 つの言葉でまざらないように）
 */
export type Lang = 'ja' | 'en';
export const LANG_KEY = 'dressup_lang';
// 英語がそろうまでは false: 端末の言葉では切りかえず、?lang=en のときだけ英語（計画 plans/2027-01-02-english.md）
export const AUTO_LANG = false;

const isLang = (v: unknown): v is Lang => v === 'ja' || v === 'en';

// ?lang=（覚えない）→ 選んで覚えた言葉 → 端末の言葉（いちばん先のもの。分からなければ日本語）
export function pickLang(from: { search: string; saved: string | null; languages: readonly string[]; auto: boolean }): Lang {
  const asked = new URLSearchParams(from.search).get('lang');
  if (isLang(asked)) return asked;
  if (!from.auto) return 'ja';
  if (isLang(from.saved)) return from.saved;
  const first = from.languages.find((l) => l !== '');
  return first === undefined || /^ja\b/i.test(first) ? 'ja' : 'en';
}

const saved = (): string | null => {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null; // 端末の保存が使えない
  }
};

let current: Lang = 'ja';
export const lang = (): Lang => current;
// いまの端末で使う言葉を決める（src/main.tsx が、画面を描く前に 1 回だけ呼ぶ。テストは、じかに入れる）
export const setCurrentLang = (next: Lang): void => {
  current = next;
};
export const deviceLang = (): Lang =>
  pickLang({ search: window.location.search, saved: saved(), languages: navigator.languages?.length ? navigator.languages : [navigator.language ?? ''], auto: AUTO_LANG });

// 「🌐」: 覚えて、読み込み直す（?lang= が付いていたら外す。付いたままだと、選んだ言葉にならない）
export function chooseLang(next: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // 覚えられない端末では、URL で伝える
  }
  const url = new URL(window.location.href);
  if (saved() === next) url.searchParams.delete('lang');
  else url.searchParams.set('lang', next);
  if (url.href === window.location.href) window.location.reload();
  else window.location.replace(url.href);
}
