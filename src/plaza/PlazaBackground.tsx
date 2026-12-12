/**
 * ひろばの「はいけい」の札（v0.91.0。作った子だけ）: なし／手持ちの「はいけい」から選ぶ／あたらしく つくる（チケット 1 枚）
 */
import { useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { StudioBackend } from '../cloud/backend';
import { CloseX } from '../components/CloseX';
import { DEFAULT_STYLE_ID } from '../studio/stylePresets';

export const PLAZA_THEME_MAX = 60;
export interface PlazaBackgroundChoice {
  id: string;
  name: string;
  thumbnailUrl: string;
}
export interface PlazaBackgroundProps {
  backend: StudioBackend;
  backgrounds: PlazaBackgroundChoice[]; // 手持ちの「はいけい」（自分で作った分）
  dollId: string | null; // 作る背景を入れておくドール（無ければ、作れない）
  onChanged: () => void; // 背景が変わった
  onMaking: (jobId: string) => void; // 作り始めた
  onGone: () => void; // ひろばが、もう無い
  onClose: () => void;
}

export function PlazaBackground({ backend, backgrounds, dollId, onChanged, onMaking, onGone, onClose }: PlazaBackgroundProps) {
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pick = async (itemId: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const status = await backend.roomBackground(itemId);
      if (status === 'ok') onChanged();
      else if (status === 'gone') onGone();
      else setError('この えは、つかえないよ');
    } catch {
      setError('うまく いかなかったよ');
    } finally {
      setBusy(false);
    }
  };
  const make = async () => {
    const text = theme.trim();
    if (busy || !text || !dollId) return;
    setBusy(true);
    setError(null);
    try {
      const { jobId } = await backend.startJob({ dollId, theme: text, styleId: DEFAULT_STYLE_ID, target: { kind: 'background', plaza: true } });
      onMaking(jobId);
    } catch (e) {
      const code = e instanceof BackendError ? e.code : 'unknown';
      setError(code === 'no-tickets' ? 'チケットが たりないよ' : code === 'limit' ? 'きょうは、もう つくれないよ' : code === 'old-server' ? 'いまは、つくれないよ' : 'うまく いかなかったよ');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="plaza-sheet-overlay plaza-over" onClick={() => !busy && onClose()} data-testid="plaza-bg-sheet">
      <div className="plaza-sheet plaza-bg-sheet close-x-host" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={onClose} testId="plaza-bg-close" disabled={busy} />
        <h3>ひろばの はいけい</h3>
        <div className="plaza-bg-tiles">
          <button type="button" className="plaza-bg-tile" onClick={() => void pick(null)} disabled={busy} data-testid="plaza-bg-none">
            <span className="plaza-bg-plain" aria-hidden="true" />
            <span>なし</span>
          </button>
          {backgrounds.map((bg) => (
            <button type="button" className="plaza-bg-tile" key={bg.id} onClick={() => void pick(bg.id)} disabled={busy} data-testid="plaza-bg-item">
              <img src={bg.thumbnailUrl} alt="" />
              <span>{bg.name}</span>
            </button>
          ))}
        </div>
        {dollId && (
          <form
            className="plaza-bg-make"
            onSubmit={(e) => {
              e.preventDefault();
              void make();
            }}
          >
            <label htmlFor="plaza-bg-theme">あたらしく つくる（どんな ばしょ？）</label>
            <input id="plaza-bg-theme" value={theme} onChange={(e) => setTheme(e.target.value)} maxLength={PLAZA_THEME_MAX} placeholder="うみ、おしろ、ゆきの まち…" data-testid="plaza-bg-theme" />
            <button type="submit" className="plaza-sheet-button" disabled={busy || !theme.trim()} data-testid="plaza-bg-make">
              🎫1 つくる
            </button>
          </form>
        )}
        {error && (
          <p className="plaza-sheet-error" data-testid="plaza-bg-error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
