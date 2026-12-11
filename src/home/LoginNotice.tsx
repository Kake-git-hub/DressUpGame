/**
 * ログインの結果の知らせ（ホームでもゲームの画面でも、いちばん手前に出す）。見た目は、共有の窓（home.css の home-share-*）に合わせる。
 * 読み込み直しのあとに出すので、App.tsx から、使うときだけ読み込む。
 */
import type { ReactNode } from 'react';
import { Suspense } from 'react';
import './home.css';

// children = 文の下に置くもの（このアプリでの なまえ を きめる欄。v0.89.0）
export function LoginNotice({ message, onClose, children }: { message: string; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="home-share-overlay home-notice-overlay" role="dialog" aria-modal="true" data-testid="login-notice">
      <div className="home-share-panel">
        <p className="home-notice-text">{message}</p>
        {children && <Suspense fallback={null}>{children}</Suspense>}
        <div className="home-share-actions">
          <button className="primary" onClick={onClose} data-testid="login-notice-ok">
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

export default LoginNotice;
