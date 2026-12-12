/**
 * PC スタジオの「ひろば」（v0.89.0）: 利用者が ひろばに出したドールの一覧。困った投稿は「消す」（その利用者は、ひろばに出せなくなる）。
 * 止めた利用者は、「もどす」で、また出せるようにする
 */
import { useState } from 'react';
import { api } from './api';
import type { CloudPlazaPost, CloudUser } from './api';

const when = (at: number) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function PlazaPanel({ users, onChanged }: { users: CloudUser[]; onChanged: () => void | Promise<void> }) {
  const [posts, setPosts] = useState<CloudPlazaPost[] | null>(null);
  const [more, setMore] = useState(false); // まだ古い投稿がある
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mailOf = (code: string) => users.find((u) => u.userCode === code)?.account.email;
  const blocked = users.filter((u) => u.plazaBlocked);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.cloudPlaza();
      setPosts(page.posts);
      setMore(page.more === true);
    } catch (e) {
      setError(`読めませんでした: ${reason(e)}`);
    } finally {
      setLoading(false);
    }
  };
  // 続き（いま出ている いちばん古い投稿より、古い投稿）
  const loadMore = async () => {
    const last = posts?.at(-1);
    if (!last) return;
    setLoading(true);
    setError(null);
    try {
      const page = await api.cloudPlaza(last.createdAt);
      setPosts((list) => [...(list ?? []), ...page.posts.filter((p) => !list?.some((x) => x.userCode === p.userCode))]);
      setMore(page.more === true);
    } catch (e) {
      setError(`読めませんでした: ${reason(e)}`);
    } finally {
      setLoading(false);
    }
  };
  const remove = async (post: CloudPlazaPost) => {
    if (!window.confirm(`${post.userCode} の投稿を、ひろばから消します。この人は、「もどす」まで、ひろばに出せなくなります。よいですか？`)) return;
    setBusy(post.userCode);
    setError(null);
    try {
      await api.cloudPlazaRemove(post.userCode);
      setPosts((list) => list?.filter((p) => p.userCode !== post.userCode) ?? null);
      await onChanged();
    } catch (e) {
      setError(`消せませんでした: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const unblock = async (code: string) => {
    setBusy(code);
    setError(null);
    try {
      await api.cloudPlazaUnblock(code);
      await onChanged();
    } catch (e) {
      setError(`もどせませんでした: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section data-testid="plaza-admin">
      <h2>ひろば</h2>
      <p className="hint">利用者が、ひろばに出したドールです（1 人 1 体。30 日で消えます）。「消す」と、その人は、ひろばに出せなくなります。</p>
      {error && (
        <p className="error" data-testid="plaza-admin-error">
          {error}
        </p>
      )}
      {blocked.length > 0 && (
        <ul className="plaza-admin-blocked-list">
          {blocked.map((u) => (
            <li key={u.userCode} data-testid="plaza-admin-blocked">
              <code>{u.userCode}</code> {u.account.email ?? ''} は、ひろばに出せません{' '}
              <button disabled={busy !== null} onClick={() => void unblock(u.userCode)} data-testid="plaza-admin-unblock">
                {busy === u.userCode ? 'もどしています…' : 'もどす'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button disabled={loading} onClick={() => void load()} data-testid="plaza-admin-open">
        {loading ? '読んでいます…' : posts ? '読み直す' : 'ひろばの投稿を見る'}
      </button>
      {posts && posts.length === 0 && (
        <p className="hint" data-testid="plaza-admin-empty">
          投稿は、ありません。
        </p>
      )}
      {posts && posts.length > 0 && (
        <div className="thumbs" data-testid="plaza-admin-posts">
          {posts.map((post) => (
            <figure key={post.userCode} data-testid="plaza-admin-post">
              <img src={post.picture} alt="" style={{ height: 160, width: 'auto', objectFit: 'contain' }} />
              <figcaption>
                <code>{post.userCode}</code>
                <br />
                {mailOf(post.userCode) ?? ''}
                <br />
                {when(post.createdAt)}
                <br />
                <button disabled={busy !== null} onClick={() => void remove(post)} data-testid="plaza-admin-remove">
                  {busy === post.userCode ? '消しています…' : '消す'}
                </button>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {posts && more && (
        <button disabled={loading} onClick={() => void loadMore()} data-testid="plaza-admin-more">
          {loading ? '読んでいます…' : 'もっと見る'}
        </button>
      )}
    </section>
  );
}
