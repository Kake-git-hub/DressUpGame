/**
 * 届いた「といあわせ・ようぼう」の一覧（管理者だけ。v0.113.0: PC のスタジオと、アプリの「チケット」の中で使う）。新しい順。
 * 返事は、要るときだけ、ここに出るアドレスへ作者がメールで送る。「済み」で消える
 */
import { useEffect, useRef, useState } from 'react';
import type { WireAdminInquiry } from '../cloud/wire';

export interface InquiryApi {
  list: (before?: number) => Promise<{ inquiries: WireAdminInquiry[]; more?: boolean }>;
  done: (id: string) => Promise<unknown>;
}

const when = (at: number) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const LOGIN: Record<string, string> = { google: 'Google でログイン', apple: 'Apple でログイン', anonymous: 'ログインしていない', other: 'ほかの方法でログイン', unknown: 'ログインは調べられなかった' };

// auto = 開いたら、すぐ読む
export function InquiryList({ api, auto = false }: { api: InquiryApi; auto?: boolean }) {
  const [list, setList] = useState<WireAdminInquiry[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const work = async (label: string, failed: string, run: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(`${failed}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const load = (before?: number) =>
    work('load', '読めませんでした', async () => {
      const page = await api.list(before);
      setList((now) => (before === undefined ? page.inquiries : [...(now ?? []), ...page.inquiries.filter((q) => !now?.some((x) => x.id === q.id))]));
      setMore(page.more === true);
    });
  const done = (id: string) =>
    work(id, '済みに できませんでした', async () => {
      await api.done(id);
      setList((now) => now?.filter((q) => q.id !== id) ?? null);
    });
  const first = useRef(load);
  useEffect(() => {
    if (auto) void first.current();
  }, [auto]);
  return (
    <>
      <p className="hint">ホームの吹き出しから届いたものです。返事がいるときだけ、アドレスへメールを送ってください。「済み」を押すと消えます（押さなくても、1 年で消えます）。</p>
      <button disabled={busy !== null} onClick={() => void load()} data-testid="inquiry-admin-open">
        {busy === 'load' ? '読んでいます…' : list ? '読み直す' : 'といあわせ・ようぼう を見る'}
      </button>
      {error && (
        <p className="error" role="alert" data-testid="inquiry-admin-error">
          {error}
        </p>
      )}
      {list?.length === 0 && <p className="hint">といあわせ は、ありません。</p>}
      {list && list.length > 0 && (
        <ul>
          {list.map((q) => {
            const mail = q.mail ?? q.account.email;
            return (
              <li key={q.id} data-testid="inquiry-admin-item">
                {when(q.at)}・<code>{q.byCode}</code>・{LOGIN[q.account.kind] ?? q.account.kind}・
                {mail ? (
                  <>
                    <a href={`mailto:${encodeURIComponent(mail).replace('%40', '@')}`}>{mail}</a>
                    {q.mail && '（本人が書いたアドレス）'}
                  </>
                ) : (
                  'アドレスは分からない'
                )}{' '}
                <button disabled={busy !== null} onClick={() => void done(q.id)} data-testid="inquiry-admin-done">
                  {busy === q.id ? '…' : '済み'}
                </button>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{q.text}</p>
                <p className="hint">
                  {q.version && `v${q.version}`}・{q.device}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {list && more && (
        <button disabled={busy !== null} onClick={() => void load(list.at(-1)?.at)} data-testid="inquiry-admin-more">
          もっと見る
        </button>
      )}
    </>
  );
}
