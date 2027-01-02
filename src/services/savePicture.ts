/**
 * 絵の保存:
 *   savePicture     = Web Share が使えれば共有（iOS / iPadOS Safari）、取り消しは何もしない、だめならダウンロード（ゲームの 📷「そのまま」）
 *   downloadPicture = 共有の窓を通さず、そのままダウンロード（アルバムの「ダウンロード」）
 *   canSharePicture = 共有の窓が使える端末か（アルバムの「きょうゆう」を出すか）
 */
import { t } from '../i18n/core';
const sharable = (file: File) => typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

export function canSharePicture(): boolean {
  try {
    return sharable(new File([new Blob()], 'a.png', { type: 'image/png' }));
  } catch {
    return false;
  }
}

export function downloadPicture(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = fileName;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function savePicture(blob: Blob, fileName: string): Promise<void> {
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  if (sharable(file)) {
    try {
      await navigator.share({ files: [file] });
      return; // 共有成功
    } catch (shareError) {
      // ユーザーがキャンセルした場合は何もしない
      if ((shareError as Error).name === 'AbortError') return;
      // その他のエラーはダウンロードへ
    }
  }
  // フォールバック: 従来のダウンロード方式
  downloadPicture(blob, fileName);
}

// どんな形式の絵でも PNG にする（すでに PNG ならそのまま）
export async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('えを かえられなかったよ'));
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => (out ? resolve(out) : reject(new Error(t('えを かえられなかったよ')))), 'image/png'));
  } finally {
    bitmap.close();
  }
}
