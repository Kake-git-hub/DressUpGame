/**
 * 通報の記録と、絵の写し（v0.111.0）。写しは reports/{通報の番号}/{名前}。通報が消えるとき（90 日・「済み」）に、一緒に消す。
 * パスに利用者の番号は入れない（アカウントを消した人の番号が、置き場に残らないように）。
 */
import type { WireReport } from '../../src/cloud/wire.ts';
import { alertOwner } from './ownerAlert.ts';
import { overLimit } from './plaza.ts';
import type { ItemDoc, JobDoc, ReportDoc, ReportPic } from './store.ts';
import type { CoreDeps } from './studioCore.ts';

export const REPORT_PER_DAY = 20; // 言葉・ドール・自分の絵を合わせて
export const REPORT_PICS: readonly ReportPic[] = ['doll', 'background', 'item'];
const reportPrefix = (id: string) => `reports/${id}/`;

// 絵の種類（中身の頭で見分ける）
function typeOf(data: Buffer): string {
  if (data[0] === 0x89) return 'image/png';
  return data[0] === 0xff ? 'image/jpeg' : 'image/webp';
}

/**
 * 通報を書いて、絵を写し、作者に知らせる。pics = 写す絵の、いまの場所。
 * 記録が先（写しの途中で止まっても、置き場に絵だけが残らない）。絵を写せなくても、通報は届く
 */
export async function fileReport(deps: CoreDeps, doc: Omit<ReportDoc, 'id' | 'pics'>, pics: Partial<Record<ReportPic, string>>): Promise<void> {
  const wanted = REPORT_PICS.filter((name) => pics[name]);
  const id = await deps.store.addReport({ ...doc, ...(wanted.length > 0 ? { pics: wanted } : {}) });
  for (const name of wanted) {
    try {
      const data = await deps.files.get(pics[name]!);
      if (data) await deps.files.put(`${reportPrefix(id)}${name}`, data, typeOf(data));
    } catch (error) {
      console.error('report: 絵を写せませんでした', String((error as Error | null)?.message ?? 'unknown').slice(0, 200));
    }
  }
  await alertOwner(deps, 'report');
}

// 絵 → 記録の順（間で落ちても、もう一度 消せるように）
export async function dropReport(deps: CoreDeps, id: string): Promise<void> {
  if (!/^[\w-]+$/.test(id)) return;
  await deps.files.removeAll(reportPrefix(id));
  await deps.store.deleteReport(id);
}

export async function reportPicture(deps: CoreDeps, id: string, name: string): Promise<{ type: string; data: Buffer } | null> {
  if (!/^[\w-]+$/.test(id) || !(REPORT_PICS as readonly string[]).includes(name)) return null;
  const data = await deps.files.get(`${reportPrefix(id)}${name}`);
  return data ? { type: typeOf(data), data } : null;
}

// 服の番号（my:{仕事}-{品目}-{回}、古い物は my:{仕事}-{品目}）から、作った仕事。もらった服など、無いこともある
async function jobOf(deps: CoreDeps, uid: string, item: ItemDoc): Promise<JobDoc | null> {
  for (const pattern of [/^my:(.+)-\d+-\d+$/, /^my:(.+)-\d+$/]) {
    const id = pattern.exec(item.id)?.[1];
    const job = id ? await deps.store.getJob(uid, id) : null;
    if (job) return job;
  }
  return null;
}
// 頼んだときに、利用者が書いた文
const wordsOf = (job: JobDoc | null): string[] =>
  [...new Set([job?.theme, job?.remake?.comment, job?.pose?.text, job?.group?.theme?.text, job?.group?.pose?.text].map((text) => text?.trim() ?? '').filter((text) => text !== ''))];

// 自分が作った服・写真・背景の「へんな えを しらせる」
export async function itemReport(deps: CoreDeps, uid: string, itemId: string): Promise<WireReport> {
  const item = await deps.store.getItem(uid, itemId);
  if (!item) return { status: 'refused' };
  if (await overLimit(deps, 'report', uid, REPORT_PER_DAY)) return { status: 'limit' };
  const theme = wordsOf(await jobOf(deps, uid, item));
  await fileReport(deps, { at: deps.now(), by: uid, about: uid, room: '', kind: 'item', lines: [], name: item.item.name, ...(theme.length > 0 ? { theme } : {}) }, { item: item.paths[item.item.image.file] });
  return { status: 'ok' };
}
