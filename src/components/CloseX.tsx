/**
 * 画面・札を閉じる ✕（v0.58.0）。どの画面も、閉じるのは右上の ✕ にそろえる。
 * 置き場（親）は position: relative / absolute / fixed にしておく（その右上に出る）
 */
export function CloseX({ onClick, testId, disabled, label = 'とじる' }: { onClick: () => void; testId?: string; disabled?: boolean; label?: string }) {
  return (
    <button type="button" className="close-x" onClick={onClick} disabled={disabled} aria-label={label} data-testid={testId}>
      ✕
    </button>
  );
}
