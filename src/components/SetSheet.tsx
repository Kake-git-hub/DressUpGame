/**
 * じぶんのセットの札（v0.71.0）: いま着ている服を、名前を付けてセットに登録する・前のセットに上書きする・セットを消す。
 * もとからあるセット（つくった・もらった・公開のセット）にも、上書きできる（v0.72.4。代わりのセットを覚える。「もとに もどす」で、もとのセット）。
 * あそぶ画面の、セットの一覧のいちばん左の「＋」で開く。
 */
import { useState } from 'react';
import { CloseX } from './CloseX';
import { OUTFIT_NAME_MAX } from '../cloud/wire';
import type { UserOutfit } from '../cloud/wire';
import { t } from '../i18n/t';

export interface SetSheetProps {
  sets: UserOutfit[]; // このドールの、じぶんのセット（新しい順）
  // もとからあるセット（メニューに出ているもの）。overwritten = じぶんの服で上書きしてある
  ready?: { id: string; name: string; overwritten: boolean }[];
  onOverwriteReady?: (setId: string) => void;
  onRestoreReady?: (setId: string) => void;
  canSave: boolean; // 服を 1 点でも着ている
  defaultName: string;
  error: string | null; // 登録できなかった理由（上限など）
  onRegister: (name: string) => void;
  onOverwrite: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function SetSheet({ sets, ready = [], onOverwriteReady, onRestoreReady, canSave, defaultName, error, onRegister, onOverwrite, onDelete, onClose }: SetSheetProps) {
  const [name, setName] = useState(defaultName);
  // 上書き・消すは、もう一度たずねる（押しまちがいで、覚えた服を失わないように）
  const [asking, setAsking] = useState<{ id: string; kind: 'overwrite' | 'delete' } | null>(null);
  const [askingReady, setAskingReady] = useState<{ id: string; kind: 'overwrite' | 'restore' } | null>(null);
  const typed = name.trim();
  return (
    <div className="set-sheet-overlay" role="dialog" aria-modal="true" aria-label={t('セットに とうろく')} data-testid="set-sheet" onClick={onClose}>
      <div className="set-sheet" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={onClose} testId="set-sheet-close" />
        <h2 className="set-sheet-title">{t('セットに とうろく')}</h2>
        <p className="set-sheet-lead">{canSave ? t('いま きている ふくを、セットに おぼえるよ') : t('ふくを きせてから、とうろくしてね。')}</p>
        <form
          className="set-sheet-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSave && typed) onRegister(typed);
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={OUTFIT_NAME_MAX} aria-label={t('セットの なまえ')} placeholder={t('セットの なまえ')} data-testid="set-sheet-name" />
          <button type="submit" className="primary" disabled={!canSave || !typed} data-testid="set-sheet-register">
            {t('＋ とうろく')}
          </button>
        </form>
        {error && (
          <p className="set-sheet-error" role="alert" data-testid="set-sheet-error">
            {error}
          </p>
        )}
        {sets.length > 0 && (
          <>
            <h3 className="set-sheet-sub">{t('じぶんの セット')}</h3>
            <ul className="set-sheet-list">
              {sets.map((set) => (
                <li key={set.id} data-testid="set-sheet-row">
                  <span className="set-sheet-name">{t(set.name)}</span>
                  {asking?.id === set.id ? (
                    <span className="set-sheet-ask">
                      <span>{asking.kind === 'delete' ? t('けす？') : t('うわがき する？')}</span>
                      <button
                        type="button"
                        className={asking.kind === 'delete' ? 'danger' : 'primary'}
                        onClick={() => {
                          setAsking(null);
                          if (asking.kind === 'delete') onDelete(set.id);
                          else onOverwrite(set.id);
                        }}
                        data-testid="set-sheet-yes"
                      >
                        {t('はい')}
                      </button>
                      <button type="button" onClick={() => setAsking(null)} data-testid="set-sheet-no">
                        {t('やめる')}
                      </button>
                    </span>
                  ) : (
                    <span className="set-sheet-actions">
                      <button type="button" disabled={!canSave} onClick={() => setAsking({ id: set.id, kind: 'overwrite' })} data-testid="set-sheet-overwrite">
                        {t('うわがき')}
                      </button>
                      <button type="button" onClick={() => setAsking({ id: set.id, kind: 'delete' })} data-testid="set-sheet-delete">
                        {t('けす')}
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {ready.length > 0 && onOverwriteReady && (
          <>
            <h3 className="set-sheet-sub">{t('もとから ある セット')}</h3>
            <ul className="set-sheet-list">
              {ready.map((set) => (
                <li key={set.id} data-testid="set-sheet-ready" data-overwritten={set.overwritten ? 'true' : undefined}>
                  <span className="set-sheet-name">
                    {t(set.name)}
                    {set.overwritten && <small className="set-sheet-mark">{t('（うわがき ずみ）')}</small>}
                  </span>
                  {askingReady?.id === set.id ? (
                    <span className="set-sheet-ask">
                      <span>{askingReady.kind === 'restore' ? t('もとに もどす？') : t('うわがき する？')}</span>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          setAskingReady(null);
                          if (askingReady.kind === 'restore') onRestoreReady?.(set.id);
                          else onOverwriteReady(set.id);
                        }}
                        data-testid="set-sheet-ready-yes"
                      >
                        {t('はい')}
                      </button>
                      <button type="button" onClick={() => setAskingReady(null)} data-testid="set-sheet-ready-no">
                        {t('やめる')}
                      </button>
                    </span>
                  ) : (
                    <span className="set-sheet-actions">
                      <button type="button" disabled={!canSave} onClick={() => setAskingReady({ id: set.id, kind: 'overwrite' })} data-testid="set-sheet-ready-overwrite">
                        {t('うわがき')}
                      </button>
                      {set.overwritten && onRestoreReady && (
                        <button type="button" onClick={() => setAskingReady({ id: set.id, kind: 'restore' })} data-testid="set-sheet-ready-restore">
                          {t('もとに もどす')}
                        </button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

export default SetSheet;
