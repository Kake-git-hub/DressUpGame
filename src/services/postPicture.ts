/**
 * アルバムの写真を、このアプリの URL と一緒に、X・Instagram に投稿する（v0.55.0）
 *
 * ブラウザのアプリからは、X や Instagram に、絵をじかに投稿できない（どちらも、そのための口を開けていない）。そこで:
 *   スマホ・タブレット（共有の窓が使える端末）= 絵と文を、共有の窓に渡す → そこで X・Instagram を選ぶ
 *   PC（共有の窓で絵を渡せない端末）       = 絵をダウンロードして、X の投稿画面（文と URL 入り）・Instagram を開く → 絵は、自分で付ける
 * Instagram は、共有の窓から文を受け取らず、キャプションの URL も押せない。押せるリンクは、ストーリーズの「リンク」スタンプだけなので、
 * URL だけを、先にコピーしておく（スタンプに、そのまま貼れる）。
 * どちらの絵にも、下の帯に、アプリの名前・URL・URL の QR コードを入れる（stampPicture）。
 */
import qrcode from 'qrcode-generator';
import { downloadPicture } from './savePicture';
import { t } from '../i18n/core';

export const POST_TEXT = 'きせかえアプリで つくったよ！ #きせかえ #DressUpGame';
export const postCaption = (url: string) => `${t(POST_TEXT)}\n${url}`;
// X の投稿画面（文と URL 入り。絵は付けられない）
export const xIntentUrl = (url: string) => `https://x.com/intent/post?text=${encodeURIComponent(t(POST_TEXT))}&url=${encodeURIComponent(url)}`;
export const INSTAGRAM_URL = 'https://www.instagram.com/';
// 絵の下の帯に入れる字: アプリの名前と、URL（https:// と、最後の / は省く）
export const STAMP_NAME = 'きせかえアプリ';
export const stampAddress = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
// 帯の高さ（絵の高さの 12%。QR コードが読める大きさにするため、120px より低くしない）
export const stampHeight = (pictureHeight: number) => Math.max(120, Math.round(pictureHeight * 0.12));
// QR コードのます目（true = 黒）。まわりの白いふちは、入っていない
export function qrCells(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, row) => Array.from({ length: n }, (_, col) => qr.isDark(row, col)));
}
// QR コードのまわりにあける、白いふち（ます目の数。少ないと、読めない）
const QR_QUIET = 3;

// 絵の下に、白い帯（左に、アプリの名前と URL。右に、URL の QR コード）を足した PNG
export async function stampPicture(blob: Blob, url: string): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const band = stampHeight(bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height + band;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('えを かえられなかったよ'));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    // QR コード: 帯の右はしに、ます目がぴったりの画素になる大きさで
    const cells = qrCells(url);
    const cell = Math.max(1, Math.floor(band / (cells.length + QR_QUIET * 2)));
    const qrSide = cell * (cells.length + QR_QUIET * 2);
    const qrLeft = canvas.width - qrSide - Math.round((band - qrSide) / 2);
    const qrTop = bitmap.height + Math.round((band - qrSide) / 2);
    ctx.fillStyle = '#000000';
    cells.forEach((row, r) => row.forEach((dark, c) => dark && ctx.fillRect(qrLeft + (QR_QUIET + c) * cell, qrTop + (QR_QUIET + r) * cell, cell, cell)));
    // 字: QR コードの左の幅に、2 行（名前・URL）。収まらなければ、小さくする
    const room = qrLeft - band * 0.2;
    const family = "'Hiragino Maru Gothic ProN', 'Hiragino Sans', 'Yu Gothic', 'Meiryo', sans-serif";
    const line = (text: string, size: number, y: number, color: string) => {
      ctx.font = `bold ${size}px ${family}`;
      const width = ctx.measureText(text).width;
      if (width > room) ctx.font = `bold ${Math.max(9, Math.floor((size * room) / width))}px ${family}`;
      ctx.fillStyle = color;
      ctx.fillText(text, band * 0.1 + room / 2, y);
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    line(t(STAMP_NAME), Math.round(band * 0.28), bitmap.height + band * 0.32, '#e8862a');
    line(stampAddress(url), Math.round(band * 0.2), bitmap.height + band * 0.68, '#4a4050');
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => (out ? resolve(out) : reject(new Error(t('えを かえられなかったよ')))), 'image/png'));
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

// Instagram: URL だけをコピーしてから（ストーリーズの「リンク」スタンプに、そのまま貼れる）、絵だけを共有の窓へ（Instagram は、文を受け取らない）。渡せない端末では、絵をダウンロードして、Instagram を開く
export async function postToInstagram(blob: Blob, fileName: string, url: string, env: PostEnv = browserPostEnv()): Promise<PostResult> {
  await env.copy?.(url).catch(() => undefined);
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  const sheet = await trySheet(env, { files: [file] });
  if (sheet) return sheet;
  env.download(blob, fileName);
  env.open(INSTAGRAM_URL);
  return 'opened';
}
