/**
 * スタジオの画面から API を呼ぶ部分
 * 開発中は PC 上の API（同じ開発サーバー）、公開後は VITE_STUDIO_API で指定したサーバーにつなぐ
 */
import type { Box, Manifest, ManifestBackground, ManifestCategory, ManifestDoll, ManifestItem } from '../content/manifest';
import type { WireStats } from '../cloud/wire';

const API_BASE: string = (import.meta.env.VITE_STUDIO_API as string | undefined) ?? '/api';
// 素材フォルダの中身（画像）の置き場所
export const CONTENT_BASE: string = (import.meta.env.VITE_STUDIO_CONTENT as string | undefined) ?? `${import.meta.env.BASE_URL}local-content/`;

export interface Status {
  contentDir: string;
  ai: { text: boolean; image: boolean };
  budget: { usedToday: number; perDay: number | null; perRun: number; maxAttempts: number }; // perDay: null で上限なし
  // behind: 公開されている素材のほうが何件新しいか（ほかの PC やクラウドから公開された分）
  git: { isRepo: boolean; branch: string | null; changedFiles: number; unusedFiles: number; behind: number };
  cloud?: boolean; // アプリのサーバーにつなぐ設定（合い鍵）がある
}
// アプリのサーバーにいる利用者（tools/cloud/adminApi.ts の AdminUser）
export interface CloudUser {
  userCode: string;
  account: { kind: 'google' | 'apple' | 'anonymous' | 'other' | 'unknown'; email?: string; name?: string };
  createdAt: number;
  lastAt: number | null;
  made: number;
  tickets?: number; // チケットの残り（古いサーバーは、返さない）
  movedTo?: string;
  plazaBlocked?: true; // ひろばに出せない（作者が、投稿を消した）
}
// フレンドひろば（v0.92.0）。code = あいことば、userCode = 作った人
export interface CloudRoom {
  code: string;
  userCode: string;
  createdAt: number;
  lastAt: number;
  background: boolean;
}
export interface CloudRoomLook {
  background?: string;
  dolls: { userCode: string; createdAt: number; picture: string }[];
  // その ひろば の チャット（v0.96.0。古い順。古いサーバーは、返さない）
  chat?: { userCode: string; text: string; at: number }[];
}
// つうほう（v0.96.0）。room = あいことば、lines = そのときの言葉の写し
// といあわせ・ようぼう（v0.112.0）。mail = 本人が書いたアドレス、account.email = ログインのアドレス
export interface CloudInquiry {
  id: string;
  at: number;
  byCode: string;
  text: string;
  mail?: string;
  version?: string;
  device?: string;
  account: { kind: string; email?: string };
}
export interface CloudReport {
  id: string;
  at: number;
  room: string;
  kind: 'chat' | 'mail' | 'doll' | 'item'; // doll = ひろばのドール、item = 自分が作った絵（v0.111.0）
  pics?: ('doll' | 'dollBig' | 'background' | 'item')[]; // 絵の写し
  moved?: true; // 見ている間に、相手が出し直していた
  own?: true; // 自分が頼んで作った絵（無ければ、もらった物かもしれない）
  nick?: string; // そのときの なまえ
  name?: string; // 服の名前
  theme?: string[]; // つくるときに書いた文
  byCode: string;
  aboutCode: string;
  lines: { fromCode: string; text: string; at: number }[];
}
// 利用者が作った服・背景・写真（AdminItem）
export interface CloudItem {
  id: string;
  dollId: string;
  name: string;
  kind: 'clothes' | 'background' | 'photo';
  category: string;
  createdAt: number;
  set?: string;
  notes: string[];
}
// state: updated = 取り込んだ / latest = もう最新 / blocked = 新しいものがあるが取り込めない / offline = 確かめられない / no-repo = git の作業フォルダでない
export interface SyncResult {
  state: 'updated' | 'latest' | 'blocked' | 'offline' | 'no-repo';
  updated: boolean;
  behind: number;
  message: string;
}
export interface Warning {
  code: string;
  message: string;
}
export interface ProcessResult {
  png: string; // base64
  source: string;
  shape: string | null; // AI が描いた体と服の形（base64 PNG）。切り抜き済みの画像では null
  warnings: Warning[];
  alignment: { scale: number; dx: number; dy: number; score: number };
}
export interface TemplateData {
  parts: Record<string, Box>;
  regions: Record<string, Box | null>;
}
export interface PlannedItem {
  category: string;
  name: string;
  description: string;
  colors: string[];
  comment?: string; // 「作り直す」のときに書いた、直してほしいこと（サーバーが、説明文のあとに足す）
}
export interface JobCandidate {
  item: { name: string; description: string; category?: string; colors?: string[] };
  status: 'waiting' | 'working' | 'passed' | 'flagged' | 'failed';
  attempts: number;
  notes: string[];
  warnings: Warning[];
  hasImage: boolean;
  hasShape?: boolean;
  hasHide?: boolean; // 差し替え式の品目（くつ・てぶくろ）: 着ているあいだドールを隠す所がある
  hasFront?: boolean; // 髪: 前髪の範囲がある（本物のドールに描かせた髪）
  hasUnder?: boolean; // くつ: 靴の中に見える肌の絵がある
  armsFree?: boolean; // ひじから先の無い型紙で描いた（そでの短いドレス・スカート）。保存する服に、印として残す
}
// セット（同じテーマで一度に作った服の集まり）
export interface SetRef {
  id: string;
  name: string;
}
export interface Job {
  id: string;
  kind: 'items' | 'backgrounds';
  done: boolean;
  error: string | null;
  candidates: JobCandidate[];
  set?: SetRef; // セットとして作っているとき
}

// ペイントソフト（Krita など）での手直し。ora = レイヤー付き（Krita・GIMP）、png = 服だけの PNG 1 枚
export type PaintFormat = 'ora' | 'png';
export interface PaintSession {
  id: string;
  file: string; // PC の上の、書き出したファイルの場所
  version: string; // ファイルが変わると、変わる値
  app: string | null; // 開いたソフト（起動できなければ null）
  note: string | null; // 起動できなかったときの知らせ
}

export class ApiError extends Error {}

async function request(method: string, path: string, body?: BodyInit, json = false): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { method, body, headers: json ? { 'content-type': 'application/json' } : undefined });
  } catch {
    throw new ApiError('スタジオのサーバーに接続できません。PC で「npm run studio」を実行してから、このページを開いてください');
  }
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(detail?.error ?? `サーバーのエラー（${response.status}）`);
  }
  return response;
}
const get = async <T>(path: string) => (await (await request('GET', path)).json()) as T;
const send = async <T>(method: string, path: string, value: unknown) => (await (await request(method, path, JSON.stringify(value), true)).json()) as T;
const q = (params: Record<string, string | number | null | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const api = {
  status: () => get<Status>('/status'),
  content: () => get<Manifest>('/content'),
  process: async (dollId: string, file: Blob) => (await (await request('POST', `/process?${q({ doll: dollId })}`, file)).json()) as ProcessResult,
  addItem: (input: { dollId: string; category: string; name: string; png: string; replaceId?: string; hide?: string; shape?: string; front?: string; under?: string; set?: SetRef; armsFree?: boolean }) => send<ManifestItem>('POST', '/items', input),
  // set: null で全部のセットから外す。セットの ID でそのセットにも入れる（ほかのセットはそのまま）。{ name } で新しいセットを作って入れる。
  // leaveSet: そのセットだけから外す。layer: null でカテゴリの重ね順に戻す
  updateItem: (change: { id: string; name?: string; category?: string; layer?: number | null; set?: null | string | { name: string }; leaveSet?: string; hidden?: boolean; onlyFor?: string[] }) => send<ManifestItem>('PATCH', '/items', change),
  // カテゴリの中の服の並び（ids はそのカテゴリの服の全部を、新しい順に）
  reorderItems: (dollId: string, category: string, ids: string[]) => send<{ ok: true }>('POST', '/items/order', { dollId, category, ids }),
  // 服の位置・大きさ・向き: 服の中心を軸に scale 倍して angle 度まわしてから（時計まわりが正）、(dx, dy) 動かす（キャンバスの px）
  transformItem: (id: string, t: { scale: number; dx: number; dy: number; angle?: number }) => send<ManifestItem>('POST', '/items/transform', { id, ...t }),
  // 顔の服: 着ているあいだ、ドールの頭を隠すか
  headSwap: (id: string, on: boolean) => send<ManifestItem>('POST', '/items/head-swap', { id, on }),
  updateDoll: (id: string, change: { name?: string; hidden?: boolean }) => send<ManifestDoll>('PATCH', '/dolls', { id, ...change }),
  splitHair: (id: string) => send<ManifestItem>('POST', '/items/split-hair', { id }),
  deleteItem: (id: string) => request('DELETE', `/items?${q({ id })}`),
  saveCategory: (dollId: string, category: Omit<ManifestCategory, 'id'> & { id?: string }) => send<ManifestCategory>('PUT', '/categories', { dollId, category }),
  updateCategory: (dollId: string, id: string, change: Partial<Omit<ManifestCategory, 'id'>>) => send<ManifestCategory>('PATCH', '/categories', { dollId, id, change }),
  // カテゴリの重ね順と並び順を、まとめて書く（並べ替えでは、全部のカテゴリの menuOrder を振り直して送る）
  // setsOrder: メニューでの「セット」の位置（セットがあるときだけ送る）
  reorderCategories: (dollId: string, order: { id: string; layer: number; menuOrder: number }[], setsOrder?: number) =>
    send<{ ok: true }>('POST', '/categories/order', { dollId, order, ...(setsOrder !== undefined ? { setsOrder } : {}) }),
  deleteCategory: (dollId: string, id: string) => request('DELETE', `/categories?${q({ doll: dollId, id })}`),
  addBackground: async (dollId: string | null, name: string, file: Blob) =>
    (await (await request('POST', `/backgrounds?${q({ doll: dollId, name })}`, file)).json()) as ManifestBackground,
  // 背景を、ほかのドールにも置く（doll が null なら、全部のドールで使う背景）
  copyBackground: (id: string, doll: string | null) => send<ManifestBackground>('POST', '/backgrounds/copy', { id, doll }),
  updateBackground: (id: string, change: { hidden?: boolean; onlyFor?: string[] }) => send<ManifestBackground>('PATCH', '/backgrounds', { id, ...change }),
  deleteBackground: (id: string) => request('DELETE', `/backgrounds?${q({ id })}`),
  addDoll: async (name: string, file: Blob) => (await (await request('POST', `/dolls?${q({ name })}`, file)).json()) as { doll: ManifestDoll; template: TemplateData },
  template: (dollId: string) => get<TemplateData>(`/template?${q({ doll: dollId })}`),
  saveTemplate: (dollId: string, template: TemplateData) => send<TemplateData>('PUT', '/template', { dollId, template }),
  silhouetteUrl: (dollId: string, color: string, bg: string) => `${API_BASE}/silhouette?${q({ doll: dollId, color: color.replace('#', ''), bg: bg.replace('#', '') })}`,
  plan: (input: { dollId: string; theme: string; count: number; categories: string[]; styleId: string }) => send<{ items: PlannedItem[]; maxImages: number }>('POST', '/plan', input),
  // セットの企画: 選んだカテゴリごとに 1 点。missing は、企画が返さなかったカテゴリの名前
  planSet: (input: { dollId: string; theme: string; categories: string[]; styleId: string }) =>
    send<{ items: PlannedItem[]; set: SetRef; missing: string[]; maxImages: number }>('POST', '/plan', { ...input, set: true }),
  startJob: (dollId: string, items: PlannedItem[], styleId: string, set?: SetRef) => send<{ id: string }>('POST', '/jobs', { dollId, items, styleId, ...(set ? { set } : {}) }),
  renameSet: (dollId: string, id: string, name: string) => send<SetRef>('PATCH', '/sets', { dollId, id, name }),
  // セットを着たときの、服の重なりの順番（そのセットだけの値。null で服の重ね順に戻す）
  setSetLayer: (dollId: string, id: string, item: string, layer: number | null) => send<SetRef>('POST', '/sets/layer', { dollId, id, item, layer }),
  // セットの並び（ids はそのドールのセットの全部を、新しい順に）
  reorderSets: (dollId: string, ids: string[]) => send<{ ok: true }>('POST', '/sets/order', { dollId, ids }),
  startBackgroundJob: (input: { dollId: string | null; theme: string; count: number; styleId: string; plaza?: boolean }) => send<{ id: string }>('POST', '/background-jobs', input),
  job: (id: string) => get<Job>(`/jobs?${q({ id })}`),
  // v = 何回目の生成か（作り直すと画像が変わるので、古い画像を使い回さない）
  jobImageUrl: (id: string, index: number, kind: 'png' | 'source' | 'shape' | 'hide' | 'front' | 'under' = 'png', v = 0) => `${API_BASE}/jobs/image?${q({ id, index, kind, v })}`,
  // ペイントソフトで直す: 候補の絵（どれも同じ大きさの PNG、base64）を書き出して、ソフトで開く
  paintOpen: (input: { name: string; format: PaintFormat; item: string; doll: string; source?: string; dollOnTop?: boolean }) => send<PaintSession>('POST', '/paint/open', input),
  // 保存済みの服を書き出して、ソフトで開く
  paintOpenItem: (id: string, format: PaintFormat) => send<PaintSession>('POST', '/paint/open-item', { id, format }),
  paintReopen: (id: string) => send<{ app: string | null; note: string | null }>('POST', '/paint/reopen', { id }),
  paintVersion: (id: string) => get<{ version: string }>(`/paint?${q({ id })}`),
  // 上書き保存されたファイルの、服の絵（PNG）
  paintImage: async (id: string) => (await request('GET', `/paint/image?${q({ id })}`)).blob(),
  // 上書き保存された絵を、保存済みの服に入れる
  paintApplyItem: (id: string) => send<ManifestItem>('POST', '/paint/apply-item', { id }),
  publish: (message: string) => send<{ log: string }>('POST', '/publish', { message }),
  // アプリのサーバーにいる利用者と、その人が作った服（読むだけ）
  cloudUsers: () => get<{ users: CloudUser[]; truncated: boolean }>('/cloud/users'),
  // ぶんせき（アプリの管理者の「ぶんせき」と同じ数）
  cloudStats: () => get<{ stats: WireStats }>('/cloud/stats'),
  cloudItems: (code: string) => get<{ items: CloudItem[] }>(`/cloud/items?${q({ code })}`),
  // 利用者の服 1 点を、素材フォルダに写す（配信する服・背景として、使い直せる）
  cloudCopy: (code: string, id: string) => send<{ kind: 'clothes' | 'background'; id: string; name: string; dollId: string }>('POST', '/cloud/copy', { code, id }),
  // 利用者の服・背景・写真 1 点を、ほかの利用者へ移す
  cloudMove: (code: string, id: string, toCode: string) => send<{ id: string; name: string; toCode: string }>('POST', '/cloud/move', { code, id, toCode }),
  // スタジオの服・背景 1 点を、利用者の持ち物にする（素材フォルダからは消える）。already = その人は、もう同じ絵の服を持っていた
  cloudGive: (kind: 'item' | 'background', id: string, toCode: string, dollId?: string) => send<{ name: string; already: boolean }>('POST', '/cloud/give', { kind, id, toCode, dollId }),
  // 利用者に、チケットを配る（返事は、入った先の利用者コードと、配ったあとの枚数）
  cloudTickets: (code: string, count: number) => send<{ userCode: string; tickets: number }>('POST', '/cloud/tickets', { code, count }),
  // ひろば: 消す（その利用者を、出せなくする）・もどす
  cloudPlazaRemove: (code: string) => send<{ ok: true }>('POST', '/cloud/plaza/remove', { code }),
  cloudPlazaUnblock: (code: string) => send<{ ok: true }>('POST', '/cloud/plaza/unblock', { code }),
  // フレンドひろば（v0.92.0）: 一覧（1 回に 20 件。続きは before に、最後の createdAt）・のぞく・消す（作った人は、ひろばに出せなくなる）
  cloudRooms: (before?: number) => get<{ rooms: CloudRoom[]; more?: boolean }>(before === undefined ? '/cloud/rooms' : `/cloud/rooms?${q({ before: String(before) })}`),
  cloudRoomLook: (code: string) => get<CloudRoomLook>(`/cloud/rooms/look?${q({ code })}`),
  cloudRoomRemove: (code: string) => send<{ ok: true }>('POST', '/cloud/rooms/remove', { code }),
  // つうほう（v0.96.0）: 一覧（1 回に 30 件。続きは before に、最後の at）・済み（一覧から消す）
  cloudReports: (before?: number) => get<{ reports: CloudReport[]; more?: boolean }>(before === undefined ? '/cloud/reports' : `/cloud/reports?${q({ before: String(before) })}`),
  cloudInquiries: (before?: number) => get<{ inquiries: CloudInquiry[]; more?: boolean }>(before === undefined ? '/cloud/inquiries' : `/cloud/inquiries?${q({ before: String(before) })}`),
  cloudInquiryDone: (id: string) => send<{ ok: true }>('POST', '/cloud/inquiries/done', { id }),
  cloudReportPicUrl: (id: string, name: string) => `${API_BASE}/cloud/reports/pic?${q({ id, name })}`,
  cloudReportDone: (id: string) => send<{ ok: true }>('POST', '/cloud/reports/done', { id }),
  cloudImageUrl: (code: string, id: string, size: 'thumb' | 'full' = 'thumb') => `${API_BASE}/cloud/image?${q({ code, id, size })}`,
  // 公開されている素材（ほかの PC やクラウドから公開された分）を取り込む
  sync: () => send<SyncResult>('POST', '/sync', {}),
};

export const contentUrl = (file: string) => `${CONTENT_BASE}${file}`;

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
