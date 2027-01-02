/**
 * 通報の記録と、絵の写し（v0.111.0）。写しは reports/{通報の番号}/{名前}。通報が消えるとき（90 日・「済み」）に、一緒に消す。
 * パスに利用者の番号は入れない（アカウントを消した人の番号が、置き場に残らないように）。
 */
import type { WireReport } from '../../src/cloud/wire.ts';
import type { Caller } from './api.ts';
import { alertOwner } from './ownerAlert.ts';
import { overLimit } from './plaza.ts';
import type { ItemDoc, JobDoc, ReportDoc, ReportPic } from './store.ts';
import { PHOTO_THEME, REMAKE_THEME } from './studioCore.ts';
import type { CoreDeps } from './studioCore.ts';

export const REPORT_PER_DAY = 20; // 言葉・ドール・自分の絵を合わせて
export const GUEST_REPORT_PER_DAY = 5; // ログインしていない人（番号を作り直して、いくらでも送れてしまうので、少なく）
export const COPY_PER_DAY = 300; // 絵を写す通報の数（みんなで 1 日）。こえたら、絵なしで受ける
const ALERT_WAIT_MS = 2500; // 作者への知らせを待つ長さ（知らせた子の返事を、これより遅らせない）
const SAME_LOOK = 50; // 同じ通報を探すときに読む数
const DAY_MS = 86_400_000;
export const REPORT_PICS: readonly ReportPic[] = ['doll', 'dollBig', 'background', 'item'];
export const reportsPerDay = (caller: Caller) => (caller.anonymous ? GUEST_REPORT_PER_DAY : REPORT_PER_DAY);
const reportPrefix = (id: string) => `reports/${id}/`;

// 絵の種類（中身の頭で見分ける）
function typeOf(data: Buffer): string {
  if (data[0] === 0x89) return 'image/png';
  return data[0] === 0xff ? 'image/jpeg' : 'image/webp';
}

/**
 * 通報を書いて、絵を写し、作者に知らせる。pics = 写す絵の、いまの場所。
 * 記録が先（写しの途中で止まっても、置き場に絵だけが残らない）。絵を写せなくても、通報は届く。
 * 同じ人が、同じ物を 1 日のうちにまた知らせたら、増やさない（あとから言葉が増えていたら、別の通報として受ける）
 */
export async function fileReport(deps: CoreDeps, doc: Omit<ReportDoc, 'id' | 'pics'>, pics: Partial<Record<ReportPic, string>>): Promise<void> {
  if (doc.target !== undefined) {
    const lastWord = (lines: ReportDoc['lines']) => lines.at(-1)?.at ?? 0;
    const same = (await deps.store.listReports(SAME_LOOK)).find((r) => r.by === doc.by && r.target === doc.target && r.at > doc.at - DAY_MS);
    if (same && lastWord(same.lines) >= lastWord(doc.lines)) return;
  }
  const id = await deps.store.addReport(doc);
  const full = await overLimit(deps, 'reportCopy', 'all', COPY_PER_DAY);
  const copied: ReportPic[] = [];
  for (const name of full ? [] : REPORT_PICS.filter((pic) => pics[pic])) {
    try {
      const data = await deps.files.get(pics[name]!);
      if (!data) continue;
      await deps.files.put(`${reportPrefix(id)}${name}`, data, typeOf(data));
      copied.push(name);
    } catch (error) {
      console.error('report: 絵を写せませんでした', String((error as Error | null)?.message ?? 'unknown').slice(0, 200));
    }
  }
  // 写している間に「済み」が押されていたら、写しも消す
  if (copied.length > 0 && !(await deps.store.setReportPics(id, copied))) await deps.files.removeAll(reportPrefix(id));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([alertOwner(deps, 'report'), new Promise<void>((resolve) => (timer = setTimeout(resolve, ALERT_WAIT_MS)))]);
  clearTimeout(timer);
}

// 毎時の見回り: 前の知らせから 1 時間たっていなくて、知らせなかった通報があれば、ここで知らせる（1 日より前の物は、もう知らせない）
export async function reportSweep(deps: CoreDeps): Promise<void> {
  const [newest] = await deps.store.listReports(1);
  if (!newest || newest.at < deps.now() - DAY_MS) return;
  if (newest.at > ((await deps.store.lastAlert('report')) ?? 0)) await alertOwner(deps, 'report');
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
// 前の端末から合わせた服は、仕事の記録が、前の利用者（adopted）のほうにある
async function jobOf(deps: CoreDeps, uid: string, item: ItemDoc): Promise<JobDoc | null> {
  const owners = [uid, ...((await deps.store.getUser(uid))?.adopted ?? [])];
  for (const pattern of [/^my:(.+)-\d+-\d+$/, /^my:(.+)-\d+$/]) {
    const id = pattern.exec(item.id)?.[1];
    for (const owner of id ? owners : []) {
      const job = await deps.store.getJob(owner, id!);
      if (job) return job;
    }
  }
  return null;
}
// 頼んだときに、利用者が書いた文
const wordsOf = (job: JobDoc | null): string[] =>
  [...new Set([job?.theme === REMAKE_THEME || job?.theme === PHOTO_THEME ? '' : job?.theme, job?.remake?.comment, job?.pose?.text, job?.group?.theme?.text, job?.group?.pose?.text].map((text) => text?.trim() ?? '').filter((text) => text !== ''))];

// 自分が作った服・写真・背景の「へんな えを しらせる」
export async function itemReport(deps: CoreDeps, uid: string, caller: Caller, itemId: string): Promise<WireReport> {
  const item = await deps.store.getItem(uid, itemId);
  if (!item) return { status: 'refused' };
  if (await overLimit(deps, 'report', uid, reportsPerDay(caller))) return { status: 'limit' };
  const job = await jobOf(deps, uid, item);
  const theme = wordsOf(job);
  await fileReport(deps, { at: deps.now(), by: uid, about: uid, room: '', kind: 'item', lines: [], target: item.id, name: item.item.name, ...(job ? { own: true as const } : {}), ...(theme.length > 0 ? { theme } : {}) }, { item: item.paths[item.item.image.file] });
  return { status: 'ok' };
}
