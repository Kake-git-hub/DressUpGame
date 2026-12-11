/**
 * 端末の控え（library.ts）を、サーバーにある「自分の服」の一覧に合わせる。
 *
 * 丸ごと入れ替えはしない（一覧が空で返った・途中で失敗した・利用者が替わった、で控えが全部消えないように）:
 *   - 端末に無い服だけ、絵ごと取って足す
 *   - 端末にある服は、名前・色・並び順がサーバーと違えば（updatedAt が違えば）、そこだけ直す（絵は取り直さない）
 *     ただし、カテゴリ・隠す所が違えば、絵ごと取り直す（カテゴリを変えると、サーバーが隠す所を作り直すので）
 *   - 消すのは、「いまの利用者の服」で、サーバーから無くなったものだけ
 *     （ほかの利用者だったころの服は、サーバーに無くても、端末で着られるまま残す）
 */
import type { MyItem, MyItemInfo } from './backend';
import type { Library } from './library';

export interface SyncResult {
  added: number;
  removed: number;
  failed: number; // 取れなかった・保存できなかった数（次に開いたとき、もう一度ためす）
  updated: number; // 名前・色・並び順を、サーバーに合わせて直した数
}

export interface SyncSource {
  listMyItems(): Promise<MyItemInfo[]>;
  fetchMyItem(id: string): Promise<MyItem>;
}

export async function syncLibrary(backend: SyncSource, library: Library, userCode: string): Promise<SyncResult> {
  const onServer = await backend.listMyItems();
  const local = await library.all();
  const have = new Set(local.map((item) => item.id));
  const wanted = new Set(onServer.map((item) => item.id));
  const result: SyncResult = { added: 0, removed: 0, failed: 0, updated: 0 };

  const missing = onServer.filter((item) => !have.has(item.id));
  for (const [i, info] of missing.entries()) {
    let fetched: MyItem;
    try {
      // 取れなかったら、もう 1 回だけためす（通信の一時的な失敗で、できた服が「届かない」にならないように）
      fetched = await backend.fetchMyItem(info.id).catch(() => backend.fetchMyItem(info.id));
    } catch {
      result.failed++;
      continue;
    }
    try {
      await library.put(fetched);
      result.added++;
    } catch {
      // 端末に保存できない: 残りを取りに行っても同じなので、やめる
      result.failed += missing.length - i;
      break;
    }
  }
  // 名前・色・並び順（ほかの端末で変えた分）
  const byId = new Map(onServer.map((info) => [info.id, info]));
  for (const item of local) {
    const info = byId.get(item.id);
    if (!info) continue;
    // サーバーの一覧にある服は、いまの利用者の服（前の版の控え・アカウントへ移した服も、印を付け直す。集合写真に選べるのは、この印の写真だけ）
    if (info.updatedAt === item.updatedAt) {
      // 「だれから」は、相手が なまえ を変えると、updatedAt は そのままで変わる（v0.89.0）
      const sameFrom = (info.from ?? '') === (item.from ?? '');
      if (item.owner === userCode && sameFrom) continue;
      try {
        const { from: _from, ...base } = item;
        void _from;
        await library.put({ ...base, owner: userCode, ...(info.from ? { from: info.from } : {}) });
        result.updated++;
      } catch {
        result.failed++;
      }
      continue;
    }
    // カテゴリを変えた服は、隠す所の絵も変わる（v0.70.0）: 絵ごと取り直す。取れなければ、次に開いたとき、もう一度ためす
    // べつのドールへ移した服（v0.76.0）も、同じ
    if (info.dollId !== item.dollId || info.item.category !== item.item.category || info.item.hide?.file !== item.item.hide?.file) {
      try {
        await library.put(await backend.fetchMyItem(info.id));
        result.updated++;
      } catch {
        result.failed++;
      }
      continue;
    }
    try {
      const { fit: _old, from: _oldFrom, ...rest } = item;
      void _old;
      void _oldFrom;
      await library.put({ ...rest, item: { ...item.item, name: info.item.name }, hue: info.hue, order: info.order, updatedAt: info.updatedAt, notes: info.notes, owner: userCode, ...(info.fit ? { fit: info.fit } : {}), ...(info.from ? { from: info.from } : {}) });
      result.updated++;
    } catch {
      result.failed++;
    }
  }
  for (const item of local) {
    if (item.owner !== userCode || wanted.has(item.id)) continue;
    try {
      await library.remove(item.id);
      result.removed++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
