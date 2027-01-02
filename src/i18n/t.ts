/** 画面の部品（.tsx）が使う入口: 文の言葉（core.ts）と、太字・部品をはさむ tx。サーバーと共用のファイル（.ts）は、React を読まない core.ts を使う */
import { Fragment, createElement, type ReactNode } from 'react';
import { type Vars, t } from './core';

export { inLang, setDictionary, t, tm, UNKNOWN_MESSAGE, type Dict } from './core';

// 部品（絵のボタン など）も はさめる。<wbr> は「ここで折れてよい」
export function tx(ja: string, vars: Record<string, ReactNode> = {}): ReactNode {
  const plain: Vars = {};
  for (const [name, value] of Object.entries(vars)) plain[name] = typeof value === 'string' || typeof value === 'number' ? value : `\uE000${name}\uE000`;
  return t(ja, plain)
    .split(/(<b>.*?<\/b>|<wbr>|\uE000\w+\uE000)/s)
    .filter((part) => part !== '')
    .map((part, i) => {
      if (part === '<wbr>') return createElement('wbr', { key: i });
      if (part.startsWith('\uE000')) return createElement(Fragment, { key: i }, vars[part.slice(1, -1)]);
      return part.startsWith('<b>') ? createElement('b', { key: i }, part.slice(3, -4)) : createElement(Fragment, { key: i }, part);
    });
}
