import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { curtainText, startLang } from '../i18n/boot';
import { THEME_MAX } from '../cloud/backend';
import { EN } from '../i18n/en';
import THEME_WORDS from '../i18n/en/themes';
import { lang, pickLang, setCurrentLang } from '../i18n/lang';
import { inLang, setDictionary, t, tm, tx, UNKNOWN_MESSAGE } from '../i18n/t';
import { looksLikeCollab } from '../plaza/plazaLink';
import { xIntentUrl } from '../services/postPicture';
import { refusalText } from '../trade/tradeFlow';

const english = () => {
  setDictionary(EN);
  setCurrentLang('en');
};
afterEach(() => {
  setCurrentLang('ja');
  setDictionary({});
  vi.useRealTimers();
});

describe('言葉を決める', () => {
  const pick = (languages: string[], more: Partial<Parameters<typeof pickLang>[0]> = {}) => pickLang({ search: '', saved: null, languages, ...more });
  it('端末の言葉: 日本語は日本語、ほかは英語、分からなければ日本語', () => {
    expect([pick(['ja-JP', 'en']), pick(['ja']), pick(['en-US', 'ja']), pick(['zh-TW']), pick([]), pick([''])]).toEqual(['ja', 'ja', 'en', 'en', 'ja', 'ja']);
  });
  it('選んで覚えた言葉が先。URL の ?lang= は、もっと先。知らない言葉は見ない', () => {
    expect(pick(['en'], { saved: 'ja' })).toBe('ja');
    expect(pick(['ja'], { saved: 'ja', search: '?lang=en' })).toBe('en');
    expect(pick(['ja'], { saved: 'fr', search: '?lang=fr' })).toBe('ja');
  });
});

describe('起動', () => {
  it('日本語は待たない（null）。幕の文は、言葉どおり', () => {
    expect(startLang(undefined, 'ja')).toBeNull();
    expect([curtainText(false, 'ja'), curtainText(true, 'en')]).toEqual(['よみこみちゅう…', 'Updating…']);
  });
  it('英語の辞書を読めたら英語。題も変える', async () => {
    await startLang(() => Promise.resolve({ EN: { あそぶ: 'Play' } }), 'en');
    expect([lang(), t('あそぶ'), document.title, document.documentElement.lang]).toEqual(['en', 'Play', 'Kisekae Dress-Up', 'en']);
  });
  it('読めなかったら日本語で開く（白い画面にしない）', async () => {
    await startLang(() => Promise.reject(new Error('offline')), 'en');
    expect([lang(), t('あそぶ')]).toEqual(['ja', 'あそぶ']);
  });
  it('長くかかったら日本語で開き、あとから届いても変えない', async () => {
    vi.useFakeTimers();
    let arrive: (v: { EN: Record<string, string> }) => void = () => undefined;
    const started = startLang(() => new Promise((resolve) => (arrive = resolve)), 'en');
    await vi.advanceTimersByTimeAsync(10_000);
    await started;
    arrive({ EN: { あそぶ: 'Play' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(lang()).toBe('ja');
  });
});

describe('文を出す', () => {
  it('日本語は、そのまま。数だけ はさむ', () => {
    setDictionary(EN);
    expect([t('あそぶ'), t('{n} まい', { n: 3 }), tm('知らない文')]).toEqual(['あそぶ', '3 まい', '知らない文']);
  });
  it('1 つと 2 つ以上', () => {
    english();
    expect([t('チケット {tickets} 枚', { tickets: 1 }), t('チケット {tickets} 枚', { tickets: 2 }), t('チケット {tickets} 枚', { tickets: 0 })]).toEqual(['1 ticket', '2 tickets', '0 tickets']);
  });
  it('辞書に無い言葉（作者が新しく足した種類）は、そのまま。2 回通しても、変わらない', () => {
    english();
    expect([t('マント'), t(t('あそぶ'))]).toEqual(['マント', 'Play']);
  });
  it('サーバーの文: 数が入っていても引ける。知らない文は、決まった英語。英語はそのまま', () => {
    english();
    expect(tm('チケットが足りません（のこり 3 枚、必要 5 枚）')).toBe('Not enough tickets (you have 3, you need 5)');
    expect([tm('はじめて見る文です'), tm('bad request')]).toEqual([UNKNOWN_MESSAGE, 'bad request']);
  });
  it('太字・折れてよい所', () => {
    english();
    expect(renderToStaticMarkup(createElement('p', null, tx('のこり <b>{tickets}</b> まい', { tickets: 3 })))).toBe('<p><b>3</b> left</p>');
    expect(renderToStaticMarkup(createElement('p', null, tx('ともだちに<wbr>おしえる')))).toBe('<p>Tell a <wbr/>friend</p>');
  });
  it('先に置いた一覧（inLang）は、読むときの言葉になる', () => {
    const words = inLang({ a: 'あそぶ', list: [{ label: 'つくる', id: 1 }], f: (n: number) => n + 1 });
    expect([words.a, words.list[0].label, words.list.length]).toEqual(['あそぶ', 'つくる', 1]);
    english();
    expect([words.a, words.list[0].label, words.f(1)]).toEqual(['Play', 'Create', 2]);
  });
});

describe('点検で見つかった所', () => {
  it('テーマの例は、英語でも注文に入る長さ（THEME_MAX）', () => {
    expect(Object.values(THEME_WORDS).filter((text) => text.length > THEME_MAX)).toEqual([]);
  });
  it('こうかんの断り・X の文・コラボのコードの見分けも英語', () => {
    english();
    for (const why of ['expired', 'busy', 'self', 'unknown', 'limit', 'not-movable'] as const) expect(refusalText(why)).not.toMatch(/[ぁ-んァ-ヶ]/);
    expect(decodeURIComponent(xIntentUrl('https://x.test/'))).not.toMatch(/つくったよ/);
    expect(looksLikeCollab('Photo Duo:1234')).toBe(true);
  });
});
