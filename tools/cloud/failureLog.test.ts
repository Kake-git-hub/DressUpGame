// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FIXING_NOTE, PLAIN_NOTE, publicNotes, REFUSED_NOTE, WAIT_NOTE } from './failureLog.ts';

const wrap = (why: string) => [`作れませんでした（${why}）。チケットは戻しました`];
describe('publicNotes（利用者に見せる、できなかった理由）', () => {
  it.each([
    ['企画を作れませんでした: Gemini API の月の上限額に達しています。Google AI Studio の「Spend」（https://ai.studio/spend）で上限を確かめてください', FIXING_NOTE],
    ['Gemini API の残高がなくなりました。', FIXING_NOTE],
    ['Gemini API のキーが正しくありません（GEMINI_API_KEY）', FIXING_NOTE],
    ['Gemini API の利用制限に達しました。少し待ってからやり直してください', WAIT_NOTE],
    ['Gemini API のエラー（500）: boom', WAIT_NOTE],
    ['Gemini API に接続できませんでした（fetch failed）', WAIT_NOTE],
    ['Gemini API が内容の決まりにより断りました（blocked）', REFUSED_NOTE],
    ['Gemini API がこの依頼を受け付けませんでした。テーマを変えてみてください', REFUSED_NOTE],
    ['Gemini API が画像を返しませんでした（completed）', PLAIN_NOTE],
    ["Cannot read properties of undefined", PLAIN_NOTE],
  ])('%s', (why, note) => expect(publicNotes(wrap(why))).toEqual([note]));
  it('利用者向けに書いた理由（1 日の上限など）は、そのまま', () => {
    const limit = wrap('今日は、作れる枚数の上限に達しました。あした、もう一度ためしてください');
    expect(publicNotes(limit)).toEqual(limit);
    expect(publicNotes([])).toEqual([]);
  });
});
