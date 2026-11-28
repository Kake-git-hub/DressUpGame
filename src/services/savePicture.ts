/**
 * 絵の保存: Web Share が使えれば共有（iOS / iPadOS Safari）、取り消しは何もしない、だめならダウンロード
 */
export async function savePicture(blob: Blob, fileName: string): Promise<void> {
  if (navigator.share && navigator.canShare) {
    const file = new File([blob], fileName, { type: blob.type || 'image/png' });
    const shareData = { files: [file] };
    if (navigator.canShare(shareData)) {
      try {
        await navigator.share(shareData);
        return; // 共有成功
      } catch (shareError) {
        // ユーザーがキャンセルした場合は何もしない
        if ((shareError as Error).name === 'AbortError') return;
        // その他のエラーはダウンロードへ
      }
    }
  }
  // フォールバック: 従来のダウンロード方式
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = fileName;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
    if (!ctx) throw new Error('絵を変えられませんでした');
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('絵を変えられませんでした'))), 'image/png'));
  } finally {
    bitmap.close();
  }
}
