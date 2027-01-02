/**
 * ひろばの言葉を打つ欄（v0.96.0。チャットと おてがみ で同じ）: 1 行の欄と「おくる」。
 * はじめて送る前に 1 回だけ、きまりの札を出す
 */
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { TalkStatus } from '../cloud/backend';
import { markRules, rulesSeen, talkText } from './talk';
import { t } from '../i18n/t';

export interface TalkInputProps {
  max: number;
  placeholder: string;
  send: (text: string) => Promise<TalkStatus>;
  onSent?: (text: string) => void;
  testId: string; // `${testId}-input`・`${testId}-send`・`${testId}-error`
}

export function TalkInput({ max, placeholder, send, onSent, testId }: TalkInputProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rules, setRules] = useState(false);

  const go = async () => {
    const say = text.trim();
    if (say === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      const status = await send(say);
      if (status === 'ok') {
        setText('');
        onSent?.(say);
      } else setError(talkText(status));
    } catch {
      setError(t('うまく いかなかったよ'));
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === '') return;
    if (!rulesSeen(localStorage)) {
      setRules(true);
      return;
    }
    void go();
  };
  return (
    <>
      <form className="plaza-talk-input" onSubmit={submit}>
        <input
          type="text"
          value={text}
          maxLength={max}
          placeholder={placeholder}
          enterKeyHint="send"
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          data-testid={`${testId}-input`}
        />
        <button type="submit" disabled={busy || text.trim() === ''} data-testid={`${testId}-send`}>
          {t('おくる')}
        </button>
        {error && (
          <p className="plaza-talk-error" data-testid={`${testId}-error`}>
            {error}
          </p>
        )}
      </form>
      {rules && (
        <div className="plaza-sheet-overlay plaza-over" data-testid="plaza-rules">
          <div className="plaza-sheet">
            <p className="plaza-rules-title">{t('おはなしの きまり')}</p>
            <ul className="plaza-rules-list">
              <li>{t('なまえ・じゅうしょ・でんわばんごうは かかない')}</li>
              <li>{t('いやな ことばは つかわない')}</li>
              <li>{t('こまったら「つうほう」を おしてね')}</li>
            </ul>
            <button
              type="button"
              className="plaza-sheet-button"
              onClick={() => {
                markRules(localStorage);
                setRules(false);
                void go();
              }}
              data-testid="plaza-rules-ok"
            >
              {t('わかった')}
            </button>
            <button type="button" className="plaza-sheet-plain" onClick={() => setRules(false)} data-testid="plaza-rules-no">
              {t('やめる')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
