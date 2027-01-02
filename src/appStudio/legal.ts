// 規約のページ（public/legal/）への道。お店（Shop）と、アカウントの窓で使う
import { inLang } from '../i18n/t';
export const LEGAL = inLang([
  { id: 'tokushoho', href: 'legal/tokushoho.html', label: '特定商取引法に基づく表記' },
  { id: 'terms', href: 'legal/terms.html', label: '利用規約' },
  { id: 'privacy', href: 'legal/privacy.html', label: 'プライバシーポリシー' },
]);
export const baseHref = (path: string) => `${import.meta.env.BASE_URL}${path}`;
