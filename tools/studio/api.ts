/**
 * スタジオの API
 *
 * HTTP サーバーに依存しない形（リクエスト → レスポンスの関数）にしてある。
 * いまは PC 上の Vite 開発サーバーに載せる（vitePlugin.ts）。あとで同じ関数をサーバーに載せられる。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { Box } from '../../src/pipeline/alpha.ts';
import type { Rgb } from '../../src/pipeline/keyColors.ts';
import type { Manifest, ManifestDoll, ManifestImage, ManifestItem } from '../../src/content/manifest.ts';
import { hairThumbs } from '../../src/pipeline/hairLayers.ts';
import { isBackHairCategory } from '../../src/pipeline/hairSplit.ts';
import { ContentError, ContentStore } from '../content/manifestEdit.ts';
import { merge3, mergeManifest } from '../content/merge3.ts';
import type { Json } from '../content/merge3.ts';
import { parseManifest, shownDolls } from '../../src/content/manifest.ts';
import { AiError } from './ai.ts';
import type { AiClients } from './ai.ts';
import { BudgetError } from './budget.ts';
import type { Budget } from './budget.ts';
import { MAX_ATTEMPTS, MAX_DESCRIPTION, generateBackground, generateCandidate, planBackgrounds, planItems, planSet, withComment } from './generate.ts';
import type { BackgroundCandidate, Candidate, PlannedItem, TemplateData } from './generate.ts';
import { DollAssets, withUnder } from './dollAssets.ts';
import { PaintError, PaintSessions, defaultOpener } from './paint.ts';
import type { PaintFormat, PaintOpener } from './paint.ts';
import { dollTemplateFromImage, processGenerated } from './processGenerated.ts';
import { headHide, isFaceCategory } from '../../src/pipeline/headHide.ts';
import type { DollTemplate } from './processGenerated.ts';
import { alphaToPng, pngToRgba, renderSilhouette, rgbaToPng } from './silhouette.ts';
import { findStyle } from '../../src/studio/stylePresets.ts';
import { BACKGROUND_CATEGORY, GAME_BG_HORIZON, PLAZA_BG_HORIZON } from '../../src/cloud/wire.ts';

const run = promisify(execFile);

export interface ApiRequest {
  method: string;
  path: string; // 例: /api/items
  query: URLSearchParams;
  host: string; // Host ヘッダー
  origin?: string; // Origin ヘッダー（ブラウザが付ける。別のサイトからの呼び出しを見分ける）
  body: Buffer;
}
export interface ApiResponse {
  status: number;
  type: string;
  body: Buffer | string;
}

export interface StudioOptions {
  contentDir: string;
  ai: AiClients;
  budget: Budget;
  allowedHosts?: string[]; // 既定は localhost と 127.0.0.1
  concurrency?: number;
  maxAttempts?: number; // 1 品目あたりの生成回数（作り直しを含む）。既定は MAX_ATTEMPTS
  // アプリのサーバー（関数 studioAdmin）へのつなぎ。無ければ、「利用者の服」は使えない
  cloud?: { url: string; key: string; fetch?: typeof fetch };
  // ペイントソフトでの手直し: ファイルを書き出すフォルダと、ソフトの開き方。無ければ .studio/paint と、PC の Krita（paint.ts の defaultOpener）
  paint?: { dir?: string; open?: PaintOpener };
}

// アプリのサーバーを待つ上限
const CLOUD_TIMEOUT_MS = 60_000;
const STAGE_PICTURE_MAX = 1024; // みんなのひろばの背景として送る絵の、長い辺

// 公開されている素材の取り込みの結果。
// state: updated = 取り込んだ / latest = もう最新 / blocked = 新しいものがあるが取り込めない / offline = 確かめられない / no-repo = git の作業フォルダでない
export interface SyncResult {
  state: 'updated' | 'latest' | 'blocked' | 'offline' | 'no-repo';
  updated: boolean;
  behind: number;
  message: string;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const json = (value: unknown, status = 200): ApiResponse => ({ status, type: 'application/json; charset=utf-8', body: JSON.stringify(value) });
const png = (data: Buffer): ApiResponse => ({ status: 200, type: 'image/png', body: data });

const MIME: Record<string, string> = { '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const MAX_ITEMS_PER_PLAN = 30;

const MAX_JOBS_KEPT = 20;
// 公開されている素材を確かめるときに待つ上限
const SYNC_FETCH_TIMEOUT_MS = 30_000;
// 手元と公開先の両方で変わっていたら、中身を重ねるファイル（ほかは画像で、名前が中身のハッシュ）
const SYNC_MERGED = ['manifest.json', 'studio/templates.json'];

interface Job {
  id: string;
  kind: 'items' | 'backgrounds';
  dollId: string | null;
  done: boolean;
  error: string | null;
  candidates: (Candidate | BackgroundCandidate)[];
  set?: { id: string; name: string }; // セットとして作っているとき（保存すると、候補の服にこの印が付く）
}

function parseColor(value: string | null, what: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(value ?? '');
  if (!m) throw new HttpError(400, `${what}は rrggbb の形で指定してください`);
  return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
}

// 肌の絵の上に服を重ねた絵（サムネイル用）

export class StudioApi {
  readonly store: ContentStore;
  private readonly options: StudioOptions;
  private readonly assets: DollAssets;
  private readonly jobs = new Map<string, Job>();
  private syncing: Promise<SyncResult> | null = null; // 走っている取り込み
  private readonly paint: PaintSessions;
  private readonly paintItems = new Map<string, string>(); // 手直しの ID → 保存済みの服の ID

  constructor(options: StudioOptions) {
    this.options = options;
    this.store = new ContentStore(options.contentDir);
    this.paint = new PaintSessions(options.paint?.dir ?? path.resolve('.studio/paint'), options.paint?.open ?? defaultOpener());
    this.assets = new DollAssets({
      readFile: (file) => fs.readFile(path.join(this.store.dir, file)).catch(() => null),
      readTemplates: () => this.store.readStudioData<Record<string, TemplateData>>('templates', {}),
    });
  }

  async handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      const allowed = this.options.allowedHosts ?? ['localhost', '127.0.0.1', '::1'];
      const hostName = (value: string) => value.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (!allowed.includes(hostName(req.host))) throw new HttpError(403, 'この PC からの接続だけ受け付けます');
      // ほかのサイトを開いているブラウザから、この PC の API を勝手に呼ばれないようにする
      if (req.origin) {
        let originHost: string | null = null;
        try {
          originHost = hostName(new URL(req.origin).host);
        } catch {
          // 読めない Origin は別のサイト扱い
        }
        if (!originHost || !allowed.includes(originHost)) throw new HttpError(403, 'ほかのサイトからの呼び出しは受け付けません');
      }
      if (req.path.startsWith('/content/')) return await this.serveContent(req.path.slice('/content/'.length));
      return await this.route(req);
    } catch (error) {
      if (error instanceof HttpError || error instanceof ContentError || error instanceof PaintError || error instanceof AiError || error instanceof BudgetError) {
        return json({ error: error.message }, error.status);
      }
      if (error instanceof Error && /^manifest: /.test(error.message)) return json({ error: `入力が正しくありません（${error.message}）` }, 400);
      console.error(error);
      return json({ error: `内部エラー: ${(error as Error).message}` }, 500);
    }
  }

  private async serveContent(rel: string): Promise<ApiResponse> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(rel);
    } catch {
      throw new HttpError(400, 'パスが正しくありません');
    }
    if (decoded.split(/[\\/]/).includes('..') || path.isAbsolute(decoded)) throw new HttpError(400, 'パスが正しくありません');
    // 配るのは、一覧と画像と型紙だけ（.git などは出さない）
    if (!/^(manifest\.json$|files\/|studio\/)/.test(decoded)) throw new HttpError(404, 'ファイルがありません');
    const file = path.join(this.store.dir, decoded);
    try {
      return { status: 200, type: MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', body: await fs.readFile(file) };
    } catch {
      throw new HttpError(404, 'ファイルがありません');
    }
  }

  private body<T>(req: ApiRequest): T {
    try {
      const value = JSON.parse(req.body.toString('utf8')) as unknown;
      if (typeof value !== 'object' || value === null) throw new Error('not an object');
      return value as T;
    } catch {
      throw new HttpError(400, '本文が JSON ではありません');
    }
  }
  private param(req: ApiRequest, name: string): string {
    const value = req.query.get(name);
    if (!value) throw new HttpError(400, `${name} を指定してください`);
    return value;
  }
  private async doll(dollId: string): Promise<{ manifest: Manifest; doll: ManifestDoll }> {
    const manifest = await this.store.read();
    const doll = manifest.dolls.find((d) => d.id === dollId);
    if (!doll) throw new HttpError(404, `ドール「${dollId}」がありません`);
    return { manifest, doll };
  }
  // 髪のカテゴリなら、前髪（ドールの上）と後ろ髪（ドールの下）に分ける。ほかはそのまま。
  // front（前髪の範囲。本物のドールに描かせた髪の候補が持つ）があれば、それで分ける。無ければ、絵の形から分ける（splitHair）。
  // 分けたら、サムネイルは「後ろ髪 → うすい体の形 → 前髪」、うしろがみのサムネイルは「後ろ髪 → うすい体の形」から作る（体の裏の塗りつぶしを見せない）
  // 服と、そのドール。face = 顔のカテゴリの服か
  private async faceItem(itemId: string): Promise<{ doll: ManifestDoll; item: ManifestItem; face: boolean }> {
    const manifest = await this.store.read();
    for (const doll of manifest.dolls) {
      const item = doll.items.find((i) => i.id === itemId);
      if (item) return { doll, item, face: isFaceCategory(doll.categories.find((c) => c.id === item.category)?.label ?? item.category) };
    }
    throw new HttpError(404, `服「${itemId}」がありません`);
  }
  // ドールの型と、保存用の絵づくり（素材フォルダから読む）
  private dollTemplate(doll: ManifestDoll): Promise<DollTemplate> {
    return this.assets.dollTemplate(doll);
  }
  private workTemplate(doll: ManifestDoll): Promise<DollTemplate> {
    return this.assets.workTemplate(doll);
  }
  private hiTemplate(doll: ManifestDoll): Promise<{ template: DollTemplate; scale: number }> {
    return this.assets.hiTemplate(doll);
  }
  private workData(doll: ManifestDoll): Promise<TemplateData> {
    return this.assets.workData(doll);
  }
  private templateData(doll: ManifestDoll): Promise<TemplateData> {
    return this.assets.templateData(doll);
  }

  private git(...args: string[]): Promise<string> {
    return this.gitWithin(120_000, ...args);
  }
  private async gitWithin(timeout: number, ...args: string[]): Promise<string> {
    // 認証を求められても端末で止まらないようにし、時間も区切る
    const { stdout, stderr } = await run('git', ['-C', this.store.dir, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return (stdout + stderr).trim();
  }
  // behind: 公開されている素材のほうが何件新しいか（最後に確かめた時点。公開先が無ければ 0）
  private async gitStatus(): Promise<{ isRepo: boolean; branch: string | null; changedFiles: number; behind: number }> {
    try {
      // 素材フォルダそのものが作業フォルダの最上位であること（親のリポジトリを誤って commit しない）
      const top = await this.git('rev-parse', '--show-toplevel');
      if (path.resolve(top) !== (await fs.realpath(this.store.dir))) return { isRepo: false, branch: null, changedFiles: 0, behind: 0 };
      const branch = await this.git('rev-parse', '--abbrev-ref', 'HEAD').catch(() => null);
      const status = await this.git('status', '--porcelain');
      const behind = Number(await this.git('rev-list', '--count', 'HEAD..@{upstream}').catch(() => '0')) || 0;
      return { isRepo: true, branch, changedFiles: status ? status.split('\n').length : 0, behind };
    } catch {
      return { isRepo: false, branch: null, changedFiles: 0, behind: 0 };
    }
  }

  /**
   * 公開されている素材（ほかの PC やクラウドから公開した分）を、素材フォルダに取り込む。
   * 手元に未公開の変更があるとき・手元だけの記録があるときは、何も変えずに知らせる（手元の作業を壊さない）。
   * つながらない・公開先が無いときも、エラーにしない
   */
  sync(): Promise<SyncResult> {
    // 同時に呼ばれたら、走っている 1 回の結果を返す（2 つの取り込みが、同じフォルダを同時に書き換えないように）
    this.syncing ??= this.syncOnce().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }
  private async syncOnce(): Promise<SyncResult> {
    const before = await this.gitStatus();
    if (!before.isRepo) return { state: 'no-repo', updated: false, behind: 0, message: `素材フォルダ（${this.store.dir}）が git の作業フォルダではないので、公開されている素材は確かめていません` };
    try {
      // つながらない回線で、スタジオの起動を長く待たせない
      await this.gitWithin(SYNC_FETCH_TIMEOUT_MS, 'fetch', '--quiet');
    } catch {
      return { state: 'offline', updated: false, behind: before.behind, message: '公開されている素材を確かめられませんでした（インターネットにつながっていないか、公開先がありません）' };
    }
    const { behind, changedFiles } = await this.gitStatus();
    if (behind === 0) return { state: 'latest', updated: false, behind: 0, message: '素材は、公開されているものと同じ（最新）です' };
    // 手元にだけある記録（前回 push できなかった公開）があると、早送りでは取り込めない
    const ahead = Number(await this.git('rev-list', '--count', '@{upstream}..HEAD').catch(() => '0')) || 0;
    if (ahead > 0) {
      return { state: 'blocked', updated: false, behind, message: `公開されている素材のほうが ${behind} 件新しいですが、手元にだけある記録（前回 push できなかった公開）が ${ahead} 件あるので、自動では取り込めません` };
    }
    try {
      if (changedFiles > 0) await this.pullKeepingLocalChanges();
      else await this.git('merge', '--ff-only', '--quiet', '@{upstream}');
    } catch (error) {
      const reason = error instanceof ContentError ? error.message : ((error as { stderr?: string }).stderr || (error as Error).message).trim().split('\n')[0];
      return { state: 'blocked', updated: false, behind, message: `公開されている素材のほうが ${behind} 件新しいですが、取り込めませんでした（${reason}）。手元の内容は変えていません` };
    }
    // ドールの画像が変わったかもしれないので、読み込んだ型を捨てる
    this.assets.clear();
    return {
      state: 'updated',
      updated: true,
      behind: 0,
      message: `公開されている新しい素材を ${behind} 件取り込みました${changedFiles > 0 ? '。手元の未公開の変更は、そのまま残しています（「公開」を押すと公開されます）' : ''}`,
    };
  }

  /**
   * 未公開の変更を残したまま、公開されている素材を取り込む。
   * 一覧ファイルと型紙は、手元の変更を、公開されている新しい内容に重ねる（merge3）。
   * 画像は名前が中身のハッシュなので、同じ名前なら同じ中身。うまくいかなければ、手元を元に戻して Error
   */
  private async pullKeepingLocalChanges(): Promise<void> {
    const dir = this.store.dir;
    const lines = (await this.git('-c', 'core.quotepath=false', 'status', '--porcelain', '-uall')).split('\n').filter(Boolean);
    // 1 行は「状態（1〜2 文字）＋空白＋ファイル名」。出力の前後の空白は取ってあるので、先頭の行は状態の前の空白が無いことがある
    const changed = lines.flatMap((line) => {
      const m = /^\s*(\S{1,2})\s+(.+)$/.exec(line);
      return m ? [{ untracked: m[1] === '??', file: m[2].replace(/^"|"$/g, '') }] : [];
    });
    const incoming = new Set((await this.git('-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD', '@{upstream}')).split('\n').filter(Boolean));
    const show = async (rev: string, file: string): Promise<Json> => {
      try {
        return JSON.parse(await this.git('show', `${rev}:${file}`)) as Json;
      } catch {
        return undefined; // その版には無い
      }
    };

    // 重ねるファイル（手元で変えていて、公開先でも変わったもの）と、取り込みのじゃまになる手元のファイル
    const merges: { file: string; text: string; merged: Json; tracked: boolean }[] = [];
    const duplicates: { file: string; data: Buffer }[] = []; // 手元にも公開先にも同じ中身で増えた画像
    for (const { file, untracked } of changed) {
      if (!incoming.has(file)) continue; // 公開先では変わっていない。git がそのまま残す
      const full = path.join(dir, file);
      if (SYNC_MERGED.includes(file)) {
        const text = await fs.readFile(full, 'utf8');
        // 一覧ファイルは、重ねたあとにセットの印とセットの一覧を合わせる
        const merge = file === 'manifest.json' ? mergeManifest : merge3;
        const merged = merge(await show('HEAD', file), JSON.parse(text) as Json, await show('@{upstream}', file));
        if (file === 'manifest.json') parseManifest(merged); // アプリが読めない一覧にはしない
        merges.push({ file, text, merged, tracked: !untracked });
      } else if (untracked && (await this.git('hash-object', '--', file)) === (await this.git('rev-parse', `@{upstream}:${file}`))) {
        duplicates.push({ file, data: await fs.readFile(full) });
      } else {
        throw new ContentError(`「${file}」が、手元と公開先の両方で変わっています`);
      }
    }

    // 取り込む前の手元の内容は、控えとして残す（.git の中。公開されない）
    if (merges.length > 0) {
      const backup = path.join(dir, '.git', 'studio-backup', new Date().toISOString().replace(/[:.]/g, '-'));
      for (const m of merges) {
        await fs.mkdir(path.dirname(path.join(backup, m.file)), { recursive: true });
        await fs.writeFile(path.join(backup, m.file), m.text);
      }
    }
    try {
      for (const m of merges) {
        if (m.tracked) await this.git('checkout', 'HEAD', '--', m.file);
        else await fs.rm(path.join(dir, m.file));
      }
      for (const d of duplicates) await fs.rm(path.join(dir, d.file));
      await this.git('merge', '--ff-only', '--quiet', '@{upstream}');
    } catch (error) {
      // 手元を元に戻す
      for (const m of merges) await fs.writeFile(path.join(dir, m.file), m.text);
      for (const d of duplicates) await fs.writeFile(path.join(dir, d.file), d.data);
      throw error;
    }
    for (const m of merges) await fs.writeFile(path.join(dir, m.file), JSON.stringify(m.merged, null, 1) + '\n');
  }

  // 限定公開の相手（利用者コードの並び。空の並びで、限定をやめる）。無ければ undefined
  private onlyFor(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || !value.every((code) => typeof code === 'string')) throw new HttpError(400, 'onlyFor は利用者コードの並びです');
    return value as string[];
  }

  // 利用者の服 1 点を、素材フォルダに写す（服は、そのドールの服に。背景は、そのドールの背景に。写真は写せない）
  private async copyFromCloud(code: string, id: string): Promise<{ kind: 'clothes' | 'background'; id: string; name: string; dollId: string }> {
    const got = (await this.cloud({ op: 'copy', userCode: code, id })) as { dollId?: unknown; kind?: unknown; item?: unknown; files?: unknown };
    if (typeof got.dollId !== 'string' || typeof got.item !== 'object' || got.item === null || typeof got.files !== 'object' || got.files === null) throw new HttpError(502, 'アプリのサーバーの返事が読めません');
    if (got.kind !== 'clothes' && got.kind !== 'background') throw new HttpError(400, '写真は、スタジオにコピーできません');
    const source = got.item as ManifestItem;
    const files = Object.fromEntries(Object.entries(got.files as Record<string, unknown>).flatMap(([name, data]) => (typeof data === 'string' ? [[name, Buffer.from(data, 'base64')] as const] : [])));
    if (typeof source.name !== 'string' || typeof source.image?.file !== 'string') throw new HttpError(502, 'アプリのサーバーの返事が読めません');
    if (got.kind === 'background') {
      const data = files[source.image.file];
      if (!data) throw new HttpError(502, '背景の絵が届きませんでした');
      const bg = await this.store.addBackground(got.dollId, { name: source.name, data });
      return { kind: 'background', id: bg.id, name: bg.name, dollId: got.dollId };
    }
    const item = await this.store.importItem(got.dollId, source, files);
    return { kind: 'clothes', id: item.id, name: item.name, dollId: got.dollId };
  }

  // スタジオの服・背景 1 点を、利用者の持ち物にして（アプリのサーバーへ渡す）、素材フォルダからは消す。
  // 渡してから消す（渡せなければ、素材フォルダは変えない）。背景は、利用者の「そのドールの背景」になる（共通の背景は、dollId で、どのドールのものにするかを決める）
  private async giveToCloud(kind: 'item' | 'background', id: string, toCode: string, dollId?: string): Promise<{ name: string; already: boolean }> {
    const manifest = await this.store.read();
    const read = async (file: string) => (await fs.readFile(path.join(this.store.dir, file))).toString('base64');
    const files: Record<string, string> = {};
    let body: { dollId: string; item: Record<string, unknown> };
    // ゲームに出ていないドール（隠した・服が無い）の服・背景は、渡さない。渡すと、その人のクローゼットで「いまは つかえない ドール」になり、使えない
    const shown = new Set(shownDolls(manifest, toCode.trim().toUpperCase().replace(/[\s-]/g, '')).map((d) => d.id));
    const playable = (doll: ManifestDoll) => {
      if (!shown.has(doll.id)) throw new HttpError(400, `「${doll.name}」は、ゲームに出ていないドールなので、渡せません（渡しても、その人は使えません）。ゲームに出ているドールを選んでから、渡してください`);
    };
    if (kind === 'item') {
      const { doll, item } = this.findItem(manifest, id);
      playable(doll);
      for (const file of [item.image.file, item.thumb, item.hide?.file, item.back?.file, item.backThumb, item.under?.file]) if (file) files[file] = await read(file);
      // セット・ゲームに出さない・限定公開の印は、持っていかない
      const rest: Record<string, unknown> = { ...item };
      for (const key of ['set', 'hidden', 'onlyFor']) delete rest[key];
      body = { dollId: doll.id, item: rest };
    } else {
      const owner = manifest.dolls.find((d) => d.backgrounds.some((b) => b.id === id));
      const bg = (owner?.backgrounds ?? manifest.backgrounds).find((b) => b.id === id);
      if (!bg) throw new HttpError(404, `背景「${id}」がありません`);
      const doll = owner ?? manifest.dolls.find((d) => d.id === dollId);
      if (!doll) throw new HttpError(400, '共通の背景は、どのドールの背景として渡すかを、dollId で指定してください');
      playable(doll);
      const { width, height } = await sharp(path.join(this.store.dir, bg.file)).metadata();
      if (!width || !height) throw new HttpError(422, '背景の絵を読めませんでした');
      files[bg.file] = await read(bg.file);
      files[bg.thumb] = await read(bg.thumb);
      body = { dollId: doll.id, item: { name: bg.name, category: BACKGROUND_CATEGORY, image: { file: bg.file, canvasW: width, canvasH: height, box: { x: 0, y: 0, w: width, h: height } }, thumb: bg.thumb } };
    }
    const got = (await this.cloud({ op: 'give', userCode: toCode, ...body, files })) as { name?: unknown; already?: unknown };
    if (kind === 'item') await this.store.deleteItem(id);
    else await this.store.deleteBackground(id);
    return { name: typeof got.name === 'string' ? got.name : String(body.item.name), already: got.already === true };
  }

  // アプリのサーバー（関数 studioAdmin）を呼ぶ。合い鍵は、ここ（PC の中）から付ける。画面には渡さない
  private async cloud(body: Record<string, unknown>): Promise<unknown> {
    const cloud = this.options.cloud;
    if (!cloud) throw new HttpError(503, 'アプリのサーバーにつなぐ設定がありません（.env.local に STUDIO_ADMIN_KEY を書いて、スタジオを起動し直してください）');
    let response: Response;
    try {
      response = await (cloud.fetch ?? fetch)(cloud.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cloud.key}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
      });
    } catch (error) {
      throw new HttpError(502, `アプリのサーバーにつながりません（${error instanceof Error ? error.message : String(error)}）`);
    }
    const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (!response.ok || answer === null) {
      const detail = typeof answer?.error === 'string' ? answer.error : `HTTP ${response.status}`;
      // 関数がまだ載っていないと、404 が返る
      throw new HttpError(502, response.status === 404 ? 'アプリのサーバーに、スタジオ用の口（studioAdmin）がありません。サーバーを載せ直してください' : `アプリのサーバー: ${detail}`);
    }
    return answer;
  }

  private async route(req: ApiRequest): Promise<ApiResponse> {
    const key = `${req.method} ${req.path}`;
    switch (key) {
      case 'GET /api/status':
        return json({
          contentDir: this.store.dir,
          ai: { text: !!this.options.ai.text, image: !!this.options.ai.image },
          budget: { usedToday: await this.options.budget.usedToday(), ...this.options.budget.limits, perDay: Number.isFinite(this.options.budget.limits.perDay) ? this.options.budget.limits.perDay : null, maxAttempts: this.maxAttempts },
          git: { ...(await this.gitStatus()), unusedFiles: await this.store.countUnusedFiles() },
          cloud: !!this.options.cloud,
        });
      // アプリのサーバーにある、利用者と、利用者が作った服
      case 'GET /api/cloud/users':
        return json(await this.cloud({ op: 'users' }));
      case 'GET /api/cloud/stats':
        // ぶんせき。stats を知らない（古い）サーバーは、形が違うと断る
        return json(
          await this.cloud({ op: 'stats' }).catch((error: unknown) => {
            if (error instanceof HttpError && error.message.includes('呼び出しの形が正しくありません')) throw new HttpError(502, 'アプリのサーバーが古い版です（ぶんせきを返せません）。サーバーを載せ直してください');
            throw error;
          }),
        );
      case 'GET /api/cloud/items':
        return json(await this.cloud({ op: 'items', userCode: this.param(req, 'code') }));
      case 'POST /api/cloud/copy': {
        const b = this.body<{ code: string; id: string }>(req);
        if (typeof b.code !== 'string' || typeof b.id !== 'string') throw new HttpError(400, 'code と id を指定してください');
        return json(await this.copyFromCloud(b.code, b.id));
      }
      case 'POST /api/cloud/move': {
        // 利用者の服・背景・写真 1 点を、ほかの利用者へ移す
        const b = this.body<{ code: string; id: string; toCode: string }>(req);
        if (typeof b.code !== 'string' || typeof b.id !== 'string' || typeof b.toCode !== 'string' || !b.toCode.trim()) throw new HttpError(400, 'code と id と toCode を指定してください');
        return json(await this.cloud({ op: 'move', userCode: b.code, id: b.id, toCode: b.toCode }));
      }
      // ひろば（v0.89.0）: 投稿の一覧・消す（その利用者を、ひろばに出せなくする）・もどす
      case 'GET /api/cloud/plaza': {
        // before = 続きを読むとき、前の回の最後の投稿の時刻
        const text = req.query.get('before');
        if (text === null) return json(await this.cloud({ op: 'plaza' }));
        const before = text.trim() === '' ? NaN : Number(text);
        if (!Number.isFinite(before)) throw new HttpError(400, 'before は、数で指定してください');
        return json(await this.cloud({ op: 'plaza', before }));
      }
      case 'POST /api/cloud/plaza/remove':
      case 'POST /api/cloud/plaza/unblock': {
        const b = this.body<{ code: string }>(req);
        if (typeof b.code !== 'string' || !b.code.trim()) throw new HttpError(400, 'code を指定してください');
        return json(await this.cloud({ op: key.endsWith('/remove') ? 'plazaRemove' : 'plazaUnblock', userCode: b.code }));
      }
      // フレンドひろば（v0.92.0）: 一覧・のぞく・消す（作った人は、ひろばに出せなく・作れなくなる）
      case 'GET /api/cloud/rooms': {
        const text = req.query.get('before');
        if (text === null) return json(await this.cloud({ op: 'rooms' }));
        const before = text.trim() === '' ? NaN : Number(text);
        if (!Number.isFinite(before)) throw new HttpError(400, 'before は、数で指定してください');
        return json(await this.cloud({ op: 'rooms', before }));
      }
      case 'GET /api/cloud/rooms/look': {
        const code = this.param(req, 'code').trim();
        if (!code) throw new HttpError(400, 'code を指定してください');
        return json(await this.cloud({ op: 'roomLook', code }));
      }
      case 'POST /api/cloud/rooms/remove': {
        const b = this.body<{ code: string }>(req);
        if (typeof b.code !== 'string' || !b.code.trim()) throw new HttpError(400, 'code を指定してください');
        return json(await this.cloud({ op: 'roomRemove', code: b.code.trim() }));
      }
      // つうほう（v0.96.0）: 一覧（続きは before）・済み（一覧から消す）
      case 'GET /api/cloud/reports': {
        const text = req.query.get('before');
        if (text === null) return json(await this.cloud({ op: 'reports' }));
        const before = text.trim() === '' ? NaN : Number(text);
        if (!Number.isFinite(before)) throw new HttpError(400, 'before は、数で指定してください');
        return json(await this.cloud({ op: 'reports', before }));
      }
      case 'POST /api/cloud/reports/done': {
        const b = this.body<{ id: string }>(req);
        if (typeof b.id !== 'string' || !b.id.trim()) throw new HttpError(400, 'id を指定してください');
        return json(await this.cloud({ op: 'reportDone', id: b.id.trim() }));
      }
      // みんなのひろば の背景（v0.92.0）: いまの背景を読む／スタジオの背景から置く（id = null で外す）
      case 'GET /api/cloud/plaza/stage':
        return json(await this.cloud({ op: 'plazaStage' }));
      case 'POST /api/cloud/plaza/stage': {
        const b = this.body<{ id: string | null; plaza?: boolean }>(req);
        if (b.id === null) return json(await this.cloud({ op: 'plazaStageSet', picture: null }));
        if (typeof b.id !== 'string' || !b.id) throw new HttpError(400, 'id を指定してください');
        const manifest = await this.store.read();
        const bg = [...manifest.backgrounds, ...manifest.dolls.flatMap((d) => d.backgrounds)].find((x) => x.id === b.id);
        if (!bg) throw new HttpError(404, `背景「${b.id}」がありません`);
        let data: Buffer;
        try {
          data = await sharp(path.join(this.store.dir, bg.file)).resize(STAGE_PICTURE_MAX, STAGE_PICTURE_MAX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
        } catch {
          throw new HttpError(422, '背景の絵を読めませんでした');
        }
        // ひろば用に作った絵は、地平線が まん中。ふつうの背景は、地面が 下 1/4
        return json(await this.cloud({ op: 'plazaStageSet', picture: `data:image/webp;base64,${data.toString('base64')}`, horizon: b.plaza === true ? PLAZA_BG_HORIZON : GAME_BG_HORIZON }));
      }
      case 'POST /api/cloud/tickets': {
        // 利用者に、チケットを配る
        const b = this.body<{ code: string; count: number }>(req);
        if (typeof b.code !== 'string' || !b.code.trim() || !Number.isInteger(b.count) || b.count < 1) throw new HttpError(400, 'code と count（1 以上の整数）を指定してください');
        return json(await this.cloud({ op: 'tickets', userCode: b.code, count: b.count }));
      }
      case 'POST /api/cloud/give': {
        const b = this.body<{ kind: string; id: string; toCode: string; dollId?: string }>(req);
        if ((b.kind !== 'item' && b.kind !== 'background') || typeof b.id !== 'string' || typeof b.toCode !== 'string' || !b.toCode.trim()) throw new HttpError(400, 'kind と id と toCode を指定してください');
        return json(await this.giveToCloud(b.kind, b.id, b.toCode, typeof b.dollId === 'string' ? b.dollId : undefined));
      }
      case 'GET /api/cloud/image': {
        const image = (await this.cloud({ op: 'image', userCode: this.param(req, 'code'), id: this.param(req, 'id'), size: req.query.get('size') === 'full' ? 'full' : 'thumb' })) as { type?: unknown; data?: unknown };
        if (typeof image.data !== 'string') throw new HttpError(502, 'アプリのサーバーの返事が読めません');
        return { status: 200, type: typeof image.type === 'string' && /^image\/(webp|png|jpeg)$/.test(image.type) ? image.type : 'image/webp', body: Buffer.from(image.data, 'base64') };
      }
      case 'GET /api/content':
        return json(await this.store.read());
      case 'POST /api/sync':
        return json(await this.sync());

      case 'POST /api/process': {
        const { doll } = await this.doll(this.param(req, 'doll'));
        const num = (name: string, fallback: number) => {
          const raw = req.query.get(name);
          if (raw === null) return fallback;
          const value = Number(raw);
          if (!Number.isFinite(value)) throw new HttpError(400, `${name} は数値で指定してください`);
          return value;
        };
        const scale = num('scale', 1);
        if (scale < 0.5 || scale > 2) throw new HttpError(400, 'scale は 0.5〜2 で指定してください');
        let result;
        try {
          const options = {
            nudge: { scale, dx: num('dx', 0), dy: num('dy', 0) },
            silhouetteColor: req.query.get('silhouette') ? parseColor(req.query.get('silhouette'), 'silhouette') : undefined,
          };
          // 切り抜き済みの画像（シルエットなし）は、ドールのキャンバスのまま。
          // シルエットのある画像は、余白つきの型紙から作ったものか、余白なしの古い型紙から作ったものかを、合い具合で決める
          result = await processGenerated(req.body, await this.dollTemplate(doll), { ...options, parts: Object.values((await this.templateData(doll)).parts) });
          if (result.keyColors.silhouette) {
            const padded = await processGenerated(req.body, await this.workTemplate(doll), { ...options, parts: Object.values((await this.workData(doll)).parts) });
            if (padded.alignment.score >= result.alignment.score) result = padded;
          }
        } catch (error) {
          throw new HttpError(400, (error as Error).message);
        }
        return json({
          png: (await rgbaToPng(result.rgba, result.width, result.height)).toString('base64'),
          source: (await rgbaToPng(result.source, result.width, result.height)).toString('base64'),
          shape: result.shape ? (await alphaToPng(result.shape, result.width, result.height)).toString('base64') : null,
          keyColors: result.keyColors,
          alignment: result.alignment,
          warnings: result.warnings,
        });
      }

      case 'POST /api/items': {
        const b = this.body<{ dollId: string; category: string; name: string; png: string; replaceId?: string; hide?: string; shape?: string; front?: string; under?: string; set?: { id: string; name: string }; armsFree?: boolean }>(req);
        if (typeof b.png !== 'string') throw new HttpError(400, 'png を指定してください');
        const set = b.set === undefined ? undefined : this.setInput(b.set);
        const { doll } = await this.doll(b.dollId);
        const layer = (value: unknown) => (typeof value === 'string' && value ? Buffer.from(value, 'base64') : null);
        const input = await this.assets.itemInput(doll, { category: b.category, name: b.name, png: Buffer.from(b.png, 'base64'), hide: layer(b.hide), shape: layer(b.shape), front: layer(b.front), under: layer(b.under), replaceId: b.replaceId, set, ...(typeof b.armsFree === 'boolean' ? { armsFree: b.armsFree } : {}) });
        return json(await this.store.addItem(b.dollId, input));
      }
      case 'POST /api/items/split-hair': {
        // 保存済みの髪（1 枚）を、前髪と後ろ髪に分け直す
        const b = this.body<{ id: string }>(req);
        const manifest = await this.store.read();
        const doll = manifest.dolls.find((d) => d.items.some((i) => i.id === b.id));
        const item = doll?.items.find((i) => i.id === b.id);
        if (!doll || !item) throw new HttpError(404, `アイテム「${b.id}」がありません`);
        if (item.back) throw new HttpError(400, 'この髪は、もう前髪と後ろ髪に分かれています');
        const placed = await dollTemplateFromImage(await fs.readFile(path.join(this.store.dir, item.image.file)), item.image);
        const layers = await this.assets.hairLayers(doll, item.category, { rgba: placed.rgba, width: placed.canvasW, height: placed.canvasH }, true);
        if (!layers.back) throw new HttpError(422, '体の前にかかる髪が見つからないので、分けませんでした');
        return json(await this.store.addItem(doll.id, { category: item.category, name: item.name, ...layers, replaceId: item.id }));
      }
      case 'PATCH /api/items': {
        const b = this.body<{ id: string; name?: string; category?: string; layer?: number | null; overlap?: boolean | null; set?: null | string | { name: string }; leaveSet?: string; hidden?: boolean; onlyFor?: string[] }>(req);
        if (b.hidden !== undefined && typeof b.hidden !== 'boolean') throw new HttpError(400, 'hidden は true か false です');
        const onlyFor = this.onlyFor(b.onlyFor);
        if (b.leaveSet !== undefined && typeof b.leaveSet !== 'string') throw new HttpError(400, 'leaveSet はセットの ID です');
        if (b.layer !== undefined && b.layer !== null && (typeof b.layer !== 'number' || !Number.isFinite(b.layer))) throw new HttpError(400, 'layer は数値です');
        const set = b.set === null || typeof b.set === 'string' ? b.set : b.set !== undefined && typeof b.set === 'object' && typeof b.set.name === 'string' ? { name: b.set.name } : undefined;
        if (b.set !== undefined && set === undefined) throw new HttpError(400, 'set の形が正しくありません');
        // 顔の「頭を入れ替える」を付けたまま、顔でないカテゴリへ移すときは、外す（顔の絵が持つ「隠す所」は、これだけ）
        if (typeof b.category === 'string') {
          const found = await this.faceItem(b.id);
          if (found.face && found.item.hide && !isFaceCategory(found.doll.categories.find((c) => c.id === b.category)?.label ?? b.category)) await this.store.setItemHide(b.id, null);
        }
        return json(await this.store.updateItem(b.id, { name: b.name, category: b.category, layer: b.layer, overlap: b.overlap, ...(set !== undefined ? { set } : {}), ...(b.leaveSet !== undefined ? { leaveSet: b.leaveSet } : {}), ...(b.hidden !== undefined ? { hidden: b.hidden } : {}), ...(onlyFor ? { onlyFor } : {}) }));
      }
      case 'POST /api/items/order': {
        // カテゴリの中の服の並び（メニューでの順番）
        const b = this.body<{ dollId: string; category: string; ids: string[] }>(req);
        if (!Array.isArray(b.ids) || !b.ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'ids を指定してください');
        await this.store.reorderItems(b.dollId, b.category, b.ids);
        return json({ ok: true });
      }
      case 'POST /api/items/transform': {
        // 服の位置と大きさ（ゲームで最初に着せたときの位置）
        const b = this.body<{ id: string; scale: number; dx: number; dy: number; angle?: number }>(req);
        // 顔の「頭を入れ替える」の隠す所は、ドールの頭。服を動かしても、動かさない
        const keepHide = (await this.faceItem(b.id).catch(() => null))?.face ?? false;
        return json(await this.store.transformItem(b.id, { scale: b.scale, dx: b.dx, dy: b.dy, ...(b.angle !== undefined ? { angle: b.angle } : {}) }, keepHide));
      }
      case 'POST /api/items/head-swap': {
        // 顔の服: 着ているあいだ、ドールの頭（首から上）を隠すか。あとから付け外しできる
        const b = this.body<{ id: string; on: boolean }>(req);
        if (typeof b.id !== 'string' || typeof b.on !== 'boolean') throw new HttpError(400, 'id と on（true か false）を指定してください');
        const { doll, face } = await this.faceItem(b.id);
        if (!b.on) return json(await this.store.setItemHide(b.id, null));
        if (!face) throw new HttpError(409, '「頭を入れ替える」は、顔のカテゴリの服だけに付けられます');
        const template = await this.dollTemplate(doll);
        const alpha = new Uint8Array(template.canvasW * template.canvasH);
        for (let p = 0; p < alpha.length; p++) alpha[p] = template.rgba[p * 4 + 3];
        return json(await this.store.setItemHide(b.id, headHide(alpha, (await this.templateData(doll)).parts.head, template.canvasW, template.canvasH)));
      }
      case 'PATCH /api/dolls': {
        // ドールの改名と、ゲームに出すかどうか
        const b = this.body<{ id: string; name?: string; hidden?: boolean }>(req);
        if (b.hidden !== undefined && typeof b.hidden !== 'boolean') throw new HttpError(400, 'hidden は true か false です');
        return json(await this.store.updateDoll(b.id, { name: b.name, hidden: b.hidden }));
      }
      case 'PATCH /api/sets': {
        // セットの名前を変える
        const b = this.body<{ dollId: string; id: string; name: string }>(req);
        return json(await this.store.renameSet(b.dollId, b.id, b.name));
      }
      case 'POST /api/sets/order': {
        // セットの並び（ゲームのメニューでの順番）
        const b = this.body<{ dollId: string; ids: string[] }>(req);
        if (!Array.isArray(b.ids) || !b.ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'ids を指定してください');
        await this.store.reorderSets(b.dollId, b.ids);
        return json({ ok: true });
      }
      case 'POST /api/sets/layer': {
        // セットを着たときの、服の重なりの順番（そのセットだけの値）
        const b = this.body<{ dollId: string; id: string; item: string; layer: number | null }>(req);
        if (b.layer !== null && typeof b.layer !== 'number') throw new HttpError(400, 'layer は数値か null です');
        return json(await this.store.setSetLayer(b.dollId, b.id, b.item, b.layer));
      }
      case 'DELETE /api/items':
        await this.store.deleteItem(this.param(req, 'id'));
        return json({ ok: true });

      case 'PUT /api/categories': {
        const b = this.body<{ dollId: string; category: { id?: string; label: string; layer: number; menuOrder: number; overlap: boolean; movable: boolean } }>(req);
        if (!b.category || typeof b.category.label !== 'string') throw new HttpError(400, 'category を指定してください');
        if (b.category.id !== undefined) return json(await this.store.upsertCategory(b.dollId, { ...b.category, id: b.category.id }));
        // 新しいカテゴリの id は、名前を小文字にしたもの。同じものがあれば上書きせずに断る
        return json(await this.store.createCategory(b.dollId, { ...b.category, id: b.category.label.toLowerCase() }));
      }
      case 'PATCH /api/categories': {
        const b = this.body<{ dollId: string; id: string; change: { label?: string; layer?: number; menuOrder?: number; overlap?: boolean; movable?: boolean } }>(req);
        if (typeof b.change !== 'object' || b.change === null) throw new HttpError(400, 'change を指定してください');
        return json(await this.store.updateCategory(b.dollId, b.id, b.change));
      }
      case 'POST /api/categories/order': {
        const b = this.body<{ dollId: string; order: { id: string; layer: number; menuOrder: number }[]; setsOrder?: number }>(req);
        if (!Array.isArray(b.order)) throw new HttpError(400, 'order を指定してください');
        if (b.setsOrder !== undefined && !Number.isFinite(b.setsOrder)) throw new HttpError(400, 'setsOrder は数にしてください');
        await this.store.reorderCategories(b.dollId, b.order, b.setsOrder);
        return json({ ok: true });
      }
      case 'DELETE /api/categories':
        await this.store.deleteCategory(this.param(req, 'doll'), this.param(req, 'id'));
        return json({ ok: true });

      case 'POST /api/backgrounds':
        return json(await this.store.addBackground(req.query.get('doll') || null, { name: this.param(req, 'name'), data: req.body }));
      case 'POST /api/backgrounds/copy': {
        // 背景を、ほかのドールにも置く（doll が null なら、全部のドールで使う背景）
        const b = this.body<{ id: string; doll: string | null }>(req);
        if (b.doll !== null && typeof b.doll !== 'string') throw new HttpError(400, 'doll を指定してください');
        return json(await this.store.copyBackground(b.id, b.doll));
      }
      case 'PATCH /api/backgrounds': {
        // 背景を、ゲームに出すかどうか
        const b = this.body<{ id: string; hidden?: boolean; onlyFor?: string[] }>(req);
        if (typeof b.id !== 'string') throw new HttpError(400, 'id を指定してください');
        if (b.hidden !== undefined && typeof b.hidden !== 'boolean') throw new HttpError(400, 'hidden は true か false です');
        const onlyFor = this.onlyFor(b.onlyFor);
        return json(await this.store.updateBackground(b.id, { hidden: b.hidden, ...(onlyFor ? { onlyFor } : {}) }));
      }
      case 'DELETE /api/backgrounds':
        await this.store.deleteBackground(this.param(req, 'id'));
        return json({ ok: true });

      case 'POST /api/dolls': {
        const doll = await this.store.addDoll({ name: this.param(req, 'name'), data: req.body });
        return json({ doll, template: await this.templateData(doll) });
      }
      case 'GET /api/template': {
        const { doll } = await this.doll(this.param(req, 'doll'));
        return json(await this.templateData(doll));
      }
      case 'PUT /api/template': {
        const b = this.body<{ dollId: string; template: TemplateData }>(req);
        const { doll } = await this.doll(b.dollId);
        const t = b.template;
        const current = await this.templateData(doll);
        const isBox = (v: unknown): v is Box =>
          typeof v === 'object' && v !== null && (['x', 'y', 'w', 'h'] as const).every((k) => Number.isFinite((v as Box)[k])) && (v as Box).w > 0 && (v as Box).h > 0;
        const pick = (b: Box): Box => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
        if (!t || typeof t.parts !== 'object' || t.parts === null || typeof t.regions !== 'object' || t.regions === null) {
          throw new HttpError(400, '型紙の形が正しくありません');
        }
        const parts = { ...current.parts };
        for (const key of Object.keys(parts) as (keyof typeof parts)[]) {
          if (!isBox(t.parts[key])) throw new HttpError(400, `部位「${key}」の位置と大きさを、数値で入力してください（幅と高さは 1 以上）`);
          parts[key] = pick(t.parts[key]);
        }
        const regions: Record<string, Box | null> = {};
        for (const c of doll.categories) {
          const r = t.regions[c.id];
          if (r !== null && r !== undefined && !isBox(r)) throw new HttpError(400, `カテゴリ「${c.label}」の範囲を、数値で入力してください（幅と高さは 1 以上）`);
          regions[c.id] = r ? pick(r) : null;
        }
        const saved: TemplateData = { parts, regions };
        await this.store.updateStudioData<Record<string, TemplateData>>('templates', {}, (all) => ({ ...all, [doll.id]: saved }));
        return json(saved);
      }
      case 'GET /api/silhouette': {
        const { doll } = await this.doll(this.param(req, 'doll'));
        return png(await renderSilhouette(await this.workTemplate(doll), parseColor(req.query.get('color') ?? '00ff00', 'color'), parseColor(req.query.get('bg') ?? 'ffffff', 'bg')));
      }

      case 'POST /api/plan': {
        const b = this.body<{ dollId: string; theme: string; count: number; categories?: string[]; styleId?: string; set?: boolean }>(req);
        const { text } = this.requireAi();
        const { doll } = await this.doll(b.dollId);
        const theme = typeof b.theme === 'string' ? b.theme.trim().slice(0, 400) : '';
        if (!theme) throw new HttpError(400, 'テーマを入力してください');
        // 1 回の実行の上限に収まる数まで（案を作ったのに、生成で断られることが無いように）
        const most = Math.max(1, Math.min(MAX_ITEMS_PER_PLAN, Math.floor(this.options.budget.limits.perRun / this.maxAttempts)));
        if (b.set === true) {
          // セット: 選んだカテゴリごとに 1 点
          const categories = [...new Set(Array.isArray(b.categories) ? b.categories.filter((c) => doll.categories.some((d) => d.id === c)) : [])];
          if (categories.length < 2) throw new HttpError(400, 'セットに入れるカテゴリを 2 つ以上選んでください');
          if (categories.length > most) throw new HttpError(400, `セットに入れるカテゴリは ${most} 個までにしてください（1 回に作れる画像の上限のため）`);
          const planned = await planSet(text, doll, { theme, categories, style: findStyle(b.styleId).prompt });
          return json({
            items: planned.items,
            set: { id: this.store.newSetId(doll, planned.name), name: planned.name },
            missing: planned.missing,
            maxImages: planned.items.length * this.maxAttempts,
          });
        }
        const count = Math.floor(Number(b.count));
        if (!(count >= 1 && count <= most)) throw new HttpError(400, `品目数は 1〜${most} で指定してください`);
        const items = await planItems(text, doll, { theme, count, categories: b.categories, style: findStyle(b.styleId).prompt });
        return json({ items, maxImages: items.length * this.maxAttempts });
      }
      case 'POST /api/jobs': {
        // comment: 「作り直す」のときに作者が書いた、直してほしいこと（説明文のあとに足す）
        const b = this.body<{ dollId: string; items: (PlannedItem & { comment?: string })[]; styleId?: string; set?: { id: string; name: string } }>(req);
        const { text, image } = this.requireAi();
        const { doll } = await this.doll(b.dollId);
        const set = b.set === undefined ? undefined : this.setInput(b.set);
        if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > MAX_ITEMS_PER_PLAN) throw new HttpError(400, `品目は 1〜${MAX_ITEMS_PER_PLAN} 点で指定してください`);
        const items = b.items.map((i): PlannedItem => {
          if (!doll.categories.some((c) => c.id === i.category)) throw new HttpError(400, `カテゴリ「${i.category}」がありません`);
          if (typeof i.name !== 'string' || !i.name.trim() || typeof i.description !== 'string' || !i.description.trim()) throw new HttpError(400, '品目の名前と説明を入力してください');
          if (i.comment !== undefined && typeof i.comment !== 'string') throw new HttpError(400, 'comment は文字で指定してください');
          return { category: i.category, name: i.name.trim(), description: withComment(i.description.slice(0, MAX_DESCRIPTION), i.comment), colors: Array.isArray(i.colors) ? i.colors.filter((c) => typeof c === 'string').slice(0, 6) : [] };
        });
        await this.options.budget.check(items.length * this.maxAttempts);
        // 生成と切り抜きは、余白を足した作業用のキャンバスの上で行う
        const template = await this.workTemplate(doll);
        const data = await this.workData(doll);
        const style = findStyle(b.styleId).prompt;
        const hi = await this.hiTemplate(doll);
        const job = this.startJob('items', doll.id, items.map((item): Candidate => ({ item, status: 'waiting', attempts: 0, warnings: [], notes: [] })), (c) =>
          generateCandidate({ text, image, budget: this.options.budget, doll, template, data, style, hi, maxAttempts: this.maxAttempts, freeArms: true }, c as Candidate),
        );
        if (set) job.set = set;
        return json({ id: job.id });
      }
      case 'POST /api/background-jobs': {
        const b = this.body<{ dollId?: string | null; theme: string; count: number; styleId?: string; plaza?: boolean }>(req);
        const plaza = b.plaza === true; // ひろば用（地面を広く、地平線を まん中に）
        const { text, image } = this.requireAi();
        const manifest = await this.store.read();
        const doll = b.dollId ? manifest.dolls.find((d) => d.id === b.dollId) : undefined;
        if (b.dollId && !doll) throw new HttpError(404, `ドール「${b.dollId}」がありません`);
        const theme = typeof b.theme === 'string' ? b.theme.trim().slice(0, 400) : '';
        if (!theme) throw new HttpError(400, 'テーマを入力してください');
        const count = Math.floor(Number(b.count));
        if (!(count >= 1 && count <= 10)) throw new HttpError(400, '枚数は 1〜10 で指定してください');
        await this.options.budget.check(count);
        const existing = [...manifest.backgrounds, ...manifest.dolls.flatMap((d) => d.backgrounds)].map((x) => x.name);
        const planned = await planBackgrounds(text, { theme, count, existing, plaza });
        const style = findStyle(b.styleId).prompt;
        const job = this.startJob('backgrounds', doll?.id ?? null, planned.map((item): BackgroundCandidate => ({ item, status: 'waiting', attempts: 0, notes: [] })), (c) =>
          generateBackground({ text, image, budget: this.options.budget, style, plaza }, c as BackgroundCandidate),
        );
        return json({ id: job.id });
      }
      case 'GET /api/jobs': {
        const job = this.job(this.param(req, 'id'));
        return json({
          id: job.id,
          kind: job.kind,
          dollId: job.dollId,
          done: job.done,
          error: job.error,
          ...(job.set ? { set: job.set } : {}),
          candidates: job.candidates.map((c) => ({
            item: c.item,
            status: c.status,
            attempts: c.attempts,
            notes: c.notes,
            warnings: 'warnings' in c ? c.warnings : [],
            hasImage: !!c.png,
            hasShape: 'shape' in c && !!c.shape,
            hasHide: 'hide' in c && !!c.hide,
            hasFront: 'front' in c && !!c.front,
            hasUnder: 'under' in c && !!c.under,
            armsFree: 'armsFree' in c && c.armsFree === true,
          })),
        });
      }
      case 'GET /api/jobs/image': {
        const job = this.job(this.param(req, 'id'));
        const candidate = job.candidates[Number(this.param(req, 'index'))];
        const kind = req.query.get('kind');
        const layers: Record<string, Buffer | undefined> =
          candidate && 'warnings' in candidate ? { source: candidate.source, shape: candidate.shape, hide: candidate.hide, front: candidate.front, under: candidate.under } : {};
        const data = kind && kind !== 'png' ? layers[kind] : candidate?.png;
        if (!data) throw new HttpError(404, '画像がありません');
        return png(data);
      }

      // ---- ペイントソフト（Krita など）での手直し ----
      case 'POST /api/paint/open': {
        // 候補カードの絵を書き出して、ソフトで開く
        const b = this.body<{ name?: string; format?: PaintFormat; item?: string; doll?: string; source?: string; dollOnTop?: boolean }>(req);
        if (typeof b.item !== 'string' || typeof b.doll !== 'string') throw new HttpError(400, 'item と doll を指定してください');
        return json(
          await this.paint.open({
            name: typeof b.name === 'string' ? b.name : '',
            format: b.format as PaintFormat,
            item: Buffer.from(b.item, 'base64'),
            doll: Buffer.from(b.doll, 'base64'),
            source: typeof b.source === 'string' && b.source ? Buffer.from(b.source, 'base64') : null,
            dollOnTop: b.dollOnTop === true,
          }),
        );
      }
      case 'POST /api/paint/open-item': {
        // 保存済みの服を書き出して、ソフトで開く
        const b = this.body<{ id?: string; format?: PaintFormat }>(req);
        if (typeof b.id !== 'string') throw new HttpError(400, 'id を指定してください');
        const { doll, item } = this.findItem(await this.store.read(), b.id);
        const { canvasW: width, canvasH: height } = item.image;
        if (item.back && (item.back.canvasW !== width || item.back.canvasH !== height)) throw new HttpError(422, 'この髪は、前と後ろの絵の大きさが違うので、開けません');
        const label = doll.categories.find((c) => c.id === item.category)?.label ?? item.category;
        const opened = await this.paint.open({
          name: item.name,
          format: b.format as PaintFormat,
          item: await rgbaToPng(await this.onCanvas(item.image), width, height),
          doll: await rgbaToPng(await this.dollOn(doll, width, height), width, height),
          back: item.back ? await rgbaToPng(await this.onCanvas(item.back), width, height) : null,
          dollOnTop: !item.back && isBackHairCategory(label),
        });
        this.paintItems.set(opened.id, item.id);
        return json(opened);
      }
      case 'POST /api/paint/reopen': {
        const b = this.body<{ id?: string }>(req);
        if (typeof b.id !== 'string') throw new HttpError(400, 'id を指定してください');
        return json(await this.paint.reopen(b.id));
      }
      case 'GET /api/paint':
        return json({ version: await this.paint.version(this.param(req, 'id')) });
      case 'GET /api/paint/image':
        return png(await this.paint.image(this.param(req, 'id')));
      case 'POST /api/paint/apply-item': {
        // ソフトで上書き保存された絵を、保存済みの服に入れる
        const b = this.body<{ id?: string }>(req);
        const itemId = typeof b.id === 'string' ? this.paintItems.get(b.id) : undefined;
        if (!b.id || !itemId) throw new HttpError(404, 'この手直しは見つかりません（スタジオを起動し直すと消えます）。もう一度「ペイントソフトで直す」を押してください');
        const { doll, item } = this.findItem(await this.store.read(), itemId);
        const front = await pngToRgba(await this.paint.image(b.id));
        const { width, height } = front;
        let back: Uint8ClampedArray | undefined;
        let thumbFrom: Uint8ClampedArray | undefined;
        let backThumbFrom: Uint8ClampedArray | undefined;
        if (item.back) {
          back = (await pngToRgba(await this.paint.image(b.id, 'back'))).rgba;
          // 髪のサムネイルは、保存のときと同じ作り（後ろ髪 → 体の形 → 前髪）
          const dollRgba = await this.dollOn(doll, width, height);
          const alpha = new Uint8Array(width * height);
          for (let p = 0; p < alpha.length; p++) alpha[p] = dollRgba[p * 4 + 3];
          const thumbs = hairThumbs(front.rgba, back, alpha, width, height);
          thumbFrom = thumbs.hair;
          backThumbFrom = thumbs.back;
        } else if (item.under && item.under.canvasW === width && item.under.canvasH === height) {
          thumbFrom = withUnder(front.rgba, await this.onCanvas(item.under));
        }
        return json(await this.store.repaintItem(itemId, { rgba: front.rgba, width, height, ...(back ? { back } : {}), thumbFrom, backThumbFrom }));
      }

      case 'POST /api/publish': {
        const b = this.body<{ message?: string }>(req);
        const status = await this.gitStatus();
        if (!status.isRepo) throw new HttpError(409, `素材フォルダ（${this.store.dir}）が git の作業フォルダではないので、公開できません。保存した内容は残っています`);
        // 公開先のほうが新しければ、先に取り込む（手元の変更は残る）。取り込めないときは、公開しない
        const synced = await this.sync();
        if (synced.state === 'blocked') throw new HttpError(409, `公開できませんでした。${synced.message}`);
        const { removed, skipped } = await this.store.removeUnusedFiles();
        const log: string[] = [];
        if (synced.state === 'updated') log.push(synced.message);
        if (removed.length > 0) log.push(`使われていない画像を ${removed.length} 個消しました`);
        if (skipped.length > 0) log.push(`使われていない画像 ${skipped.length} 個は、ほかのソフトが開いていて消せませんでした（公開には影響しません。次の公開のときに消します）`);
        try {
          // 素材として書いたものだけを対象にする
          const targets = ['manifest.json', 'files', 'studio'].filter((name) => existsSync(path.join(this.store.dir, name)));
          await this.git('add', '-A', '--', ...targets);
          if (await this.git('status', '--porcelain')) {
            const message = typeof b.message === 'string' && b.message.trim() ? b.message.trim().slice(0, 200) : 'スタジオから素材を更新';
            log.push(await this.git('commit', '-m', message));
          } else {
            log.push('新しい変更はありません（前回 push できなかった分があれば、いま push します）');
          }
          log.push(await this.git('push'));
        } catch (error) {
          const detail = (error as { stderr?: string; message: string }).stderr || (error as Error).message;
          throw new HttpError(502, `公開できませんでした。保存した内容は残っています。もう一度「公開」を押せます。\n${log.join('\n')}\n${detail}`.trim());
        }
        return json({ ok: true, log: log.join('\n') });
      }
      default:
        throw new HttpError(404, `${key} はありません`);
    }
  }

  // 保存済みの絵（切り抜いて持っている）を、その絵のキャンバスの大きさの RGBA にする
  private async onCanvas(image: ManifestImage): Promise<Uint8ClampedArray> {
    return (await dollTemplateFromImage(await fs.readFile(path.join(this.store.dir, image.file)), image)).rgba;
  }

  // ドールを、width × height のキャンバス（ドールのキャンバスと中心が同じ）に置いた RGBA
  private async dollOn(doll: ManifestDoll, width: number, height: number): Promise<Uint8ClampedArray> {
    const template = await this.dollTemplate(doll);
    const padX = (width - template.canvasW) / 2;
    const padY = (height - template.canvasH) / 2;
    if (padX === 0 && padY === 0) return template.rgba;
    if (padX < 0 || padY < 0 || !Number.isInteger(padX) || !Number.isInteger(padY)) throw new HttpError(422, 'この服のキャンバスの大きさが、ドールと合いません');
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < template.canvasH; y++) {
      out.set(template.rgba.subarray(y * template.canvasW * 4, (y + 1) * template.canvasW * 4), ((y + padY) * width + padX) * 4);
    }
    return out;
  }

  private findItem(manifest: Manifest, id: string): { doll: ManifestDoll; item: ManifestItem } {
    for (const doll of manifest.dolls) {
      const item = doll.items.find((i) => i.id === id);
      if (item) return { doll, item };
    }
    throw new HttpError(404, `アイテム「${id}」がありません`);
  }

  private get maxAttempts(): number {
    return Math.max(1, Math.min(3, Math.floor(this.options.maxAttempts ?? MAX_ATTEMPTS)));
  }

  private requireAi(): { text: NonNullable<AiClients['text']>; image: NonNullable<AiClients['image']> } {
    const { text, image } = this.options.ai;
    if (!text) throw new HttpError(503, 'Claude API のキーが設定されていません（サーバーの環境変数 ANTHROPIC_API_KEY）');
    if (!image) throw new HttpError(503, 'Gemini API のキーが設定されていません（サーバーの環境変数 GEMINI_API_KEY）');
    return { text, image };
  }

  private job(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw new HttpError(404, 'この生成は見つかりません（サーバーを再起動すると消えます）');
    return job;
  }

  // 候補を順に作る（同時に concurrency 件まで）。API はすぐ返し、進み具合は GET /api/jobs で見る
  // セットの指定（ID と名前）を確かめる。名前や ID の決まりは、保存のとき（ContentStore）にも確かめる
  private setInput(value: unknown): { id: string; name: string } {
    const v = value as { id?: unknown; name?: unknown } | null;
    if (typeof v !== 'object' || v === null || typeof v.id !== 'string' || !v.id || v.id.length > 200 || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 80) {
      throw new HttpError(400, 'セットの指定が正しくありません');
    }
    return { id: v.id, name: v.name.trim() };
  }

  private startJob<T extends Candidate | BackgroundCandidate>(kind: Job['kind'], dollId: string | null, candidates: T[], work: (c: T) => Promise<void>): Job {
    const job: Job = { id: randomUUID(), kind, dollId, done: false, error: null, candidates };
    this.jobs.set(job.id, job);
    while (this.jobs.size > MAX_JOBS_KEPT) this.jobs.delete(this.jobs.keys().next().value as string);
    let next = 0;
    const worker = async () => {
      while (next < candidates.length) {
        const candidate = candidates[next++];
        try {
          await work(candidate);
        } catch (error) {
          candidate.status = 'failed';
          candidate.notes = [(error as Error).message];
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(this.options.concurrency ?? 2, candidates.length) }, worker))
      .catch((error: Error) => {
        job.error = error.message;
      })
      .finally(() => {
        job.done = true;
      });
    return job;
  }

  // テスト用: 生成が終わるまで待つ
  async waitForJob(id: string): Promise<void> {
    while (!this.job(id).done) await new Promise((r) => setTimeout(r, 10));
  }
}
