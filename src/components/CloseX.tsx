
import { t } from '../i18n/t';/**
 * 画面・札を閉じる ✕（v0.58.0）。どの画面も、閉じるのは右上の ✕ にそろえる。
 * ホームへ戻るボタンだけは、絵を 🏠 にする（v0.84.0。home）。
 * 置き場（親）は position: relative / absolute / fixed にしておく（その右上に出る）
 */
export function CloseX({ onClick, testId, disabled, home = false, label = home ? t('ホームへ') : t('とじる') }: { onClick: () => void; testId?: string; disabled?: boolean; home?: boolean; label?: string }) {
  return (
    <button type="button" className="close-x" onClick={onClick} disabled={disabled} aria-label={label} data-testid={testId}>
      {home ? '🏠' : '✕'}
    </button>
  );
}
