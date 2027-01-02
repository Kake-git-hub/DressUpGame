/**
 * フレンドひろば の リンク（v0.92.0）: ゲームの URL に `?plaza={あいことば}` を付ける（コラボの `?collab=` と同じ作り）
 */
import { ROOM_CODE_LENGTH } from '../cloud/wire';
import { t } from '../i18n/core';

// あいことば: 英数字 8 文字（裏側は、まぎらわしい字を除いて作る。ここでは、形だけ見る）
const CODE_RE = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`);

// 打たれた あいことば を、決まった形にそろえる（小文字・空白・ハイフンは、気にしない）。形がちがえば null
// コピーした文（「ひろば:ABCD-2345」）を、そのまま貼っても通るように、「:」までの前置きは落とす
export function tidyCode(typed: string): string | null {
  const code = typed
    .replace(/^[\s\S]*[:：]/, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toUpperCase()
    .replace(/[\s\-ー－‐]/g, '');
  return CODE_RE.test(code) ? code : null;
}

// あいことばを、4 文字ずつに分けて見せる
export const showCode = (code: string) => (code.length === ROOM_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

// コピー・共有する文（v0.94.0）: リンクは付けない。コラボのコード（「コラボ:1234」）と見分けられるように、前置きを付ける
export const PLAZA_PREFIX = 'ひろば';
export const plazaShareText = (code: string) => `${t(PLAZA_PREFIX)}:${showCode(code)}`;
// コラボのコードを、まちがえて貼ったか（「コラボ:1234」）
export const looksLikeCollab = (typed: string) => /(コラボ|Photo\s*Duo|Collab)\s*[:：]/i.test(typed);

// さそうリンク。origin と、アプリの置き場所（/DressUpGame/）から作る
export function plazaUrl(origin: string, base: string, code: string): string {
  const url = new URL(base, origin);
  url.searchParams.set('plaza', code);
  // LINE は、この印が付いたリンクを、LINE の中のブラウザではなく、いつものブラウザで開く
  url.searchParams.set('openExternalBrowser', '1');
  return url.href;
}

// URL の `?plaza=` を読む（形が違えば null）
export function readPlazaCode(search: string): string | null {
  try {
    return tidyCode(new URLSearchParams(search).get('plaza') ?? '');
  } catch {
    return null;
  }
}

// `plaza` だけを消した、URL の path + search + hash（ほかの引数は残す）
export function withoutPlaza(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('plaza');
  url.searchParams.delete('openExternalBrowser');
  return url.pathname + url.search + url.hash;
}

// 読んだら、URL から消す（読み込み直しで、また出ないように）
export function clearPlaza(): void {
  try {
    if (!new URL(window.location.href).searchParams.has('plaza')) return;
    window.history.replaceState(null, '', withoutPlaza(window.location.href));
  } catch {
    // URL を直せなくても、動く
  }
}
