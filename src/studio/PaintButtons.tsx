/**
 * 「ペイントソフトで直す」のボタンと、その後の見張り
 *
 * 押すと、絵をファイルに書き出して、PC のペイントソフト（Krita など）で開く。
 * そのあと 1 秒ごとにファイルを見て、上書き保存されていたら、直した絵を取り込む（apply）。
 * 候補カード（ItemCard）と、保存済みの服（一覧）の両方で使う。
 */
import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import type { PaintFormat, PaintSession } from './api';
import { api } from './api';

const POLL_MS = 1000;
// 同じ保存を読めなかったとき、あきらめるまでの回数（保存の途中を読んでしまうことがある）
const MAX_TRIES = 3;

interface Props {
  open: (format: PaintFormat) => Promise<PaintSession>;
  apply: (session: PaintSession) => Promise<void>;
  disabled?: boolean;
  allowPng?: boolean; // PNG 1 枚でも開けるか（前と後ろに分かれた髪は、開けない）
}

export function PaintButtons({ open, apply, disabled, allowPng = true }: Props) {
  const [session, setSession] = useState<PaintSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [appliedAt, setAppliedAt] = useState<string | null>(null);
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
  const start = async (format: PaintFormat) => {
    setBusy(true);
    setError(null);
    setAppliedAt(null);
    try {
      const opened = await open(format);
      setSession(opened);
      setNote(opened.note);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  // 上書き保存を見張る
  useEffect(() => {
    if (!session) return;
    let stopped = false;
    let seen = session.version;
    let tries = 0;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        const { version } = await api.paintVersion(session.id);
        if (stopped || version === seen) return;
        try {
          await applyRef.current(session);
          if (stopped) return;
          seen = version;
          tries = 0;
          setError(null);
          setAppliedAt(new Date().toLocaleTimeString());
        } catch (e) {
          // 保存の途中かもしれないので、何回か読み直す
          if (++tries >= MAX_TRIES) {
            seen = version;
            tries = 0;
          }
          if (!stopped) setError(message(e));
        }
      } catch (e) {
        if (!stopped) setError(message(e));
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [session]);

  if (!session) {
    return (
      <>
        <div className="row small">
          <button onClick={() => void start('ora')} disabled={disabled || busy} title="レイヤー付きのファイル（.ora）を書き出して、Krita で開く。GIMP でも開ける" data-testid="paint-open">
            {busy ? '書き出し中…' : '🖌 ペイントソフトで直す（Krita）'}
          </button>
          {allowPng && (
            <button onClick={() => void start('png')} disabled={disabled || busy} title="服だけの PNG を 1 枚書き出す（.ora を開けないソフト用）" data-testid="paint-open-png">
              PNG で開く
            </button>
          )}
        </div>
        {error && <span className="error" data-testid="paint-error">{error}</span>}
      </>
    );
  }
  const layered = session.file.toLowerCase().endsWith('.ora');
  return (
    <div className="paint" data-testid="paint-session">
      <span>
        {session.app ? `${session.app} で開きました。` : ''}
        {layered ? '「服（ここを直す）」のレイヤーを直して' : '絵を直して（キャンバスの大きさは変えない）'}、<b>上書き保存（Ctrl+S）</b>すると、ここに入ります。
      </span>
      {note && <span className="error">{note}</span>}
      <code data-testid="paint-file">{session.file}</code>
      {appliedAt && <span className="hint" data-testid="paint-applied">✓ 直した絵を取り込みました（{appliedAt}）</span>}
      {error && <span className="error" data-testid="paint-error">{error}</span>}
      <div className="row small">
        <button
          onClick={() =>
            void api
              .paintReopen(session.id)
              .then((r) => setNote(r.note))
              .catch((e: unknown) => setError(message(e)))
          }
          data-testid="paint-reopen"
        >
          もう一度開く
        </button>
        <button onClick={() => setSession(null)} title="ファイルの見張りをやめる（取り込んだ絵は、そのまま残る）" data-testid="paint-stop">
          おわる
        </button>
      </div>
    </div>
  );
}
