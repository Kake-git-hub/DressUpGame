/**
 * この端末の利用者コードの覚え（限定公開の服・背景を、起動のときから出すため）
 *
 * サーバーにつないだときに覚える（App.tsx）。つないだことの無い端末には、無い（限定公開の服は出ない）。
 */
export const VIEWER_KEY = 'dressup_viewer_code';

export function readViewerCode(): string | null {
  try {
    return localStorage.getItem(VIEWER_KEY) || null;
  } catch {
    return null;
  }
}

export function saveViewerCode(code: string): void {
  try {
    localStorage.setItem(VIEWER_KEY, code);
  } catch {
    // 覚えられなくても動く（つなぐたびに、出し直す）
  }
}
