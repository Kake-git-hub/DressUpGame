/**
 * 通知の題の言葉。通知は、アプリを閉じている間に Service Worker が出す。Service Worker は localStorage を読めないので、Cache に置く。
 * 読めない・置けないときは、日本語
 */
import type { Lang } from './lang';

const BOX = 'dressup-lang';
const KEY = '/DressUpGame/notice-lang';

export async function rememberNoticeLang(lang: Lang, storage: CacheStorage | undefined = globalThis.caches): Promise<void> {
  try {
    if (!storage) return;
    // 日本語だけの端末には、何も置かない
    if (lang === 'ja') await storage.delete(BOX);
    else await (await storage.open(BOX)).put(KEY, new Response(lang));
  } catch {
    // 置けなくても、動く（題が日本語になるだけ）
  }
}
export async function noticeInEnglish(storage: CacheStorage | undefined = globalThis.caches): Promise<boolean> {
  try {
    return (await (await storage?.match(KEY))?.text()) === 'en';
  } catch {
    return false;
  }
}
