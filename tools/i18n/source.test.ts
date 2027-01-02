// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { EN } from '../../src/i18n/en';

const SRC = join(import.meta.dirname, '../../src');
const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
// 日本語のままにする所（管理者・作者だけが見る画面、確認用、記録、素材づくりの道具）
const SKIP = /^(studio\/|tests\/|i18n\/|studio\.tsx|appStudio\/(StatsView|AdminStats|AdminInquiries|GiftTickets|FakePayPage)|home\/InquiryList|cloud\/fake|services\/(diag|stateStorage|outfitStorage)|notify\/swHandlers|content\/(manifest|legacyCleanup)|pipeline\/|engine\/|types\/)|\.test\./;
// 画面に出ない文（きろくの見出し、文の形を見分ける式、日付）
const NOT_SHOWN = [
  /:$/, // console に出す「…エラー:」
  /^[一二三四五六七八九]$|^十\$\{\} かける/, // 大人の確認の問い（英語は unlock.ts が別に作る）
  /^\$\{\}年\$\{\}月\$\{\}日$/, // 日付（英語は expiry.ts が別に作る）
  /^日本語$/, // 言葉を選ぶボタンの、日本語の名前
];

const files: string[] = [];
const walk = (dir: string): void => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) walk(path);
    else if (/\.tsx?$/.test(e.name) && !SKIP.test(relative(SRC, path))) files.push(path);
  }
};
walk(SRC);

const has = (text: string): boolean => {
  if (Object.hasOwn(EN, text)) return true;
  // はさむ所のある文（`…${n}…`）は、形が合えばよい
  const shape = text.replace(/\$\{\}/g, '\u0000');
  return Object.keys(EN).some((key) => key.replace(/\{\w+\}/g, '\u0000') === shape);
};

describe('英語の抜け', () => {
  const bare: string[] = []; // t・tx を通していない、画面の文
  const missing: string[] = []; // 辞書に無い文
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const at = (n: ts.Node) => `${relative(SRC, file)}:${source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1}`;
    const visit = (n: ts.Node, wrapped: boolean): void => {
      if (ts.isCallExpression(n)) {
        const name = n.expression.getText(source);
        if (/^(t|tx|tm|inLang)$/.test(name)) wrapped = true;
        if (/^console\.|^diag\.note$/.test(name)) return;
      }
      if (ts.isJsxText(n) && JAPANESE.test(n.text)) bare.push(`${at(n)} ${n.text.trim()}`);
      const text = ts.isStringLiteralLike(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => '${}' + s.literal.text).join('') : null;
      if (text !== null && JAPANESE.test(text) && !NOT_SHOWN.some((re) => re.test(text))) {
        if (ts.isJsxAttribute(n.parent) && !wrapped) bare.push(`${at(n)} ${text}`);
        if (!has(text)) missing.push(`${at(n)} ${text}`);
      }
      ts.forEachChild(n, (c) => visit(c, wrapped));
    };
    visit(source, false);
  }
  it('画面の文は、t・tx を通す', () => expect(bare).toEqual([]));
  it('日本語の文は、どれも英語の辞書にある', () => expect(missing).toEqual([]));
  it('はさむ所・太字が、日本語と英語で同じ', () => {
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort();
    const SHORTER = new Set(['作れませんでした（{why}）。チケットは戻しました']); // わけは出さない
    for (const [ja, en] of Object.entries(EN)) {
      if (!SHORTER.has(ja)) expect(holes(en), ja).toEqual(holes(ja));
      expect(en.split('<b>').length, ja).toBe(ja.split('<b>').length);
      expect(JAPANESE.test(en), ja).toBe(false);
    }
  });
});
