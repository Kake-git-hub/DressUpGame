/**
 * 服が届いた演出: クローゼットのとびらが開いて、光の中から、ドールが着た服が出る。
 * 仕事 1 つにつき 1 回（セットは、全部を着た絵で 1 回）。1 点もできなかった仕事は、とびらは出さず、知らせだけ出す。
 */
import { CloseX } from '../components/CloseX';
import { useEffect } from 'react';
import { useItemLayers } from '../cloud/itemLayers';
import { Stage } from '../cloud/Stage';
import { playArriveSound } from '../services/sound';
import type { RevealView } from './revealView';
import { t } from '../i18n/t';

export interface RevealProps {
  view: RevealView;
  art?: { deliver?: string }; // 届けてくれる人の絵（無ければ、出さない。洋服屋さん・写真屋さん）
  canTryOn: boolean;
  onTryOn: () => void;
  onOpenCloset: () => void;
  onOpenAlbum: () => void; // ポーズの絵が届いたとき: アルバムを開く
  albumLabel?: string; // 「アルバムで みる」の代わりの文（コラボの途中は「コラボに もどる」。v0.107.0）
  onClose: () => void;
}

const stageSize = () => Math.max(150, Math.min(300, Math.floor(Math.min(window.innerWidth * 0.56, window.innerHeight * 0.4))));

export function Reveal({ view, art, canTryOn, onTryOn, onOpenCloset, onOpenAlbum, albumLabel = t('アルバムで みる'), onClose }: RevealProps) {
  const layers = useItemLayers(view.items);
  const arrived = view.kind === 'arrived';
  useEffect(() => {
    if (arrived) playArriveSound();
  }, [arrived]);
  const size = stageSize();

  return (
    <div className="reveal" data-testid="reveal" data-kind={view.kind} role="dialog" aria-modal="true">
      <div className="reveal-card">
        <CloseX onClick={onClose} testId="reveal-close" />
        {arrived ? (
          <>
            <h2 className="reveal-title">
              {/* せまい画面で 2 行になるときは、「…が」と「とどいたよ！」の間で折り返す（v0.84.0） */}
              <span className="reveal-title-part">
                <span aria-hidden="true">✨</span> {view.pose ? t('あたらしい しゃしんが') : view.background ? t('あたらしい はいけいが') : t('あたらしい ふくが')}
              </span>{' '}
              <span className="reveal-title-part">
                {t('とどいたよ！')}{' '}<span aria-hidden="true">✨</span>
              </span>
            </h2>
            <div className="reveal-scene">
              <div className="reveal-closet" style={{ width: size + 32 }}>
                <div className="reveal-light" aria-hidden="true" />
                <div className="reveal-inside">
                  {/* 背景・ポーズの絵は、ドールに着せずに、絵だけを見せる */}
                  <Stage doll={view.background || view.pose ? null : view.doll} layers={layers} size={size} testId="reveal-stage" />
                </div>
                <div className="reveal-door left" aria-hidden="true" />
                <div className="reveal-door right" aria-hidden="true" />
              </div>
              {/* 服を届けてくれた店員（クローゼットのとなり） */}
              {art?.deliver && <img className="reveal-clerk" src={art.deliver} alt="" draggable={false} style={{ height: Math.round(size * 0.92) }} />}
            </div>
            <p className="reveal-name" data-testid="reveal-name">
              {view.title}
            </p>
          </>
        ) : (
          <h2 className="reveal-title sorry">{t('つくれなかったよ')}</h2>
        )}

        {arrived &&
          view.warnings.map((note, i) => (
            <p key={`w${i}`} className="reveal-reason" data-testid="reveal-warning">
              {t('ちゅうい: {note}', { note })}
            </p>
          ))}
        {view.failed.map((failed, i) => (
          <div key={i} className="reveal-failed-box">
            <p className="reveal-failed" data-testid="reveal-failed">
              {failed.noRefund ? failed.note || t('つくれなかったよ') : t('{n}チケットは もどしたよ', { n: arrived ? t('{label}は つくれなかったよ。', { label: failed.label }) : `${failed.label}: ` })}
            </p>
            {/* 理由・案内（くわしい理由は、サーバーが子ども向けの案内に替えて返す。tools/cloud/failureLog.ts の publicNotes） */}
            {failed.note && !failed.noRefund && (
              <p className="reveal-reason" data-testid="reveal-reason">
                {failed.note}
              </p>
            )}
          </div>
        ))}
        {view.missing > 0 && arrived && (
          <p className="reveal-failed" data-testid="reveal-store-failed">
            {t('まだ この たんまつに とどいていないよ。アプリを ひらきなおすと とどくよ')}
          </p>
        )}

        <div className="reveal-buttons">
          {arrived && !view.pose && canTryOn && (
            <button type="button" className="primary" onClick={onTryOn} data-testid="reveal-try">
              {view.background ? t('つかってみる') : t('きせてみる')}
            </button>
          )}
          {arrived && !view.pose && (
            <button type="button" onClick={onOpenCloset} data-testid="reveal-closet">
              {t('クローゼットをみる')}
            </button>
          )}
          {arrived && view.pose && (
            <button type="button" className="primary" onClick={onOpenAlbum} data-testid="reveal-album">
              {albumLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
