/**
 * 「コラボ」のリンク（v0.80.0）: ゲームの URL に `?collab={印}` を付ける。開いた人が、コラボの窓を見る（「くばる」の `?gift=` と同じ作り）
 */
// 印として通す形（サーバーが作る英数字。偽物の印も通す）
const CODE_RE = /^[A-Za-z0-9_-]{4,100}$/;

// さそうリンク。origin と、アプリの置き場所（/DressUpGame/）から作る
export function collabUrl(origin: string, base: string, code: string): string {
  const url = new URL(base, origin);
  url.searchParams.set('collab', code);
  // LINE は、この印が付いたリンクを、LINE の中のブラウザではなく、いつものブラウザで開く
  url.searchParams.set('openExternalBrowser', '1');
  return url.href;
}

// URL の `?collab=` を読む（形が違えば null）
export function readCollabCode(search: string): string | null {
  try {
    const code = new URLSearchParams(search).get('collab') ?? '';
    return CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

// `collab` だけを消した、URL の path + search + hash（ほかの引数は残す）
export function withoutCollab(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('collab');
  url.searchParams.delete('openExternalBrowser');
  return url.pathname + url.search + url.hash;
}

// 読んだら、URL から消す（読み込み直しで、また出ないように）
export function clearCollab(): void {
  try {
    if (!new URL(window.location.href).searchParams.has('collab')) return;
    window.history.replaceState(null, '', withoutCollab(window.location.href));
  } catch {
    // URL を直せなくても、動く
  }
}

// ログインで読み込み直しても、コラボの窓がもどるように、印を覚える（タブを閉じるまで）
const PENDING_KEY = 'dressup_collab_pending';
export function rememberCollab(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(PENDING_KEY, code);
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // 覚えられなくても、動く
  }
}
export function pendingCollab(): string | null {
  try {
    const code = sessionStorage.getItem(PENDING_KEY) ?? '';
    return CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

// さそわれている コラボ（v0.107.0）: 一度コードを入れたら、参加するか、さんかしない を選ぶまで、端末に覚える（サーバーの長い印。4 けたのコードは、使い回されるので）
const INVITED_KEY = 'dressup_collab_invited';
export function invitedCode(): string | null {
  try {
    const code = localStorage.getItem(INVITED_KEY) ?? '';
    return CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}
export function rememberInvited(code: string): void {
  try {
    localStorage.setItem(INVITED_KEY, code);
  } catch {
    // 覚えられなくても、動く
  }
}
// 忘れる（そのコードを覚えているときだけ。べつの さそいは、消さない）
export function forgetInvited(code: string): void {
  try {
    if (localStorage.getItem(INVITED_KEY) === code) localStorage.removeItem(INVITED_KEY);
  } catch {
    // 忘れられなくても、動く
  }
}

// ひろばの あいことば を、まちがえて貼ったか（「ひろば:ABCD-2345」）
export const looksLikePlaza = (text: string) => /(ひろば|Plaza)\s*[:：]/i.test(text);

// 手で入れたコード（v0.90.0）: 全角の数字は半角に直し、数字のほかは落として、4 けたまで
export const COLLAB_SHORT_LENGTH = 4;
// コピーした文（「コラボ:1234」）を、そのまま貼っても通る（「:」までの前置きは落とす）
export function cleanShortCode(text: string): string {
  return text
    .replace(/^[\s\S]*[:：]/, '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, '')
    .slice(0, COLLAB_SHORT_LENGTH);
}
