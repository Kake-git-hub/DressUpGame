/**
 * ひろばの おてがみ（v0.96.0。2 人だけの言葉）: 相手の一覧と、1 人とのやりとり。
 * だれからかは、ドールの絵と なまえ（決めていれば。v0.103.0）で示す。相手が ひろば にいない間は、読めるだけ
 */
import { useEffect, useRef, useState } from 'react';
import type { PlazaMailLine, PlazaMailThread, StudioBackend } from '../cloud/backend';
import { MAIL_MAX } from '../cloud/wire';
import { CloseX } from '../components/CloseX';
import { TalkInput } from './TalkInput';
import { t } from '../i18n/t';

export interface MailBoxProps {
  backend: StudioBackend;
  room: string;
  faces: Map<string, string>; // pid → ドールの絵
  names: Map<string, string>; // pid → なまえ（画面にいない子は、無い）
  start: string | null; // はじめに開く相手（null = 一覧）
  tick: number; // 変わると、読み直す（新しい おてがみ が来た）
  canSend: boolean; // おはなし が切ってない・自分のドールがある
  onRead: () => void; // 読んだ（数を聞き直してもらう）
  onMute: (pid: string) => void;
  onReport: (pid: string) => void;
  onClose: () => void;
}

const Face = ({ src }: { src: string | undefined }) => (src ? <img className="plaza-chat-face" src={src} alt="" draggable={false} /> : <span className="plaza-chat-face plaza-chat-noface">🧸</span>);

export function MailBox({ backend, room, faces, names, start, tick, canSend, onRead, onMute, onReport, onClose }: MailBoxProps) {
  const [who, setWho] = useState<string | null>(start);
  const [threads, setThreads] = useState<PlazaMailThread[] | null>(null);
  const [whoName, setWhoName] = useState<string | undefined>(); // 一覧から開いた相手の なまえ（画面にいない子の分）
  const [lines, setLines] = useState<PlazaMailLine[] | null>(null);
  const [here, setHere] = useState(true);
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const readRef = useRef(onRead);
  useEffect(() => {
    readRef.current = onRead;
  });

  // 読む（開いたとき・相手を変えたとき・新しい おてがみ が来たとき・送ったあと）
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (who === null) {
          const list = await backend.mailList(room);
          if (alive) setThreads(list);
        } else {
          const got = await backend.mailRead(room, who);
          if (!alive) return;
          setLines(got.lines);
          // はじめての相手（まだ 1 通も無い）は、いま目の前にいる子
          setHere(got.here || (got.lines.length === 0 && faces.has(who)));
          readRef.current();
        }
        if (alive) setFailed(false);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend, room, who, faces, tick, reload]);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [lines?.length]);

  if (who === null) {
    return (
      <div className="plaza-chat-log" data-testid="plaza-mail-list">
        <CloseX onClick={onClose} testId="plaza-mail-close" />
        <p className="plaza-mail-title">{t('✉ おてがみ')}</p>
        <div className="plaza-chat-lines">
          {failed && <p className="plaza-chat-empty">{t('うまく いかなかったよ')}</p>}
          {threads?.length === 0 && <p className="plaza-chat-empty">{t('おてがみは まだ ないよ。ドールを おして おくってみてね')}</p>}
          {threads?.map((thread) => (
            <button key={thread.pid} type="button" className="plaza-mail-row" onClick={() => (setLines(null), setWhoName(thread.name), setWho(thread.pid))} data-testid="plaza-mail-row" data-unread={thread.unread}>
              <Face src={faces.get(thread.pid)} />
              <span className="plaza-mail-last">
                {thread.name && <b className="plaza-chat-name">{thread.name}</b>}
                {thread.last.text}
              </span>
              {thread.unread > 0 && <span className="plaza-mail-badge">{thread.unread}</span>}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="plaza-chat-log" data-testid="plaza-mail-thread">
      <CloseX onClick={onClose} testId="plaza-mail-close" />
      <div className="plaza-mail-head">
        <button type="button" className="plaza-card-plain" onClick={() => (setMenu(false), setWho(null))} data-testid="plaza-mail-back">
          ←
        </button>
        <Face src={faces.get(who)} />
        <span className="plaza-mail-name" data-testid="plaza-mail-name">
          {names.get(who) ?? whoName}
        </span>
        <button type="button" className="plaza-card-plain" onClick={() => setMenu(!menu)} aria-label={t('そのほか')} data-testid="plaza-mail-more">
          ⋯
        </button>
        {menu && (
          <div className="plaza-chat-menu" data-testid="plaza-mail-menu">
            <button type="button" onClick={() => (setMenu(false), onReport(who))} data-testid="plaza-mail-report">
              {t('🚩 つうほう')}
            </button>
            <button type="button" onClick={() => (setMenu(false), onMute(who))} data-testid="plaza-mail-mute">
              {t('🙅 うけとらない')}
            </button>
          </div>
        )}
      </div>
      <div className="plaza-chat-lines">
        {failed && <p className="plaza-chat-empty">{t('うまく いかなかったよ')}</p>}
        {lines?.map((line, i) => (
          <div key={`${line.at}-${i}`} className={line.mine ? 'plaza-chat-line plaza-chat-mine' : 'plaza-chat-line'} data-testid="plaza-mail-line" data-mine={line.mine ? '1' : '0'}>
            <p className="plaza-chat-text">{line.text}</p>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {canSend && here ? (
        <TalkInput max={MAIL_MAX} placeholder={t('おてがみを かく…')} send={(text) => backend.mailSend(room, who, text)} onSent={() => setReload((n) => n + 1)} testId="plaza-mail" />
      ) : (
        <p className="plaza-chat-hint" data-testid="plaza-mail-away">
          {here ? t('いまは おくれないよ') : t('いまは いないよ')}
        </p>
      )}
    </div>
  );
}
