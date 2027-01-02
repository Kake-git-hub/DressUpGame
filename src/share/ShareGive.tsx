/**
 * くばる（v0.77.0）: 服のコピーを配るリンクを作って、QR と「おくる」（端末の共有メニュー）を出す。
 * リンクを開いた人に、コピーが届く（自分の服は残る）。子どもも使う画面なので、ひらがな中心
 */
import { useEffect, useMemo, useState } from 'react';
import { BackendError } from '../cloud/backend';
import type { MyItem, StudioBackend } from '../cloud/backend';
import { BlobImage } from '../cloud/Stage';
import { copyText, qrSvg } from '../home/share';
import { giftUrl } from './shareLink';
import { inLang, t } from '../i18n/t';

export interface ShareGiveProps {
  item: MyItem;
  backend: StudioBackend;
  face?: boolean; // 顔（かお）の服: 色を変えても、肌の色は変えない
  onClose: () => void;
}

type Opened = { kind: 'loading' } | { kind: 'ready'; url: string; left: number } | { kind: 'problem'; text: string };

const PROBLEMS = inLang({
  'not-movable': 'この ふくは くばれないよ',
  limit: 'きょうは もう くばれないよ。あした また ためしてね',
  old: 'くばるのは まだ つかえないよ（サーバーが ふるい はんだよ）',
  offline: 'いまは サーバーに つながっていないよ',
  other: 'うまく いかなかったよ。もういちど ためしてね',
});

export function ShareGive({ item, backend, face = false, onClose }: ShareGiveProps) {
  const [opened, setOpened] = useState<Opened>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    backend.shareOpen(item.id).then(
      (answer) => {
        if (!alive) return;
        if (answer.status === 'ok') setOpened({ kind: 'ready', url: giftUrl(window.location.origin, import.meta.env.BASE_URL, answer.code), left: answer.left });
        else setOpened({ kind: 'problem', text: PROBLEMS[answer.status] });
      },
      (error: unknown) => {
        if (!alive) return;
        const code = error instanceof BackendError ? error.code : '';
        setOpened({ kind: 'problem', text: code === 'old-server' ? PROBLEMS.old : code === 'offline' ? PROBLEMS.offline : PROBLEMS.other });
      },
    );
    return () => {
      alive = false;
    };
  }, [backend, item.id, attempt]);

  const url = opened.kind === 'ready' ? opened.url : '';
  const svg = useMemo(() => (url ? qrSvg(url) : ''), [url]);
  const copy = async () => setNote((await copyText(url)) ? t('リンクを コピーしたよ。LINE などに はりつけてね') : t('コピーできなかったよ'));
  // 端末の共有メニュー（LINE・インスタなど）。無い端末・開けなかったときは、コピー
  const send = async () => {
    setNote(null);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('きせかえアプリ'), text: t('「{name}」を あげるね！', { name: t(item.item.name) }), url });
        return;
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return; // 自分でやめた
      }
    }
    await copy();
  };

  return (
    <div className="trade-overlay share-overlay" data-testid="share-give">
      <div className="trade-panel">
        <header className="trade-header">
          <h2>
            <span aria-hidden="true">🎁</span>{' '}{t('くばる')}
          </h2>
          <button type="button" className="trade-close" onClick={onClose} aria-label={t('とじる')} data-testid="share-close">
            ✕
          </button>
        </header>
        <div className="trade-body">
          <div className="share-top">
            <div className="trade-card">
              <span className="trade-thumb">
                <BlobImage blob={item.files[item.item.thumb]} alt="" hue={item.hue} keepSkin={face} dollId={item.dollId} />
              </span>
              <span className="trade-name">{t(item.item.name)}</span>
            </div>
            {opened.kind === 'ready' && <div className="trade-qr share-qr" data-testid="share-qr" role="img" aria-label={t('くばる QR コード')} dangerouslySetInnerHTML={{ __html: svg }} />}
          </div>
          {opened.kind === 'loading' && <p className="trade-big">{t('よみこみちゅう…')}</p>}
          {opened.kind === 'problem' && (
            <>
              <p className="trade-big" data-testid="share-message">
                {opened.text}
              </p>
              <button type="button" className="trade-btn plain" onClick={() => (setOpened({ kind: 'loading' }), setAttempt((n) => n + 1))} data-testid="share-retry">
                {t('もういちど')}
              </button>
            </>
          )}
          {opened.kind === 'ready' && (
            <>
              <p className="trade-big">{t('リンクを おくって くばろう')}</p>
              <p className="trade-small">
                {t('リンクを ひらいた ひとに、この ふくの コピーが とどくよ。じぶんの ふくは のこるよ。')}
                <br />
                <span data-testid="share-left">{t('あと {left} にんに くばれるよ', { left: opened.left })}</span>
              </p>
              <div className="trade-row">
                <button type="button" className="trade-btn" onClick={() => void send()} data-testid="share-send">
                  <span aria-hidden="true">📤</span>{' '}{t('おくる')}
                </button>
                <button type="button" className="trade-btn plain" onClick={() => void copy()} data-testid="share-copy">
                  {t('リンクを コピー')}
                </button>
              </div>
              {note && (
                <p className="trade-ok" role="status" data-testid="share-note">
                  {note}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
