/**
 * ひろば（ホームのボタン・「ひろばに だす」・あいことばのリンクから開く。開いたときに読み込む）。
 * v0.90.0: いりぐち → みんなの ひろば／フレンドひろば。作った子の「おくる」「はいけい」「とじる」も、ここ
 */
import { useEffect, useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { copyText } from '../home/share';
import { PlazaBackground } from './PlazaBackground';
import type { PlazaBackgroundChoice } from './PlazaBackground';
import { PlazaLobby } from './PlazaLobby';
import { PlazaScreen } from './PlazaScreen';
import type { PlazaPicture } from './PlazaScreen';
import { plazaUrl, showCode } from './plazaLink';
import { forgetRoom, readRooms, rememberRoom } from './rooms';
import './plaza.css';

export type PlazaStart = { kind: 'lobby' } | { kind: 'public' } | { kind: 'room'; code: string };
export interface PlazaRootProps {
  backend: StudioBackend;
  start: PlazaStart;
  onClose: () => void;
  onLogin: () => void; // アカウントの窓を開く
  backgrounds: PlazaBackgroundChoice[]; // 手持ちの「はいけい」
  dollId: string | null; // いまのドール（ひろば用の背景を作るとき、ここに入る）
  onJob?: (jobId: string) => void; // 作り始めた仕事（できあがりを見張ってもらう）
  loadImage?: (src: string) => Promise<PlazaPicture>;
  loadBackdrop?: (src: string) => Promise<PlazaPicture>;
  pollMs?: number; // 背景ができるのを待つ間、見に行く間隔
}

const POLL_MS = 4000;
const POLL_TRIES = 60; // 4 分ほど待って、あきらめる（できたら、次に開いたときに出る）

export default function PlazaRoot({ backend, start, onClose, onLogin, backgrounds, dollId, onJob, loadImage, loadBackdrop, pollMs = POLL_MS }: PlazaRootProps) {
  const [at, setAt] = useState<PlazaStart>(start);
  const [rooms, setRooms] = useState(() => readRooms(localStorage));
  const [refresh, setRefresh] = useState(0);
  const [sheet, setSheet] = useState<'bg' | 'close' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 背景を作っている間、できあがり（背景の印が変わる）を待つ。値 = 待ち始めたときの印
  const [making, setMaking] = useState<number | null>(null);
  const room = at.kind === 'room' ? at.code : undefined;

  // リンクから開いた ひろば も、覚える
  useEffect(() => {
    if (start.kind === 'room') {
      rememberRoom(localStorage, start.code);
      setRooms(readRooms(localStorage));
    }
  }, [start]);

  useEffect(() => {
    if (making === null || room === undefined) return;
    let alive = true;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      try {
        const view = await backend.plazaView(room);
        if (!alive) return;
        if (view.stage && view.stage.at !== making) {
          setMaking(null);
          setNote(null);
          setRefresh((n) => n + 1);
        } else if (tries >= POLL_TRIES || view.status !== 'ok') setMaking(null);
      } catch {
        // つながらない間は、待つ
      }
    }, pollMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [backend, making, room, pollMs]);

  const enter = (code: string) => {
    rememberRoom(localStorage, code);
    setRooms(readRooms(localStorage));
    setNote(null);
    setAt({ kind: 'room', code });
  };
  const forget = (code: string) => {
    forgetRoom(localStorage, code);
    setRooms(readRooms(localStorage));
  };
  // あいことばを送る: 端末の共有メニュー（LINE など）。無い端末・開けなかったときは、コピー
  const share = async (code: string) => {
    const url = plazaUrl(window.location.origin, import.meta.env.BASE_URL, code);
    setNote(null);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'きせかえ', text: `ひろばで あそぼう！ あいことば: ${showCode(code)}`, url });
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return; // 自分でやめた
      }
    }
    setNote((await copyText(url)) ? 'リンクを コピーしたよ。LINE などに はりつけてね' : `あいことば: ${showCode(code)}`);
  };
  const closeRoom = async (code: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await backend.roomClose();
      forget(code);
      setSheet(null);
      setNote(null);
      setAt({ kind: 'lobby' });
    } catch {
      setSheet(null);
      setNote('うまく いかなかったよ');
    } finally {
      setBusy(false);
    }
  };

  if (at.kind === 'lobby') return <PlazaLobby backend={backend} rooms={rooms} onPublic={() => setAt({ kind: 'public' })} onRoom={enter} onLogin={onLogin} onClose={onClose} />;

  return (
    <>
      <PlazaScreen
        key={room ?? ''}
        backend={backend}
        room={room}
        refresh={refresh}
        onClose={onClose}
        loadImage={loadImage}
        loadBackdrop={loadBackdrop}
        onGone={room ? () => forget(room) : undefined}
        onShare={room ? () => void share(room) : undefined}
        onBackground={room ? () => setSheet('bg') : undefined}
        onCloseRoom={room ? () => setSheet('close') : undefined}
      />
      {note && (
        <p className="plaza-note" data-testid="plaza-note">
          {note}
        </p>
      )}
      {room && sheet === 'bg' && (
        <PlazaBackground
          backend={backend}
          backgrounds={backgrounds}
          dollId={dollId}
          onClose={() => setSheet(null)}
          onChanged={() => {
            setSheet(null);
            setRefresh((n) => n + 1);
          }}
          onMaking={(jobId) => {
            setSheet(null);
            setNote('つくっているよ。できたら、ひろばの はいけいに なるよ');
            onJob?.(jobId);
            // いまの背景の印を覚えて、変わるのを待つ
            void backend.plazaView(room).then(
              (view) => setMaking(view.stage?.at ?? 0),
              () => setMaking(0),
            );
          }}
          onGone={() => {
            setSheet(null);
            setRefresh((n) => n + 1);
          }}
        />
      )}
      {room && sheet === 'close' && (
        <div className="plaza-sheet-overlay plaza-over" data-testid="plaza-close-sheet">
          <div className="plaza-sheet">
            <p className="plaza-close-text">この ひろばを とじる？<br />みんなの ドールも、きえるよ</p>
            <button type="button" className="plaza-sheet-button" onClick={() => void closeRoom(room)} disabled={busy} data-testid="plaza-close-yes">
              とじる
            </button>
            <button type="button" className="plaza-sheet-plain" onClick={() => setSheet(null)} disabled={busy} data-testid="plaza-close-no">
              やめる
            </button>
          </div>
        </div>
      )}
    </>
  );
}
