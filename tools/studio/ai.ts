/**
 * AI の呼び出し（文章 = Claude API、画像 = Gemini API）
 *
 * キーはサーバー側の環境変数に置く（ANTHROPIC_API_KEY、GEMINI_API_KEY）。画面には渡さない。
 * テストでは、この interface を満たす偽物を差し込む。
 */
import Anthropic from '@anthropic-ai/sdk';

// 作者が手を打つまで直らないわけ（作者の端末へ知らせる。tools/cloud/ownerAlert.ts）
//   cap = 月の上限額、credit = 前払いの残高切れ、key = キーが使えない
export type AiTrouble = 'cap' | 'credit' | 'key';

export class AiError extends Error {
  readonly status: number;
  readonly retryable: boolean; // 同じ依頼をもう一度出す意味があるか（画像が返らなかった、など）
  readonly blocked: boolean; // 内容の決まりで断られた（説明文を書き直せば通るかもしれない）
  readonly trouble?: AiTrouble;
  constructor(message: string, status = 502, retryable = false, blocked = false, trouble?: AiTrouble) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    this.blocked = blocked;
    if (trouble) this.trouble = trouble;
  }
}

// 1 回の呼び出しで使ったトークン（料金のもと）。返答が無かった・断られたときは ok = false で、数は分かった分だけ
export interface AiUsage {
  model: string;
  ok: boolean;
  input: number; // 入力（頼みの文と、渡した絵）
  output: number; // 出力（文と絵。考えた分は入れない）
  image: number; // 出力のうち、絵の分
  thought: number; // 考えた分（出力とは別に数えられ、課金される）
}
export type UsageReport = (usage: AiUsage) => void;

export interface TextAi {
  // 指示と画像（任意）を渡し、schema に合う JSON を受け取る
  json<T>(input: { system: string; prompt: string; images?: Buffer[]; schema: Record<string, unknown> }): Promise<T>;
  // 同じ AI で、呼び出しごとの使用量を report に知らせるもの（知らせられない AI には無い）
  metered?(report: UsageReport): TextAi;
}

export interface ImageAi {
  // 指示と参考画像（PNG）を渡し、できた画像を受け取る。aspect = 縦横の比（無ければ正方形 '1:1'）
  generate(input: { prompt: string; images: Buffer[]; aspect?: string }): Promise<Buffer>;
  metered?(report: UsageReport): ImageAi;
}

export interface AiClients {
  text: TextAi | null; // キーが無ければ null
  image: ImageAi | null;
}

export function createClaude(apiKey: string, model: string): TextAi {
  const client = new Anthropic({ apiKey });
  return {
    async json<T>(input: { system: string; prompt: string; images?: Buffer[]; schema: Record<string, unknown> }): Promise<T> {
      const content: Anthropic.Beta.BetaContentBlockParam[] = [
        ...(input.images ?? []).map(
          (data): Anthropic.Beta.BetaImageBlockParam => ({
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: data.toString('base64') },
          }),
        ),
        { type: 'text', text: input.prompt },
      ];
      let response: Anthropic.Beta.BetaMessage;
      try {
        response = await client.beta.messages.create({
          model,
          max_tokens: 16000,
          // 安全上の理由で断られたときは、API 側で別のモデルに切り替えてやり直す
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: input.system,
          messages: [{ role: 'user', content }],
          output_config: { format: { type: 'json_schema', schema: input.schema } },
        });
      } catch (error) {
        if (error instanceof Anthropic.AuthenticationError) throw new AiError('Claude API のキーが正しくありません（ANTHROPIC_API_KEY）', 500);
        if (error instanceof Anthropic.RateLimitError) throw new AiError('Claude API の利用制限に達しました。少し待ってからやり直してください', 429);
        if (error instanceof Anthropic.APIError) throw new AiError(`Claude API のエラー（${error.status ?? '接続'}）: ${error.message}`);
        throw error;
      }
      if (response.stop_reason === 'refusal') throw new AiError('Claude API がこの依頼を受け付けませんでした。テーマを変えてみてください', 422);
      if (response.stop_reason === 'max_tokens') throw new AiError('Claude API の返答が長すぎて途中で切れました。品目数を減らしてください');
      const text = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')?.text;
      if (!text) throw new AiError('Claude API から返答がありませんでした');
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new AiError('Claude API の返答を読み取れませんでした');
      }
    },
  };
}

interface GeminiBlock {
  type?: string;
  data?: string;
}
// 返答の usage（https://aistudio.google.com/api-reference/interactions-api、2026-11-30 確認）
interface GeminiUsage {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  output_tokens_by_modality?: { modality?: string; tokens?: number }[];
}
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
export function usageOf(model: string, usage: GeminiUsage | undefined, ok: boolean): AiUsage {
  const image = (Array.isArray(usage?.output_tokens_by_modality) ? usage.output_tokens_by_modality : []).reduce((n, m) => n + (m?.modality === 'image' ? count(m.tokens) : 0), 0);
  return { model, ok, input: count(usage?.total_input_tokens), output: count(usage?.total_output_tokens), image, thought: count(usage?.total_thought_tokens) };
}
// 使用量の知らせは、生成をこわさない
const tell = (report: UsageReport | undefined, usage: AiUsage) => {
  try {
    report?.(usage);
  } catch {
    // 知らせられなくても、続ける
  }
};

interface GeminiInteraction {
  usage?: GeminiUsage;
  steps?: { type?: string; content?: GeminiBlock[] }[];
  output_image?: GeminiBlock; // SDK が付ける近道。REST の返答に入っていれば使う
  status?: string;
  error?: { message?: string };
}

/**
 * Gemini の画像生成（Interactions API、REST）。
 * 形は公式の説明（https://ai.google.dev/gemini-api/docs/image-generation、2026-11-16 確認）に合わせた:
 *   POST /v1beta/interactions、input に画像と文章を並べ、response_format で正方形の画像だけを求める。
 * 本物のキーで動かしている（2026-11-19 から）。モデル名は環境変数 STUDIO_GEMINI_MODEL で変えられる。
 */
export type ImageSize = '1K' | '2K' | '4K';
export const IMAGE_SIZES: ImageSize[] = ['1K', '2K', '4K'];

// 画像の大きさは値段に効く。ドールのキャンバスは 1024px なので、既定は 1K
export function createGemini(apiKey: string, model: string, fetchImpl: typeof fetch = fetch, imageSize: ImageSize = '1K', report?: UsageReport): ImageAi {
  return {
    metered: (to) => createGemini(apiKey, model, fetchImpl, imageSize, to),
    async generate(input: { prompt: string; images: Buffer[]; aspect?: string }): Promise<Buffer> {
      let usage: GeminiUsage | undefined;
      let ok = false;
      try {
        return await draw(input, (seen) => (usage = seen), () => (ok = true));
      } finally {
        tell(report, usageOf(model, usage, ok));
      }
    },
  };
  async function draw(input: { prompt: string; images: Buffer[]; aspect?: string }, saw: (usage: GeminiUsage | undefined) => void, good: () => void): Promise<Buffer> {
    {
      const body = {
        model,
        input: [
          ...input.images.map((data) => ({ type: 'image', mime_type: 'image/png', data: data.toString('base64') })),
          { type: 'text', text: input.prompt },
        ],
        response_format: { type: 'image', aspect_ratio: input.aspect ?? '1:1', image_size: imageSize },
      };
      let response: Response;
      try {
        response = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, 'api-revision': '2026-05-20' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(180_000),
        });
      } catch (error) {
        throw new AiError(`Gemini API に接続できませんでした（${(error as Error).message}）`);
      }
      const json = (await response.json().catch(() => ({}))) as GeminiInteraction;
      saw(json.usage);
      if (!response.ok) {
        if (response.status === 429) {
          // 月の上限額は、待っても直らない（AI Studio の「Spend」で上限を変える）
          if (/spend(ing)? cap/i.test(json.error?.message ?? '')) {
            throw new AiError('Gemini API の月の上限額に達しています。Google AI Studio の「Spend」（https://ai.studio/spend）で上限を確かめてください', 429, false, false, 'cap');
          }
          throw new AiError('Gemini API の利用制限に達しました。少し待ってからやり直してください', 429);
        }
        if (response.status === 402) throw new AiError('Gemini API の残高がなくなりました。Google AI Studio の「Billing」（https://aistudio.google.com/billing）で足してください', 402, false, false, 'credit');
        if (response.status === 401 || response.status === 403) throw new AiError('Gemini API のキーが正しくありません（GEMINI_API_KEY）', 500, false, false, 'key');
        const detail = json.error?.message ?? '';
        if (response.status === 400 && /prohibited|blocked|safety|policy/i.test(detail)) {
          throw new AiError(`Gemini API が内容の決まりにより断りました（${detail}）`, 422, false, true);
        }
        throw new AiError(`Gemini API のエラー（${response.status}）: ${json.error?.message ?? '詳細なし'}`);
      }
      // 最後に出てきた画像を使う
      let data = json.output_image?.data;
      for (const step of json.steps ?? []) {
        if (step.type !== 'model_output') continue;
        for (const block of step.content ?? []) if (block.type === 'image' && block.data) data = block.data;
      }
      if (data) {
        good();
        return Buffer.from(data, 'base64');
      }
      if (/prohibited|blocked|safety/i.test(json.status ?? '')) throw new AiError(`Gemini API が内容の決まりにより断りました（${json.status}）`, 422, false, true);
      throw new AiError(`Gemini API が画像を返しませんでした（${json.status ?? '理由なし'}）`, 422, true);
    }
  }
}

// Gemini が受け付ける JSON Schema は一部だけ。additionalProperties は、どの深さからも取り除く（渡された schema は書き換えない）
function forGemini(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(forGemini);
  if (typeof schema !== 'object' || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => key !== 'additionalProperties')
      .map(([key, value]) => [key, forGemini(value)]),
  );
}

interface GeminiTextInteraction {
  usage?: GeminiUsage;
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  status?: string;
  error?: { message?: string };
}

/**
 * Gemini の文章（Interactions API、REST）。企画と検品を、Claude のキーが無くても行えるようにする。
 * 形は公式の説明（https://ai.google.dev/gemini-api/docs/structured-output、2026-11-20 確認）に合わせた:
 *   response_format に type: "text"・mime_type: "application/json"・schema（JSON Schema）を渡すと、その形の JSON が文章で返る。
 * 本物で 1 回呼んで、返答の形（steps の最後の model_output に text）を確かめた（2026-11-20）。
 */
export function createGeminiText(apiKey: string, model: string, fetchImpl: typeof fetch = fetch, report?: UsageReport): TextAi {
  return {
    metered: (to) => createGeminiText(apiKey, model, fetchImpl, to),
    async json<T>(input: { system: string; prompt: string; images?: Buffer[]; schema: Record<string, unknown> }): Promise<T> {
      let usage: GeminiUsage | undefined;
      let ok = false;
      try {
        return await ask<T>(input, (seen) => (usage = seen), () => (ok = true));
      } finally {
        tell(report, usageOf(model, usage, ok));
      }
    },
  };
  async function ask<T>(input: { system: string; prompt: string; images?: Buffer[]; schema: Record<string, unknown> }, saw: (usage: GeminiUsage | undefined) => void, good: () => void): Promise<T> {
    {
      const body = {
        model,
        system_instruction: input.system,
        input: [
          ...(input.images ?? []).map((data) => ({ type: 'image', mime_type: 'image/png', data: data.toString('base64') })),
          { type: 'text', text: input.prompt },
        ],
        response_format: { type: 'text', mime_type: 'application/json', schema: forGemini(input.schema) },
      };
      let response: Response;
      try {
        response = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey, 'api-revision': '2026-05-20' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(120_000),
        });
      } catch (error) {
        throw new AiError(`Gemini API に接続できませんでした（${(error as Error).message}）`);
      }
      const json = (await response.json().catch(() => ({}))) as GeminiTextInteraction;
      saw(json.usage);
      if (!response.ok) {
        const detail = json.error?.message ?? '';
        if (response.status === 429) {
          if (/spend(ing)? cap/i.test(detail)) {
            throw new AiError('Gemini API の月の上限額に達しています。Google AI Studio の「Spend」（https://ai.studio/spend）で上限を確かめてください', 429, false, false, 'cap');
          }
          throw new AiError('Gemini API の利用制限に達しました。少し待ってからやり直してください', 429);
        }
        if (response.status === 402) throw new AiError('Gemini API の残高がなくなりました。Google AI Studio の「Billing」（https://aistudio.google.com/billing）で足してください', 402, false, false, 'credit');
        if (response.status === 401 || response.status === 403) throw new AiError('Gemini API のキーが正しくありません（GEMINI_API_KEY）', 500, false, false, 'key');
        if (response.status === 400 && /prohibited|blocked|safety|policy/i.test(detail)) {
          throw new AiError('Gemini API がこの依頼を受け付けませんでした。テーマを変えてみてください', 422);
        }
        throw new AiError(`Gemini API のエラー（${response.status}）: ${detail || '詳細なし'}`);
      }
      // 最後に出てきた文章を使う
      let text: string | undefined;
      for (const step of json.steps ?? []) {
        if (step.type !== 'model_output') continue;
        for (const block of step.content ?? []) if (block.type === 'text' && block.text) text = block.text;
      }
      if (!text) {
        if (/prohibited|blocked|safety/i.test(json.status ?? '')) throw new AiError('Gemini API がこの依頼を受け付けませんでした。テーマを変えてみてください', 422);
        throw new AiError('Gemini API から返答がありませんでした');
      }
      let parsed: T;
      try {
        parsed = JSON.parse(text) as T;
      } catch {
        throw new AiError('Gemini API の返答を読み取れませんでした');
      }
      good();
      return parsed;
    }
  }
}

// Gemini のモデルの既定（PC のスタジオも、サーバーの関数も、同じものを使う）
export const GEMINI_TEXT_MODEL = 'gemini-3.8-flash';
export const GEMINI_IMAGE_MODEL = 'gemini-nano-banana-2.1';

// 文章（企画と検品）: Claude のキーがあれば Claude、無ければ Gemini のキーで Gemini。画像: Gemini
export function createAiFromEnv(env: NodeJS.ProcessEnv = process.env): AiClients {
  return {
    text: env.ANTHROPIC_API_KEY
      ? createClaude(env.ANTHROPIC_API_KEY, env.STUDIO_CLAUDE_MODEL || 'claude-opus-5-5')
      : env.GEMINI_API_KEY
        ? createGeminiText(env.GEMINI_API_KEY, env.STUDIO_GEMINI_TEXT_MODEL || GEMINI_TEXT_MODEL)
        : null,
    image: env.GEMINI_API_KEY
      ? createGemini(env.GEMINI_API_KEY, env.STUDIO_GEMINI_MODEL || GEMINI_IMAGE_MODEL, fetch, IMAGE_SIZES.find((s) => s === env.STUDIO_GEMINI_IMAGE_SIZE?.toUpperCase()) ?? '1K')
      : null,
  };
}
