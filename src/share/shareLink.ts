/**
 * 「くばる」のリンク（v0.77.0）: ゲームの URL に `?gift={印}` を付ける。開いた人が、受け取りの窓を見る
 */
// 印として通す形（サーバーが作る英数字。偽物の印も通す）
const CODE_RE = /^[A-Za-z0-9_-]{4,100}$/;

// 配るリンク。origin と、アプリの置き場所（/DressUpGame/）から作る
export function giftUrl(origin: string, base: string, code: string): string {
  const url = new URL(base, origin);
  url.searchParams.set('gift', code);
  // LINE は、この印が付いたリンクを、LINE の中のブラウザではなく、いつものブラウザで開く
  url.searchParams.set('openExternalBrowser', '1');
  return url.href;
}

// URL の `?gift=` を読む（形が違えば null）
export function readGiftCode(search: string): string | null {
  try {
    const code = new URLSearchParams(search).get('gift') ?? '';
    return CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

// `gift` だけを消した、URL の path + search + hash（ほかの引数は残す）
export function withoutGift(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('gift');
  url.searchParams.delete('openExternalBrowser');
  return url.pathname + url.search + url.hash;
}

// 読んだら、URL から消す（読み込み直しで、また出ないように）
export function clearGift(): void {
  try {
    if (!new URL(window.location.href).searchParams.has('gift')) return;
    window.history.replaceState(null, '', withoutGift(window.location.href));
  } catch {
    // URL を直せなくても、動く
  }
}

// ── アプリの中のブラウザ（LINE・インスタなどが、リンクを自分の中で開くもの）──
// いつものブラウザと、保存（ログイン・服の控え）が別なので、ここで もらうと、いつものクローゼットに入らない。
// Google のログインも、中のブラウザでは断られることがある

// アプリの中のブラウザか（どのアプリか。ちがえば null）
export function inAppBrowser(userAgent: string): string | null {
  const ua = userAgent;
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB|FB4A|Messenger/i.test(ua)) return 'Facebook';
  if (/Twitter/i.test(ua)) return 'X';
  if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) return 'TikTok';
  if (/KAKAOTALK|MicroMessenger|Discord|Slack/i.test(ua)) return 'アプリ';
  if (/Android/i.test(ua) && /; wv\)/.test(ua)) return 'アプリ'; // Android の、アプリの中の画面
  return null;
}

// いつものブラウザで開かせるための URL。Android は intent:（既定のブラウザ）、iPhone・iPad は x-safari-https:（Safari。iOS 17 から）。
// ほかは、そのまま
export function externalUrl(href: string, userAgent: string): string {
  const url = new URL(href);
  if (url.protocol !== 'https:') return href;
  if (/Android/i.test(userAgent)) return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  if (/iPhone|iPad|iPod/i.test(userAgent)) return `x-safari-${href}`;
  return href;
}

// ログインで読み込み直しても、受け取りの窓がもどるように、印を覚える（タブを閉じるまで）
const PENDING_KEY = 'dressup_gift_pending';
export function rememberGift(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(PENDING_KEY, code);
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // 覚えられなくても、動く
  }
}
export function pendingGift(): string | null {
  try {
    const code = sessionStorage.getItem(PENDING_KEY) ?? '';
    return CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}
