/**
 * 「作り直す」: 押すと、直してほしいことを書く欄が出る。書いた内容（空でもよい）と一緒に、作り直しを頼む
 */
import { useState } from 'react';

// サーバーが受け取るコメントの長さ（tools/studio/generate.ts の MAX_COMMENT と同じ）
const MAX_COMMENT = 300;

export function RedoButton({ onRedo, disabled }: { onRedo: (comment: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  if (!open) return <button onClick={() => setOpen(true)} disabled={disabled} data-testid="redo-open">作り直す</button>;
  return (
    <div className="redo-box" data-testid="redo-box">
      <label>
        どこを直すか（AI に伝えます。空のままでも作り直せます）
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={MAX_COMMENT}
          rows={3}
          autoFocus
          placeholder="例: そでを もっと みじかく。リボンは むねの まんなかに 1 つだけ"
          data-testid="redo-comment"
        />
      </label>
      <div className="row small">
        <button className="primary" onClick={() => onRedo(comment.trim())} disabled={disabled} data-testid="redo-go">この内容で作り直す</button>
        <button onClick={() => setOpen(false)} data-testid="redo-cancel">やめる</button>
      </div>
    </div>
  );
}
