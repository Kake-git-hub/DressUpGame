/**
 * ひろばの いりぐち（v0.92.0）: じぶんの ひろば（作る・入る）／入ったことのある ひろば／あいことばで はいる
 */
import { useEffect, useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { CloseX } from '../components/CloseX';
import { looksLikeCollab, tidyCode } from './plazaLink';
import { roomTitles } from './rooms';
import { t } from '../i18n/t';

export interface PlazaLobbyProps {
  backend: StudioBackend;
  rooms: string[]; // 端末が覚えている ひろば（新しい順）
  hosts?: Record<string, string>; // あいことば → 作った子の なまえ（覚えている分。v0.103.0）
  newRooms?: string[]; // まだ見ていない コメント か、ドール・背景の変わったこと のある ひろば（● を付ける。v0.101.0）
  onRoom: (code: string) => void;
  onLogin: () => void;
  onClose: () => void;
}

// まだ見ていない ことがある印
const NewDot = () => <span className="plaza-lobby-dot" data-testid="plaza-lobby-dot" role="img" aria-label={t('あたらしい おしらせが あるよ')} />;

export function PlazaLobby({ backend, rooms, hosts = {}, newRooms = [], onRoom, onLogin, onClose }: PlazaLobbyProps) {
  // ひろば が使えるか（null = まだ聞いている。false = サーバーが古い）。mine = 自分の作った ひろば
  const [canRoom, setCanRoom] = useState<boolean | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guest, setGuest] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const can = await backend.canRoom();
        if (alive) setCanRoom(can);
        if (!can) return;
        const room = await backend.roomMine();
        if (alive) setMine(room.code);
      } catch {
        // 聞けなくても、作る・入る は ためせる（だめなら、そのときに知らせる）
        if (alive) setCanRoom(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [backend]);

  // じぶんの ひろば: あれば入る。無ければ、作って入る
  const openMine = async () => {
    if (busy) return;
    if (mine) return onRoom(mine);
    setBusy(true);
    setError(null);
    try {
      const made = await backend.roomOpen();
      if (made.status === 'guest') setGuest(true);
      else if (made.status === 'ok' && made.code) onRoom(made.code);
      else setError(made.status === 'limit' ? t('きょうは、もう つくれないよ。あした ためしてね') : t('いまは、つくれないよ'));
    } catch {
      setError(t('うまく いかなかったよ'));
    } finally {
      setBusy(false);
    }
  };
  const enter = () => {
    const code = tidyCode(typed);
    if (!code) return setError(looksLikeCollab(typed) ? t('これは コラボの コードだよ。アルバムの「コラボ」に いれてね') : t('あいことばは、8 もじ だよ'));
    onRoom(code);
  };
  // 端末の一覧に入りきらなかった ひろば も、コメントが来ていれば出す（どこに来たか、分からなくならないように）
  const others = [...new Set([...rooms, ...newRooms])].filter((code) => code !== mine);

  return (
    <div className="plaza-lobby-overlay" data-testid="plaza-lobby">
      <div className="plaza-lobby close-x-host">
        <CloseX onClick={onClose} testId="plaza-lobby-close" home />
        <h2>{t('⛲ ひろば')}</h2>
        {canRoom === null && <p data-testid="plaza-lobby-loading">{t('よみこみちゅう…')}</p>}
        {canRoom === false && (
          <p className="plaza-lobby-error" data-testid="plaza-lobby-old">
            {t('いまは つかえないよ')}
          </p>
        )}
        {canRoom && (
          <>
            <button type="button" className="plaza-lobby-main" onClick={() => void openMine()} disabled={busy} data-testid="plaza-lobby-mine">
              {mine ? t('🏡 じぶんの ひろば') : t('🏡 じぶんの ひろばを つくる')}
              {mine && newRooms.includes(mine) && <NewDot />}
            </button>
            {guest && (
              <div className="plaza-lobby-guest">
                <p>{t('ひろばを つくるには、ログインが いるよ')}</p>
                <button type="button" onClick={onLogin} data-testid="plaza-lobby-login">
                  {t('ログイン')}
                </button>
              </div>
            )}
            {others.length > 0 && (
              <div className="plaza-lobby-rooms">
                <p>{t('はいったことの ある ひろば')}</p>
                {roomTitles(others, hosts).map(({ code, title, mark }) => (
                  <button type="button" key={code} onClick={() => onRoom(code)} data-testid="plaza-lobby-room">
                    👭 {title}
                    {mark && <small className="plaza-lobby-code-small">{mark}</small>}
                    {newRooms.includes(code) && <NewDot />}
                  </button>
                ))}
              </div>
            )}
            <form
              className="plaza-lobby-code"
              onSubmit={(e) => {
                e.preventDefault();
                enter();
              }}
            >
              <label htmlFor="plaza-lobby-code">{t('あいことばで はいる')}</label>
              <div>
                <input id="plaza-lobby-code" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={40} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="ABCD-2345" data-testid="plaza-lobby-code" />
                <button type="submit" data-testid="plaza-lobby-enter">
                  {t('はいる')}
                </button>
              </div>
            </form>
          </>
        )}
        {error && (
          <p className="plaza-lobby-error" data-testid="plaza-lobby-error">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
