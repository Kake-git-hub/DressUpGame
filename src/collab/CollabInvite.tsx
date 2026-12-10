/**
 * コラボをさそう画面（v0.80.0）: 自分の写真と、リンクの QR・「おくる」（端末の共有メニュー）・コピー・とりけす。
 * あいてが、リンクを開いて、自分の写真を選ぶと、チケットを 1 枚使って、コラボの写真ができる（2 人のアルバムに届く）。
 * 開いている間は、ときどきサーバーに聞いて、あいてが選んだら「つくっているよ」に変える。閉じていても、できた写真は届く
 */
import { useEffect, useMemo, useState } from 'react';
import type { MyItem } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { copyText, qrSvg } from '../home/share';
import { collabUrl } from './collabLink';

export interface CollabInviteProps {
  session: CloudSession;
  code: string;
  photos: MyItem[]; // さそいに出した、自分の写真
  onClose: () => void;
  pollMs?: number;
}

export const COLLAB_POLL_MS = 3000;
type Phase = 'open' | 'joined' | 'gone';

export function CollabInvite({ session, code, photos, onClose, pollMs = COLLAB_POLL_MS }: CollabInviteProps) {
  const backend = session.backend;
  const [phase, setPhase] = useState<Phase>('open');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = useMemo(() => collabUrl(window.location.origin, import.meta.env.BASE_URL, code), [code]);
  const svg = useMemo(() => qrSvg(url), [url]);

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
            // チケットの残りと、作りかけの印を合わせる（ここからは、いつもの「作りかけ → 届いた」）
            session.track(mine.jobId);
            void session.refresh();
          } else if (!mine || mine.code !== code) {
            setPhase('gone');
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

  const copy = async () => setNote((await copyText(url)) ? 'リンクを コピーしたよ。LINE などに はりつけてね' : 'コピーできなかったよ');
  // 端末の共有メニュー（LINE・インスタなど）。無い端末・開けなかったときは、コピー
  const send = async () => {
    setNote(null);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'きせかえ', text: 'いっしょに コラボしゃしんを とろう！', url });
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return; // 自分でやめた
      }
    }
    await copy();
  };
  const revoke = async () => {
    setBusy(true);
    try {
      await backend.collabCancel(code);
      onClose();
    } catch {
      setNote('とりけせなかったよ。もういちど ためしてね');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="trade-overlay share-overlay" data-testid="collab-invite">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🤝</span> コラボ
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label="とじる" data-testid="collab-invite-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          {phase === 'joined' ? (
            <div data-testid="collab-joined">
              <p className="trade-big">あいてが えらんだよ！ つくっているよ</p>
              <p className="trade-small">できたら、アルバムに とどくよ</p>
              <button type="button" className="trade-btn" onClick={onClose} data-testid="collab-invite-ok">
                OK
              </button>
            </div>
          ) : phase === 'gone' ? (
            <>
              <p className="trade-big" data-testid="collab-invite-gone">
                この リンクは もう つかえないよ
              </p>
              <button type="button" className="trade-btn plain" onClick={onClose} data-testid="collab-invite-ok">
                とじる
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
                <div className="trade-qr share-qr" data-testid="collab-qr" role="img" aria-label="コラボの QR コード" dangerouslySetInnerHTML={{ __html: svg }} />
              </div>
              <p className="trade-big">リンクを おくって さそおう</p>
              <p className="trade-small">
                あいてが しゃしんを えらんだら、🎫 1 まい つかって、コラボしゃしんが できるよ。
                <br />
                できたら、ふたりの アルバムに とどくよ。とじても だいじょうぶ
              </p>
              <div className="trade-row">
                <button type="button" className="trade-btn" onClick={() => void send()} data-testid="collab-send">
                  <span aria-hidden="true">📤</span> おくる
                </button>
                <button type="button" className="trade-btn plain" onClick={() => void copy()} data-testid="collab-copy">
                  リンクを コピー
                </button>
              </div>
              {note && (
                <p className="trade-ok" role="status" data-testid="collab-note">
                  {note}
                </p>
              )}
              <button type="button" className="collab-revoke" onClick={() => void revoke()} disabled={busy} data-testid="collab-revoke">
                とりけす
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
