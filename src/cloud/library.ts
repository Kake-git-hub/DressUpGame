/**
 * 端末の中の「自分の服」
 *
 * アプリのスタジオで作った服（と、作者に届けてもらった服）の控えを、IndexedDB に持つ。
 * ゲームを開くときは、サーバーに聞かずに、この控えを公開の素材に重ねて出す（オフラインでも着られる）。
 * 自分の服は、公開の服より先に並ぶ。
 * 端末に残せないとき（保存領域が使えない・空きが無い）は、この回の間だけ覚える（服はサーバーにある。次に開いたときに取り直す）。
 * データベースの名前は、旧方式の片付け（legacyCleanup.ts）が消す `DressUpAssets` とは別にする。
 */
import { isPlainFit } from '../engine/fit';
import { itemToClothing } from '../content/loadContent';
import type { LoadedContent } from '../content/loadContent';
import type { ManifestImage } from '../content/manifest';
import { isDarkImage, isFaceLabel, recolor, skinTone } from '../pipeline/recolor';
import { dollSkin } from '../engine/dollSkin';
import type { BackgroundData, ClothingItemData } from '../types';
import { diag } from '../services/diag';
import { byClosetOrder, isBackgroundItem, isPoseItem } from './backend';
import type { MyItem } from './backend';
import { t } from '../i18n/core';

const DATABASE = 'dressup-library';
const STORE = 'items';

export interface Library {
  all(): Promise<MyItem[]>; // 作った順
  put(item: MyItem): Promise<void>;
  remove(id: string): Promise<void>;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

// 前の版の控え（色・並び順を持たない服）は、もとの色・作った順として読む
const withDefaults = (item: MyItem): MyItem => ({ ...item, hue: item.hue ?? 0, order: item.order ?? item.createdAt, updatedAt: item.updatedAt ?? item.createdAt, notes: item.notes ?? [] });

const UNAVAILABLE = 'この たんまつでは、ふくを ほぞんできないよ（ほぞんする ばしょが つかえないよ）';

// 絵を Blob のまま入れられない端末（プライベートブラウズ・アプリの中のブラウザの一部）では、中身（ArrayBuffer）と種類に直して入れる
interface PackedFile {
  bytes: ArrayBuffer;
  type: string;
}
type StoredItem = Omit<MyItem, 'files'> & { files: Record<string, Blob | PackedFile> };
// instanceof ArrayBuffer では見ない（保存から戻った値は、別の領域の ArrayBuffer のことがある）
const isPacked = (file: Blob | PackedFile): file is PackedFile => !(file instanceof Blob) && typeof (file as PackedFile)?.bytes?.byteLength === 'number';
const bytesOf = (blob: Blob): Promise<ArrayBuffer> =>
  typeof blob.arrayBuffer === 'function'
    ? blob.arrayBuffer()
    : new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(new Error(t('絵を読めませんでした')));
        reader.readAsArrayBuffer(blob);
      });
async function pack(item: MyItem): Promise<StoredItem> {
  const files: Record<string, PackedFile> = {};
  for (const [name, blob] of Object.entries(item.files)) files[name] = { bytes: await bytesOf(blob), type: blob.type };
  return { ...item, files };
}
function unpack(stored: StoredItem): MyItem {
  if (!stored?.files || !Object.values(stored.files).some(isPacked)) return stored as MyItem;
  const files: Record<string, Blob> = {};
  for (const [name, file] of Object.entries(stored.files)) files[name] = isPacked(file) ? new Blob([file.bytes], { type: file.type }) : file;
  return { ...stored, files };
}

const sleep = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

/**
 * 端末の控えを開く。
 *
 * - 読むとき: 開くのに返事が無ければ、openTimeoutMs だけ待って、いま分かる分だけ返す（ゲームの起動を止めない）。
 *   遅れて開いたら、次からは使う（初めて開く端末は、データベースを作るので遅い。待ち時間切れを、その回ずっと引きずらない）。
 * - 書くとき: 開くのを writeTimeoutMs まで待つ。Blob のまま入らなければ、中身に直して入れ直す。
 *   それでも端末に残せないとき（IndexedDB が使えない・空きが無い）は、この回の間だけ覚えておく（服はサーバーにあるので、次に開いたときに取り直す）。
 *   作った服が「保存できませんでした」で着られない、を無くす。
 */
export function openLibrary(factory: IDBFactory | null = globalThis.indexedDB ?? null, openTimeoutMs = 1500, writeTimeoutMs = 15_000): Library {
  let db: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase | null> | null = null;
  let slow = false; // 書くときに待っても開かなかった（次からは、長く待たない）
  const memory = new Map<string, MyItem>(); // 端末に残せなかった服（この回の間だけ）

  const start = (): Promise<IDBDatabase | null> => {
    if (opening) return opening;
    const attempt = new Promise<IDBDatabase | null>((resolve) => {
      const failed = (error: unknown) => {
        diag.note('library', 'open-failed', error);
        resolve(null);
      };
      try {
        const request = factory!.open(DATABASE, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
        request.onsuccess = () => {
          const opened = request.result;
          const reset = () => {
            if (db === opened) db = null;
            opening = null;
          };
          opened.onclose = reset;
          opened.onversionchange = () => {
            opened.close();
            reset();
          };
          db = opened;
          resolve(opened);
        };
        request.onerror = () => failed(request.error);
      } catch (error) {
        failed(error);
      }
    });
    opening = attempt;
    // 開けなかったら、次に呼ばれたとき、もう一度ためす
    void attempt.then((opened) => {
      if (!opened && opening === attempt) opening = null;
    });
    return attempt;
  };
  const open = async (waitMs: number): Promise<IDBDatabase | null> => {
    if (db) return db;
    if (!factory) return null;
    return Promise.race([start(), sleep(waitMs)]);
  };

  const run = async (target: IDBDatabase, work: (store: IDBObjectStore) => void): Promise<void> => {
    const tx = target.transaction(STORE, 'readwrite');
    work(tx.objectStore(STORE));
    await done(tx);
  };
  // 端末に入れる。入ったら true。Blob のまま入らなければ、中身に直して入れ直す
  const store = async (target: IDBDatabase, item: MyItem): Promise<boolean> => {
    try {
      await run(target, (s) => void s.put(item));
      return true;
    } catch (error) {
      diag.note('library', 'put-failed', error);
    }
    try {
      const packed = await pack(item);
      await run(target, (s) => void s.put(packed));
      return true;
    } catch (error) {
      diag.note('library', 'put-packed-failed', error);
      console.error('自分の服を保存できませんでした:', error);
      return false;
    }
  };
  const openForWrite = async (): Promise<IDBDatabase | null> => {
    const target = await open(slow ? openTimeoutMs : writeTimeoutMs);
    if (!target && factory) {
      if (!slow) diag.note('library', 'open-timeout');
      slow = true;
    }
    return target;
  };

  return {
    async all() {
      const target = await open(openTimeoutMs);
      let stored: MyItem[] = [];
      if (target) {
        // 前に残せなかった服を、入れ直してみる
        for (const item of [...memory.values()]) {
          if (await store(target, item).catch(() => false)) memory.delete(item.id);
        }
        try {
          const tx = target.transaction(STORE, 'readonly');
          const request = tx.objectStore(STORE).getAll();
          await done(tx);
          stored = (request.result as StoredItem[]).map(unpack);
        } catch (error) {
          console.error('自分の服を読めませんでした:', error);
        }
      }
      const items = [...stored.filter((item) => !memory.has(item.id)), ...memory.values()];
      return items.map(withDefaults).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    },
    async put(item) {
      const target = await openForWrite();
      if (target && (await store(target, item))) {
        memory.delete(item.id);
        return;
      }
      memory.set(item.id, item);
    },
    async remove(id) {
      const remembered = memory.delete(id);
      const target = await openForWrite();
      if (!target) {
        // この回の間だけ覚えていた服は、忘れれば済む。端末の控えに届かないときは、消せなかったことを知らせる
        if (remembered) return;
        throw new Error(UNAVAILABLE);
      }
      try {
        await run(target, (s) => void s.delete(id));
      } catch (error) {
        console.error('自分の服を消せませんでした:', error);
        throw new Error(t('この たんまつから、ふくを けせなかったよ'));
      }
    },
  };
}

function toDataUrl(source: Blob): Promise<string> {
  // 種類の分からない絵は、PNG として読めるようにする（描画の部品は、data: の種類で絵かどうかを見分ける）
  const blob = source.type ? source : source.slice(0, source.size, 'image/png');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('えを よめなかったよ')));
    reader.readAsDataURL(blob);
  });
}

// data: に直した絵の覚え（服の ID・絵の名前・大きさ → URL）。服が増えた・減ったときに重ね直しても、同じ絵を読み直さない
const dataUrls = new Map<string, string>();

// 既定の色を付けたサムネイルを作る。thumb: サムネイル（data: の URL）、pictures: その服の絵（前髪とうしろがみなど。黒っぽい絵かどうかを見る）、
// keepSkin: 顔（かお）の服（肌の色は変えない）、dollId: その服のドール（顔の肌を見つける手がかり）
export type TintThumb = (input: { thumb: string; hue: number; pictures: string[]; keepSkin?: boolean; dollId?: string }) => Promise<string>;

function loadPixels(url: string, maxSide = 256): Promise<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; data: ImageData }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const k = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * k));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * k));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return reject(new Error(t('えを よめなかったよ')));
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve({ canvas, ctx, data: ctx.getImageData(0, 0, canvas.width, canvas.height) });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    image.onerror = () => reject(new Error(t('えを よめなかったよ')));
    image.src = url;
  });
}
// ゲームの色変え（pipeline/recolor.ts）と同じ色にする。黒っぽい絵（黒髪など）は、色相を回す代わりに、黒い所に色を付ける。
// 前髪とうしろがみは、どちらかが黒っぽければ、両方とも黒っぽい絵として扱う（ゲームと同じ）
const tintWithCanvas: TintThumb = async ({ thumb, hue, pictures, keepSkin, dollId }) => {
  let dark = false;
  for (const picture of pictures) {
    if ((dark = isDarkImage((await loadPixels(picture)).data.data))) break;
  }
  const { canvas, ctx, data } = await loadPixels(thumb, 512);
  const output = ctx.createImageData(data.width, data.height);
  recolor(data.data, output.data, hue, dark, keepSkin ? skinTone(data.data, await dollSkin(dollId)) : null);
  ctx.putImageData(output, 0, 0);
  return canvas.toDataURL('image/png');
};

/**
 * 自分の服を、公開の素材に重ねる。そのドール・カテゴリの服として、**公開の服の前**に、クローゼットの順番で並ぶ。
 * 絵は data: の URL にする（描画の部品が、そのまま読める）。
 * 既定の色（hue）のある服は、着せたときの色（colorHue）と戻す先（defaultHue）を持ち、サムネイルは色を付けた絵にする。
 * 自分のセットは、公開のセットより先に並ぶ（負の order。新しいセットほど先）。
 * 公開の素材に無いドール・カテゴリの服、絵が欠けている服は、足さない（控えからは消さない）。
 * 自分の背景（カテゴリが、背景の印）は、そのドールの背景として、**公開の背景の前**に並ぶ（同じく、クローゼットの順番）。
 */
export async function mergeMyItems(content: LoadedContent, items: MyItem[], tint: TintThumb = tintWithCanvas): Promise<LoadedContent> {
  if (items.length === 0) {
    dataUrls.clear();
    return content;
  }
  // セットの順番: そのセットの服のうち、いちばん古い服の時刻（新しいセットほど、小さい値 = 先）
  const setStart = new Map<string, number>();
  for (const mine of items) {
    if (!mine?.set || typeof mine.createdAt !== 'number') continue;
    setStart.set(mine.set.id, Math.min(setStart.get(mine.set.id) ?? Infinity, mine.createdAt));
  }
  const ordered = [...items].sort((a, b) => {
    try {
      return byClosetOrder({ order: a.order ?? a.createdAt, createdAt: a.createdAt, id: a.id }, { order: b.order ?? b.createdAt, createdAt: b.createdAt, id: b.id });
    } catch {
      return 0;
    }
  });
  const clothing: ClothingItemData[] = [];
  const backgrounds: BackgroundData[] = [];
  const used = new Set<string>();
  for (const mine of ordered) {
    // 控えが 1 件壊れていても（中身が欠けているなど）、ほかの服は出す
    try {
      // ポーズの絵は、アルバムだけに出す（メニューにも背景にも入れない）
      if (isPoseItem(mine)) continue;
      if (isBackgroundItem(mine)) {
        // 自分の背景: そのドールがゲームに出ていて、絵がそろっているときだけ
        const names = [mine.item.image.file, mine.item.thumb];
        if (!content.dolls.some((d) => d.id === mine.dollId) || names.some((name) => !(mine.files[name] instanceof Blob))) continue;
        const [imageUrl, thumbnailUrl] = await Promise.all(
          names.map(async (name) => {
            const key = `${mine.id}\n${name}\n${mine.files[name].size}`;
            const url = dataUrls.get(key) ?? (await toDataUrl(mine.files[name]));
            dataUrls.set(key, url);
            used.add(key);
            return url;
          }),
        );
        backgrounds.push({ id: mine.id, name: mine.item.name, imageUrl, thumbnailUrl, dollId: mine.dollId, isCustom: true, ...(mine.item.plaza ? { plazaOnly: true } : {}) });
        continue;
      }
      const category = content.categories?.[mine.dollId]?.find((c) => c.id === mine.item.category);
      if (!category || !content.dolls.some((d) => d.id === mine.dollId)) continue;
      // 使う絵を、全部 data: の URL にする
      const images: (ManifestImage | undefined)[] = [mine.item.image, mine.item.hide, mine.item.back, mine.item.under];
      const names = [...images.flatMap((i) => (i ? [i.file] : [])), mine.item.thumb, ...(mine.item.backThumb ? [mine.item.backThumb] : [])];
      if (names.some((name) => !(mine.files[name] instanceof Blob))) continue;
      const urls = new Map<string, string>();
      for (const name of new Set(names)) {
        const file = mine.files[name];
        const key = `${mine.id}\n${name}\n${file.size}`;
        const url = dataUrls.get(key) ?? (await toDataUrl(file));
        dataUrls.set(key, url);
        used.add(key);
        urls.set(name, url);
      }
      const sets = mine.set ? [{ ...mine.set, order: -(setStart.get(mine.set.id) ?? mine.createdAt) }] : undefined;
      const converted = itemToClothing(mine.dollId, category, mine.item, (file) => urls.get(file) ?? '', sets);
      const hue = typeof mine.hue === 'number' && Number.isFinite(mine.hue) ? mine.hue : 0;
      let tinted: string | null = null;
      if (hue !== 0) {
        // 色を付けたサムネイル（作れなければ、もとの絵のまま出す）
        const key = `${mine.id}\n${mine.item.thumb}\n${mine.files[mine.item.thumb].size}\nhue:${hue}`;
        tinted = dataUrls.get(key) ?? null;
        if (tinted === null) {
          try {
            const pictures = [mine.item.image.file, ...(mine.item.back ? [mine.item.back.file] : [])].map((file) => urls.get(file) ?? '');
            tinted = await tint({ thumb: urls.get(mine.item.thumb) ?? '', hue, pictures, keepSkin: isFaceLabel(category.label), dollId: mine.dollId });
          } catch (error) {
            console.error('色を付けたサムネイルを作れませんでした:', error);
          }
        }
        if (tinted !== null) {
          dataUrls.set(key, tinted);
          used.add(key);
        }
      }
      clothing.push(
        ...converted.map((c) => ({
          ...c,
          mine: true,
          ...(hue !== 0 ? { colorHue: hue, defaultHue: hue } : {}),
          // はじめの位置（前髪・うしろがみの両方。位置・大きさ・向きは、対でそろえる）
          ...(mine.fit && !isPlainFit(mine.fit) ? { defaultFit: mine.fit } : {}),
          // 色を付けるのは、メニューに出る絵（前髪・服）だけ。うしろがみは、メニューに出ない
          ...(tinted !== null && c.id === mine.item.id ? { thumbnailUrl: tinted } : {}),
        })),
      );
    } catch (error) {
      console.error('自分の服を読めませんでした:', error);
    }
  }
  // 消えた服の分は、忘れる
  for (const key of [...dataUrls.keys()]) if (!used.has(key)) dataUrls.delete(key);
  return { ...content, clothing: [...clothing, ...content.clothing], backgrounds: [...backgrounds, ...content.backgrounds] };
}
