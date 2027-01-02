// 規約のページ（public/legal/）への道。お店（Shop）と、アカウントの窓で使う
import { lang } from '../i18n/lang';
import { inLang } from '../i18n/core';
export const LEGAL = inLang([
  { id: 'tokushoho', href: 'legal/tokushoho.html', label: '特定商取引法に基づく表記' },
  { id: 'terms', href: 'legal/terms.html', label: '利用規約' },
  { id: 'privacy', href: 'legal/privacy.html', label: 'プライバシーポリシー' },
]);
// 英語の画面では、英語のページ（privacy.html#delete → privacy.en.html#delete）
export const legalHref = (path: string) => baseHref(lang() === 'en' ? path.replace('.html', '.en.html') : path);
export const baseHref = (path: string) => `${import.meta.env.BASE_URL}${path}`;
