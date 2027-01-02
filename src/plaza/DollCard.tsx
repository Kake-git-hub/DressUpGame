/**
 * ひろばのドールを押したときの札（v0.96.0）: もらったハートの数・ハートを贈る・おてがみ・おおきく みる。
 * ⋯ の中に、うけとらない・つうほう・（作った子だけ）ひろばから だす
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { cardSpot } from './talk';
import { t } from '../i18n/t';

export interface DollCardProps {
  // ドールの頭の場所（画面の中の座標）と、画面の大きさ
  x: number;
  top: number;
  width: number;
  height: number;
  name?: string; // その子の なまえ（v0.103.0）
  hearts: number;
  mine: boolean;
  onHeart?: () => void; // ハートを贈る（自分のドール・贈れないときは、無い）
  onMail?: () => void; // おてがみ（フレンドひろば で、言葉を使えるときだけ）
  onZoom?: () => void;
  onMute?: () => void;
  onReport?: () => void;
  reportsPicture?: boolean; // 通報に、絵と なまえ も付く（v0.111.0）
  onOut?: () => void; // 作った子だけ
  onClose: () => void;
}

export function DollCard({ x, top, width, height, name, hearts, mine, onHeart, onMail, onZoom, onMute, onReport, reportsPicture, onOut, onClose }: DollCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  // 札の大きさを測ってから、はみ出さない場所へ置く
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const spot = cardSpot(x, top, width, height, el.offsetWidth || 180, el.offsetHeight || 200);
    el.style.left = `${spot.left}px`;
    el.style.top = `${spot.top}px`;
    el.style.visibility = 'visible';
  }, [x, top, width, height, more]);
  const hasMore = onMute || onReport || onOut;
  return (
    <div className="plaza-card-layer" onPointerDown={onClose} data-testid="plaza-card-layer">
      <div ref={ref} className="plaza-card" style={{ left: 0, top: 0, visibility: 'hidden' }} onPointerDown={(event) => event.stopPropagation()} data-testid="plaza-card">
        {name && (
          <p className="plaza-card-name" data-testid="plaza-card-name">
            {name}
          </p>
        )}
        <p className="plaza-card-hearts" data-testid="plaza-card-hearts">
          ♥ {hearts}
        </p>
        {!more && (
          <>
            {!mine && onHeart && (
              <button type="button" onClick={onHeart} data-testid="plaza-card-heart">
                {t('♥ ハート')}
              </button>
            )}
            {!mine && onMail && (
              <button type="button" onClick={onMail} data-testid="plaza-card-mail">
                {t('✉ おてがみ')}
              </button>
            )}
            {!mine && onZoom && (
              <button type="button" onClick={onZoom} data-testid="plaza-card-zoom">
                {t('🔍 おおきく みる')}
              </button>
            )}
            {!mine && hasMore && (
              <button type="button" className="plaza-card-plain" onClick={() => setMore(true)} aria-label={t('そのほか')} data-testid="plaza-card-more">
                ⋯
              </button>
            )}
          </>
        )}
        {more && (
          <>
            {onMute && (
              <button type="button" onClick={onMute} data-testid="plaza-card-mute">
                {t('🙅 うけとらない')}
              </button>
            )}
            {onReport && (
              <button type="button" onClick={onReport} data-testid="plaza-card-report">
                🚩 {reportsPicture ? t('つうほう（え・なまえ・ことば）') : t('つうほう')}
              </button>
            )}
            {onOut && (
              <button type="button" onClick={onOut} data-testid="plaza-card-out">
                {t('🚪 ひろばから だす')}
              </button>
            )}
            <button type="button" className="plaza-card-plain" onClick={() => setMore(false)} data-testid="plaza-card-back">
              {t('← もどる')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
