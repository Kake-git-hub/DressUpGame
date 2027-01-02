/**
 * 画面の言葉（v0.114.0）。日本語の端末は日本語、ほかは英語。ホームの「🌐」で選んだら、端末が覚える。
 * 変えたときは、画面を読み込み直す（とちゅうの画面が、2 つの言葉でまざらないように）
 */
export type Lang = 'ja' | 'en';

const isLang = (v: unknown): v is Lang => v === 'ja' || v === 'en';

// ?lang=（覚えない）→ 選んで覚えた言葉 → 端末の言葉（いちばん先のもの。分からなければ日本語）
export function pickLang(from: { search: string; saved: string | null; languages: readonly string[] }): Lang {
  const asked = new URLSearchParams(from.search).get('lang');
  if (isLang(asked)) return asked;
  if (isLang(from.saved)) return from.saved;
  const first = from.languages.find((l) => l !== '');
  return first === undefined || /^ja\b/i.test(first) ? 'ja' : 'en';
}

let current: Lang = 'ja';
export const lang = (): Lang => current;
// いまの端末で使う言葉を決める（src/main.tsx が、画面を描く前に 1 回だけ呼ぶ。テストは、じかに入れる）
export const setCurrentLang = (next: Lang): void => {
  current = next;
};
