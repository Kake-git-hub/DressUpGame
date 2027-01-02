// Service Worker（src/sw.ts）の中身。テストできるよう、Worker の全体（self）を引数で受け取る。
// Worker では Firebase の部品を使わない（届いた知らせは data.badge を読むだけ）。
// memo-note（usefulapp）の src/notify/swHandlers.ts を下敷きにしたもの（開発用の記録は持ち込まない）

/** 通知の題名（固定）。本文なし。だれから・何が、は載せない */
export const NOTICE_TITLE = 'あたらしい おしらせが あるよ';
export const NOTICE_TITLE_EN = 'You have news in Kisekae Dress-Up';

/** 作者への連絡（管理者の端末にだけ届く。わけの印は tools/cloud/ownerAlert.ts の OwnerAlert）。知らない印は、ふつうの知らせとして出す */
export const ALERT_TITLE = '【かんり】AI で つくれなく なっています';
export const REPORT_TITLE = '【かんり】つうほう が とどきました';
export const INQUIRY_TITLE = '【かんり】といあわせ・ようぼう が とどきました';
const TITLES = new Map([
  ['report', REPORT_TITLE],
  ['inquiry', INQUIRY_TITLE],
]);
const ALERTS = new Map([
  ['inquiry', 'ホームの「チケット」→「といあわせ・ようぼう」で読めます（管理者だけ）'],
  ['cap', 'Gemini API の月の上限額に達しました。ai.studio/spend で上限を上げてください'],
  ['credit', 'Gemini API の残高がなくなりました。aistudio.google.com/billing で足してください'],
  ['key', 'Gemini API のキーが使えません。サーバーの GEMINI_API_KEY を確かめてください'],
  ['report', 'PC のスタジオの「利用者の服」の「ひろば」→「つうほう を見る」で、絵と言葉を確かめてください'],
]);
function alertFromPush(data: PushData): { title: string; body: string; tag: string } | undefined {
  try {
    const kind = (data?.json() as { data?: { alert?: string } } | null)?.data?.alert ?? '';
    const body = ALERTS.get(kind);
    if (body === undefined) return undefined;
    const title = TITLES.get(kind);
    return title ? { title, body, tag: kind } : { title: ALERT_TITLE, body, tag: 'alert' };
  } catch {
    return undefined;
  }
}

/** 通知を押して開く先 */
const OPEN_URL = '/DressUpGame/';

/** このファイルが使う Worker の機能だけ */
export type WorkerScope = {
  registration: {
    showNotification(title: string, options?: NotificationOptions): Promise<void>;
    getNotifications?(): Promise<readonly { close(): void }[]>;
  };
  navigator: { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  clients: {
    matchAll(options?: { type?: 'window'; includeUncontrolled?: boolean }): Promise<readonly object[]>;
    openWindow(url: string): Promise<unknown>;
  };
};

type PushData = { json(): unknown } | null | undefined;

/** 届いた知らせに、まだ見ていないものがあるか。badge が 1 以上の整数なら true。無い・読めない・数でないときは false */
export function badgeFromPush(data: PushData): boolean {
  try {
    const badge = (data?.json() as { data?: { badge?: unknown } } | null)?.data?.badge;
    const n = Number(badge);
    return Number.isInteger(n) && n > 0;
  } catch {
    return false;
  }
}

/**
 * 知らせを受けたとき: まだ見ていないものがあれば、固定の題名・本文なし・無音の通知を 1 件（tag で置き換え）出し、
 * アイコンに数の 1 を付ける。無ければ何も出さず、印を消し、出たままの通知も閉じる。
 * どれかが失敗しても、ほかはやる（投げない）
 */
export async function handlePush(scope: WorkerScope, data: PushData, english = false): Promise<void> {
  const badge = badgeFromPush(data);
  const nav = scope.navigator;
  if (!badge) {
    // 全部見た、の知らせなら、出したままの通知も閉じる。残っていると、押して開くまで知らせが残る
    try {
      for (const n of (await scope.registration.getNotifications?.()) ?? []) n.close();
    } catch {
      // 閉じられなくても、印は消す
    }
  }
  const jobs: Promise<unknown>[] = [];
  if (badge) {
    const alert = alertFromPush(data);
    jobs.push(alert ? scope.registration.showNotification(alert.title, { body: alert.body, tag: alert.tag }) : scope.registration.showNotification(english ? NOTICE_TITLE_EN : NOTICE_TITLE, { silent: true, tag: 'n' }));
    if (typeof nav.setAppBadge === 'function') jobs.push(nav.setAppBadge(1));
  } else if (typeof nav.clearAppBadge === 'function') {
    jobs.push(nav.clearAppBadge());
  }
  await Promise.allSettled(jobs);
}

/** 通知を押したとき: 閉じて、開いている画面があれば前に出し、無ければアプリを開く */
export async function handleNotificationClick(scope: WorkerScope, notification: { close(): void }): Promise<void> {
  notification.close();
  const windows = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = windows.find((w): w is { focus(): Promise<unknown> } => typeof (w as { focus?: unknown }).focus === 'function');
  if (existing) await existing.focus();
  else await scope.clients.openWindow(OPEN_URL);
}
