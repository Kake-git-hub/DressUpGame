/**
 * コラボをさそう画面（v0.80.0。v0.90.0 から、リンク・QR ではなく、数字 4 けたのコード）: 自分の写真と、コード・「おくる」（端末の共有メニュー）・コピー・とりけす。
 * あいてが、アルバムの「コラボ」→「コードを いれる」にコードを入れて、自分の写真を選ぶと、チケットを 1 枚使って、コラボの写真ができる（2 人のアルバムに届く）。
 * 開いている間は、ときどきサーバーに聞いて、あいてが選んだら「つくっているよ」に変える。閉じていても、できた写真は届く
 */
import { useEffect, useRef, useState } from 'react';
import type { MyItem } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { copyText } from '../home/share';
import { collabInviteText } from './collabText';
import { t } from '../i18n/t';

export interface CollabInviteProps {
  session: CloudSession;
  code: string; // 長い印（とりけす・見はり に使う）
  short?: string; // 相手に伝えるコード（数字 4 けた。古いサーバーでは無い）
  photos: MyItem[]; // さそいに出した、自分の写真
  onClose: () => void;
  pollMs?: number;
  onSeen?: () => void; // あいてが選んだ を見た（collabMine が joined を返した。知らせを聞き直してもらう。v0.97.0）
}

export const COLLAB_POLL_MS = 3000;
type Phase = 'open' | 'joined' | 'failed' | 'gone';

export function CollabInvite({ session, code, short: given, photos, onClose, pollMs = COLLAB_POLL_MS, onSeen }: CollabInviteProps) {
  const backend = session.backend;
  const seenRef = useRef(onSeen);
  seenRef.current = onSeen;
  const [phase, setPhase] = useState<Phase>('open');
  const [name, setName] = useState<string | undefined>(); // あいての なまえ（v0.103.0）
  const [short, setShort] = useState(given); // サーバーが付け直したら、新しいコードに替える
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // あいてが選んだかを、ときどき聞く（聞けなくても、そのまま待つ）
  useEffect(() => {
    if (phase !== 'open') return;
    let alive = true;
    const timer = window.setInterval(() => {
      backend.collabMine().then(
        (mine) => {
          if (!alive) return;
          if (mine?.status === 'joined') {
            setPhase('joined');
            setName(mine.name);
            seenRef.current?.();
            // チケットの残りと、作りかけの印を合わせる（ここからは、いつもの「作りかけ → 届いた」）
            session.track(mine.jobId);
            void session.refresh();
          } else if (mine?.status === 'failed' && mine.code === code) {
            setPhase('failed');
          } else if (!mine || mine.code !== code) {
            setPhase('gone');
          } else if (mine.status === 'open' && mine.short) {
            setShort(mine.short);
          }
        },
        () => undefined,
      );
    }, pollMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [backend, session, code, phase, pollMs]);

  const copy = async (text: string) => setNote((await copyText(text)) ? t('コピーしたよ。LINE などに はりつけてね') : t('コピーできなかったよ'));
  // 端末の共有メニュー（LINE・インスタなど）に、コード入りの文。無い端末・開けなかったときは、その文をコピー
  const send = async () => {
    if (!short) return;
    setNote(null);
    const text = collabInviteText(short);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('きせかえアプリ'), text });
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return; // 自分でやめた
      }
    }
    await copy(text);
  };
  const revoke = async () => {
    setBusy(true);
    try {
      await backend.collabCancel(code);
      onClose();
    } catch {
      setNote(t('とりけせなかったよ。もういちど ためしてね'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="trade-overlay share-overlay" data-testid="collab-invite">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🤝</span>{' '}{t('コラボ')}
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label={t('とじる')} data-testid="collab-invite-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          {phase === 'joined' ? (
            <div data-testid="collab-joined">
              <p className="trade-big">{t('{name}が えらんだよ！ つくっているよ', { name: name ?? t('あいて') })}</p>
              <p className="trade-small">{t('できたら、アルバムに とどくよ')}</p>
              <button type="button" className="trade-btn" onClick={onClose} data-testid="collab-invite-ok">
                OK
              </button>
            </div>
          ) : phase === 'failed' ? (
            <>
              <p className="trade-big" data-testid="collab-invite-failed">
                {t('コラボしゃしんを つくれなかったよ')}
              </p>
              <p className="trade-small">{t('🎫 チケットは もどしたよ。アルバムの「コラボ」から、おなじ じょうけんで もういちど さそえるよ')}</p>
              <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-invite-ok">
                {t('とじる')}
              </button>
            </>
          ) : phase === 'gone' ? (
            <>
              <p className="trade-big" data-testid="collab-invite-gone">
                {t('この コードは もう つかえないよ')}
              </p>
              <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-invite-ok">
                {t('とじる')}
              </button>
            </>
          ) : (
            <>
              <div className="share-top">
                <div className="collab-photos">
                  {photos.map((photo) => (
                    <span key={photo.id} className="collab-photo">
                      <BlobImage blob={photo.files[photo.item.thumb]} alt="" />
                    </span>
                  ))}
                </div>
              </div>
              {short ? (
                <>
                  <p className="trade-small">{t('コラボコード')}</p>
                  <p className="collab-code" data-testid="collab-code" aria-label={t('コラボコード {split}', { split: short.split('').join(' ') })}>
                    {short}
                  </p>
                  <p className="trade-big">{t('コードを おくって さそおう')}</p>
                  <p className="trade-small">
                    {t('あいてが アルバムの「コラボ」→「コードを いれる」に いれて、しゃしんを えらぶと、')}
                    <br />
                    {t('🎫 1 まい つかって、コラボしゃしんが できるよ。ふたりの アルバムに とどくよ。とじても だいじょうぶ')}
                  </p>
                  <div className="trade-row">
                    <button type="button" className="trade-btn" onClick={() => void send()} data-testid="collab-send">
                      <span aria-hidden="true">📤</span>{' '}{t('おくる')}
                    </button>
                    <button type="button" className="trade-btn plain" onClick={() => void copy(collabInviteText(short))} data-testid="collab-copy">
                      {t('コードを コピー')}
                    </button>
                  </div>
                </>
              ) : (
                <p className="trade-big" data-testid="collab-code-none">
                  {t('コードは まだ つかえないよ（サーバーが ふるい はんだよ）')}
                </p>
              )}
              {note && (
                <p className="trade-ok" role="status" data-testid="collab-note">
                  {note}
                </p>
              )}
              <button type="button" className="collab-revoke" onClick={() => void revoke()} disabled={busy} data-testid="collab-revoke">
                {t('とりけす')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
