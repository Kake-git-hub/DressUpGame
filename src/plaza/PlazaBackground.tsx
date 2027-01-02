/**
 * ひろばの「はいけい」の札（v0.92.0。作った子だけ）: なし／手持ちの「はいけい」から選ぶ／あたらしく つくる（チケット 1 枚）
 * v0.93.0: 「あたらしく つくる」は、「つくる」と同じ画面（テーマ → え → かくにん）を開く。ここには、テーマの欄を置かない
 */
import { useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { CloseX } from '../components/CloseX';
import { t } from '../i18n/t';

export interface PlazaBackgroundChoice {
  id: string;
  name: string;
  thumbnailUrl: string;
}
export interface PlazaBackgroundProps {
  backend: StudioBackend;
  backgrounds: PlazaBackgroundChoice[]; // 手持ちの「はいけい」（自分で作った分）
  onChanged: () => void; // 背景が変わった
  onMake?: () => void; // 「あたらしく つくる」（無ければ、出さない）
  onGone: () => void; // ひろばが、もう無い
  onClose: () => void;
}

export function PlazaBackground({ backend, backgrounds, onChanged, onMake, onGone, onClose }: PlazaBackgroundProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (itemId: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const status = await backend.roomBackground(itemId);
      if (status === 'ok') onChanged();
      else if (status === 'gone') onGone();
      else setError(t('この えは、つかえないよ'));
    } catch {
      setError(t('うまく いかなかったよ'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="plaza-sheet-overlay plaza-over" onClick={() => !busy && onClose()} data-testid="plaza-bg-sheet">
      <div className="plaza-sheet plaza-bg-sheet close-x-host" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={onClose} testId="plaza-bg-close" disabled={busy} />
        <h3>{t('ひろばの はいけい')}</h3>
        <div className="plaza-bg-tiles">
          <button type="button" className="plaza-bg-tile" onClick={() => void pick(null)} disabled={busy} data-testid="plaza-bg-none">
            <span className="plaza-bg-plain" aria-hidden="true" />
            <span>{t('なし')}</span>
          </button>
          {backgrounds.map((bg) => (
            <button type="button" className="plaza-bg-tile" key={bg.id} onClick={() => void pick(bg.id)} disabled={busy} data-testid="plaza-bg-item">
              <img src={bg.thumbnailUrl} alt="" />
              <span>{t(bg.name)}</span>
            </button>
          ))}
        </div>
        {onMake && (
          <button type="button" className="plaza-sheet-button" onClick={onMake} disabled={busy} data-testid="plaza-bg-make">
            {t('✨ あたらしく つくる（🎫1）')}
          </button>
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
