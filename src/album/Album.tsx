/**
 * アルバム: ポーズで作った絵の一覧と、大きく見る画面（ほぞん・けす）。子どもも使う画面なので、文は出さない。
 * 見るだけなら、つながっていなくてもよい（端末の控えから出す）。けすのは、サーバーが先。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { MyItem } from '../cloud/backend';
import type { Library } from '../cloud/library';
import type { CloudSession } from '../cloud/session';
import { BlobImage } from '../cloud/Stage';
import { savePicture, toPng } from '../services/savePicture';
import { albumItems } from './albumView';

export interface AlbumProps {
  session: CloudSession;
  library: Library;
  onClose: () => void;
  onLibraryChanged: () => void | Promise<void>;
  save?: (blob: Blob, fileName: string) => Promise<void>;
}

const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : 'うまくいきませんでした');

export function Album({ session, library, onClose, onLibraryChanged, save = savePicture }: AlbumProps) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [items, setItems] = useState<MyItem[] | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set()); // この回の一覧で NEW を付ける絵
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 開いたときに、つなぐ（まだなら）。開いている間は、進み具合をこまめに聞く
  useEffect(() => {
    session.setFast(true);
    void session.connect();
    return () => session.setFast(false);
  }, [session]);
  // 作った絵が届いた・ほかの端末で変わったときも、読み直す
  const stamp = `${state.jobs.map((job) => `${job.id}:${job.done}`).join(',')}|${state.newItemIds.join(',')}|${state.status}`;
  useEffect(() => {
    let alive = true;
    void library.all().then((all) => {
      if (alive) setItems(all);
    });
    return () => {
      alive = false;
    };
  }, [library, stamp]);

  const pictures = useMemo(() => albumItems(items ?? []), [items]);
  // 新しいポーズの絵の印は、見せたら全部消す（服の印は残す）。この回の一覧には、NEW を付ける
  useEffect(() => {
    const poseIds = new Set(pictures.map((item) => item.id));
    const seen = state.newItemIds.filter((id) => poseIds.has(id));
    if (seen.length === 0) return;
    setFresh((before) => new Set([...before, ...seen]));
    for (const id of seen) session.markSeen(id);
  }, [pictures, state.newItemIds, session]);

  const open = openId ? (pictures.find((item) => item.id === openId) ?? null) : null;
  const back = () => {
    setOpenId(null);
    setAsking(false);
    setError(null);
  };

  const keep = async (item: MyItem) => {
    const picture = item.files[item.item.image.file];
    if (!picture || busy) return;
    setBusy(true);
    setError(null);
    try {
      await save(await toPng(picture), `dressup-pose-${Date.now()}.png`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  // サーバー → 端末の控え の順に消す（失敗したら、大きい画面のまま）
  const remove = async (item: MyItem) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await session.backend.deleteMyItem(item.id);
      await library.remove(item.id);
      setItems(await library.all());
      await onLibraryChanged();
      back();
    } catch (e) {
      setAsking(false);
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="album-overlay" data-testid="album">
      <div className="album-panel">
        <header className="album-header">
          <h2>
            <span aria-hidden="true">📷</span> アルバム
          </h2>
          <button type="button" className="album-close" onClick={onClose} aria-label="とじる" data-testid="album-close">
            ✕
          </button>
        </header>

        {items === null ? (
          <p className="album-loading">よみこみちゅう…</p>
        ) : pictures.length === 0 ? (
          <p className="album-empty" data-testid="album-empty">
            📷
          </p>
        ) : (
          <div className="album-grid">
            {pictures.map((item) => (
              <button key={item.id} type="button" className="album-item" onClick={() => setOpenId(item.id)} data-testid="album-item" data-new={fresh.has(item.id) ? 'true' : undefined}>
                <BlobImage blob={item.files[item.item.thumb]} alt="" />
                {fresh.has(item.id) && (
                  <span className="album-new" data-testid="album-new">
                    NEW
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="album-big" data-testid="album-big">
          <div className="album-big-picture" data-testid="album-big-image">
            <BlobImage blob={open.files[open.item.image.file]} alt="" />
          </div>
          {error && (
            <p className="album-error" data-testid="album-error">
              {error}
            </p>
          )}
          <div className="album-actions">
            {asking ? (
              <>
                <button type="button" className="danger" disabled={busy} onClick={() => void remove(open)} data-testid="album-delete-yes">
                  けす
                </button>
                <button type="button" disabled={busy} onClick={() => setAsking(false)} data-testid="album-delete-no">
                  やめる
                </button>
              </>
            ) : (
              <>
                <button type="button" className="primary" disabled={busy} onClick={() => void keep(open)} data-testid="album-save">
                  ほぞん
                </button>
                <button type="button" disabled={busy} onClick={() => setAsking(true)} data-testid="album-delete">
                  けす
                </button>
                <button type="button" onClick={back} data-testid="album-back">
                  もどる
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
