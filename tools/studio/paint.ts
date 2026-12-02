/**
 * 候補の服を、PC のペイントソフト（Krita など）で直す
 *
 * 1. 候補の絵をファイルに書き出して、ペイントソフトで開く（open）
 * 2. 作者がソフトで直して、上書き保存する
 * 3. スタジオの画面が、ファイルが変わったかを見張り（version）、変わっていたら読み直す（image）
 *
 * ファイルの形:
 *   ora = レイヤー付き（服・ドール・元の画像）。Krita・GIMP 用。読み直すのは「服」のレイヤーだけ
 *   png = 服だけの PNG 1 枚（ほかのソフト用）。隣に、見本のドールの PNG も置く
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { layerOnCanvas, readOra, writeOra } from './ora.ts';

export type PaintFormat = 'ora' | 'png';

// レイヤーの名前。読み直すときは、名前に ITEM_MARK が入っているレイヤーを服とみなす
export const ITEM_MARK = '服';
export const ITEM_LAYER = '服（ここを直す）';
// 髪の、ドールの後ろに描く分（保存済みの髪は、前と後ろの 2 枚）
export const BACK_MARK = 'うしろ';
export const BACK_LAYER = '服のうしろ（ここを直す。ドールの後ろに描く分）';
export const DOLL_LAYER = 'ドール（見本。保存されません）';
export const SOURCE_LAYER = '元の画像（見本。保存されません）';

export class PaintError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface PaintInput {
  name: string;
  format: PaintFormat;
  item: Buffer; // 服（PNG）
  doll: Buffer; // 見本のドール（服と同じ大きさの PNG）
  source?: Buffer | null; // 切り抜く前の絵（同じ大きさの PNG）
  dollOnTop?: boolean; // ドールを服の上に重ねる（うしろがみ）
  back?: Buffer | null; // ドールの後ろに描く分（同じ大きさの PNG。ora だけ）
}

interface Session {
  file: string;
  format: PaintFormat;
  width: number;
  height: number;
}

// ファイルを開く。開いたソフトの名前（画面に出す）を返す。開けなければ Error
export type PaintOpener = (file: string) => Promise<string>;

// Krita の実行ファイルを探す（無ければ null）
export function findKrita(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } | null {
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter((r): r is string => !!r);
    for (const root of roots) {
      for (const folder of ['Krita (x64)', 'Krita (x86)', 'Krita']) {
        const exe = path.join(root, folder, 'bin', 'krita.exe');
        if (existsSync(exe)) return { command: exe, args: [] };
      }
    }
    return null;
  }
  if (platform === 'darwin') {
    for (const app of ['/Applications/krita.app', path.join(os.homedir(), 'Applications/krita.app')]) {
      if (existsSync(app)) return { command: 'open', args: ['-a', app] };
    }
    return null;
  }
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (dir && existsSync(path.join(dir, 'krita'))) return { command: path.join(dir, 'krita'), args: [] };
  }
  return null;
}

// 起動して、すぐ手を離す（ソフトを閉じるまで待たない）。起動できなければ Error
function launch(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * ふつうの開き方: PAINT_APP（.env.local か環境変数。ソフトの実行ファイルの場所）があればそれ、
 * 無ければ Krita を探し、それも無ければ、OS がその種類のファイルに決めているソフトで開く
 */
export function defaultOpener(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): PaintOpener {
  return async (file) => {
    const chosen = env.PAINT_APP?.trim();
    if (chosen) {
      // macOS の「○○.app」は、open -a で開く
      if (platform === 'darwin' && chosen.endsWith('.app')) await launch('open', ['-a', chosen, file]);
      else await launch(chosen, [file]);
      return path.basename(chosen).replace(/\.(exe|app)$/i, '');
    }
    const krita = findKrita(env, platform);
    if (krita) {
      await launch(krita.command, [...krita.args, file]);
      return 'Krita';
    }
    if (platform === 'win32') await launch('cmd', ['/c', 'start', '', file]);
    else if (platform === 'darwin') await launch('open', [file]);
    else await launch('xdg-open', [file]);
    return 'PC で決まっているソフト';
  };
}

// ファイル名に使えない字を除く
const safeName = (name: string) =>
  [...name]
    .filter((ch) => !'\\/:*?"<>|'.includes(ch) && ch.charCodeAt(0) >= 32)
    .join('')
    .trim()
    .slice(0, 40) || 'item';

const MAX_SESSIONS = 40;

export class PaintSessions {
  private readonly dir: string;
  private readonly opener: PaintOpener;
  private readonly sessions = new Map<string, Session>();

  constructor(dir: string, opener: PaintOpener) {
    this.dir = dir;
    this.opener = opener;
  }

  private session(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new PaintError('この手直しは見つかりません（スタジオを起動し直すと消えます）。もう一度「ペイントソフトで直す」を押してください', 404);
    return session;
  }

  private async launch(file: string): Promise<{ app: string | null; note: string | null }> {
    try {
      return { app: await this.opener(file), note: null };
    } catch (error) {
      // ファイルは書けている。自分で開いてもらう
      return { app: null, note: `ペイントソフトを起動できませんでした（${(error as Error).message}）。下のファイルを、ソフトから開いてください` };
    }
  }

  // ファイルが変わったかを見分ける値
  private async stamp(file: string): Promise<string> {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) throw new PaintError('手直しのファイルが無くなっています。もう一度「ペイントソフトで直す」を押してください', 404);
    return `${Math.round(stat.mtimeMs)}-${stat.size}`;
  }

  async open(input: PaintInput): Promise<{ id: string; file: string; version: string; app: string | null; note: string | null }> {
    if (input.format !== 'ora' && input.format !== 'png') throw new PaintError('format は ora か png です');
    let size: { width: number; height: number };
    try {
      const meta = await Promise.all([input.item, input.doll, ...(input.source ? [input.source] : []), ...(input.back ? [input.back] : [])].map((png) => sharp(png).metadata()));
      size = { width: meta[0].width ?? 0, height: meta[0].height ?? 0 };
      if (!(size.width > 0 && size.height > 0)) throw new Error('empty');
      if (meta.some((m) => m.width !== size.width || m.height !== size.height)) throw new PaintError('服・ドール・元の画像の大きさが違います');
    } catch (error) {
      if (error instanceof PaintError) throw error;
      throw new PaintError('画像を読めませんでした');
    }
    if (input.back && input.format !== 'ora') throw new PaintError('前と後ろに分かれた髪は、レイヤー付き（.ora）で開いてください');
    const id = randomUUID();
    const folder = path.join(this.dir, id.slice(0, 8));
    await fs.mkdir(folder, { recursive: true });
    const base = safeName(input.name);
    let file: string;
    if (input.format === 'ora') {
      file = path.join(folder, `${base}.ora`);
      const item = { name: ITEM_LAYER, png: input.item };
      const doll = { name: DOLL_LAYER, png: input.doll };
      const layers = [...(input.dollOnTop ? [doll, item] : [item, doll]), ...(input.back ? [{ name: BACK_LAYER, png: input.back }] : []), ...(input.source ? [{ name: SOURCE_LAYER, png: input.source, visible: false }] : [])];
      await fs.writeFile(file, await writeOra(size.width, size.height, layers));
    } else {
      file = path.join(folder, `${base}.png`);
      await fs.writeFile(file, input.item);
      await fs.writeFile(path.join(folder, '見本-ドール.png'), input.doll);
      if (input.source) await fs.writeFile(path.join(folder, '見本-元の画像.png'), input.source);
    }
    this.sessions.set(id, { file, format: input.format, ...size });
    while (this.sessions.size > MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value as string);
    return { id, file, version: await this.stamp(file), ...(await this.launch(file)) };
  }

  // もう一度、ソフトで開く
  async reopen(id: string): Promise<{ app: string | null; note: string | null }> {
    const session = this.session(id);
    await this.stamp(session.file);
    return this.launch(session.file);
  }

  async version(id: string): Promise<string> {
    return this.stamp(this.session(id).file);
  }

  // いまのファイルから、服の絵（書き出したときと同じ大きさの PNG）を読む。part = back で、ドールの後ろに描く分
  async image(id: string, part: 'item' | 'back' = 'item'): Promise<Buffer> {
    const session = this.session(id);
    await this.stamp(session.file);
    const data = await fs.readFile(session.file);
    const { width, height } = session;
    if (session.format === 'png') {
      let meta;
      try {
        meta = await sharp(data).metadata();
      } catch {
        throw new PaintError('保存された PNG を読めませんでした（保存の途中かもしれません）', 422);
      }
      if (meta.width !== width || meta.height !== height) {
        throw new PaintError(`絵の大きさが変わっています（${meta.width}×${meta.height}。元は ${width}×${height}）。キャンバスの大きさは変えずに保存してください`, 422);
      }
      return sharp(data).ensureAlpha().png().toBuffer();
    }
    let ora;
    try {
      ora = readOra(data);
    } catch (error) {
      throw new PaintError(`保存されたファイルを読めませんでした（${(error as Error).message}）。.ora の形のまま、上書き保存してください`, 422);
    }
    if (ora.width !== width || ora.height !== height) {
      throw new PaintError(`絵の大きさが変わっています（${ora.width}×${ora.height}。元は ${width}×${height}）。キャンバスの大きさは変えずに保存してください`, 422);
    }
    const layers = ora.layers.filter((l) => l.name.includes(ITEM_MARK) && l.name.includes(BACK_MARK) === (part === 'back'));
    if (layers.length === 0) {
      throw new PaintError(`「${part === 'back' ? BACK_LAYER : ITEM_LAYER}」のレイヤーが見つかりません。レイヤーの名前を変えたり、ドールのレイヤーと結合したりしないでください（名前に「${ITEM_MARK}」が入っていれば読めます）`, 422);
    }
    try {
      // 名前に「服」が入ったレイヤーがいくつもあれば（複製して直した、など）、見えているものを重ねて 1 枚にする
      const shown = layers.filter((l) => l.visible !== false);
      const parts = await Promise.all((shown.length > 0 ? shown : layers.slice(0, 1)).reverse().map((l) => layerOnCanvas(l, width, height)));
      if (parts.length === 1) return parts[0];
      return await sharp(parts[0])
        .composite(parts.slice(1).map((input) => ({ input })))
        .png()
        .toBuffer();
    } catch {
      throw new PaintError('服のレイヤーの絵を読めませんでした（保存の途中かもしれません）', 422);
    }
  }
}
