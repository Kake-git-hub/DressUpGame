// 端末の言葉を読む・選んだ言葉を覚える（画面だけが使う。サーバーと共用の lang.ts には、ブラウザの物を入れない）
import { type Lang, pickLang } from './lang';

export const LANG_KEY = 'dressup_lang';
const saved = (): string | null => {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null; // 端末の保存が使えない
  }
};

export const deviceLang = (): Lang =>
  pickLang({ search: window.location.search, saved: saved(), languages: navigator.languages?.length ? navigator.languages : [navigator.language ?? ''] });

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
