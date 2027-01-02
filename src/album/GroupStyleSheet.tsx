/**
 * 集合写真のポーズと画風を選ぶ札（集合写真 = GroupOrder と、コラボ = CollabOrder で使う）。
 * testid は `${prefix}-style`・`-style-back`・`-pose`・`-pose-text`・`-look`・`-style-make`
 */
import type { ReactNode } from 'react';
import { CloseX } from '../components/CloseX';
import { POSE_TEXT_MAX } from '../cloud/wire';
import type { GroupPoseId, PhotoLookId } from '../cloud/wire';
import { LOOK_TILES, LOOK_TITLE } from '../pose/looks';
import { GROUP_POSE_TILES } from './groupStyles';
import { t } from '../i18n/t';

export interface GroupStyleSheetProps {
  prefix: string;
  pose: GroupPoseId;
  poseText: string;
  look: PhotoLookId;
  canLook: boolean; // 画風を知っているサーバーか（知らなければ、出さない）
  onPose: (pose: GroupPoseId) => void;
  onPoseText: (text: string) => void;
  onLook: (look: PhotoLookId) => void;
  onBack: () => void;
  onMake: () => void;
  canMake: boolean;
  makeLabel: ReactNode;
  note?: ReactNode; // 「つくる」の上に出す、ひとこと
  inert?: boolean;
}

export function GroupStyleSheet({ prefix, pose, poseText, look, canLook, onPose, onPoseText, onLook, onBack, onMake, canMake, makeLabel, note, inert }: GroupStyleSheetProps) {
  return (
    <div className="album-confirm album-style" data-testid={`${prefix}-style`} inert={inert}>
      <div className="album-confirm-card album-style-card">
        <CloseX onClick={onBack} testId={`${prefix}-style-back`} label={t('もどる')} />
        <div className="album-style-tiles" role="group" aria-label={t('ポーズ')}>
          {GROUP_POSE_TILES.map((tile) => (
            <button key={tile.id} type="button" className="album-style-tile" aria-pressed={pose === tile.id} onClick={() => onPose(tile.id)} data-testid={`${prefix}-pose`} data-pose={tile.id}>
              <span className="album-style-emoji" aria-hidden="true">{tile.emoji}</span>
              <span>{t(tile.label)}</span>
            </button>
          ))}
        </div>
        {pose === 'custom' && (
          <input className="album-style-text" value={poseText} maxLength={POSE_TEXT_MAX} onChange={(e) => onPoseText(e.target.value)} placeholder={t('れい: うみで みんなで てを つないで ジャンプ')} aria-label={t('ポーズ')} data-testid={`${prefix}-pose-text`} />
        )}
        {canLook && (
          <>
            <p className="album-look-title">{t(LOOK_TITLE)}</p>
            <div className="album-look-tiles" role="group" aria-label={t(LOOK_TITLE)}>
              {LOOK_TILES.map((tile) => (
                <button key={tile.id} type="button" className="album-style-tile album-look-tile" aria-pressed={look === tile.id} onClick={() => onLook(tile.id)} data-testid={`${prefix}-look`} data-look={tile.id}>
                  <span className="album-style-emoji" aria-hidden="true">{tile.emoji}</span>
                  <span>{t(tile.label)}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {note}
        <div className="album-confirm-row">
          <button type="button" className="primary" onClick={onMake} disabled={!canMake} data-testid={`${prefix}-style-make`}>
            {makeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
