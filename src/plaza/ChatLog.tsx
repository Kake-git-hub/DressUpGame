/**
 * ひろばの チャットの一覧（v0.96.0）: さいきんの言葉。1 件ごとに、言った子のドールの小さい絵と なまえ と、言葉。自分の言葉は右寄せ。
 * ほかの子の言葉の ⋯ に、つうほう・うけとらない・（作った子だけ）けす
 */
import { useEffect, useRef, useState } from 'react';
import type { PlazaChatLine } from '../cloud/backend';
import { CloseX } from '../components/CloseX';
import { t } from '../i18n/t';

export interface ChatLogProps {
  lines: PlazaChatLine[];
  faces: Map<string, string>; // pid → ドールの絵（画面にいない子は、無い）
  owner: boolean;
  onReport: (line: PlazaChatLine) => void;
  onMute: (line: PlazaChatLine) => void;
  onRemove: (line: PlazaChatLine) => void;
  onClose: () => void;
}

export function ChatLog({ lines, faces, owner, onReport, onMute, onRemove, onClose }: ChatLogProps) {
  const [open, setOpen] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // 新しい言葉が来たら、いちばん下へ
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [lines.length]);
  return (
    <div className="plaza-chat-log plaza-chat-above" data-testid="plaza-chat-log">
      <CloseX onClick={onClose} testId="plaza-chat-log-close" />
      <div className="plaza-chat-lines">
        {lines.length === 0 && <p className="plaza-chat-empty">{t('まだ だれも はなしていないよ')}</p>}
        {lines.map((line) => {
          const face = faces.get(line.pid);
          return (
            <div key={line.id} className={line.mine ? 'plaza-chat-line plaza-chat-mine' : 'plaza-chat-line'} data-testid="plaza-chat-line" data-mine={line.mine ? '1' : '0'}>
              {!line.mine && (face ? <img className="plaza-chat-face" src={face} alt="" draggable={false} /> : <span className="plaza-chat-face plaza-chat-noface">🧸</span>)}
              <p className="plaza-chat-text">
                {!line.mine && line.name && (
                  <span className="plaza-chat-name" data-testid="plaza-chat-name">
                    {line.name}
                  </span>
                )}
                {line.text}
              </p>
              {(!line.mine || owner) && (
                <button type="button" className="plaza-chat-more" onClick={() => setOpen(open === line.id ? null : line.id)} aria-label={t('そのほか')} data-testid="plaza-chat-more">
                  ⋯
                </button>
              )}
              {open === line.id && (
                <div className="plaza-chat-menu" data-testid="plaza-chat-menu">
                  {!line.mine && (
                    <button type="button" onClick={() => (setOpen(null), onReport(line))} data-testid="plaza-chat-report">
                      {t('🚩 つうほう')}
                    </button>
                  )}
                  {!line.mine && (
                    <button type="button" onClick={() => (setOpen(null), onMute(line))} data-testid="plaza-chat-mute">
                      {t('🙅 うけとらない')}
                    </button>
                  )}
                  {owner && (
                    <button type="button" onClick={() => (setOpen(null), onRemove(line))} data-testid="plaza-chat-remove">
                      {t('🗑 けす')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
}
