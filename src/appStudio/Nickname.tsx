/**
 * このアプリでの なまえ（v0.89.0）。アカウントの窓（Account.tsx）の、ログイン中の欄に置く。
 *
 * コラボ・くばる・交換で、相手に見せる（「〇〇 から」「〇〇 との コラボ」）。まだ決めていなければ、目立つ形で「きめてください」と出す。
 * 決めた なまえは、サーバーの利用者に入る（端末には持たない）。サーバーが古い版なら、欄を出さない。
 * ログインの知らせ（LoginNotice）の中にも置く（onlyUnset: 出したときに まだ決めていなければ、だけ出す）。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BackendError } from '../cloud/backend';
import type { CloudSession } from '../cloud/session';
import { cleanNickname, NICKNAME_MAX } from '../cloud/wire';
import './nickname.css';

const TEXT = {
  title: 'このアプリでの なまえ',
  hint: 'コラボ・くばる・こうかん のときに、あいてに 見える なまえです（本名でなくて だいじょうぶ）',
  ask: 'なまえを きめてください。だれから もらったか・だれとの コラボか が、あいてに わかるように なります',
  placeholder: 'れい: はなこ',
  save: 'きめる',
  change: 'かえる',
  changed: 'なまえを かえました',
  changeHint: 'あとから いつでも、ここで かえられます',
  saving: 'きめています…',
  saved: 'なまえを きめました',
  cleared: 'なまえを けしました',
  old: 'サーバーが古い版のため、まだ なまえを きめられません（作者が載せ直す必要があります）',
  offline: 'なまえを きめられませんでした。インターネットを確かめて、もう一度ためしてください',
  failed: 'なまえを きめられませんでした。少し待ってから、もう一度ためしてください',
};

export function Nickname({ session, autoFocus = false, onlyUnset = false }: { session: CloudSession; autoFocus?: boolean; onlyUnset?: boolean }) {
  const live = useSyncExternalStore(session.subscribe, session.getState);
  const current = live.user?.nickname ?? '';
  const known = live.user !== null;
  const [able, setAble] = useState<boolean | null>(null); // null = まだ分からない
  const [draft, setDraft] = useState<string | null>(null); // null = まだ さわっていない（いまの なまえを出す）
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [wasUnset, setWasUnset] = useState<boolean | null>(null); // 出せるようになったとき、まだ決めていなかったか

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        await session.connect();
        const ok = await session.backend.canNickname();
        if (alive) setAble(ok);
      } catch {
        if (alive) setAble(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [session]);

  const ready = able === true && known;
  if (ready && wasUnset === null) setWasUnset(!current);
  useEffect(() => {
    if (ready && autoFocus && !current) input.current?.focus();
  }, [ready, autoFocus, current]);
  if (!ready || (onlyUnset && wasUnset === false)) return null;

  const value = draft ?? current;
  const next = cleanNickname(value) ?? '';
  const changed = next !== current;

  const save = async () => {
    if (busy || !changed) return;
    setBusy(true);
    setMessage(null);
    try {
      await session.backend.setNickname(next);
      setDraft(null);
      setMessage(!next ? TEXT.cleared : current ? TEXT.changed : TEXT.saved);
    } catch (error) {
      const code = error instanceof BackendError ? error.code : '';
      setMessage(code === 'old-server' ? TEXT.old : code === 'offline' ? TEXT.offline : TEXT.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={`studio-account-nickname${current ? '' : ' unset'}`}
      data-testid="account-nickname"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="account-nickname-input" className="studio-account-label">
        {TEXT.title}
      </label>
      {!current && (
        <p className="studio-account-ask" data-testid="account-nickname-ask">
          {TEXT.ask}
        </p>
      )}
      <div className="studio-row">
        <input
          id="account-nickname-input"
          ref={input}
          type="text"
          value={value}
          maxLength={NICKNAME_MAX * 2}
          placeholder={TEXT.placeholder}
          onChange={(event) => setDraft(event.target.value)}
          disabled={busy}
          autoComplete="nickname"
          data-testid="account-nickname-input"
        />
        <button type="submit" disabled={busy || !changed} data-testid="account-nickname-save">
          {busy ? TEXT.saving : current ? TEXT.change : TEXT.save}
        </button>
      </div>
      <p className="studio-hint">{TEXT.hint}</p>
      <p className="studio-hint">{TEXT.changeHint}</p>
      {message && (
        <p className="studio-account-message" role="status" data-testid="account-nickname-message">
          {message}
        </p>
      )}
    </form>
  );
}

export default Nickname;
