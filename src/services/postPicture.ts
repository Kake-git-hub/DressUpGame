/**
 * アルバムの写真を、このアプリの URL と一緒に、X・Instagram に投稿する（v0.55.0）
 *
 * ブラウザのアプリからは、X や Instagram に、絵をじかに投稿できない（どちらも、そのための口を開けていない）。そこで:
 *   スマホ・タブレット（共有の窓が使える端末）= 絵と文を、共有の窓に渡す → そこで X・Instagram を選ぶ
 *   PC（共有の窓で絵を渡せない端末）       = 絵をダウンロードして、X の投稿画面（文と URL 入り）・Instagram を開く → 絵は、自分で付ける
 * Instagram は、共有の窓から文を受け取らないので、文と URL を、先にコピーしておく（キャプションに貼る）。
 * どちらの絵にも、下に小さく、アプリの名前と URL を入れる（stampPicture。Instagram では、文の URL が押せないため）。
 */
import { downloadPicture } from './savePicture';

export const POST_TEXT = 'きせかえゲームで つくったよ！ #きせかえ #DressUpGame';
export const postCaption = (url: string) => `${POST_TEXT}\n${url}`;
// X の投稿画面（文と URL 入り。絵は付けられない）
export const xIntentUrl = (url: string) => `https://x.com/intent/post?text=${encodeURIComponent(POST_TEXT)}&url=${encodeURIComponent(url)}`;
export const INSTAGRAM_URL = 'https://www.instagram.com/';
// 絵の下に入れる字（https:// と、最後の / は省く）
export const stampLabel = (url: string) => `きせかえゲーム  ${url.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
// 帯の高さ（絵の高さの 6%。小さい絵でも読めるように、36px より低くしない）
export const stampHeight = (pictureHeight: number) => Math.max(36, Math.round(pictureHeight * 0.06));

// 絵の下に、白い帯（アプリの名前と URL）を足した PNG
export async function stampPicture(blob: Blob, url: string): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const band = stampHeight(bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height + band;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('絵を変えられませんでした');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    ctx.fillStyle = '#e8862a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = stampLabel(url);
    let size = Math.round(band * 0.5);
    ctx.font = `bold ${size}px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', 'Yu Gothic', 'Meiryo', sans-serif`;
    // 幅に収まらなければ、字を小さくする
    const width = ctx.measureText(label).width;
    if (width > canvas.width * 0.94) {
      size = Math.max(10, Math.floor((size * canvas.width * 0.94) / width));
      ctx.font = `bold ${size}px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', 'Yu Gothic', 'Meiryo', sans-serif`;
    }
    ctx.fillText(label, canvas.width / 2, bitmap.height + band / 2);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('絵を変えられませんでした'))), 'image/png'));
  } finally {
    bitmap.close();
  }
}

// shared = 共有の窓に渡した／cancelled = 共有の窓を閉じた／opened = 絵をダウンロードして、投稿の画面を開いた（絵は自分で付ける）
export type PostResult = 'shared' | 'cancelled' | 'opened';
export interface PostEnv {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  copy?: (text: string) => Promise<void>;
  open: (url: string) => void;
  download: (blob: Blob, fileName: string) => void;
}
export const browserPostEnv = (): PostEnv => ({
  share: typeof navigator.share === 'function' ? (data) => navigator.share(data) : undefined,
  canShare: typeof navigator.canShare === 'function' ? (data) => navigator.canShare(data) : undefined,
  copy: navigator.clipboard?.writeText ? (text) => navigator.clipboard.writeText(text) : undefined,
  open: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
  download: downloadPicture,
});

// 共有の窓に渡す。渡せない端末なら null（取り消しは cancelled。ほかの失敗も null = ダウンロードの道へ）
async function trySheet(env: PostEnv, data: ShareData): Promise<PostResult | null> {
  try {
    if (!env.share || !env.canShare || !env.canShare(data)) return null;
  } catch {
    return null;
  }
  try {
    await env.share(data);
    return 'shared';
  } catch (error) {
    return (error as Error).name === 'AbortError' ? 'cancelled' : null;
  }
}

// X: 絵と、文 ＋ URL を、共有の窓へ。渡せない端末では、絵をダウンロードして、X の投稿画面（文と URL 入り）を開く
export async function postToX(blob: Blob, fileName: string, url: string, env: PostEnv = browserPostEnv()): Promise<PostResult> {
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  const sheet = await trySheet(env, { files: [file], text: postCaption(url) });
  if (sheet) return sheet;
  env.download(blob, fileName);
  env.open(xIntentUrl(url));
  return 'opened';
}

// Instagram: 文 ＋ URL をコピーしてから、絵だけを共有の窓へ（Instagram は、文を受け取らない）。渡せない端末では、絵をダウンロードして、Instagram を開く
export async function postToInstagram(blob: Blob, fileName: string, url: string, env: PostEnv = browserPostEnv()): Promise<PostResult> {
  await env.copy?.(postCaption(url)).catch(() => undefined);
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  const sheet = await trySheet(env, { files: [file] });
  if (sheet) return sheet;
  env.download(blob, fileName);
  env.open(INSTAGRAM_URL);
  return 'opened';
}
