/**
 * できなかった品目の記録（調べもの用）: その品目で AI に出した頼みの文と、返事・失敗の理由を控える。
 *
 * 控えるだけで、生成のしかたは変えない。書けなくても、生成は続ける。絵そのもの（利用者の写真・できた絵）は、控えない。
 * 置き場は failures/{id}。管理者の ぶんせき（adminStats の failures）で読む。
 */
import type { WireFailureCall } from '../../src/cloud/wire.ts';
import { AiError } from '../studio/ai.ts';
import type { AiTrouble, ImageAi, TextAi } from '../studio/ai.ts';

// 1 件に控える量の上限（Firestore の 1 つの文書に収める）
export const FAILURE_PROMPT_MAX = 6000;
export const FAILURE_REPLY_MAX = 1500;
export const FAILURE_ERROR_MAX = 500;
export const FAILURE_CALLS_MAX = 16;
// ぶんせきに出す件数（新しい順）
export const FAILURES_SHOWN = 100;

const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…（${value.length} 字）` : value);
export const failureError = (error: unknown) => cut(error instanceof Error ? error.message : String(error), FAILURE_ERROR_MAX);

// 控えの入れ物（品目ごとに calls を入れ替える）
export interface CallLog {
  calls: WireFailureCall[];
  trouble?: AiTrouble; // 作者が手を打つまで直らない失敗があった
}

// できなかった理由の、利用者に見せる文（v0.105.0）。くわしい理由（API・料金・サーバーの中身）は、記録（failures）と仕事の文書にだけ残す
// FIXING = 作者に連絡が行く失敗（AiTrouble）、WAIT = 待てば直る失敗
export const FIXING_NOTE = 'いま、かいはつしゃが なおしています。いましばらく おまちください（チケットは もどしたよ）';
export const WAIT_NOTE = 'いま、ちょっと つくれなく なっているよ。すこし まってから、もういちど ためしてね（チケットは もどしたよ）';
export const REFUSED_NOTE = 'この おねがいでは つくれなかったよ。ちがう おねがいで ためしてね（チケットは もどしたよ）';
export const PLAIN_NOTE = 'うまく つくれなかったよ。もういちど ためしてね（チケットは もどしたよ）';
/** 仕事の文書の理由 → 利用者に見せる文。前の版が書いた理由にも効くように、返すときに文で見分ける。英字の言葉が無い理由（1 日の上限など）は、そのまま */
export function publicNotes(notes: string[]): string[] {
  const all = notes.join(' ');
  if (/API の(月の上限額|残高|キー)/.test(all)) return [FIXING_NOTE];
  if (/API の(利用制限|エラー)|API に接続|API から返答|サーバーの準備/.test(all)) return [WAIT_NOTE];
  if (/API .*(断りました|受け付けませんでした)/.test(all)) return [REFUSED_NOTE];
  return /[A-Za-z]{3,}/.test(all) ? [PLAIN_NOTE] : notes;
}

// 呼び出しを控える AI（中身は、渡された AI をそのまま呼ぶ。失敗も、そのまま投げる）
export function recordAi(ai: { text: TextAi | null; image: ImageAi | null }, log: CallLog): { text: TextAi | null; image: ImageAi | null } {
  const note = (call: WireFailureCall) => {
    if (log.calls.length < FAILURE_CALLS_MAX) log.calls.push(call);
  };
  const failed = (error: unknown) => {
    if (error instanceof AiError && error.trouble) log.trouble = error.trouble;
    return { ok: false, error: failureError(error), ...(error instanceof AiError && error.blocked ? { blocked: true } : {}) };
  };
  const { text, image } = ai;
  return {
    text: text && {
      async json<T>(input: Parameters<TextAi['json']>[0]): Promise<T> {
        const base = { step: 'text' as const, prompt: cut(input.prompt, FAILURE_PROMPT_MAX), images: input.images?.length ?? 0 };
        try {
          const reply = await text.json<T>(input);
          note({ ...base, ok: true, reply: cut(JSON.stringify(reply) ?? '', FAILURE_REPLY_MAX) });
          return reply;
        } catch (error) {
          note({ ...base, ...failed(error) });
          throw error;
        }
      },
    },
    image: image && {
      async generate(input: Parameters<ImageAi['generate']>[0]): Promise<Buffer> {
        const base = { step: 'draw' as const, prompt: cut(input.prompt, FAILURE_PROMPT_MAX), images: input.images.length };
        try {
          const made = await image.generate(input);
          note({ ...base, ok: true });
          return made;
        } catch (error) {
          note({ ...base, ...failed(error) });
          throw error;
        }
      },
    },
  };
}
