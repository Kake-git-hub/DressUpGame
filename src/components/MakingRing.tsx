/**
 * 作りかけの品目の「進み具合の円」（v0.58.0）。できあがると服・背景・写真が入る所に、タイルと同じ大きさで出す。
 * 円は、時間とともに少しずつ進む（cloud/making の見積もり）。順番待ちの間は、うすく回る。
 */
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { makingProgress } from '../cloud/making';
import type { MakingSlot } from '../cloud/making';
import { t } from '../i18n/t';
import './making.css';

const TICK_MS = 500;

function useNow(tickMs = TICK_MS): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), tickMs);
    return () => window.clearInterval(timer);
  }, [tickMs]);
  return now;
}

interface MakingRingProps {
  slot: Pick<MakingSlot, 'kind' | 'status' | 'startedAt'>;
  size?: number; // 円の直径（px）。無ければ、入れ物いっぱい
}

export function MakingRing({ slot, size }: MakingRingProps) {
  const now = useNow();
  const progress = makingProgress(slot, now);
  const r = 15.5;
  const length = 2 * Math.PI * r;
  const style: CSSProperties | undefined = size ? { width: size, height: size } : undefined;
  return (
    <span className="making-ring" style={style} role="progressbar" aria-label={t('つくっています')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} data-testid="making-ring" data-status={slot.status}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="making-ring-track" cx="18" cy="18" r={r} />
        <circle className="making-ring-bar" cx="18" cy="18" r={r} strokeDasharray={`${length * progress} ${length}`} transform="rotate(-90 18 18)" />
      </svg>
    </span>
  );
}

// タイルの形の入れ物（服の一覧・背景の一覧・アルバム・クローゼットで、できた絵が入る所に置く）
export function MakingTile({ slot, size, className, ringSize }: MakingRingProps & { className?: string; ringSize?: number }) {
  return (
    <div className={`making-tile${className ? ` ${className}` : ''}`} style={size ? { width: size, height: size } : undefined} data-testid="making-tile" data-kind={slot.kind}>
      <MakingRing slot={slot} size={ringSize} />
    </div>
  );
}
