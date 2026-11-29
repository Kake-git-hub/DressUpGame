/**
 * 投稿（v0.55.0）: X・Instagram へ、絵と、このアプリの URL。端末のちがい（共有の窓が使える・使えない）
 */
import { describe, expect, it } from 'vitest';
import { INSTAGRAM_URL, postCaption, postToInstagram, postToX, POST_TEXT, qrCells, STAMP_NAME, stampAddress, stampHeight, xIntentUrl } from '../services/postPicture';
import type { PostEnv } from '../services/postPicture';

const URL_ = 'https://kake-git-hub.github.io/DressUpGame/';
const picture = new Blob(['x'], { type: 'image/png' });
// phone = 共有の窓で絵を渡せる端末。PC = 渡せない端末
function env(kind: 'phone' | 'pc', more: Partial<PostEnv> = {}) {
  const calls: string[] = [];
  const shared: ShareData[] = [];
  const copied: string[] = [];
  const opened: string[] = [];
  const downloaded: string[] = [];
  const e: PostEnv = {
    ...(kind === 'phone'
      ? {
          canShare: () => true,
          share: async (data) => {
            calls.push('share');
            shared.push(data);
          },
        }
      : {}),
    copy: async (text) => {
      calls.push('copy');
      copied.push(text);
    },
    open: (url) => void opened.push(url),
    download: (_blob, name) => void downloaded.push(name),
    ...more,
  };
  return { e, calls, shared, copied, opened, downloaded };
}

describe('投稿の文と URL', () => {
  it('文のあとに、アプリの URL。X の投稿画面は、文と URL 入り。絵に入れる字は、https:// と最後の / を省く', () => {
    expect(postCaption(URL_)).toBe(`${POST_TEXT}\n${URL_}`);
    const intent = new URL(xIntentUrl(URL_));
    expect([intent.origin + intent.pathname, intent.searchParams.get('text'), intent.searchParams.get('url')]).toEqual(['https://x.com/intent/post', POST_TEXT, URL_]);
    expect([STAMP_NAME, stampAddress(URL_)]).toEqual(['きせかえゲーム', 'kake-git-hub.github.io/DressUpGame']);
    expect([stampHeight(1024), stampHeight(896), stampHeight(200)]).toEqual([123, 120, 120]);
  });
  it('QR コードのます目: 正方形で、3 つのすみに、位置あわせの四角（7 × 7 の黒いふち）がある', () => {
    const cells = qrCells(URL_);
    const n = cells.length;
    expect(cells.every((row) => row.length === n)).toBe(true);
    expect(n).toBeGreaterThanOrEqual(21);
    const corner = (r0: number, c0: number) => [0, 1, 2, 3, 4, 5, 6].every((i) => cells[r0][c0 + i] && cells[r0 + 6][c0 + i] && cells[r0 + i][c0] && cells[r0 + i][c0 + 6]);
    expect([corner(0, 0), corner(0, n - 7), corner(n - 7, 0)]).toEqual([true, true, true]);
  });
});

describe('X に とうこう', () => {
  it('スマホ: 共有の窓に、絵と、文 ＋ URL を渡す（ダウンロードも、画面を開くことも、しない）', async () => {
    const { e, shared, opened, downloaded } = env('phone');
    expect(await postToX(picture, 'a.png', URL_, e)).toBe('shared');
    expect([shared.length, shared[0].text, shared[0].files?.[0].name, shared[0].files?.[0].type]).toEqual([1, postCaption(URL_), 'a.png', 'image/png']);
    expect([opened, downloaded]).toEqual([[], []]);
  });
  it('スマホ: 共有の窓を閉じたら、何もしない', async () => {
    const { e, opened, downloaded } = env('phone', { share: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); } });
    expect(await postToX(picture, 'a.png', URL_, e)).toBe('cancelled');
    expect([opened, downloaded]).toEqual([[], []]);
  });
  it('PC（共有の窓が無い）・絵を渡せない端末・共有がほかの理由で失敗: 絵をダウンロードして、X の投稿画面（文と URL 入り）を開く', async () => {
    for (const made of [env('pc'), env('phone', { canShare: () => false }), env('phone', { canShare: () => { throw new Error('x'); } }), env('phone', { share: async () => { throw new Error('boom'); } })]) {
      expect(await postToX(picture, 'a.png', URL_, made.e)).toBe('opened');
      expect([made.opened, made.downloaded]).toEqual([[xIntentUrl(URL_)], ['a.png']]);
    }
  });
});

describe('Instagram に とうこう', () => {
  it('スマホ: 先に、URL だけをコピーしてから（リンクのスタンプに貼れる）、絵だけを共有の窓に渡す（Instagram は、文を受け取らない）', async () => {
    const { e, calls, shared, copied, opened } = env('phone');
    expect(await postToInstagram(picture, 'a.png', URL_, e)).toBe('shared');
    expect([calls, copied, shared[0].text, shared[0].files?.length, opened]).toEqual([['copy', 'share'], [URL_], undefined, 1, []]);
  });
  it('PC: コピーして、絵をダウンロードして、Instagram を開く', async () => {
    const { e, copied, opened, downloaded } = env('pc');
    expect(await postToInstagram(picture, 'a.png', URL_, e)).toBe('opened');
    expect([copied, opened, downloaded]).toEqual([[URL_], [INSTAGRAM_URL], ['a.png']]);
  });
  it('コピーできない端末でも、止まらない', async () => {
    const { e, shared } = env('phone', { copy: async () => { throw new Error('denied'); } });
    expect(await postToInstagram(picture, 'a.png', URL_, e)).toBe('shared');
    expect(shared).toHaveLength(1);
    expect(await postToInstagram(picture, 'a.png', URL_, env('phone', { copy: undefined }).e)).toBe('shared');
  });
});
