/**
 * 「へんな えを しらせる」（v0.111.0）: 自分が作った服・写真・背景の絵が おかしいとき、絵の写しと、頼んだときの文を、作者に知らせる。
 * 押しまちがいで送らないように、1 回たずねる。古いサーバーでは、何も出さない
 */
import { useEffect, useRef, useState } from 'react';
import type { StudioBackend } from '../cloud/backend';
import { inLang, t } from '../i18n/t';
import './reportPicture.css';

const SAID = inLang({
  ok: 'しらせたよ。おしえてくれて ありがとう',
  limit: 'きょうは ここまで。また あした',
  refused: 'この えは、しらせられないよ',
  failed: 'サーバーに つながらないよ。すこし まってから、ためしてね',
});

interface Props {
  backend: Pick<StudioBackend, 'canReportPicture' | 'reportItem'>;
  itemId: string;
  disabled?: boolean;
  dark?: boolean; // 暗い画面（アルバム）の上
}

export function ReportPicture({ backend, itemId, disabled = false, dark = false }: Props) {
  const [can, setCan] = useState(false);
  const [step, setStep] = useState<'idle' | 'ask' | 'sending' | keyof typeof SAID>('idle');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    backend.canReportPicture().then(
      (yes) => alive.current && setCan(yes),
      () => undefined,
    );
    return () => {
      alive.current = false;
    };
  }, [backend]);
  if (!can) return null;
  const send = () => {
    setStep('sending');
    backend.reportItem(itemId).then(
      (status) => alive.current && setStep(status),
      () => alive.current && setStep('failed'),
    );
  };
  const asking = step === 'ask' || step === 'sending';
  return (
    <div className={`report-picture${dark ? ' dark' : ''}`} data-testid="report-picture">
      {asking ? (
        <div className="report-picture-ask" role="group" data-testid="report-picture-ask">
          <p>{t('この えを、アプリを つくった ひとに しらせる？ えと、つくるときに かいた ことばが とどくよ')}</p>
          <div className="report-picture-row">
            <button type="button" className="report-picture-yes" disabled={disabled || step === 'sending'} onClick={send} data-testid="report-picture-yes">
              {step === 'sending' ? t('おくっているよ…') : t('しらせる')}
            </button>
            <button type="button" disabled={step === 'sending'} onClick={() => setStep('idle')} data-testid="report-picture-no">
              {t('やめる')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {step !== 'idle' && (
            <p role="status" data-testid="report-picture-said">
              {SAID[step]}
            </p>
          )}
          {step !== 'ok' && (
            <button type="button" className="report-picture-open" disabled={disabled} onClick={() => setStep('ask')} data-testid="report-picture-open">
              {t('🚩 へんな えを しらせる')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
