/**
 * 文を、画面の言葉で出す（v0.114.0）。見出しは、いままでどおりの日本語の文。
 *   t('あそぶ')                       そのまま
 *   t('のこり {n} まい', { n })        数や名前をはさむ
 *   tx('のこり <b>{n}</b> まい', …)    <b> の所を太字に（画面の部品として返す）
 *   tm(error.message)                サーバーから来た文。英語に無ければ、決まった英語の文
 * 英語の側では、{n|ticket|tickets} と書くと、1 のときと、それ以外で選べる。
 * 日本語のときは辞書を見ない。英語の辞書に無い文は、日本語のまま出す（こわれるより、よい）。抜けは src/tests/i18nSource.test.ts が見つける
 */
import { Fragment, createElement, type ReactNode } from 'react';
import { lang } from './lang';

export type Dict = Record<string, string>;
type Vars = Record<string, string | number>;

const HOLE = /\{(\w+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let dict: Dict = {};
let shapes: { re: RegExp; names: string[]; to: string }[] = [];
// 読んだ辞書を入れる。はさむ所のある見出しは、できあがった文（サーバーの「のこり 3 枚」など）からも引けるようにしておく
export function setDictionary(next: Dict): void {
  dict = next;
  shapes = Object.entries(next)
    .filter(([ja]) => /\{\w+\}/.test(ja))
    .sort(([a], [b]) => b.length - a.length) // 長い（くわしい）形から
    .map(([ja, to]) => {
      const names: string[] = [];
      const re = ja
        .split(/(\{\w+\})/)
        .map((part) => {
          const name = /^\{(\w+)\}$/.exec(part)?.[1];
          if (!name) return escape(part);
          names.push(name);
          return '(.+?)';
        })
        .join('');
      return { re: new RegExp(`^${re}$`, 's'), names, to };
    });
}

const fill = (text: string, vars: Vars): string =>
  text.replace(HOLE, (all, name: string, one?: string, many?: string) => {
    if (!(name in vars)) return all;
    return one === undefined ? String(vars[name]) : Number(vars[name]) === 1 ? one : many!;
  });

// 英語の文。無ければ undefined
function english(ja: string, vars: Vars): string | undefined {
  const exact = Object.hasOwn(dict, ja) ? dict[ja] : undefined;
  if (exact !== undefined) return fill(exact, vars);
  for (const { re, names, to } of shapes) {
    const hit = re.exec(ja);
    // はさまっている言葉（種類の名前など）も、辞書にあれば訳す
    if (hit) return fill(to, Object.fromEntries(names.map((name, i) => [name, Object.hasOwn(dict, hit[i + 1]) ? dict[hit[i + 1]] : hit[i + 1]])));
  }
  return undefined;
}

export const t = (ja: string, vars: Vars = {}): string => (lang() === 'ja' ? fill(ja, vars) : (english(ja, vars) ?? fill(ja, vars)));

export const UNKNOWN_MESSAGE = 'Something went wrong. Please try again.';
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
export const tm = (message: string): string => (lang() === 'ja' || !JAPANESE.test(message) ? message : (english(message, {}) ?? UNKNOWN_MESSAGE));

// 部品（絵のボタン など）も はさめる。<wbr> は「ここで折れてよい」
export function tx(ja: string, vars: Record<string, ReactNode> = {}): ReactNode {
  const plain: Vars = {};
  for (const [name, value] of Object.entries(vars)) plain[name] = typeof value === 'string' || typeof value === 'number' ? value : `\u0000${name}\u0000`;
  return t(ja, plain)
    .split(/(<b>.*?<\/b>|<wbr>|\u0000\w+\u0000)/s)
    .filter((part) => part !== '')
    .map((part, i) => {
      if (part === '<wbr>') return createElement('wbr', { key: i });
      if (part.startsWith('\u0000')) return createElement(Fragment, { key: i }, vars[part.slice(1, -1)]);
      return part.startsWith('<b>') ? createElement('b', { key: i }, part.slice(3, -4)) : createElement(Fragment, { key: i }, part);
    });
}

// ファイルの先に置いた文の一覧（{ 印: '文' }・[{ label: '文' }]）を、読むときに訳すようにする。形・型は、そのまま。
// 言葉は画面を描く前に決まるが、このファイルは その前に読まれるので、置いた時には訳せない
export function inLang<T>(words: T): T {
  if (typeof words !== 'object' || words === null) return words;
  const out: object = Array.isArray(words) ? [] : {};
  for (const [key, value] of Object.entries(words)) {
    if (typeof value === 'string' && JAPANESE.test(value)) Object.defineProperty(out, key, { enumerable: true, configurable: true, get: () => t(value) });
    else (out as Record<string, unknown>)[key] = inLang(value);
  }
  return out as T;
}
