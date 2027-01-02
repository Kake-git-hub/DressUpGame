/**
 * ひろば（ホームのボタン・「ひろばに だす」・あいことばのリンクから開く。開いたときに読み込む）。
 * v0.92.0: いりぐち → あいことばの ひろば。作った子の「はいけい」「とじる」も、ここ（共通の ひろば は、v0.102.0 で無くした）
 * v0.94.0: あいことばは、押すとコピー・共有（あいことばだけ。リンクは付けない）
 */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { copyText } from '../home/share';
import { PlazaBackground } from './PlazaBackground';
import type { PlazaBackgroundChoice } from './PlazaBackground';
import { PlazaLobby } from './PlazaLobby';
import { PlazaScreen } from './PlazaScreen';
import type { PlazaPicture } from './PlazaScreen';
import { plazaShareText, showCode } from './plazaLink';
import { forgetRoom, readHosts, readRooms, rememberHost, rememberRoom } from './rooms';
import { t } from '../i18n/t';
import './plaza.css';

export type PlazaStart = { kind: 'lobby' } | { kind: 'room'; code: string };
export interface PlazaRootProps {
  backend: StudioBackend;
  start: PlazaStart;
  onClose: () => void;
  onLogin: () => void; // アカウントの窓を開く
  backgrounds: PlazaBackgroundChoice[]; // 手持ちの「はいけい」
  // ひろば用の背景を作る画面（「つくる」と同じ様式。v0.93.0）。done(仕事の番号) = 頼めた、done(null) = 頼まずに閉じた。無ければ、「あたらしく つくる」を出さない
  maker?: (done: (jobId: string | null) => void) => ReactNode;
  onJob?: (jobId: string) => void; // 作り始めた仕事（できあがりを見張ってもらう）
  loadImage?: (src: string) => Promise<PlazaPicture>;
  loadBackdrop?: (src: string) => Promise<PlazaPicture>;
  onSeen?: () => void; // 見た の操作のあと（知らせを聞き直してもらう。v0.97.0）
  newRooms?: string[]; // まだ見ていないコメントのある ひろば（いりぐちの ●。v0.101.0）
}


// 知らせを出しておく長さ（あいことばを読むための知らせは、長め）
const NOTE_MS = 2500;
const NOTE_LONG_MS = 8000;
const CODE_NOTE = 'あいことば: ';
const MAKING_TEXT = 'つくっているよ。できたら、ひろばの はいけいに なるよ';

export default function PlazaRoot({ backend, start, onClose, onLogin, backgrounds, maker, onJob, loadImage, loadBackdrop, onSeen, newRooms }: PlazaRootProps) {
  const [at, setAt] = useState<PlazaStart>(start);
  const [rooms, setRooms] = useState(() => readRooms(localStorage));
  const [refresh, setRefresh] = useState(0);
  const [sheet, setSheet] = useState<'bg' | 'make' | 'close' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 背景を作っている仕事（できた・できなかった、が決まるまで見る）
  const [making, setMaking] = useState<string | null>(null);

  // リンクから開いた ひろば も、覚える（裏側が古くて、フレンドひろば を使えないときは、覚えない）
  useEffect(() => {
    if (start.kind !== 'room') return;
    let alive = true;
    void backend.canRoom().then(
      (can) => {
        if (!alive || !can) return;
        rememberRoom(localStorage, start.code);
        setRooms(readRooms(localStorage));
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [backend, start]);

  // 背景の仕事が決まったら、知らせを消して、ひろばを 1 回だけ読み直す（待つ間は、ひろばを読まない）
  useEffect(() => {
    if (making === null) return;
    return backend.watchJob(making, (job) => {
      if (!job.done) return;
      setMaking(null);
      setNote(null);
      setRefresh((n) => n + 1);
    });
  }, [backend, making]);

  // 知らせは、少しすると ひとりでに消す（背景を作っている間の知らせだけは、できるまで出しておく。v0.94.1）
  useEffect(() => {
    if (note === null || note === t(MAKING_TEXT)) return;
    const timer = window.setTimeout(() => setNote(null), note.startsWith(t(CODE_NOTE)) ? NOTE_LONG_MS : NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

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
  // あいことばを押した: あいことばだけ（リンクは付けない）をコピーして、端末の共有メニュー（LINE など）があれば開く
  const share = async (code: string) => {
    const text = plazaShareText(code);
    const copied = await copyText(text);
    setNote(copied ? t('{max}{showCode}（コピーしたよ）', { max: t(CODE_NOTE), showCode: showCode(code) }) : `${t(CODE_NOTE)}${text}`);
    if (typeof navigator.share !== 'function') return;
    try {
      await navigator.share({ text });
    } catch {
      // 自分でやめた・開けなかった: コピーは済んでいる
    }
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
      setNote(t('うまく いかなかったよ'));
    } finally {
      setBusy(false);
    }
  };

  if (at.kind === 'lobby') return <PlazaLobby backend={backend} rooms={rooms} hosts={readHosts(localStorage)} newRooms={newRooms} onRoom={enter} onLogin={onLogin} onClose={onClose} />;
  const room = at.code;

  return (
    <>
      <PlazaScreen
        key={room}
        backend={backend}
        room={room}
        refresh={refresh}
        onClose={onClose}
        loadImage={loadImage}
        loadBackdrop={loadBackdrop}
        onGone={() => forget(room)}
        onHost={(host) => rememberHost(localStorage, room, host)}
        onShare={() => void share(room)}
        onBackground={() => setSheet('bg')}
        onCloseRoom={() => setSheet('close')}
        onSeen={onSeen}
      />
      {note && (
        // 押しても消える
        <button type="button" className="plaza-note" onClick={() => setNote(null)} data-testid="plaza-note">
          {note}
        </button>
      )}
      {sheet === 'bg' && (
        <PlazaBackground
          backend={backend}
          backgrounds={backgrounds}
          onClose={() => setSheet(null)}
          onChanged={() => {
            setSheet(null);
            setRefresh((n) => n + 1);
          }}
          onMake={maker ? () => setSheet('make') : undefined}
          onGone={() => {
            setSheet(null);
            setRefresh((n) => n + 1);
          }}
        />
      )}
      {sheet === 'make' && maker && (
        // ひろばの部品（知らせ・ボタン）より上に、画面いっぱいで重ねる
        <div className="plaza-maker">
          {maker((jobId) => {
            setSheet(null);
            if (jobId === null) return;
            setNote(t(MAKING_TEXT));
            onJob?.(jobId);
            setMaking(jobId);
          })}
        </div>
      )}
      {sheet === 'close' && (
        <div className="plaza-sheet-overlay plaza-over" data-testid="plaza-close-sheet">
          <div className="plaza-sheet">
            <p className="plaza-close-text">{t('この ひろばを とじる？')}<br />{t('みんなの ドールも、きえるよ')}</p>
            <button type="button" className="plaza-sheet-button" onClick={() => void closeRoom(room)} disabled={busy} data-testid="plaza-close-yes">
              {t('とじる')}
            </button>
            <button type="button" className="plaza-sheet-plain" onClick={() => setSheet(null)} disabled={busy} data-testid="plaza-close-no">
              {t('やめる')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
