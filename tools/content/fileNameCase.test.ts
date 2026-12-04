/**
 * 大文字と小文字だけがちがう、同じ名前のプログラムを置かない
 * Windows は、ファイル名の大文字と小文字を区別しない。開発サーバー（PC スタジオの「ゲームで確認」）は、
 * 拡張子なしの './InstallHint' を、.ts → .tsx の順に探すので、installHint.ts があると、そちらを読んでしまう（v0.64.5 で直した）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CODE = /\.(ts|tsx|js|jsx|mjs|mts)$/;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'lib' ? [] : walk(full);
    return CODE.test(entry.name) ? [full] : [];
  });
}

describe('ファイル名', () => {
  it('同じフォルダに、大文字と小文字だけがちがう名前のプログラムが無い', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const file of ['src', 'tools', 'functions', 'e2e'].flatMap((dir) => walk(path.resolve(dir)))) {
      const key = file.replace(CODE, '').toLowerCase();
      const other = seen.get(key);
      if (other && other.replace(CODE, '') !== file.replace(CODE, '')) clashes.push(`${path.relative('.', other)} と ${path.relative('.', file)}`);
      seen.set(key, file);
    }
    expect(clashes).toEqual([]);
  });
});
