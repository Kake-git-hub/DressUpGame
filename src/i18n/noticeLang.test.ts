import { describe, expect, it } from 'vitest';
import { noticeInEnglish, rememberNoticeLang } from './noticeLang';

// 端末の置き場（CacheStorage）の代わり
const box = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    open: async () => ({ put: async (key: string, value: Response) => void kept.set(key, await value.text()) }),
    match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined),
    delete: async () => (kept.clear(), true),
  } as unknown as CacheStorage & { kept: Map<string, string> };
};

describe('通知の題の言葉', () => {
  it('英語を選ぶと英語、日本語にもどすと消える', async () => {
    const storage = box();
    expect(await noticeInEnglish(storage)).toBe(false);
    await rememberNoticeLang('en', storage);
    expect(await noticeInEnglish(storage)).toBe(true);
    await rememberNoticeLang('ja', storage);
    expect([await noticeInEnglish(storage), storage.kept.size]).toEqual([false, 0]);
  });
  it('置き場が無い・こわれていても、投げない（日本語）', async () => {
    const broken = { match: () => Promise.reject(new Error('x')), open: () => Promise.reject(new Error('x')), delete: () => Promise.reject(new Error('x')) } as unknown as CacheStorage;
    await rememberNoticeLang('en', broken);
    expect([await noticeInEnglish(broken), await noticeInEnglish(undefined)]).toEqual([false, false]);
  });
});
