/**
 * 「利用者の服」のタブ: アプリのサーバーにいる利用者と、その人がアプリで作った服・背景・写真。
 * スタジオにコピーする・ほかの利用者へ移す（1 点ずつ）。一覧の「🎫 配る」で、その人にチケットを配る（v0.78.0）
 */
import { InquiryPanel } from './InquiryPanel';
import { PlazaPanel } from './PlazaPanel';
import { useEffect, useMemo, useState } from 'react';
import { normalizeCode } from '../content/manifest';
import type { Manifest } from '../content/manifest';
import { ApiError, api } from './api';
import type { CloudItem, CloudUser, Status } from './api';

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
const day = (at: number | null) => (at ? new Date(at).toLocaleDateString('ja-JP') : '—');
const who = (u: CloudUser) => (u.account.kind === 'google' ? u.account.email ?? u.account.name ?? 'Google' : u.account.kind === 'apple' ? u.account.email ?? 'Apple でログイン' : u.account.kind === 'anonymous' ? 'ログインなし' : '—');
// 1 回に配れる枚数の上限（サーバーの GIFT_MAX と同じ）
const GIFT_MAX = 100;
const KIND_LABEL: Record<CloudItem['kind'], string> = { clothes: '服', background: '背景', photo: '写真' };

// 合い鍵の設定が無いときの案内（「利用者の服」と「ぶんせき」で使う）
export function CloudSetup({ testId, title, lead }: { testId: string; title: string; lead: string }) {
  return (
    <section data-testid={testId}>
      <h2>{title}</h2>
      <p>{lead}</p>
      <ol>
        <li>10 文字以上の、でたらめな文字列を決める（合い鍵）。</li>
        <li>Firebase の管理画面 → Firestore → <code>system/config</code> に、文字列の項目 <code>studioKey</code> として書く。</li>
        <li>この PC の <code>.env.local</code> に <code>STUDIO_ADMIN_KEY=（同じ値）</code> を書く。</li>
        <li>サーバーを載せ直して（<code>npm run firebase:deploy</code>）、スタジオを起動し直す。</li>
      </ol>
      <p className="hint">くわしい手順は docs/firebase-setup.md の 2-26。</p>
    </section>
  );
}

type Copied = { kind: 'clothes' | 'background'; id: string; name: string; dollId: string };

export function CloudPanel({ status, manifest, onChanged, onOpen }: { status: Status; manifest: Manifest; onChanged: () => void | Promise<void>; onOpen: (to: Copied) => void }) {
  const [users, setUsers] = useState<CloudUser[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [onlyMakers, setOnlyMakers] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [items, setItems] = useState<{ code: string; list: CloudItem[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // スタジオにコピー: いまコピーしている服、コピーし終えた服（服の ID → 入った先）、できなかった服（服の ID → 理由）
  const [copying, setCopying] = useState<string | null>(null);
  const [copied, setCopied] = useState<Record<string, Copied>>({});
  const [copyFailed, setCopyFailed] = useState<Record<string, string>>({});
  const copy = async (code: string, item: CloudItem) => {
    setCopying(item.id);
    setCopyFailed((f) => ({ ...f, [item.id]: '' }));
    try {
      const made = await api.cloudCopy(code, item.id);
      setCopied((c) => ({ ...c, [item.id]: made }));
      await onChanged();
    } catch (e) {
      // 理由は、その服のカードに出す（一覧が長いと、上の知らせは見えない）
      setCopyFailed((f) => ({ ...f, [item.id]: message(e) }));
    }
    setCopying(null);
  };

  // ほかの利用者へ移す: いま移している服、移し終えた知らせ、できなかった服（服の ID → 理由）
  const [moving, setMoving] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [moveFailed, setMoveFailed] = useState<Record<string, string>>({});
  const move = async (code: string, item: CloudItem) => {
    const text = prompt(`「${item.name}」を移す先の利用者コード（1 人）。`, '');
    if (text === null) return;
    const toCode = normalizeCode(text);
    if (!toCode) return;
    const to = users?.find((u) => u.userCode === toCode);
    if (!confirm(`${KIND_LABEL[item.kind]}「${item.name}」を、${code} から ${toCode}${to ? `（${who(to)}）` : ''} へ移します。\n${code} の持ち物からは無くなります。チケットは動きません。\nよいですか？`)) return;
    setMoving(item.id);
    setMoved(null);
    setMoveFailed((f) => ({ ...f, [item.id]: '' }));
    try {
      const r = await api.cloudMove(code, item.id, toCode);
      setItems((cur) => (cur && cur.code === code ? { code, list: cur.list.filter((x) => x.id !== item.id) } : cur));
      setMoved(`「${r.name}」を ${r.toCode} へ移しました`);
    } catch (e) {
      setMoveFailed((f) => ({ ...f, [item.id]: message(e) }));
    }
    setMoving(null);
  };

  // チケットを配る（一覧の行のボタン）: いま配っている相手、配り終えた知らせ、できなかった理由
  const [giving, setGiving] = useState<string | null>(null);
  const [gave, setGave] = useState<string | null>(null);
  const [giveFailed, setGiveFailed] = useState<string | null>(null);
  const give = async (u: CloudUser) => {
    const text = prompt(`${u.userCode}（${who(u)}）に配るチケットの枚数（1〜${GIFT_MAX}）。`, '5');
    if (text === null) return;
    const count = Number(text.trim());
    setGave(null);
    if (!Number.isInteger(count) || count < 1 || count > GIFT_MAX) {
      setGiveFailed(`配る枚数は 1〜${GIFT_MAX} の整数にしてください`);
      return;
    }
    if (!confirm(`${u.userCode}（${who(u)}）に、チケットを ${count} 枚配ります。${u.movedTo ? `\nこの人は ${u.movedTo} へ移っているので、${u.movedTo} に入ります。` : ''}\n配ったチケットは、取り消せません。よいですか？`)) return;
    setGiving(u.userCode);
    setGiveFailed(null);
    try {
      const r = await api.cloudTickets(u.userCode, count);
      // 入った先（移った人なら、移った先）の残りを、一覧に写す
      setUsers((cur) => cur && cur.map((x) => (x.userCode === r.userCode ? { ...x, tickets: r.tickets } : x)));
      setGave(`${r.userCode} に ${count} 枚配りました（のこり ${r.tickets} 枚）`);
    } catch (e) {
      setGiveFailed(`${u.userCode} に配れませんでした: ${message(e)}`);
    }
    setGiving(null);
  };

  useEffect(() => {
    if (!status.cloud) return;
    let alive = true;
    api.cloudUsers().then(
      (r) => {
        if (!alive) return;
        setUsers(r.users);
        setTruncated(r.truncated);
        setError(null);
      },
      (e) => alive && setError(message(e)),
    );
    return () => {
      alive = false;
    };
  }, [status.cloud, attempt]);

  useEffect(() => {
    if (!picked) return;
    let alive = true;
    api.cloudItems(picked).then(
      (r) => {
        if (!alive) return;
        setItems({ code: picked, list: r.items });
        setError(null);
      },
      (e) => alive && setError(message(e)),
    );
    return () => {
      alive = false;
    };
  }, [picked]);

  const shown = useMemo(() => {
    const word = filter.trim().toLowerCase();
    return (users ?? []).filter((u) => (!onlyMakers || u.made > 0) && (!word || [u.userCode, u.account.email ?? '', u.account.name ?? ''].some((x) => x.toLowerCase().includes(word))));
  }, [users, filter, onlyMakers]);

  if (!status.cloud) return <CloudSetup testId="cloud-setup" title="利用者の服" lead="利用者がアプリで作った服を見るには、アプリのサーバーにつなぐ合い鍵の設定が要ります。" />;

  const dollName = (id: string) => manifest.dolls.find((d) => d.id === id)?.name ?? id;
  const categoryLabel = (item: CloudItem) => (item.kind === 'clothes' ? manifest.dolls.find((d) => d.id === item.dollId)?.categories.find((c) => c.id === item.category)?.label ?? '' : KIND_LABEL[item.kind]);
  const list = items && items.code === picked ? items.list : null;

  return (
    <>
    <section data-testid="cloud-panel">
      <h2>利用者の服</h2>
      <p className="hint">利用者がアプリで作って、いま持っている服・背景・写真です（消した服は出ません）。「スタジオにコピー」で、服・背景をスタジオの素材に写して、使い直せます（利用者の服は、そのまま残ります）。コピーした服は、その服のドールの「一覧」（背景は「背景」）に入ります。上の「ドール」の切り替えは、このタブの中身には関わりません。「ほかの利用者へ移す…」で、服・背景・写真を 1 点ずつ、ほかの利用者の持ち物に移せます（元の人からは無くなります。チケットは動きません）。利用者コードは、「一覧」「背景」の「この人にだけ出す…」「利用者に移す…」に使えます。</p>
      <p className="hint">一覧の「🎫 配る」で、その人にチケットを配れます（配った分は、無料・期限なし。作ったことのない人は、「作ったことのある人だけ」を外すと出ます）。</p>
      {error && (
        <p className="error" data-testid="cloud-error">
          {error} <button onClick={() => { setError(null); setAttempt((n) => n + 1); }}>もう一度</button>
        </p>
      )}
      <div className="row">
        <label>
          さがす
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="利用者コード・メール" data-testid="cloud-filter" />
        </label>
        <label>
          <input type="checkbox" checked={onlyMakers} onChange={(e) => setOnlyMakers(e.target.checked)} data-testid="cloud-only-makers" /> 作ったことのある人だけ
        </label>
        {users && <span className="hint">{shown.length} 人（全部で {users.length} 人{truncated ? '。多すぎるので、途中まで' : ''}）</span>}
      </div>
      {gave && <p className="hint" data-testid="cloud-gave">🎫 {gave}</p>}
      {giveFailed && <p className="error" data-testid="cloud-give-error">{giveFailed}</p>}
      {!users && !error && <p>読み込み中…</p>}
      {users && (
        <div className="cloud-users">
          <div className="cloud-list">
            <table>
              <thead>
                <tr>
                  <th>利用者コード</th>
                  <th>アカウント</th>
                  <th>作った数</th>
                  <th>最後に作った日</th>
                  <th>チケット</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.userCode} className={u.userCode === picked ? 'on' : undefined} onClick={() => setPicked(u.userCode)} data-testid="cloud-user">
                    <td><code>{u.userCode}</code></td>
                    <td>{who(u)}{u.movedTo ? `（→ ${u.movedTo} へ移した）` : ''}</td>
                    <td>{u.made}</td>
                    <td>{day(u.lastAt)}</td>
                    <td>
                      <span data-testid="cloud-tickets">{u.tickets ?? '—'}</span>{' '}
                      <button
                        className="cloud-give"
                        disabled={giving !== null}
                        title="この人に、チケットを配ります（枚数を聞きます）"
                        onClick={(e) => {
                          e.stopPropagation(); // 行をえらぶ操作には、しない
                          void give(u);
                        }}
                        data-testid="cloud-give"
                      >
                        {giving === u.userCode ? '配っています…' : '🎫 配る'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="cloud-items">
            {!picked && <p className="hint">利用者をえらぶと、その人の服が出ます。</p>}
            {picked && !list && !error && <p>読み込み中…</p>}
            {picked && list && (
              <>
                <h3 data-testid="cloud-items-title">
                  <code>{picked}</code> の服（{list.length} 点）
                </h3>
                {moved && <p className="hint" data-testid="cloud-moved">{moved}</p>}
                {list.length === 0 && <p className="hint">いま持っている服は、ありません。</p>}
                <div className="thumbs" data-testid="cloud-items">
                  {list.map((item) => (
                    <figure key={item.id} data-testid="cloud-item" title={item.notes.join('\n') || undefined}>
                      <a href={api.cloudImageUrl(picked, item.id, 'full')} target="_blank" rel="noreferrer">
                        <img src={api.cloudImageUrl(picked, item.id)} alt={item.name} loading="lazy" />
                      </a>
                      <figcaption>{item.name}</figcaption>
                      <span className="hint">
                        {[dollName(item.dollId), categoryLabel(item), item.set ? `セット: ${item.set}` : ''].filter(Boolean).join('・')}
                      </span>
                      <span className="hint">{day(item.createdAt)}{item.notes.length > 0 ? '・注意あり' : ''}</span>
                      {item.kind !== 'photo' &&
                        (copied[item.id] ? (
                          <>
                            <span className="hint" data-testid="cloud-copied">
                              「{dollName(copied[item.id].dollId)}」の{copied[item.id].kind === 'background' ? '「背景」' : `「一覧」（${categoryLabel(item)}のいちばん後ろ）`}に入りました
                            </span>
                            <button onClick={() => onOpen(copied[item.id])} data-testid="cloud-open-copied">入った所を見る</button>
                          </>
                        ) : (
                          <button
                            disabled={copying !== null || !manifest.dolls.some((d) => d.id === item.dollId)}
                            title={manifest.dolls.some((d) => d.id === item.dollId) ? 'この服を、スタジオの素材に写します（公開すると、みんなのゲームに出ます）' : 'この服のドールが、スタジオの素材にありません'}
                            onClick={() => void copy(picked, item)}
                            data-testid="cloud-copy"
                          >
                            {copying === item.id ? 'コピー中…' : 'スタジオにコピー'}
                          </button>
                        ))}
                      <button disabled={moving !== null || copying !== null} title="この 1 点を、ほかの利用者の持ち物に移します（この人からは無くなります）" onClick={() => void move(picked, item)} data-testid="cloud-move">
                        {moving === item.id ? '移しています…' : 'ほかの利用者へ移す…'}
                      </button>
                      {moveFailed[item.id] && <span className="error" data-testid="cloud-move-error">移せませんでした: {moveFailed[item.id]}</span>}
                      {copyFailed[item.id] && <span className="error" data-testid="cloud-copy-error">コピーできませんでした: {copyFailed[item.id]}</span>}
                    </figure>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
    <InquiryPanel />
    {/* ひろば（v0.89.0）: フレンドひろば の一覧・つうほう・消す・もどす。消す・もどす のあとは、利用者の一覧を読み直す（止めた印が変わる） */}
    {users && <PlazaPanel users={users} onChanged={() => setAttempt((n) => n + 1)} />}
    </>
  );
}
