/**
 * 「くばる」のリンク（v0.77.0）: ゲームの URL に `?gift={印}` を付ける。開いた人が、受け取りの窓を見る
 */
// 印として通す形（サーバーが作る英数字。偽物の印も通す）
const CODE_RE = /^[A-Za-z0-9_-]{4,100}$/;

// 配るリンク。origin と、アプリの置き場所（/DressUpGame/）から作る
export function giftUrl(origin: string, base: string, code: string): string {
  const url = new URL(base, origin);
  url.searchParams.set('gift', code);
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
