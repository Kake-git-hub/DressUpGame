/**
 * 「つくる」を出していない端末に、支払いから戻ってきたとき（?pay=done / cancel）の、小さな知らせ。
 * 「チケット」の画面は、出さない。裏側（サーバー）にも、つながない。ゲームの上に、文を出すだけ。
 */
import { CloseX } from '../components/CloseX';
import { useState } from 'react';
import { inLang } from '../i18n/t';
import './shop.css';

const TEXT = inLang({
  done: 'お支払いは うけつけました。ホーム画面の アプリで 「チケット」を ひらくと、チケットが ふえています',
  cancel: 'お支払いを やめました',
});

export function PayNotice({ kind }: { kind: 'done' | 'cancel' }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div className="shop-overlay" data-testid="pay-notice-plain">
      <div className="shop-panel studio-panel">
        <CloseX onClick={() => setOpen(false)} testId="pay-notice-plain-close" />
        <p>{TEXT[kind]}</p>
      </div>
    </div>
  );
}
