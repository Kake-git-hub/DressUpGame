// 試しの道具（捨てる前提）: 企画とテーマの測りを、考える量 medium（既定）と low で見比べる。文の AI だけ（作者の費用。了承した回数の中でだけ）
//   リポジトリの上で: NODE_USE_ENV_PROXY=1 npx tsx docs/superpowers/specs/2026-12-02-cost-trial/thinking.mts <結果の JSON>
import fs from 'node:fs';
import { findStyle } from '../../../../src/studio/stylePresets.ts';
import { createGeminiText, GEMINI_TEXT_MODEL } from '../../../../tools/studio/ai.ts';
import { planItems } from '../../../../tools/studio/generate.ts';
import { axesFor, dollLines, drawHints, levelOf, measureTheme, widthKind, widthLines } from '../../../../tools/studio/themeWidth.ts';

const out = process.argv[2];
const doll = JSON.parse(fs.readFileSync('../DressUpGame-content/manifest.json', 'utf8')).dolls.find((d: { name: string }) => d.name === 'おんなのこ');
const usage: Record<string, { calls: number; input: number; output: number; thought: number; ms: number }> = {};
const ai = (level: string | null, tag: string) =>
  createGeminiText('dummy', GEMINI_TEXT_MODEL, (async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (level) body.generation_config = { thinking_level: level };
    const t = Date.now();
    const res = await fetch(url, { ...init, body: JSON.stringify(body) });
    const text = await res.text();
    const u = (JSON.parse(text).usage ?? {}) as Record<string, number>;
    const k = `${tag}:${level ?? 'default'}`;
    const a = (usage[k] ??= { calls: 0, input: 0, output: 0, thought: 0, ms: 0 });
    a.calls++; a.input += u.total_input_tokens ?? 0; a.output += u.total_output_tokens ?? 0; a.thought += u.total_thought_tokens ?? 0; a.ms += Date.now() - t;
    if (!res.ok) console.log('ERR', res.status, text.slice(0, 300));
    return new Response(text, { status: res.status });
  }) as unknown as typeof fetch);

const cases = [
  ['はる', 'ドレス'], ['うみのおひめさま', 'ドレス'], ['あかい リボンの ついた しろい ワンピース', 'ドレス'],
  ['まほうつかい', 'トップス'], ['きょうりゅう', 'ぼうし'], ['ゆきの ひの あったかい くつ', 'くつ'], ['ねこ', 'ヘアスタイル'], ['アイドル', 'かお'],
];
const levels: (string | null)[] = [null, 'low'];
const style = findStyle('anime').prompt;
const record: unknown[] = [];
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
for (const [theme, categoryId] of cases) {
  const label = doll.categories.find((c: { id: string }) => c.id === categoryId).label ?? categoryId;
  const axes = axesFor(widthKind(label), doll.name);
  // テーマの測り: それぞれ 2 回
  const measures: Record<string, unknown[]> = {};
  for (const level of levels) {
    measures[level ?? 'default'] = [];
    for (let i = 0; i < 2; i++) {
      const m = await measureTheme(ai(level, 'measure'), { theme, categoryLabels: [label], axes }, 30000);
      measures[level ?? 'default'].push(m && { fixed: m.fixed, topics: m.topics, level: levelOf(m.fixed, m.topics) });
    }
  }
  // 企画: 既定の測りの 1 回めで、くじを決めて、同じ行を両方に渡す
  const base = await measureTheme(ai(null, 'measure'), { theme, categoryLabels: [label], axes }, 30000);
  const lv = base ? levelOf(base.fixed, base.topics) : 'normal';
  const hints = base ? drawHints(lv, base.fixed, axes, rand) : [];
  const extra = [...widthLines(lv, hints, []), ...dollLines(doll.name)];
  const plans: Record<string, unknown[]> = {};
  for (const level of levels) {
    plans[level ?? 'default'] = [];
    for (let i = 0; i < 2; i++) {
      try {
        const items = await planItems(ai(level, 'plan'), doll, { theme, count: 1, categories: [categoryId], style, extra });
        plans[level ?? 'default'].push(items[0]);
      } catch (e) { plans[level ?? 'default'].push({ error: (e as Error).message }); }
    }
  }
  record.push({ theme, categoryId, measures, width: lv, hints: hints.map((h) => h.ja), plans });
  console.log('done', theme);
}
fs.writeFileSync(out, JSON.stringify({ usage, record }, null, 1));
console.log(JSON.stringify(usage, null, 1));
